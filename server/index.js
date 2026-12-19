const explicitDotenvPath =
  typeof process.env.DOTENV_CONFIG_PATH === 'string'
    ? process.env.DOTENV_CONFIG_PATH.trim()
    : '';
require('dotenv').config(explicitDotenvPath ? { path: explicitDotenvPath } : undefined);
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const path = require('path');
const dbModule = require('./db');
const { getDatabase, saveDatabase, ensureDatabaseLoaded, runDatabaseTransaction, invalidateDatabaseCache } = dbModule;
const { isSupabaseConfigured } = require('./supabaseService');
const {
  VALID_CONTRACT_STATUSES,
  VALID_BILLING_CYCLES,
  normalizeIsoDateOnly,
  getBrasiliaIsoDate,
  getBrasiliaYearMonth,
  resolveBrasiliaDateOnly,
  calculateMonthlyEquivalentValue,
  calculateNextDueDate,
  canTransitionContractStatus,
  canPhysicallyDeleteContract,
  sortContractHistoryChronological
} = require('./contractHelpers');
const {
  VALID_RECEIVABLE_STATUSES,
  VALID_RECEIVABLE_PAYMENT_METHODS,
  toCents,
  fromCents,
  isValidYearMonth,
  normalizeYearMonth,
  getLocalIsoDate,
  evaluateContractForBilling,
  computeReceivableFinancialTotals,
  computeReceivableEffectiveStatus,
  sortReceivableHistoryChronological,
  buildDreContractReceivableEvents,
  computeDashboardContractsSnapshot
} = require('./receivableHelpers');
const crypto = require('crypto');
const {
  resolveBackupDirectory,
  resolveDocumentsDirectory,
  executeBackup,
  buildPortableZipExport,
  inspectBackupSource,
  recordLocalSyncStatus,
  getCloudBackupStatusSummary,
  checkDailyBackup,
  restoreBackup,
  listPhysicalBackups
} = require('./backupService');
const { emitInvoice } = require('./fiscalService');
const { sendViaWhatsAppDesktop, sendSalePdfViaWhatsAppDesktop, sendWorkOrderPdfViaWhatsAppDesktop } = require('./whatsappDesktopService');
const { generateReceiptPdf, generateWorkOrderPdf, getBrowserExecutable } = require('./pdfService');
const { startTunnel, getPublicUrl, getStatus, restartTunnel } = require('./tunnelService');
const {
  hashPassword,
  verifyPassword,
  createToken,
  verifyToken,
  requireAuth,
  requireAdmin,
  validateAdminPassword,
  requireAdminPassword,
  ensureDefaultAdminUser
} = require('./authService');
const { generateSecureToken, maskCpf, ensureTokensForExistingRecords, sanitizePublicWorkOrder, sanitizePublicSale } = require('./securityHelper');
const { syncCustomersAndHistory, findOrCreateCustomer, getCustomerHistory } = require('./customerHistoryService');
const {
  StockServiceError,
  getLowStockProducts,
  applyManualStockMovement,
  createProductTransactional,
  updateProductTransactional,
  inactivateProductTransactional,
  deleteProductTransactional,
  createServiceTransactional,
  updateServiceTransactional,
  deleteServiceTransactional,
  createQuoteTransactional,
  updateQuoteTransactional,
  deleteQuoteTransactional,
  createWorkOrderTransactional,
  updateWorkOrderTransactional,
  addWorkOrderItemsTransactional,
  deleteWorkOrderTransactional,
  convertQuoteToWorkOrderTransactional,
  convertQuoteToSaleTransactional,
  createSaleTransactional,
  updateSaleSellerTransactional,
  cancelSaleTransactional,
  deleteSaleTransactional
} = require('./stockService');
const {
  SettingsServiceError,
  buildDefaultUserPermissions,
  normalizeUserPermissions,
  updateSettingsTransactional,
  updateUserPreferencesTransactional
} = require('./settingsService');
const {
  InfinitePayReconciliationError,
  previewInfinitePayCsv,
  importInfinitePayCsvTransactional,
  reconcileInfinitePayTransactionTransactional,
  unreconcileInfinitePayTransactionTransactional,
  updateInfinitePayTransactionStatusTransactional,
  buildInfinitePaySummary,
  buildIntegratedInfinitePayReport,
  getSanitizedCandidateSales
} = require('./infinitePayReconciliationService');
const {
  saveReceiptFile,
  getReceiptFile,
  deleteReceiptFile,
  setStorageFailureSimulation: setReceiptStorageFailureSimulation
} = require('./receiptStorageService');
const {
  savePhotoFile,
  resolvePhotoUrl,
  deletePhotoFile,
  getLocalPhotoPath,
  sanitizeErrorMessage,
  addPendingDeletion,
  removePendingDeletion,
  getPendingDeletions,
  processPendingDeletions,
  setStorageFailureSimulation,
  VALID_STAGES
} = require('./photoStorageService');

const app = express();
const PORT = process.env.PORT || 4567;

app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ limit: '25mb', extended: true }));

// Inicialização de segurança pós-carregamento do banco
let isSecurityInitialized = false;

async function ensureAppInitialized() {
  const db = await ensureDatabaseLoaded();
  if (!isSecurityInitialized && db) {
    isSecurityInitialized = true;
    ensureDefaultAdminUser(db);
    ensureTokensForExistingRecords(db);
    syncCustomersAndHistory(db);
  }
  return db;
}

// Middleware global para garantir carregamento do Supabase antes de processar qualquer requisição da API
app.use(async (req, res, next) => {
  if (req.path.startsWith('/api')) {
    try {
      await ensureAppInitialized();
    } catch (err) {
      console.error('[API Middleware DB Load Error]', err.message);
      return res.status(503).json({ error: 'Falha ao conectar com o banco de dados em nuvem. Tente novamente.' });
    }
  }
  next();
});

// Inicia verificação diária de backup ao subir o servidor (apenas execução direta local, desativado na Vercel e em testes isolados)
const isDirectExecution = require.main === module;
const isAutoListenDisabled = process.env.DISABLE_AUTO_LISTEN === 'true' || Boolean(process.env.VERCEL);
const isBackgroundJobsDisabled = process.env.DISABLE_BACKGROUND_JOBS === 'true' || Boolean(process.env.VERCEL);

if (isDirectExecution && !isBackgroundJobsDisabled) {
  setTimeout(() => {
    checkDailyBackup();
  }, 2000);

  // Agendador simples a cada hora para garantir o backup diário caso o sistema fique aberto
  setInterval(() => {
    checkDailyBackup();
  }, 1000 * 60 * 60);
}

const osNode = require('os');
let isPort80Active = false;

// Helper para detectar o IP real da máquina na rede local (Wi-Fi / Ethernet)
function getLocalIpAddress() {
  try {
    const interfaces = osNode.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name]) {
        if (iface.family === 'IPv4' && !iface.internal && !iface.address.startsWith('169.254')) {
          return iface.address;
        }
      }
    }
  } catch (e) {}
  return 'localhost';
}

// Retorna URL pública na nuvem ou domínio configurado para o WhatsApp e navegadores
function getDetectedLocalUrl() {
  if (process.env.APP_URL && process.env.APP_URL.trim()) {
    return process.env.APP_URL.trim().replace(/\/+$/, '');
  }
  const cloudUrl = getPublicUrl();
  if (cloudUrl) return cloudUrl;
  const ip = getLocalIpAddress();
  if (!ip || ip === 'localhost') return `http://localhost:${PORT}`;
  const portSuffix = isPort80Active ? '' : `:${PORT}`;
  return `http://${ip}.nip.io${portSuffix}`;
}

// Helper para padronizar preenchimento de campos em CAIXA ALTA
function toUpper(val, fallback = '') {
  const target = val !== undefined && val !== null ? val : fallback;
  return typeof target === 'string' ? target.trim().toUpperCase() : target;
}

function resolveSellerInfo(db, sellerId, sellerName) {
  const cleanId = sellerId ? String(sellerId).trim() : undefined;
  let cleanName = sellerName ? toUpper(sellerName) : undefined;
  if (cleanId) {
    const sellerObj = (db.sellers || []).find(s => s.id === cleanId);
    if (sellerObj) {
      cleanName = toUpper(sellerObj.name);
    }
  }
  return {
    sellerId: cleanId || undefined,
    sellerName: cleanName || undefined
  };
}

function resolveItemCost(db, item) {
  if (item.costPrice !== undefined && item.costPrice !== null && item.costPrice !== '') {
    return Number(item.costPrice) || 0;
  }
  if (item.productId) {
    const prod = (db.products || []).find(p => p.id === item.productId);
    if (prod) return Number(prod.costPrice || 0);
    const srvByProdId = (db.services || []).find(s => s.id === item.productId);
    if (srvByProdId) return Number(srvByProdId.costPrice || 0);
  }
  if (item.serviceId) {
    const srv = (db.services || []).find(s => s.id === item.serviceId);
    if (srv) return Number(srv.costPrice || 0);
  }
  const itemName = toUpper(item.productName || item.description);
  if (itemName) {
    const prodByName = (db.products || []).find(p => toUpper(p.name) === itemName);
    if (prodByName) return Number(prodByName.costPrice || 0);
    const srvByName = (db.services || []).find(s => toUpper(s.name) === itemName);
    if (srvByName) return Number(srvByName.costPrice || 0);
  }
  return 0;
}

function resolveItemWarranty(db, item, options = {}) {
  const allowUndefined = Boolean(options && options.allowUndefined);
  if (item.warrantyDays !== undefined && item.warrantyDays !== null && item.warrantyDays !== '') {
    const parsed = Number(item.warrantyDays);
    if (!Number.isNaN(parsed)) {
      return Math.max(0, Math.round(parsed));
    }
  }
  if (item.serviceId) {
    const srv = (db.services || []).find(s => s.id === item.serviceId);
    if (srv && srv.defaultWarrantyDays !== undefined && srv.defaultWarrantyDays !== null && srv.defaultWarrantyDays !== '') {
      return Math.max(0, Math.round(Number(srv.defaultWarrantyDays)));
    }
  }
  if (item.productId) {
    const prod = (db.products || []).find(p => p.id === item.productId);
    if (prod && prod.warrantyDays !== undefined && prod.warrantyDays !== null && prod.warrantyDays !== '') {
      return Math.max(0, Math.round(Number(prod.warrantyDays)));
    }
    const srvByProdId = (db.services || []).find(s => s.id === item.productId);
    if (srvByProdId && srvByProdId.defaultWarrantyDays !== undefined && srvByProdId.defaultWarrantyDays !== null && srvByProdId.defaultWarrantyDays !== '') {
      return Math.max(0, Math.round(Number(srvByProdId.defaultWarrantyDays)));
    }
  }
  const itemName = toUpper(item.productName || item.description);
  if (itemName) {
    const prodByName = (db.products || []).find(p => toUpper(p.name) === itemName);
    if (prodByName && prodByName.warrantyDays !== undefined && prodByName.warrantyDays !== null && prodByName.warrantyDays !== '') {
      return Math.max(0, Math.round(Number(prodByName.warrantyDays)));
    }
    const srvByName = (db.services || []).find(s => toUpper(s.name) === itemName);
    if (srvByName && srvByName.defaultWarrantyDays !== undefined && srvByName.defaultWarrantyDays !== null && srvByName.defaultWarrantyDays !== '') {
      return Math.max(0, Math.round(Number(srvByName.defaultWarrantyDays)));
    }
  }
  return allowUndefined ? undefined : 90;
}

function computeWarrantyFromItems(db, items = [], fallback = 90) {
  if (!Array.isArray(items) || items.length === 0) return fallback;
  const resolved = items.map(it => resolveItemWarranty(db, it));
  return Math.max(0, ...resolved);
}

function computeWorkOrderWarrantyFromItems(db, items = []) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const resolved = items.map(it => resolveItemWarranty(db, it, { allowUndefined: true }));
  const defined = resolved.filter(v => v !== undefined);
  if (defined.length !== resolved.length || defined.length === 0) {
    return null;
  }
  const distinct = Array.from(new Set(defined));
  return distinct.length === 1 ? distinct[0] : null;
}

function formatBackendWorkOrderWarrantySummary(os, db) {
  if (os && os.warrantyDays !== undefined && os.warrantyDays !== null && !Number.isNaN(Number(os.warrantyDays))) {
    const days = Math.max(0, Math.round(Number(os.warrantyDays)));
    return days === 0 ? 'SEM GARANTIA' : `${days} ${days === 1 ? 'DIA' : 'DIAS'}`;
  }
  const items = Array.isArray(os?.items) ? os.items : [];
  if (items.length === 0) return 'NÃO INFORMADA';
  const resolved = items.map(it => resolveItemWarranty(db || {}, it, { allowUndefined: true }));
  const defined = resolved.filter(v => v !== undefined);
  if (defined.length === 0) return 'NÃO INFORMADA';
  const distinct = Array.from(new Set(defined));
  if (distinct.length === 1 && defined.length === resolved.length) {
    return distinct[0] === 0 ? 'SEM GARANTIA' : `${distinct[0]} ${distinct[0] === 1 ? 'DIA' : 'DIAS'}`;
  }
  return 'PRAZOS DISTINTOS POR ITEM';
}

function formatBackendWorkOrderWarrantyTerms(os, storeWarrantyTerms, db) {
  if (os && os.warrantyDays !== undefined && os.warrantyDays !== null && !Number.isNaN(Number(os.warrantyDays))) {
    return formatBackendWarrantyTerms(os.warrantyDays, storeWarrantyTerms, 'os');
  }
  const items = Array.isArray(os?.items) ? os.items : [];
  if (items.length === 0) {
    return 'Garantia não especificada para os itens desta Ordem de Serviço (consulte as condições gerais da loja ou discriminação técnica).';
  }
  const entries = items.map(it => ({
    desc: String(it?.description || it?.productName || 'Item'),
    days: resolveItemWarranty(db || {}, it, { allowUndefined: true }),
  }));
  const defined = entries.map(e => e.days).filter(v => v !== undefined);
  if (defined.length === 0) {
    return 'Garantia não especificada para os itens desta Ordem de Serviço (consulte as condições gerais da loja ou discriminação técnica).';
  }
  const distinct = Array.from(new Set(defined));
  if (distinct.length === 1 && defined.length === entries.length) {
    return formatBackendWarrantyTerms(distinct[0], storeWarrantyTerms, 'os');
  }
  const lines = entries.map(e =>
    `• ${e.desc}: ${e.days === undefined ? 'Garantia não informada' : e.days === 0 ? 'Sem garantia' : `${e.days} ${e.days === 1 ? 'dia' : 'dias'}`}`
  );
  return `Prazos de garantia individuais por item/serviço nesta OS:\n${lines.join('\n')}\nA garantia cobre exclusivamente os itens e serviços nos respectivos prazos indicados acima.`;
}

function formatBackendWarrantyTerms(warrantyDays, storeWarrantyTerms, mode = 'os') {
  const days = warrantyDays !== undefined && warrantyDays !== null && !Number.isNaN(Number(warrantyDays))
    ? Math.max(0, Math.round(Number(warrantyDays)))
    : 90;
  if (days === 0) {
    return mode === 'sale'
      ? 'Produto(s)/serviço(s) vendido(s) sem garantia conforme acordado entre as partes.'
      : 'Serviço/equipamento sem garantia conforme acordado entre as partes.';
  }
  const dayWord = `${days} ${days === 1 ? 'dia' : 'dias'}`;
  if (mode === 'sale') {
    const cdcSuffix = days === 90 ? ' (Art. 26 do Código de Defesa do Consumidor)' : '';
    return `Garantia de ${dayWord} para peças, produtos e serviços contra defeitos de fabricação${cdcSuffix}. Guarde este comprovante para efeito de troca ou assistência técnica. Agradecemos a sua preferência!`;
  }
  const baseTerms = (storeWarrantyTerms && String(storeWarrantyTerms).trim())
    ? String(storeWarrantyTerms).trim()
    : '1. A garantia cobre exclusivamente os serviços executados e peças substituídas pelo prazo de 90 dias (conforme Art. 26 do Código de Defesa do Consumidor).\n2. A garantia é automaticamente invalidada em caso de violação dos lacres internos, queda física, derramamento de líquidos, descargas elétricas ou intervenção de terceiros.\n3. O cliente tem o prazo máximo de 90 dias para retirar o equipamento pronto ou com orçamento recusado, sob pena de cobrança de taxa de guarda ou descarte conforme a lei.';
  if (days === 90) return baseTerms;
  if (/pelo prazo de\s+90\s+dias/i.test(baseTerms)) {
    return baseTerms.replace(/pelo prazo de\s+90\s+dias/i, `pelo prazo de ${dayWord}`);
  }
  return `Prazo de garantia concedido nesta OS: ${dayWord}.\n${baseTerms}`;
}

// ==========================================
// AUTENTICAÇÃO (LOGIN & SESSÃO)
// ==========================================
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Usuário e senha são obrigatórios.' });
  }

  const cleanUser = String(username).trim().toLowerCase();
  const db = getDatabase();
  let user = (db.users || []).find(
    (u) => u.username && u.username.toLowerCase() === cleanUser
  );

  // Se for o admin ou powertech e não estiver presente, restaura
  if (!user && (cleanUser === 'admin' || cleanUser === 'powertech')) {
    ensureDefaultAdminUser(db);
    user = (db.users || []).find(
      (u) => u.username && u.username.toLowerCase() === cleanUser
    );
  }

  const isMatch = user && verifyPassword(password, user.passwordHash);

  if (!isMatch) {
    console.log(`[Auth Login] Falha no login para usuário: "${username}"`);
    return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
  }

  if (user.active === false) {
    return res.status(403).json({ error: 'Este usuário está desativado pelo administrador.' });
  }

  const permissions = normalizeUserPermissions(user.permissions, user.role || 'operador');

  const token = createToken({
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    permissions
  });

  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      permissions,
      preferences: user.preferences && typeof user.preferences === 'object' ? user.preferences : {}
    }
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const db = getDatabase();
  const freshUser = (db.users || []).find((u) => u.id === req.user.id);
  if (!freshUser || freshUser.active === false) {
    return res.status(401).json({ error: 'Usuário inativo ou não encontrado.' });
  }
  const permissions = normalizeUserPermissions(freshUser.permissions || req.user.permissions, freshUser.role || 'operador');
  res.json({
    user: {
      id: freshUser.id,
      username: freshUser.username,
      name: freshUser.name,
      role: freshUser.role,
      permissions,
      preferences: freshUser.preferences && typeof freshUser.preferences === 'object' ? freshUser.preferences : {}
    }
  });
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Senha atual e nova senha são obrigatórias.' });
  }
  if (String(newPassword).length < 6) {
    return res.status(400).json({ error: 'A nova senha deve possuir no mínimo 6 caracteres.' });
  }

  const db = getDatabase();
  const userIndex = (db.users || []).findIndex((u) => u.id === req.user.id);
  if (userIndex === -1) {
    return res.status(404).json({ error: 'Usuário não encontrado.' });
  }

  if (!verifyPassword(currentPassword, db.users[userIndex].passwordHash)) {
    return res.status(400).json({ error: 'Senha atual incorreta.' });
  }

  db.users[userIndex].passwordHash = hashPassword(newPassword);
  db.users[userIndex].updatedAt = new Date().toISOString();
  await saveDatabase(db);

  res.json({ success: true, message: 'Senha alterada com sucesso.' });
});

// Validação de Senha de Administrador (usada antes de qualquer exclusão no sistema)
app.post('/api/auth/verify-admin-password', requireAuth, (req, res) => {
  const { password } = req.body || {};
  if (!password || typeof password !== 'string') {
    return res.status(400).json({ success: false, error: 'A senha do administrador é obrigatória.' });
  }

  if (!validateAdminPassword(password)) {
    return res.status(403).json({ success: false, error: 'Senha de administrador incorreta.' });
  }

  res.json({ success: true, message: 'Senha de administrador confirmada com sucesso.' });
});

// Atualização de Perfil (Login, Nome, Senha) para o usuário autenticado (incluindo o próprio admin)
app.post('/api/auth/profile', requireAuth, async (req, res) => {
  const { name, username, currentPassword, newPassword } = req.body || {};
  if (!username || !name) {
    return res.status(400).json({ error: 'Nome e usuário de login são obrigatórios.' });
  }

  const cleanUsername = String(username).trim();
  const cleanName = String(name).trim();

  if (cleanUsername.length < 3) {
    return res.status(400).json({ error: 'O nome de usuário deve ter pelo menos 3 caracteres.' });
  }

  const db = getDatabase();
  const userIndex = (db.users || []).findIndex((u) => u.id === req.user.id);
  if (userIndex === -1) {
    return res.status(404).json({ error: 'Usuário não encontrado.' });
  }

  const currentUser = db.users[userIndex];

  // Verifica se o novo username já está em uso por outro usuário
  const usernameTaken = (db.users || []).some(
    (u) => u.id !== currentUser.id && u.username.toLowerCase() === cleanUsername.toLowerCase()
  );
  if (usernameTaken) {
    return res.status(400).json({ error: 'Este nome de usuário já está em uso.' });
  }

  const isChangingUsername = cleanUsername.toLowerCase() !== currentUser.username.toLowerCase();
  const isChangingPassword = Boolean(newPassword && String(newPassword).trim().length > 0);

  // Se estiver alterando a senha ou alterando o username, exige a senha atual para autorização
  if (isChangingPassword || isChangingUsername) {
    if (!currentPassword) {
      return res.status(400).json({ error: 'Informe sua senha atual para confirmar as alterações de segurança.' });
    }
    if (!verifyPassword(currentPassword, currentUser.passwordHash)) {
      return res.status(400).json({ error: 'Senha atual incorreta.' });
    }
  }

  if (isChangingPassword) {
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'A nova senha deve possuir no mínimo 6 caracteres.' });
    }
    currentUser.passwordHash = hashPassword(newPassword);
  }

  currentUser.name = cleanName;
  currentUser.username = cleanUsername;
  currentUser.updatedAt = new Date().toISOString();
  await saveDatabase(db);

  const updatedPermissions = currentUser.permissions || req.user.permissions;
  const token = createToken({
    id: currentUser.id,
    username: currentUser.username,
    name: currentUser.name,
    role: currentUser.role,
    permissions: updatedPermissions
  });

  res.json({
    success: true,
    message: 'Credenciais atualizadas com sucesso!',
    token,
    user: {
      id: currentUser.id,
      username: currentUser.username,
      name: currentUser.name,
      role: currentUser.role,
      permissions: updatedPermissions,
      preferences: currentUser.preferences && typeof currentUser.preferences === 'object' ? currentUser.preferences : {}
    }
  });
});

// Preferências visuais individuais do usuário autenticado (Tema, Fonte, Densidade, Barra Lateral)
app.put('/api/auth/preferences', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();

    let result;
    try {
      result = updateUserPreferencesTransactional(db, req.user.id, req.body || {});
    } catch (err) {
      if (err instanceof SettingsServiceError || (err && err.name === 'SettingsServiceError')) {
        return res.status(err.statusCode || 400).json({
          success: false,
          error: err.message,
          code: err.code || 'SETTINGS_VALIDATION_ERROR'
        });
      }
      throw err;
    }

    const committed = await commitTransactionalDb(
      txSaveDb,
      result.nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao salvar preferências pessoais. Tente novamente.'
    );
    if (!committed) return;

    res.json({
      success: true,
      preferences: result.preferences
    });
  });
});

// ==========================================
// GESTÃO DE USUÁRIOS E PERMISSÕES (ADMIN)
// ==========================================
app.get('/api/users', requireAuth, requireAdmin, (req, res) => {
  const db = getDatabase();
  const safeUsers = (db.users || []).map((u) => ({
    id: u.id,
    username: u.username,
    name: u.name,
    role: u.role || 'operador',
    permissions: normalizeUserPermissions(u.permissions, u.role || 'operador'),
    active: u.active !== false,
    createdAt: u.createdAt || new Date().toISOString(),
    updatedAt: u.updatedAt
  }));
  res.json({ users: safeUsers });
});

app.post('/api/users', requireAuth, requireAdmin, async (req, res) => {
  const { name, username, password, role, permissions, active } = req.body || {};
  if (!name || !username || !password) {
    return res.status(400).json({ error: 'Nome, usuário e senha são obrigatórios.' });
  }

  const cleanUsername = String(username).trim();
  const cleanName = String(name).trim();

  if (cleanUsername.length < 3) {
    return res.status(400).json({ error: 'O nome de usuário deve ter pelo menos 3 caracteres.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'A senha deve possuir no mínimo 6 caracteres.' });
  }

  const db = getDatabase();
  if (!db.users) db.users = [];

  const exists = db.users.some((u) => u.username.toLowerCase() === cleanUsername.toLowerCase());
  if (exists) {
    return res.status(400).json({ error: 'Este nome de usuário já está cadastrado.' });
  }

  const userRole = role === 'admin' ? 'admin' : 'operador';
  const normalizedPerms = normalizeUserPermissions(permissions, userRole);

  const newUser = {
    id: `usr-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    username: cleanUsername,
    name: cleanName,
    role: userRole,
    permissions: normalizedPerms,
    active: active !== false,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString()
  };

  db.users.push(newUser);
  await saveDatabase(db);

  res.status(201).json({
    success: true,
    message: 'Usuário cadastrado com sucesso!',
    user: {
      id: newUser.id,
      username: newUser.username,
      name: newUser.name,
      role: newUser.role,
      permissions: newUser.permissions,
      active: newUser.active,
      createdAt: newUser.createdAt
    }
  });
});

app.put('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { name, username, password, role, permissions, active } = req.body || {};

  const db = getDatabase();
  const userIndex = (db.users || []).findIndex((u) => u.id === id);
  if (userIndex === -1) {
    return res.status(404).json({ error: 'Usuário não encontrado.' });
  }

  const targetUser = db.users[userIndex];

  if (targetUser.id === req.user.id && active === false) {
    return res.status(400).json({ error: 'Você não pode desativar o seu próprio usuário em uso.' });
  }

  if (username) {
    const cleanUsername = String(username).trim();
    if (cleanUsername.length < 3) {
      return res.status(400).json({ error: 'O nome de usuário deve ter pelo menos 3 caracteres.' });
    }
    const taken = db.users.some((u) => u.id !== id && u.username.toLowerCase() === cleanUsername.toLowerCase());
    if (taken) {
      return res.status(400).json({ error: 'Este nome de usuário já está em uso por outro operador.' });
    }
    targetUser.username = cleanUsername;
  }

  if (name) {
    targetUser.name = String(name).trim();
  }

  if (password && String(password).trim().length > 0) {
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'A senha deve possuir no mínimo 6 caracteres.' });
    }
    targetUser.passwordHash = hashPassword(password);
  }

  if (role) {
    if (targetUser.role === 'admin' && role !== 'admin') {
      const otherAdmins = db.users.filter((u) => u.id !== id && u.role === 'admin' && u.active !== false);
      if (otherAdmins.length === 0) {
        return res.status(400).json({ error: 'O sistema deve manter pelo menos um administrador ativo.' });
      }
    }
    targetUser.role = role === 'admin' ? 'admin' : 'operador';
  }

  if (typeof active === 'boolean') {
    if (!active && targetUser.role === 'admin') {
      const otherAdmins = db.users.filter((u) => u.id !== id && u.role === 'admin' && u.active !== false);
      if (otherAdmins.length === 0) {
        return res.status(400).json({ error: 'O sistema deve manter pelo menos um administrador ativo.' });
      }
    }
    targetUser.active = active;
  }

  if (permissions && typeof permissions === 'object') {
    const effectiveRole = role ? (role === 'admin' ? 'admin' : 'operador') : (targetUser.role || 'operador');
    targetUser.permissions = normalizeUserPermissions({
      ...(targetUser.permissions || {}),
      ...permissions
    }, effectiveRole);
  }

  targetUser.updatedAt = new Date().toISOString();
  await saveDatabase(db);

  res.json({
    success: true,
    message: 'Usuário atualizado com sucesso!',
    user: {
      id: targetUser.id,
      username: targetUser.username,
      name: targetUser.name,
      role: targetUser.role,
      permissions: targetUser.permissions,
      active: targetUser.active,
      createdAt: targetUser.createdAt,
      updatedAt: targetUser.updatedAt
    }
  });
});

app.delete('/api/users/:id', requireAuth, requireAdmin, requireAdminPassword, async (req, res) => {
  const { id } = req.params;
  if (id === req.user.id) {
    return res.status(400).json({ error: 'Você não pode excluir sua própria conta enquanto estiver conectado.' });
  }

  const db = getDatabase();
  const user = (db.users || []).find((u) => u.id === id);
  if (!user) {
    return res.status(404).json({ error: 'Usuário não encontrado.' });
  }

  if (user.role === 'admin') {
    const otherAdmins = db.users.filter((u) => u.id !== id && u.role === 'admin');
    if (otherAdmins.length === 0) {
      return res.status(400).json({ error: 'Não é possível excluir o único administrador do sistema.' });
    }
  }

  db.users = db.users.filter((u) => u.id !== id);
  await saveDatabase(db);

  res.json({ success: true, message: 'Usuário excluído com sucesso.' });
});

// ==========================================
// ACOMPANHAMENTO PÚBLICO SEGURO (CLIENTE)
// ==========================================
app.get('/api/public/work-orders/track/:token', (req, res) => {
  res.status(404).json({ error: 'Acompanhamento web desativado. Solicite a via em PDF diretamente pelo WhatsApp da loja.' });
});

// Modelo de visualização e impressão A4 da Ordem de Serviço
app.get('/api/public/work-orders/:token/imprimir', (req, res) => {
  const db = getDatabase();
  const token = String(req.params.token).trim();

  if (/^\d+$/.test(token)) {
    return res.status(403).send('Acesso bloqueado por segurança. A ordem de serviço exige o link oficial com token seguro.');
  }

  const os = (db.workOrders || []).find((o) => o.trackingToken === token);
  if (!os) {
    return res.status(404).send('Ordem de serviço não encontrada ou link expirado.');
  }

  const store = db.storeSettings || {};
  const customerCpf = os.customerCpf ? maskCpf(os.customerCpf) : 'NÃO INFORMADO';

  const itemsHtml = (os.items && os.items.length > 0)
    ? os.items.map(it => {
      const resolvedWarr = resolveItemWarranty(db, it, { allowUndefined: true });
      const itWarr = `<div style="font-size: 8.5px; color: #475569; margin-top: 2px;">Garantia: ${
        resolvedWarr === undefined
          ? 'Não informada'
          : resolvedWarr === 0
          ? 'Sem garantia'
          : `${resolvedWarr} ${resolvedWarr === 1 ? 'dia' : 'dias'}`
      }</div>`;
      return `
      <tr>
        <td style="padding: 4px 6px; border: 1px solid #cbd5e1; font-weight: bold; text-transform: uppercase; font-size: 9.5px; white-space: nowrap;">${it.type === 'peca' ? 'Peça' : 'Serviço'}</td>
        <td style="padding: 4px 6px; border: 1px solid #cbd5e1; font-weight: 500; word-break: break-word; white-space: normal; line-height: 1.35;">${it.description || 'Item / Serviço'}${itWarr}</td>
        <td style="padding: 4px 6px; border: 1px solid #cbd5e1; text-align: center; white-space: nowrap;">${it.quantity}</td>
        <td style="padding: 4px 6px; border: 1px solid #cbd5e1; text-align: right; white-space: nowrap;">R$ ${Number(it.unitPrice).toFixed(2)}</td>
        <td style="padding: 4px 6px; border: 1px solid #cbd5e1; text-align: right; font-weight: bold; white-space: nowrap;">R$ ${Number(it.total).toFixed(2)}</td>
      </tr>
    `;
    }).join('')
    : `<tr><td colspan="5" style="padding: 8px 6px; border: 1px solid #cbd5e1; text-align: center; color: #64748b; font-style: italic;">Orçamento em análise técnica de bancada.</td></tr>`;

  const statusLabelMap = {
    aberta: 'ABERTA / AGUARDANDO ANÁLISE',
    analise: 'EM ANÁLISE TÉCNICA',
    orcamento: 'ORÇAMENTO DISPONÍVEL',
    aprovada: 'APROVADA PELO CLIENTE',
    manutencao: 'EM MANUTENÇÃO NA BANCADA',
    aguardando_peca: 'AGUARDANDO PEÇAS',
    concluida: 'CONCLUÍDA / PRONTO PARA RETIRADA',
    entregue: 'ENTREGUE AO CLIENTE',
    sem_reparo: 'SEM REPARO',
    descarte: 'DESCARTE',
    cancelada: 'CANCELADA'
  };

  const statusColorMap = {
    aberta: '#3b82f6',
    analise: '#6366f1',
    orcamento: '#d97706',
    aprovada: '#059669',
    manutencao: '#ea580c',
    aguardando_peca: '#ca8a04',
    concluida: '#10b981',
    entregue: '#0f766e',
    sem_reparo: '#475569',
    descarte: '#334155',
    cancelada: '#ef4444'
  };

  const statusName = statusLabelMap[os.status] || (os.status || 'ABERTA').toUpperCase();
  const statusColor = statusColorMap[os.status] || '#1e3a8a';

  const entryDateFormatted = new Date(os.entryDate || os.createdAt || Date.now()).toLocaleDateString('pt-BR') + ' às ' + new Date(os.entryDate || os.createdAt || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const deliveredDateFormatted = os.deliveredDate ? (new Date(os.deliveredDate).toLocaleDateString('pt-BR') + ' às ' + new Date(os.deliveredDate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })) : null;

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Ordem_Servico_${os.number || '0'}_${(os.customerName || 'Cliente').replace(/\\s+/g, '_')}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    @page { size: A4 portrait; margin: 6mm 8mm; }
    body { font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0; padding: 12px; background: #fff; color: #0f172a; font-size: 11px; }
    .os-box { max-width: 200mm; margin: 0 auto; border: 1px solid #cbd5e1; padding: 16px; border-radius: 8px; box-sizing: border-box; }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 10px; }
    .title { font-size: 15px; font-weight: 900; color: #1e3a8a; text-transform: uppercase; margin: 0 0 2px 0; }
    .badge { display: inline-block; background: ${statusColor}; color: #fff; font-size: 9.5px; font-weight: bold; padding: 2.5px 8px; border-radius: 4px; text-transform: uppercase; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px; margin-bottom: 8px; font-size: 10px; }
    .section-title { font-weight: bold; text-transform: uppercase; font-size: 10px; color: #1e3a8a; margin-bottom: 4px; border-bottom: 1px solid #cbd5e1; padding-bottom: 2px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 10px; }
    th { background: #f1f5f9; padding: 5px 6px; border: 1px solid #cbd5e1; text-align: left; }
    .footer-total { background: #f1f5f9; font-weight: bold; }
    .box-info { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 8px; margin-bottom: 8px; font-size: 10px; }
    .warranty { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 8px; font-size: 8.5px; color: #475569; line-height: 1.35; margin-bottom: 12px; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; text-align: center; margin-top: 14px; padding-top: 4px; }
    .sign-line { border-top: 1px solid #64748b; padding-top: 4px; font-size: 10px; }
    .actions { text-align: center; margin-bottom: 14px; }
    .btn { background: #2563eb; color: #fff; border: none; padding: 8px 16px; font-weight: bold; border-radius: 6px; cursor: pointer; font-size: 12px; text-decoration: none; display: inline-block; }
    @media print {
      body { padding: 0; }
      .os-box { border: none; padding: 0; max-width: 100%; }
      .actions { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="actions">
    <button class="btn" onclick="window.print()">🖨️ Baixar em PDF / Imprimir Ordem de Serviço</button>
  </div>
  <div class="os-box">
    <div class="header">
      <div>
        <h1 class="title">${store.storeName || store.tradeName || 'Power Tech - Assistência Técnica & Vendas'}</h1>
        <div style="font-size: 9.5px; font-weight: 600; color: #334155;">CNPJ: ${store.cnpj || ''} ${store.ie ? '| IE: ' + store.ie : ''}</div>
        <div style="font-size: 9px; color: #475569;">${store.street || ''}, ${store.number || ''} - ${store.neighborhood || ''} - ${store.city || ''}/${store.state || ''}</div>
        <div style="font-size: 9px; color: #475569;">Tel/WhatsApp: ${store.phone || store.whatsapp || ''} ${store.pixKey ? '| PIX: ' + store.pixKey : ''}</div>
      </div>
      <div style="text-align: right;">
        <span class="badge">${statusName}</span>
        <div style="font-size: 16px; font-weight: 900; margin-top: 2px;">OS #${os.number}</div>
        <div style="font-size: 9px; color: #64748b;">Entrada: ${entryDateFormatted}</div>
        ${deliveredDateFormatted ? `<div style="font-size: 9px; color: #047857; font-weight: bold;">Entregue: ${deliveredDateFormatted}</div>` : ''}
      </div>
    </div>

    <div class="grid">
      <div>
        <div class="section-title">Dados do Cliente</div>
        <div><strong>Cliente:</strong> ${os.customerName || 'Não Informado'}</div>
        <div><strong>Telefone/WhatsApp:</strong> ${os.customerPhone || 'Não informado'}</div>
        <div><strong>CPF/CNPJ:</strong> ${customerCpf}</div>
        ${os.customerEmail ? `<div><strong>E-mail:</strong> ${os.customerEmail}</div>` : ''}
        ${os.customerAddress ? `<div><strong>Endereço:</strong> ${os.customerAddress}</div>` : ''}
      </div>
      <div>
        <div class="section-title">Dados do Equipamento</div>
        <div><strong>Tipo:</strong> <span style="text-transform: uppercase; font-weight: bold;">${os.equipmentType || 'Equipamento'}</span></div>
        <div><strong>Marca/Modelo:</strong> ${os.brand || ''} ${os.model || ''}</div>
        <div><strong>Nº de Série:</strong> ${os.serialNumber || 'N/A'}</div>
        ${os.configuration ? `<div><strong>Configuração:</strong> ${os.configuration}</div>` : ''}
        <div><strong>Acessórios:</strong> ${os.accessories || 'Nenhum'}</div>
      </div>
    </div>

    <div class="grid">
      <div>
        <div class="section-title">Defeito Reclamado pelo Cliente</div>
        <div style="font-style: italic; color: #334155; background: #fff; padding: 4px 6px; border: 1px solid #e2e8f0; border-radius: 4px; min-height: 32px;">
          "${os.reportedIssue || 'Sem observações adicionais.'}"
        </div>
      </div>
      <div>
        <div class="section-title">Checklist de Entrada & Estado</div>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 2px;">
          <div>Ligando: <strong>${os.checklist?.ligando ? 'SIM' : 'NÃO'}</strong></div>
          <div>Carregador/Fonte: <strong>${os.checklist?.carregadorFonte ? 'SIM' : 'NÃO'}</strong></div>
          <div>Cabo de Força: <strong>${os.checklist?.caboForca ? 'SIM' : 'NÃO'}</strong></div>
          <div>Testado na Entrada: <strong>${os.checklist?.testadoNaEntrada ? 'SIM' : 'NÃO'}</strong></div>
          <div style="grid-column: span 2;">Senha: <strong>${os.checklist?.senhaAparelho || 'Nenhuma'}</strong></div>
        </div>
        <div style="margin-top: 4px; font-size: 9px; color: #475569;">
          <strong>Avarias Visíveis:</strong> ${os.checklist?.avariasVisiveis || 'Nenhuma avaria notada na entrada'}
        </div>
      </div>
    </div>

    ${os.technicalReport ? `
    <div class="box-info">
      <div class="section-title">Diagnóstico & Laudo Técnico do Laboratório</div>
      <div style="white-space: pre-line; color: #1e293b; line-height: 1.35;">${os.technicalReport}</div>
    </div>` : ''}

    ${os.additionalInfo ? `
    <div class="box-info">
      <div class="section-title">Informações Adicionais</div>
      <div style="white-space: pre-line; color: #1e293b; line-height: 1.35;">${os.additionalInfo}</div>
    </div>` : ''}

    <table>
      <thead>
        <tr>
          <th style="width: 60px;">Tipo</th>
          <th>Descrição do Item / Serviço</th>
          <th style="width: 35px; text-align: center;">Qtd</th>
          <th style="width: 80px; text-align: right;">Vl. Unit.</th>
          <th style="width: 80px; text-align: right;">Total</th>
        </tr>
      </thead>
      <tbody>
        ${itemsHtml}
      </tbody>
      <tfoot>
        <tr class="footer-total">
          <td colspan="3" style="padding: 5px 6px; border: 1px solid #cbd5e1;">
            ${os.discount ? `DESCONTO: -R$ ${Number(os.discount).toFixed(2)} | ` : ''}
            STATUS: ${statusName}
            | GARANTIA: ${formatBackendWorkOrderWarrantySummary(os, db)}
            ${os.paymentMethod ? ` | PAGTO: ${os.paymentMethod.toUpperCase()}${os.paymentStatus === 'pago' ? ' (PAGO)' : ''}` : ''}
          </td>
          <td style="padding: 5px 6px; border: 1px solid #cbd5e1; text-align: right;">TOTAL:</td>
          <td style="padding: 5px 6px; border: 1px solid #cbd5e1; text-align: right; font-size: 12px; font-weight: 900;">R$ ${Number(os.total || 0).toFixed(2)}</td>
        </tr>
      </tfoot>
    </table>

    <div class="warranty">
      <strong>TERMO DE GARANTIA E CONDIÇÕES LEGAIS (CDC):</strong><br>
      ${formatBackendWorkOrderWarrantyTerms(os, store.warrantyTerms, db).replace(/\n/g, '<br>')}
    </div>

    <div class="signatures">
      <div>
        <div class="sign-line">
          <strong>${store.storeName || store.tradeName || 'Power Tech'}</strong><br>
          <span style="color: #64748b; font-size: 8.5px;">Técnico / Responsável</span>
        </div>
      </div>
      <div>
        <div class="sign-line">
          <strong>${os.customerName || 'Cliente'}</strong><br>
          <span style="color: #64748b; font-size: 8.5px;">Assinatura do Cliente</span>
        </div>
      </div>
    </div>
  </div>
  <script>
    if (new URLSearchParams(window.location.search).get('pdf') === '1' || new URLSearchParams(window.location.search).get('print') === '1') {
      window.addEventListener('load', function() {
        var waitFonts = (document.fonts && document.fonts.ready) ? document.fonts.ready.catch(function(){}) : Promise.resolve();
        var imgs = Array.from(document.images || []).map(function(img) {
          if (img.complete) return typeof img.decode === 'function' ? img.decode().catch(function(){}) : Promise.resolve();
          return new Promise(function(res) {
            img.addEventListener('load', res, { once: true });
            img.addEventListener('error', res, { once: true });
          });
        });
        Promise.all([waitFonts].concat(imgs)).then(function() {
          requestAnimationFrame(function() {
            requestAnimationFrame(function() {
              window.print();
            });
          });
        });
      });
    }
  </script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

// Download direto do arquivo PDF físico da Ordem de Serviço
app.get('/api/public/work-orders/:token/pdf', async (req, res) => {
  const db = getDatabase();
  const token = String(req.params.token).trim();

  if (/^\d+$/.test(token)) {
    return res.status(403).send('Acesso bloqueado por segurança.');
  }

  const os = (db.workOrders || []).find((o) => o.trackingToken === token);
  if (!os) {
    return res.status(404).send('Ordem de serviço não encontrada.');
  }

  try {
    const browser = getBrowserExecutable();
    if (!browser) {
      // No Vercel ou ambiente de nuvem sem Chrome/Edge instalado,
      // redireciona para a página de impressão/download sem estourar 500
      return res.redirect(302, `/api/public/work-orders/${encodeURIComponent(token)}/imprimir?pdf=1`);
    }

    const pdfPath = await generateWorkOrderPdf(token, PORT);
    const rawClient = (os.customerName || 'Cliente').trim();
    const cleanClient = rawClient.replace(/[\\/:*?"<>|]/g, '_');
    // Nome do arquivo: número da ordem de serviço e nome do cliente
    const fileName = `${os.number || '0'} - ${cleanClient}.pdf`;
    const safeAsciiFilename = `${os.number || '0'}_${cleanClient.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;

    // Salva cópia física no diretório de documentos configurado
    const store = db.storeSettings || {};
    const documentsDir = resolveDocumentsDirectory(store);
    try {
      if (!fs.existsSync(documentsDir)) {
        fs.mkdirSync(documentsDir, { recursive: true });
      }
      const targetPath = path.join(documentsDir, fileName);
      fs.copyFileSync(pdfPath, targetPath);
    } catch (saveErr) {
      console.warn('[PDF OS] Não foi possível salvar cópia no diretório de documentos:', saveErr.message);
    }

    const dispositionType = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${dispositionType}; filename="${safeAsciiFilename}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
    );
    fs.createReadStream(pdfPath).pipe(res);
  } catch (err) {
    console.error('Erro ao gerar binário do PDF da Ordem de Serviço:', err);
    res.redirect(302, `/api/public/work-orders/${encodeURIComponent(token)}/imprimir?pdf=1`);
  }
});

app.get('/api/public/sales/receipt/:token', (req, res) => {
  res.status(404).json({ error: 'Acompanhamento web desativado. Solicite a via em PDF diretamente pelo WhatsApp da loja.' });
});

function resolvePublicSaleReceiptLayout(rawLayout, storeSettings = {}) {
  const normalized = String(rawLayout || '').trim().toLowerCase();
  if (normalized === 'inteira' || normalized === 'folha_inteira' || normalized === 'full_a4') {
    return 'inteira';
  }
  if (normalized === 'duas_vias' || normalized === 'ambas' || normalized === '2') {
    return 'duas_vias';
  }
  if (normalized === 'meia' || normalized === 'meia_folha' || normalized === '1') {
    return 'meia';
  }
  if (Number(storeSettings?.defaultSaleCopies) === 2) {
    return 'duas_vias';
  }
  if (storeSettings?.defaultSaleA4Layout === 'folha_inteira') {
    return 'inteira';
  }
  return 'meia';
}

app.get('/api/public/sales/receipt/:token/imprimir', (req, res) => {
  const db = getDatabase();
  const token = String(req.params.token).trim();

  if (/^\d+$/.test(token)) {
    return res.status(403).send('Acesso bloqueado por segurança. O comprovante de venda exige o link oficial com token seguro.');
  }

  const sale = (db.sales || []).find((s) => s.receiptToken === token);
  if (!sale) {
    return res.status(404).send('Comprovante de venda não encontrado ou link expirado.');
  }

  const store = db.storeSettings || {};
  const layoutMode = resolvePublicSaleReceiptLayout(req.query.layout, store);
  const isFullA4 = layoutMode === 'inteira';
  const customerCpf = sale.customerCpfMasked || maskCpf(sale.customerCpf) || 'NÃO INFORMADO';
  const saleWarrantyDays = sale.warrantyDays !== undefined && sale.warrantyDays !== null
    ? Math.max(0, Number(sale.warrantyDays))
    : computeWarrantyFromItems(db, sale.items || [], 90);

  const itemsHtml = (sale.items || []).map(it => {
    const itWarr = it.warrantyDays !== undefined && it.warrantyDays !== null
      ? `<div style="font-size: ${isFullA4 ? '9.5px' : '8.5px'}; color: #475569; margin-top: 2px;">Garantia: ${Number(it.warrantyDays) === 0 ? 'Sem garantia' : `${Number(it.warrantyDays)} dias`}</div>`
      : '';
    const cellPad = isFullA4 ? '8px 10px' : '4px 6px';
    return `
    <tr>
      <td style="padding: ${cellPad}; border: 1px solid #cbd5e1; font-family: monospace; white-space: nowrap;">${it.code || it.id || '-'}</td>
      <td style="padding: ${cellPad}; border: 1px solid #cbd5e1; font-weight: 500; word-break: break-word; white-space: normal; line-height: 1.35;">${it.productName || it.description || 'Produto'}${itWarr}</td>
      <td style="padding: ${cellPad}; border: 1px solid #cbd5e1; text-align: center; white-space: nowrap;">${it.quantity}</td>
      <td style="padding: ${cellPad}; border: 1px solid #cbd5e1; text-align: right; white-space: nowrap;">R$ ${Number(it.unitPrice).toFixed(2)}</td>
      <td style="padding: ${cellPad}; border: 1px solid #cbd5e1; text-align: right; font-weight: bold; white-space: nowrap;">R$ ${Number(it.total).toFixed(2)}</td>
    </tr>
  `;
  }).join('');

  const storeAddress = [
    store.street,
    store.number,
    store.neighborhood,
    store.city ? `${store.city}/${store.state || ''}` : ''
  ].filter(Boolean).join(' - ');

  const renderPublicReceiptBox = (viaLabel) => {
    const boxClass = isFullA4 ? 'receipt-box receipt-box--full' : 'receipt-box';
    const padTotal = isFullA4 ? '8px 10px' : '5px 6px';
    return `
  <div class="${boxClass}" data-sale-layout="${layoutMode}">
    <div>
      <div class="header">
        <div>
          <h1 class="title">${store.storeName || store.tradeName || 'Power Tech - Assistência Técnica & Vendas'}</h1>
          <div style="font-size: ${isFullA4 ? '11px' : '9.5px'}; font-weight: 600; color: #334155;">CNPJ: ${store.cnpj || ''} ${store.ie ? '| IE: ' + store.ie : ''}</div>
          ${storeAddress ? `<div style="font-size: ${isFullA4 ? '10.5px' : '9px'}; color: #475569;">${storeAddress}</div>` : ''}
          <div style="font-size: ${isFullA4 ? '10.5px' : '9px'}; color: #475569;">Tel: ${store.phone || ''} ${store.pixKey ? '| PIX: ' + store.pixKey : ''}</div>
        </div>
        <div style="text-align: right;">
          <span class="badge">${viaLabel}</span>
          <div style="font-size: ${isFullA4 ? '19px' : '16px'}; font-weight: 900; margin-top: 2px;">RECIBO #${sale.number}</div>
          <div style="font-size: ${isFullA4 ? '10.5px' : '9px'}; color: #64748b;">${new Date(sale.createdAt).toLocaleString('pt-BR')}</div>
        </div>
      </div>

      <div class="grid">
        <div>
          <div><strong>CLIENTE:</strong> ${sale.customerName || 'CONSUMIDOR FINAL'}</div>
          <div><strong>CPF/CNPJ:</strong> ${customerCpf}</div>
          <div><strong>EMISSÃO:</strong> ${new Date(sale.createdAt).toLocaleString('pt-BR')}</div>
        </div>
        <div style="text-align: right;">
          <div><strong>FORMA DE PAGAMENTO:</strong> <span style="color: #065f46; font-weight: bold; text-transform: uppercase;">${sale.paymentMethod}</span></div>
          <div style="font-size: ${isFullA4 ? '10.5px' : '9px'}; color: #64748b;">${sale.installments && sale.installments > 1 ? 'PARCELADO EM ' + sale.installments + 'X NO CARTÃO' : 'PAGAMENTO À VISTA'}${sale.changeAmount ? ' (TROCO: R$ ' + Number(sale.changeAmount).toFixed(2) + ')' : ''}</div>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th style="width: ${isFullA4 ? '65px' : '50px'};">Cód</th>
            <th>Produto / Peça / Serviço</th>
            <th style="width: ${isFullA4 ? '45px' : '35px'}; text-align: center;">Qtd</th>
            <th style="width: ${isFullA4 ? '90px' : '80px'}; text-align: right;">Vl. Unit.</th>
            <th style="width: ${isFullA4 ? '95px' : '80px'}; text-align: right;">Total</th>
          </tr>
        </thead>
        <tbody>
          ${itemsHtml}
        </tbody>
        <tfoot>
          <tr class="footer-total">
            <td colspan="3" style="padding: ${padTotal}; border: 1px solid #cbd5e1;">SUBTOTAL: R$ ${Number(sale.subtotal || sale.total).toFixed(2)}${sale.discount ? ' | DESCONTO: -R$ ' + Number(sale.discount).toFixed(2) : ''}</td>
            <td style="padding: ${padTotal}; border: 1px solid #cbd5e1; text-align: right;">TOTAL PAGO:</td>
            <td style="padding: ${padTotal}; border: 1px solid #cbd5e1; text-align: right; font-size: ${isFullA4 ? '14px' : '12px'}; font-weight: 900;">R$ ${Number(sale.total).toFixed(2)}</td>
          </tr>
        </tfoot>
      </table>
    </div>

    <div>
      ${sale.notes ? `<div style="background: #fef3c7; border: 1px solid #fde68a; border-radius: 4px; padding: ${isFullA4 ? '8px 10px' : '4px 6px'}; font-size: ${isFullA4 ? '10.5px' : '9px'}; margin-bottom: ${isFullA4 ? '10px' : '6px'};"><strong>OBSERVAÇÕES:</strong> ${sale.notes}</div>` : ''}

      <div class="warranty">
        <strong>TERMO DE GARANTIA:</strong> ${formatBackendWarrantyTerms(saleWarrantyDays, store.warrantyTerms, 'sale')}
      </div>
      ${isFullA4 ? `
      <div class="signatures">
        <div class="sig-col">
          <div class="sig-line"><strong>${store.storeName || store.tradeName || 'Estabelecimento'}</strong><br><span>Estabelecimento / Vendedor</span></div>
        </div>
        <div class="sig-col">
          <div class="sig-line"><strong>${sale.customerName || 'CONSUMIDOR FINAL'}</strong><br><span>Assinatura do Cliente</span></div>
        </div>
      </div>` : ''}
      ${store.documentFooterNote ? `<div style="text-align: center; font-size: ${isFullA4 ? '10px' : '8.5px'}; color: #64748b; margin-top: ${isFullA4 ? '12px' : '6px'};">${store.documentFooterNote}</div>` : ''}
    </div>
  </div>`;
  };

  const renderedReceiptsHtml = layoutMode === 'duas_vias'
    ? `${renderPublicReceiptBox('1ª VIA - CLIENTE')}
       <div class="cut-divider"><span>✂ CORTAR AQUI &bull; 2ª VIA DA LOJA</span></div>
       ${renderPublicReceiptBox('2ª VIA - LOJA / CONTROLE')}`
    : renderPublicReceiptBox('RECIBO DE VENDA');

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Recibo_Venda_${sale.number || '0'}_${(sale.customerName || 'Cliente').replace(/\\s+/g, '_')}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    @page { size: A4 portrait; margin: 6mm 8mm; }
    body { font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0; padding: 12px; background: #fff; color: #0f172a; font-size: ${isFullA4 ? '12px' : '11px'}; }
    .receipt-box { max-width: 200mm; margin: 0 auto; border: 1px solid #e2e8f0; padding: ${isFullA4 ? '22px' : '14px'}; border-radius: 8px; box-sizing: border-box; }
    .receipt-box--full { min-height: 274mm; display: flex; flex-direction: column; justify-content: space-between; }
    .header { display: flex; justify-content: space-between; border-bottom: 1px solid #cbd5e1; padding-bottom: ${isFullA4 ? '12px' : '8px'}; margin-bottom: ${isFullA4 ? '14px' : '10px'}; }
    .title { font-size: ${isFullA4 ? '18px' : '14px'}; font-weight: 900; color: #1e3a8a; text-transform: uppercase; margin: 0 0 2px 0; }
    .badge { display: inline-block; background: #047857; color: #fff; font-size: ${isFullA4 ? '11px' : '10px'}; font-weight: bold; padding: ${isFullA4 ? '3px 10px' : '2px 8px'}; border-radius: 4px; text-transform: uppercase; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: ${isFullA4 ? '14px' : '8px'}; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: ${isFullA4 ? '12px' : '8px'}; margin-bottom: ${isFullA4 ? '14px' : '10px'}; font-size: ${isFullA4 ? '11.5px' : '10px'}; }
    table { width: 100%; border-collapse: collapse; margin-bottom: ${isFullA4 ? '14px' : '10px'}; font-size: ${isFullA4 ? '11.5px' : '10px'}; }
    th { background: #f1f5f9; padding: ${isFullA4 ? '8px 10px' : '5px 6px'}; border: 1px solid #cbd5e1; text-align: left; }
    .footer-total { background: #f1f5f9; font-weight: bold; }
    .warranty { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: ${isFullA4 ? '10px 12px' : '6px 8px'}; font-size: ${isFullA4 ? '10.5px' : '9px'}; color: #475569; line-height: 1.45; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; margin-top: 28px; text-align: center; font-size: 11px; }
    .sig-line { border-top: 1px solid #94a3b8; padding-top: 4px; color: #334155; }
    .sig-line span { font-size: 9.5px; color: #64748b; }
    .cut-divider { max-width: 200mm; margin: 10px auto; border-top: 2px dashed #94a3b8; text-align: center; position: relative; height: 10px; }
    .cut-divider span { background: #fff; padding: 0 10px; font-size: 9px; font-weight: 800; color: #475569; position: relative; top: -8px; letter-spacing: 0.08em; }
    .actions { max-width: 200mm; margin: 0 auto 16px auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; }
    .btn { background: #2563eb; color: #fff; border: none; padding: 8px 16px; font-weight: bold; border-radius: 6px; cursor: pointer; font-size: 12px; text-decoration: none; display: inline-block; }
    .btn-mode { background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; padding: 6px 12px; font-weight: 600; border-radius: 6px; font-size: 11.5px; text-decoration: none; }
    .btn-mode.active { background: #047857; color: #fff; border-color: #047857; }
    @media print {
      body { padding: 0; }
      .receipt-box { border: none; padding: ${isFullA4 ? '4mm 2mm' : '0'}; max-width: 100%; }
      .receipt-box--full { min-height: 274mm; }
      .actions { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="actions">
    <a class="btn-mode ${layoutMode === 'inteira' ? 'active' : ''}" href="?layout=inteira">Folha Inteira A4</a>
    <a class="btn-mode ${layoutMode === 'meia' ? 'active' : ''}" href="?layout=meia">1 Via (Meia Folha)</a>
    <a class="btn-mode ${layoutMode === 'duas_vias' ? 'active' : ''}" href="?layout=duas_vias">2 Vias</a>
    <button class="btn" onclick="window.print()">🖨️ Baixar em PDF / Imprimir Recibo</button>
  </div>
  ${renderedReceiptsHtml}
  <script>
    if (new URLSearchParams(window.location.search).get('pdf') === '1' || new URLSearchParams(window.location.search).get('print') === '1') {
      window.addEventListener('load', function() {
        var waitFonts = (document.fonts && document.fonts.ready) ? document.fonts.ready.catch(function(){}) : Promise.resolve();
        var imgs = Array.from(document.images || []).map(function(img) {
          if (img.complete) return typeof img.decode === 'function' ? img.decode().catch(function(){}) : Promise.resolve();
          return new Promise(function(res) {
            img.addEventListener('load', res, { once: true });
            img.addEventListener('error', res, { once: true });
          });
        });
        Promise.all([waitFonts].concat(imgs)).then(function() {
          requestAnimationFrame(function() {
            requestAnimationFrame(function() {
              window.print();
            });
          });
        });
      });
    }
  </script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

// Download direto do arquivo PDF físico do recibo de venda
app.get('/api/public/sales/receipt/:token/pdf', async (req, res) => {
  const db = getDatabase();
  const token = String(req.params.token).trim();

  if (/^\d+$/.test(token)) {
    return res.status(403).send('Acesso bloqueado por segurança.');
  }

  const sale = (db.sales || []).find((s) => s.receiptToken === token);
  if (!sale) {
    return res.status(404).send('Comprovante de venda não encontrado.');
  }

  const store = db.storeSettings || {};
  const layoutMode = resolvePublicSaleReceiptLayout(req.query.layout, store);

  try {
    const browser = getBrowserExecutable();
    if (!browser) {
      // No Vercel ou ambiente de nuvem sem Chrome/Edge instalado,
      // redireciona para a página de impressão/download sem estourar 500
      return res.redirect(
        302,
        `/api/public/sales/receipt/${encodeURIComponent(token)}/imprimir?pdf=1&layout=${encodeURIComponent(layoutMode)}`
      );
    }

    const pdfPath = await generateReceiptPdf(token, PORT, layoutMode);
    const rawClient = (sale.customerName || 'Cliente').trim();
    const cleanClient = rawClient.replace(/[\\/:*?"<>|]/g, '_');
    const layoutSuffix =
      layoutMode === 'inteira' ? '_Folha_A4' : layoutMode === 'duas_vias' ? '_2Vias' : '';
    const fileName = `Recibo ${sale.number || '0'} - ${cleanClient}${layoutSuffix}.pdf`;
    const safeAsciiFilename = `Recibo_${sale.number || '0'}_${cleanClient.replace(/[^a-zA-Z0-9_-]/g, '_')}${layoutSuffix}.pdf`;

    // Salva cópia física no diretório de documentos configurado
    const documentsDir = resolveDocumentsDirectory(store);
    try {
      if (!fs.existsSync(documentsDir)) {
        fs.mkdirSync(documentsDir, { recursive: true });
      }
      const targetPath = path.join(documentsDir, fileName);
      fs.copyFileSync(pdfPath, targetPath);
    } catch (saveErr) {
      console.warn('[PDF Venda] Não foi possível salvar cópia no diretório de documentos:', saveErr.message);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeAsciiFilename}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
    );
    fs.createReadStream(pdfPath).pipe(res);
  } catch (err) {
    console.error('Erro ao gerar binário do PDF do recibo:', err);
    res.redirect(
      302,
      `/api/public/sales/receipt/${encodeURIComponent(token)}/imprimir?pdf=1&layout=${encodeURIComponent(layoutMode)}`
    );
  }
});

function resolveEffectiveUser(req) {
  const currentDb = getDatabase();
  const users = Array.isArray(currentDb?.users) ? currentDb.users : [];
  const freshUser = req?.user?.id ? users.find((u) => u && u.id === req.user.id) : null;
  return freshUser || req?.user || null;
}

function canReadSalesForUser(user) {
  if (!user) return false;
  if (user.role === 'admin' || !user.permissions) return true;
  return (
    user.permissions.pos !== false ||
    user.permissions.reports !== false ||
    user.permissions.workOrders !== false ||
    user.permissions.customers !== false
  );
}

function canReadQuotesForUser(user) {
  if (!user) return false;
  if (user.role === 'admin' || !user.permissions) return true;
  return (
    user.permissions.quotes !== false ||
    user.permissions.customers !== false ||
    user.permissions.workOrders !== false ||
    user.permissions.reports !== false
  );
}

function canViewFinancialCostsForUser(user) {
  if (!user) return false;
  if (user.role === 'admin' || !user.permissions) return true;
  return user.permissions.reports !== false;
}

const FINANCIAL_ITEM_PROTECTED_FIELDS = ['costPrice', 'totalCost', 'profit', 'margin'];
const FINANCIAL_RECORD_PROTECTED_FIELDS = [
  'costPrice',
  'totalCost',
  'partsCost',
  'servicesCost',
  'profit',
  'margin',
];
const STOCK_MOVEMENT_PROTECTED_FIELDS = ['unitCost', 'costPrice', 'totalCost'];
const SELLER_PROTECTED_FIELDS = ['commissionRate'];

function omitFields(record, fieldNames) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
  let hasProtectedField = false;
  for (const field of fieldNames) {
    if (Object.prototype.hasOwnProperty.call(record, field)) {
      hasProtectedField = true;
      break;
    }
  }
  if (!hasProtectedField) return record;
  const sanitized = { ...record };
  for (const field of fieldNames) {
    delete sanitized[field];
  }
  return sanitized;
}

function omitCostPriceField(record) {
  return omitFields(record, FINANCIAL_ITEM_PROTECTED_FIELDS);
}

function sanitizeProductFinancialForUser(product, user) {
  if (!product || typeof product !== 'object') return product;
  if (canViewFinancialCostsForUser(user)) return product;
  return omitFields(product, FINANCIAL_ITEM_PROTECTED_FIELDS);
}

function sanitizeServiceFinancialForUser(service, user) {
  if (!service || typeof service !== 'object') return service;
  if (canViewFinancialCostsForUser(user)) return service;
  return omitFields(service, FINANCIAL_ITEM_PROTECTED_FIELDS);
}

function sanitizeSaleFinancialForUser(sale, user) {
  if (!sale || typeof sale !== 'object') return sale;
  if (canViewFinancialCostsForUser(user)) return sale;
  const base = omitFields(sale, FINANCIAL_RECORD_PROTECTED_FIELDS);
  if (!Array.isArray(sale.items)) return base;
  return {
    ...base,
    items: sale.items.map((item) => omitFields(item, FINANCIAL_ITEM_PROTECTED_FIELDS)),
  };
}

function sanitizeWorkOrderFinancialForUser(workOrder, user) {
  if (!workOrder || typeof workOrder !== 'object') return workOrder;
  if (canViewFinancialCostsForUser(user)) return workOrder;
  const base = omitFields(workOrder, FINANCIAL_RECORD_PROTECTED_FIELDS);
  if (!Array.isArray(workOrder.items)) return base;
  return {
    ...base,
    items: workOrder.items.map((item) => omitFields(item, FINANCIAL_ITEM_PROTECTED_FIELDS)),
  };
}

function sanitizeQuoteFinancialForUser(quote, user) {
  if (!quote || typeof quote !== 'object') return quote;
  if (canViewFinancialCostsForUser(user)) return quote;
  const base = omitFields(quote, FINANCIAL_RECORD_PROTECTED_FIELDS);
  if (!Array.isArray(quote.items)) return base;
  return {
    ...base,
    items: quote.items.map((item) => omitFields(item, FINANCIAL_ITEM_PROTECTED_FIELDS)),
  };
}

function sanitizeStockMovementFinancialForUser(movement, user) {
  if (!movement || typeof movement !== 'object') return movement;
  if (canViewFinancialCostsForUser(user)) return movement;
  return omitFields(movement, STOCK_MOVEMENT_PROTECTED_FIELDS);
}

function sanitizeSellerFinancialForUser(seller, user) {
  if (!seller || typeof seller !== 'object') return seller;
  if (canViewFinancialCostsForUser(user)) return seller;
  return omitFields(seller, SELLER_PROTECTED_FIELDS);
}

function createScopedItemCostResolver(user, existingItems = []) {
  const existingById = new Map(
    (Array.isArray(existingItems) ? existingItems : [])
      .filter((it) => it && it.id)
      .map((it) => [it.id, it])
  );
  const findExistingCost = (item) => {
    const prev = item?.id ? existingById.get(item.id) : null;
    if (
      prev &&
      prev.costPrice !== undefined &&
      prev.costPrice !== null &&
      (prev.productId || '') === (item.productId || '') &&
      (prev.serviceId || '') === (item.serviceId || '') &&
      Boolean(prev.isCustom) === Boolean(item.isCustom)
    ) {
      return Number(prev.costPrice) || 0;
    }
    return null;
  };

  if (canViewFinancialCostsForUser(user)) {
    return (db, item) => {
      if (!item || typeof item !== 'object') return 0;
      const hasExplicitCost =
        item.costPrice !== undefined && item.costPrice !== null && item.costPrice !== '';
      if (!hasExplicitCost) {
        const preserved = findExistingCost(item);
        if (preserved !== null) return preserved;
      }
      return resolveItemCost(db, item);
    };
  }

  return (db, item) => {
    if (!item || typeof item !== 'object') return 0;
    const preserved = findExistingCost(item);
    if (preserved !== null) return preserved;
    return resolveItemCost(db, omitFields(item, FINANCIAL_ITEM_PROTECTED_FIELDS));
  };
}

function requireSalesReadPermission(req, res, next) {
  const effectiveUser = resolveEffectiveUser(req);
  if (!canReadSalesForUser(effectiveUser)) {
    return res.status(403).json({
      error: 'Você não possui permissão para consultar vendas.',
      code: 'FORBIDDEN_SALES_PERMISSION'
    });
  }
  next();
}

// ==========================================
// DASHBOARD (ADMINISTRATIVO)
// ==========================================
app.get('/api/dashboard', requireAuth, (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  const todayStr = normalizeIsoDateOnly(req.query.asOfDate) || getBrasiliaIsoDate();
  const currentMonthStr = todayStr.substring(0, 7);

  // Vendas de hoje (calendário de Brasília)
  const todaySales = (db.sales || []).filter(s => {
    if (s.status === 'cancelada' || !s.createdAt) return false;
    return resolveBrasiliaDateOnly(s.createdAt) === todayStr;
  });
  const todaySalesTotal = todaySales.reduce((acc, s) => acc + (s.total || 0), 0);

  // Faturamento do mês (vendas + OSs entregues no calendário de Brasília)
  const monthSales = (db.sales || []).filter(s => {
    if (s.status === 'cancelada' || !s.createdAt) return false;
    const saleDateIso = resolveBrasiliaDateOnly(s.createdAt);
    return Boolean(saleDateIso && saleDateIso.startsWith(currentMonthStr));
  });
  const monthSalesTotal = monthSales.reduce((acc, s) => acc + (s.total || 0), 0);

  const monthCompletedOS = (db.workOrders || []).filter(os => {
    if (os.status !== 'entregue' || !os.deliveredDate) return false;
    const deliveredIso = resolveBrasiliaDateOnly(os.deliveredDate);
    return Boolean(deliveredIso && deliveredIso.startsWith(currentMonthStr));
  });
  const monthOSTotal = monthCompletedOS.reduce((acc, os) => acc + (os.total || 0), 0);

  // Contadores de OS
  const workOrders = db.workOrders || [];
  const openOS = workOrders.filter(os => ['aberta', 'analise', 'orcamento', 'aprovada', 'manutencao', 'aguardando_peca'].includes(os.status));
  const readyOS = workOrders.filter(os => os.status === 'concluida');
  const deliveredMonthOS = workOrders.filter(os => {
    if (os.status !== 'entregue' || !os.deliveredDate) return false;
    const deliveredIso = resolveBrasiliaDateOnly(os.deliveredDate);
    return Boolean(deliveredIso && deliveredIso.startsWith(currentMonthStr));
  });

  // Alerta de estoque baixo (ativos ou legados sem isActive, apenas itens físicos)
  const lowStockProducts = getLowStockProducts(db.products);

  const INACTIVE_STATUSES = new Set(['entregue', 'sem_reparo', 'cancelada', 'descarte']);
  const sortedWorkOrders = [...workOrders].sort((a, b) => {
    const aInactive = INACTIVE_STATUSES.has(a.status);
    const bInactive = INACTIVE_STATUSES.has(b.status);
    if (!aInactive && bInactive) return -1;
    if (aInactive && !bInactive) return 1;
    const dateA = new Date(a.entryDate || a.createdAt || 0).getTime();
    const dateB = new Date(b.entryDate || b.createdAt || 0).getTime();
    if (dateB !== dateA) return dateB - dateA;
    return (Number(b.number) || 0) - (Number(a.number) || 0);
  });

  // Indicadores aditivos de Contratos & Contas a Receber (separados do faturamento legado Vendas + OS)
  const localTodayIso = todayStr;
  const contractsSnapshot = computeDashboardContractsSnapshot(db.receivables || [], localTodayIso);
  const contractsAccess = resolveDashboardContractAccess(effectiveUser);
  const canViewRevenueIndicators = canViewFinancialCostsForUser(effectiveUser);

  res.json({
    metrics: {
      todaySalesCount: todaySales.length,
      todaySalesTotal: canViewRevenueIndicators ? todaySalesTotal : null,
      monthRevenueTotal: canViewRevenueIndicators ? monthSalesTotal + monthOSTotal : null,
      openOSCount: openOS.length,
      readyOSCount: readyOS.length,
      deliveredMonthOSCount: deliveredMonthOS.length,
      lowStockCount: lowStockProducts.length,
      contractsRealizedTodayTotal: contractsAccess.canViewRealized
        ? contractsSnapshot.contractsRealizedTodayTotal
        : null,
      contractsRealizedTodayCount: contractsAccess.canViewRealized
        ? contractsSnapshot.contractsRealizedTodayCount
        : null,
      contractsRealizedMonthTotal: contractsAccess.canViewRealized
        ? contractsSnapshot.contractsRealizedMonthTotal
        : null,
      contractsRealizedMonthReceiptsTotal: contractsAccess.canViewRealized
        ? contractsSnapshot.contractsRealizedMonthReceiptsTotal
        : null,
      contractsRealizedMonthReversalsTotal: contractsAccess.canViewRealized
        ? contractsSnapshot.contractsRealizedMonthReversalsTotal
        : null,
      contractsRealizedMonthEventsCount: contractsAccess.canViewRealized
        ? contractsSnapshot.contractsRealizedMonthEventsCount
        : null,
      contractsOpenTotal: contractsAccess.canViewReceivablesStatus
        ? contractsSnapshot.contractsOpenTotal
        : null,
      contractsOpenCount: contractsAccess.canViewReceivablesStatus
        ? contractsSnapshot.contractsOpenCount
        : null,
      contractsOverdueTotal: contractsAccess.canViewReceivablesStatus
        ? contractsSnapshot.contractsOverdueTotal
        : null,
      contractsOverdueCount: contractsAccess.canViewReceivablesStatus
        ? contractsSnapshot.contractsOverdueCount
        : null,
      contractsAccess
    },
    recentWorkOrders: sortedWorkOrders
      .slice(0, 5)
      .map((wo) => sanitizeWorkOrderFinancialForUser(wo, effectiveUser)),
    recentSales: canReadSalesForUser(effectiveUser)
      ? (db.sales || []).slice(0, 5).map((s) => sanitizeSaleFinancialForUser(s, effectiveUser))
      : [],
    lowStockProducts: lowStockProducts
      .slice(0, 6)
      .map((p) => sanitizeProductFinancialForUser(p, effectiveUser)),
    backupStatus: db.backupSettings
  });
});

// ==========================================
// ORDENS DE SERVIÇO (OS)
// ==========================================
app.get('/api/work-orders', requireAuth, (req, res) => {
  const db = getDatabase();
  const { status, search } = req.query;
  let list = db.workOrders || [];

  if (status && status !== 'todas') {
    list = list.filter(os => os.status === status);
  }

  if (search) {
    const q = search.toLowerCase();
    list = list.filter(os => 
      String(os.number).includes(q) ||
      (os.customerName && os.customerName.toLowerCase().includes(q)) ||
      (os.model && os.model.toLowerCase().includes(q)) ||
      (os.serialNumber && os.serialNumber.toLowerCase().includes(q)) ||
      (os.additionalInfo && os.additionalInfo.toLowerCase().includes(q))
    );
  }

  const INACTIVE_OS = new Set(['entregue', 'sem_reparo', 'cancelada', 'descarte']);
  const sortedList = [...list].sort((a, b) => {
    const aInactive = INACTIVE_OS.has(a.status);
    const bInactive = INACTIVE_OS.has(b.status);
    if (!aInactive && bInactive) return -1;
    if (aInactive && !bInactive) return 1;
    const dateA = new Date(a.entryDate || a.createdAt || 0).getTime();
    const dateB = new Date(b.entryDate || b.createdAt || 0).getTime();
    if (dateB !== dateA) return dateB - dateA;
    return (Number(b.number) || 0) - (Number(a.number) || 0);
  });

  const effectiveUser = resolveEffectiveUser(req);
  res.json(sortedList.map((wo) => sanitizeWorkOrderFinancialForUser(wo, effectiveUser)));
});

function requireWorkOrdersPermission(req, res, next) {
  const currentDb = getDatabase();
  const users = Array.isArray(currentDb?.users) ? currentDb.users : [];
  const freshUser = req.user?.id ? users.find((u) => u && u.id === req.user.id) : null;
  const effectiveUser = freshUser || req.user;
  if (
    effectiveUser &&
    effectiveUser.role !== 'admin' &&
    effectiveUser.permissions &&
    effectiveUser.permissions.workOrders === false
  ) {
    return res.status(403).json({
      error: 'Você não possui permissão para criar ou alterar Ordens de Serviço.',
      code: 'FORBIDDEN_WORK_ORDERS_PERMISSION'
    });
  }
  next();
}

function requireQuoteConvertPermission(req, res, next) {
  const currentDb = getDatabase();
  const users = Array.isArray(currentDb?.users) ? currentDb.users : [];
  const freshUser = req.user?.id ? users.find((u) => u && u.id === req.user.id) : null;
  const effectiveUser = freshUser || req.user;
  if (effectiveUser && effectiveUser.role !== 'admin' && effectiveUser.permissions) {
    if (effectiveUser.permissions.quotes === false) {
      return res.status(403).json({
        error: 'Você não possui permissão para converter Orçamentos em OS.',
        code: 'FORBIDDEN_QUOTES_PERMISSION'
      });
    }
    if (effectiveUser.permissions.workOrders === false) {
      return res.status(403).json({
        error: 'Você não possui permissão para criar Ordens de Serviço a partir de Orçamentos.',
        code: 'FORBIDDEN_WORK_ORDERS_PERMISSION'
      });
    }
  }
  next();
}

app.post('/api/work-orders', requireAuth, requireWorkOrdersPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);

    let result;
    try {
      result = createWorkOrderTransactional(db, req.body || {}, {
        findOrCreateCustomer,
        generateSecureToken,
        resolveItemCost: createScopedItemCostResolver(effectiveUser),
        resolveItemWarranty,
        computeWarrantyFromItems,
        resolveSellerInfo,
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao criar Ordem de Serviço. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.status(result.idempotentReplay ? 200 : 201).json(
      sanitizeWorkOrderFinancialForUser(result.workOrder, effectiveUser)
    );
  });
});

app.put('/api/work-orders/:id', requireAuth, requireWorkOrdersPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);
    const existingOs = (Array.isArray(db?.workOrders) ? db.workOrders : []).find(
      (o) => o && o.id === req.params.id
    );

    let result;
    try {
      result = updateWorkOrderTransactional(db, req.params.id, req.body || {}, {
        findOrCreateCustomer,
        resolveItemCost: createScopedItemCostResolver(effectiveUser, existingOs?.items || []),
        resolveItemWarranty,
        resolveSellerInfo,
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao atualizar Ordem de Serviço. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.json(sanitizeWorkOrderFinancialForUser(result.workOrder, effectiveUser));
  });
});

// Busca uma única OS por ID ou número (administrativo)
app.get('/api/work-orders/:id', requireAuth, (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  const idOrNum = String(req.params.id).trim().toLowerCase();
  const os = (db.workOrders || []).find(o => 
    String(o.id).toLowerCase() === idOrNum || String(o.number) === idOrNum
  );
  if (!os) return res.status(404).json({ error: 'Ordem de Serviço não encontrada' });
  res.json(sanitizeWorkOrderFinancialForUser(os, effectiveUser));
});

// Acompanhamento público seguro de Ordem de Serviço pelo cliente
// EXIGE trackingToken seguro para acesso público. Bloqueia adivinhação por número sequencial.
app.get('/api/work-orders/track/:id', (req, res) => {
  const db = getDatabase();
  const tokenOrNum = String(req.params.id).trim();

  // 1. Tenta encontrar pelo trackingToken criptográfico seguro
  const osByToken = (db.workOrders || []).find(o => o.trackingToken === tokenOrNum);
  if (osByToken) {
    if (osByToken.status === 'cancelada') {
      return res.status(404).json({
        error: 'Essa ordem de serviço não existe mais.',
        inactive: true
      });
    }

    const store = db.storeSettings || {};
    const publicStore = {
      storeName: store.storeName || 'Power Tech - Assistência Técnica',
      tradeName: store.tradeName || 'Power Tech',
      cnpj: store.cnpj || '',
      phone: store.phone || '',
      whatsapp: store.whatsapp || '',
      street: store.street || '',
      number: store.number || '',
      neighborhood: store.neighborhood || '',
      city: store.city || '',
      state: store.state || '',
      cep: store.cep || '',
      pixKey: store.pixKey || '',
      warrantyTerms: store.warrantyTerms || ''
    };

    return res.json({
      workOrder: sanitizePublicWorkOrder(osByToken, publicStore),
      store: publicStore
    });
  }

  // 2. Se a busca for por número sequencial ou id interno, somente permite se o operador estiver autenticado
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      verifyToken(authHeader.split(' ')[1]);
      const osByNum = (db.workOrders || []).find(o => 
        String(o.id).toLowerCase() === tokenOrNum.toLowerCase() || String(o.number) === tokenOrNum
      );
      if (osByNum) {
        const store = db.storeSettings || {};
        return res.json({
          workOrder: sanitizePublicWorkOrder(osByNum, store),
          store
        });
      }
    } catch (e) {}
  }

  // 3. Bloqueia enumeração sequencial pública por segurança (Proteção contra IDOR)
  return res.status(403).json({
    error: 'Acesso bloqueado por segurança. O acompanhamento público de Ordens de Serviço exige o link oficial com token criptográfico.',
    code: 'TOKEN_REQUIRED'
  });
});

// Adiciona itens (serviços ou peças, cadastrados ou avulsos) diretamente à OS
app.post('/api/work-orders/:id/items', requireAuth, requireWorkOrdersPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);
    const existingOs = (Array.isArray(db?.workOrders) ? db.workOrders : []).find(
      (o) => o && o.id === req.params.id
    );

    let result;
    try {
      result = addWorkOrderItemsTransactional(db, req.params.id, req.body || {}, {
        resolveItemCost: createScopedItemCostResolver(effectiveUser, existingOs?.items || []),
        resolveItemWarranty,
        computeWarrantyFromItems,
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao adicionar itens na Ordem de Serviço. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.json(sanitizeWorkOrderFinancialForUser(result.workOrder, effectiveUser));
  });
});

// Acompanhamento público seguro de comprovante de venda
// EXIGE receiptToken seguro para acesso público. Bloqueia adivinhação por número sequencial.
app.get('/api/sales/track/:id', (req, res) => {
  const db = getDatabase();
  const tokenOrNum = String(req.params.id).trim();

  // 1. Tenta encontrar pelo receiptToken seguro
  const saleByToken = (db.sales || []).find(s => s.receiptToken === tokenOrNum);
  if (saleByToken) {
    if (saleByToken.status === 'cancelada') {
      return res.status(404).json({ error: 'Esse comprovante de venda não existe mais ou foi cancelado.', inactive: true });
    }

    const store = db.storeSettings || {};
    const publicStore = {
      storeName: store.storeName || 'Power Tech - Assistência Técnica',
      tradeName: store.tradeName || 'Power Tech',
      phone: store.phone || '',
      whatsapp: store.whatsapp || '',
      street: store.street || '',
      number: store.number || '',
      neighborhood: store.neighborhood || '',
      city: store.city || '',
      state: store.state || '',
      pixKey: store.pixKey || '',
      warrantyTerms: store.warrantyTerms || ''
    };

    return res.json({
      sale: sanitizePublicSale(saleByToken, publicStore),
      store: publicStore
    });
  }

  // 2. Se tentou buscar por número sequencial ou id interno, somente permite se o operador estiver autenticado
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      verifyToken(authHeader.split(' ')[1]);
      const saleByNum = (db.sales || []).find(s => 
        String(s.id).toLowerCase() === tokenOrNum.toLowerCase() || String(s.number) === tokenOrNum
      );
      if (saleByNum) {
        const store = db.storeSettings || {};
        return res.json({
          sale: sanitizePublicSale(saleByNum, store),
          store
        });
      }
    } catch (e) {}
  }

  // 3. Bloqueia enumeração sequencial por segurança
  return res.status(403).json({
    error: 'Acesso bloqueado por segurança. O comprovante de venda exige o link oficial com token seguro.',
    code: 'TOKEN_REQUIRED'
  });
});

app.delete('/api/work-orders/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const currentDbForPerm = getDatabase();
  const usersForPerm = Array.isArray(currentDbForPerm?.users) ? currentDbForPerm.users : [];
  const freshUserForPerm = req.user?.id ? usersForPerm.find((u) => u && u.id === req.user.id) : null;
  const effectiveUser = freshUserForPerm || req.user;
  if (effectiveUser && effectiveUser.role !== 'admin' && effectiveUser.permissions && effectiveUser.permissions.workOrdersDelete === false) {
    return res.status(403).json({ error: 'Você não possui permissão para excluir Ordens de Serviço.' });
  }

  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);

    let result;
    try {
      result = deleteWorkOrderTransactional(db, req.params.id, {
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao excluir Ordem de Serviço. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.json({
      success: true,
      message: 'Ordem de Serviço removida com sucesso.',
      deletedWorkOrder: sanitizeWorkOrderFinancialForUser(result.deletedWorkOrder, resolveEffectiveUser(req)),
      stockAudit: result.stockAudit,
      ...(result.idempotentReplay ? { idempotentReplay: true } : {})
    });
  });
});

// ==========================================
// FOTOGRAFIAS DAS ORDENS DE SERVIÇO
// ==========================================

// Lista todas as fotografias de uma OS com URLs assinadas temporárias
app.get('/api/work-orders/:id/photos', requireAuth, async (req, res) => {
  try {
    // 1. Verificação de permissão de acesso ao módulo de OS
    if (req.user && req.user.role !== 'admin' && req.user.permissions && req.user.permissions.workOrders === false) {
      return res.status(403).json({ error: 'Você não possui permissão para visualizar Ordens de Serviço.' });
    }

    // 2. Validação estrita do ID da OS
    const idOrNum = String(req.params.id || '').trim();
    if (!idOrNum || !/^[a-zA-Z0-9_-]+$/.test(idOrNum)) {
      return res.status(400).json({ error: 'Identificador de Ordem de Serviço inválido.' });
    }

    const db = getDatabase();
    const idLower = idOrNum.toLowerCase();
    const os = (db.workOrders || []).find(o => 
      String(o.id).toLowerCase() === idLower || String(o.number) === idOrNum
    );

    if (!os) {
      return res.status(404).json({ error: 'Ordem de Serviço não encontrada.' });
    }

    const photos = os.photos || [];
    const token = req.headers['authorization']?.split(' ')[1] || '';
    const reqBaseUrl = `${req.protocol}://${req.get('host')}`;

    const resolvedPhotos = await Promise.all(
      photos.map(async (photo) => {
        let url = await resolvePhotoUrl(photo, reqBaseUrl);
        // Se for URL local interna, anexa o token temporário para permitir carregamento em tags <img>
        if (url && url.includes('/photos/') && url.includes('/file') && token) {
          url = `${url}?token=${encodeURIComponent(token)}`;
        }
        return {
          ...photo,
          url
        };
      })
    );

    // Auto-recuperação oportunista de exclusões pendentes dentro de transação OCC segura
    if (Array.isArray(db.pendingPhotoDeletions) && db.pendingPhotoDeletions.length > 0) {
      const snapshotQueue = db.pendingPhotoDeletions.map((x) => (x ? { ...x } : x));
      const workSnap = { pendingPhotoDeletions: snapshotQueue };
      processPendingDeletions(workSnap, { limit: 3 })
        .then(async (cleanupRes) => {
          if (cleanupRes.processed > 0) {
            await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
              const freshDb = txGetDb();
              const expectedVersion = txGetVersion();
              const currentIds = new Set(snapshotQueue.filter((item) => workSnap.pendingPhotoDeletions.some((r) => r.id === item.id)).map((x) => x.id));
              const processedIds = new Set(snapshotQueue.map((x) => x.id));
              const nextPending = (Array.isArray(freshDb.pendingPhotoDeletions) ? freshDb.pendingPhotoDeletions : [])
                .filter((item) => !processedIds.has(item.id) || currentIds.has(item.id))
                .map((item) => workSnap.pendingPhotoDeletions.find((r) => r.id === item.id) || item);
              await txSaveDb({ ...freshDb, pendingPhotoDeletions: nextPending }, expectedVersion);
            }).catch(() => {});
          }
        })
        .catch(() => {});
    }

    res.json({ success: true, photos: resolvedPhotos });
  } catch (error) {
    console.error('[Photos API] Erro ao listar fotos da OS:', error.message);
    res.status(500).json({ error: 'Falha ao recuperar fotografias da Ordem de Serviço.' });
  }
});

// Upload de nova fotografia vinculada à OS (arquivo gravado antes do lock; metadados em transação OCC)
app.post('/api/work-orders/:id/photos', requireAuth, async (req, res) => {
  try {
    // 1. Verificação de permissão de gravação no módulo de OS
    if (req.user && req.user.role !== 'admin' && req.user.permissions && req.user.permissions.workOrders === false) {
      return res.status(403).json({ error: 'Você não possui permissão para alterar Ordens de Serviço.' });
    }

    // 2. Validação estrita do ID da OS
    const idOrNum = String(req.params.id || '').trim();
    if (!idOrNum || !/^[a-zA-Z0-9_-]+$/.test(idOrNum)) {
      return res.status(400).json({ error: 'Identificador de Ordem de Serviço inválido.' });
    }

    const dbSnapshot = getDatabase();
    const idLower = idOrNum.toLowerCase();
    const osSnapshot = (dbSnapshot.workOrders || []).find(
      (o) => String(o.id).toLowerCase() === idLower || String(o.number) === idOrNum
    );

    if (!osSnapshot) {
      return res.status(404).json({ error: 'Ordem de Serviço não encontrada.' });
    }

    const { stage, fileName, base64Data, mimeType } = req.body || {};

    if (!base64Data) {
      return res.status(400).json({ error: 'Dados da imagem não fornecidos.' });
    }

    const validStages = ['entrada', 'reparo', 'conclusao'];
    const safeStage = validStages.includes(stage) ? stage : 'entrada';

    const cleanBase64 = String(base64Data).includes(',')
      ? String(base64Data).split(',')[1]
      : String(base64Data);

    const buffer = Buffer.from(cleanBase64, 'base64');

    if (!buffer || buffer.length === 0) {
      return res.status(400).json({ error: 'Arquivo de imagem inválido ou corrompido.' });
    }

    if (buffer.length > 10 * 1024 * 1024) {
      return res.status(413).json({ error: 'O arquivo excede o limite máximo permitido de 10MB.' });
    }

    const username = req.user?.username || req.user?.name || 'Técnico';

    // 3. Salva o arquivo no Storage fora do lock transacional
    const photoMetadata = await savePhotoFile({
      workOrderId: osSnapshot.id,
      stage: safeStage,
      fileName: fileName || `foto_${Date.now()}.jpg`,
      mimeType: mimeType || 'image/jpeg',
      buffer,
      username
    });

    // 4. Persiste metadados na OS dentro de transação serializada + OCC com rollback compensatório do arquivo
    const txOutcome = await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const db = txGetDb();
      const expectedVersion = txGetVersion();
      const workOrders = Array.isArray(db.workOrders) ? [...db.workOrders] : [];
      const osIndex = workOrders.findIndex(
        (o) => String(o.id).toLowerCase() === idLower || String(o.number) === idOrNum
      );

      if (osIndex === -1) {
        await deletePhotoFile(photoMetadata).catch(() => {});
        res.status(404).json({ error: 'Ordem de Serviço não encontrada.' });
        return { committed: false, responded: true };
      }

      const targetOS = workOrders[osIndex];
      const nextPhotos = [...(Array.isArray(targetOS.photos) ? targetOS.photos : []), photoMetadata];
      workOrders[osIndex] = { ...targetOS, photos: nextPhotos };
      const nextDb = { ...db, workOrders };

      try {
        await txSaveDb(nextDb, expectedVersion);
        return { committed: true };
      } catch (dbErr) {
        // Compensação imediata: remove do storage o arquivo recém-enviado e trata OCC/infraestrutura
        await deletePhotoFile(photoMetadata).catch(() => {});
        if (dbErr && (dbErr.code === 'OCC_CONFLICT' || (dbErr.message && dbErr.message.includes('CONFLITO_CONCORRENCIA')))) {
          invalidateDatabaseCache();
          res.status(409).json({
            success: false,
            error: 'Conflito de concorrência ao anexar fotografia na OS. Tente novamente.',
            code: 'OCC_CONFLICT'
          });
          return { committed: false, responded: true };
        }
        throw dbErr;
      }
    });

    if (!txOutcome?.committed) {
      return;
    }

    const token = req.headers['authorization']?.split(' ')[1] || '';
    const reqBaseUrl = `${req.protocol}://${req.get('host')}`;
    let url = await resolvePhotoUrl(photoMetadata, reqBaseUrl);
    if (url && url.includes('/photos/') && url.includes('/file') && token) {
      url = `${url}?token=${encodeURIComponent(token)}`;
    }

    res.status(201).json({
      success: true,
      message: 'Fotografia salva com sucesso.',
      photo: {
        ...photoMetadata,
        url
      }
    });
  } catch (error) {
    console.error('[Photos API] Erro no upload de fotografia:', error.message);
    res.status(error?.statusCode || 500).json({
      error: `Falha ao salvar fotografia: ${error.message}`,
      ...(error?.code ? { code: error.code } : {})
    });
  }
});

// Exclusão de fotografia vinculada à OS com fila recuperável (Outbox Pattern) e transações OCC
app.delete('/api/work-orders/:id/photos/:photoId', requireAuth, async (req, res) => {
  try {
    // 1. Verificação de permissão estrita de exclusão
    if (req.user && req.user.role !== 'admin' && req.user.permissions &&
        (req.user.permissions.workOrdersDelete === false || req.user.permissions.workOrders === false)) {
      return res.status(403).json({ error: 'Você não possui permissão para excluir fotografias de Ordens de Serviço.' });
    }

    // 2. Validação estrita dos IDs
    const idOrNum = String(req.params.id || '').trim();
    const photoId = String(req.params.photoId || '').trim();

    if (!idOrNum || !/^[a-zA-Z0-9_-]+$/.test(idOrNum)) {
      return res.status(400).json({ error: 'Identificador de Ordem de Serviço inválido.' });
    }
    if (!photoId || !/^[a-zA-Z0-9_-]+$/.test(photoId)) {
      return res.status(400).json({ error: 'Identificador de fotografia inválido.' });
    }

    const idLower = idOrNum.toLowerCase();
    const username = req.user?.username || req.user?.name || 'Técnico';

    // 3. FASE 1 (Transacional + OCC): desvinculação imutável da OS + registro no Outbox de pendências
    const phase1 = await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const db = txGetDb();
      const expectedVersion = txGetVersion();
      const workOrders = Array.isArray(db.workOrders) ? [...db.workOrders] : [];
      const osIndex = workOrders.findIndex(
        (o) => String(o.id).toLowerCase() === idLower || String(o.number) === idOrNum
      );

      if (osIndex === -1) {
        res.status(404).json({ error: 'Ordem de Serviço não encontrada.' });
        return null;
      }

      const targetOS = workOrders[osIndex];
      const currentPhotos = Array.isArray(targetOS.photos) ? [...targetOS.photos] : [];
      const photoIndex = currentPhotos.findIndex((p) => p.id === photoId);

      if (photoIndex === -1) {
        res.status(404).json({ error: 'Fotografia não encontrada nesta Ordem de Serviço.' });
        return null;
      }

      const [removedPhoto] = currentPhotos.splice(photoIndex, 1);
      workOrders[osIndex] = { ...targetOS, photos: currentPhotos };
      const clonedDb = {
        ...db,
        workOrders,
        pendingPhotoDeletions: Array.isArray(db.pendingPhotoDeletions)
          ? db.pendingPhotoDeletions.map((item) => (item ? { ...item } : item))
          : []
      };
      const pendingItem = addPendingDeletion({
        db: clonedDb,
        photo: removedPhoto,
        workOrderId: targetOS.id,
        username
      });

      const committed = await commitTransactionalDb(
        txSaveDb,
        clonedDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao desvincular fotografia da OS. Tente novamente.'
      );
      if (!committed) return null;

      return { removedPhoto, pendingId: pendingItem.id, workOrderId: targetOS.id };
    });

    if (!phase1) {
      return;
    }

    // 4. FASE 2 (I/O externo fora do lock): remoção física do arquivo no Storage
    const deleteResult = await deletePhotoFile(phase1.removedPhoto);

    // 5. FASE 3 (Transacional + OCC): conclui remoção do Outbox ou registra falha de Storage
    if (deleteResult.success) {
      await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
        const db = txGetDb();
        const expectedVersion = txGetVersion();
        const clonedDb = {
          ...db,
          pendingPhotoDeletions: Array.isArray(db.pendingPhotoDeletions)
            ? db.pendingPhotoDeletions.map((item) => (item ? { ...item } : item))
            : []
        };
        removePendingDeletion(clonedDb, phase1.pendingId);
        await txSaveDb(clonedDb, expectedVersion);
      }).catch(() => {});

      return res.json({
        success: true,
        message: 'Fotografia excluída com sucesso.'
      });
    }

    await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const db = txGetDb();
      const expectedVersion = txGetVersion();
      const nextPending = (Array.isArray(db.pendingPhotoDeletions) ? db.pendingPhotoDeletions : []).map((item) =>
        item && item.id === phase1.pendingId
          ? {
              ...item,
              status: 'failed',
              attempts: (item.attempts || 0) + 1,
              lastAttemptAt: new Date().toISOString(),
              lastError: sanitizeErrorMessage(deleteResult.error || 'Erro no storage')
            }
          : item
      );
      await txSaveDb({ ...db, pendingPhotoDeletions: nextPending }, expectedVersion);
    }).catch((saveErr) => {
      console.error('[Photos API] Erro ao registrar falha de storage na pendência:', sanitizeErrorMessage(saveErr.message));
    });

    console.warn(`[Photos API] Exclusão física remota pendente para foto ${photoId} (OS ${phase1.workOrderId}). Registrado para retry.`);

    return res.json({
      success: true,
      message: 'Fotografia removida da OS. A exclusão definitiva no armazenamento remoto está pendente e será reprocessada.',
      pendingStorageDeletion: true,
      pendingId: phase1.pendingId
    });
  } catch (error) {
    const safeMsg = sanitizeErrorMessage(error.message);
    console.error('[Photos API] Erro ao excluir fotografia:', safeMsg);
    res.status(error?.statusCode || 500).json({ error: `Falha ao excluir fotografia: ${safeMsg}` });
  }
});

// Consulta a fila de fotografias com exclusão pendente
app.get('/api/work-orders/photos/pending-deletions', requireAuth, async (req, res) => {
  try {
    if (req.user && req.user.role !== 'admin' && req.user.permissions &&
        (req.user.permissions.workOrdersDelete === false || req.user.permissions.workOrders === false)) {
      return res.status(403).json({ error: 'Você não possui permissão para consultar exclusões pendentes.' });
    }

    const db = getDatabase();
    const pendingList = getPendingDeletions(db);
    res.json({
      success: true,
      total: pendingList.length,
      pendingDeletions: pendingList
    });
  } catch (error) {
    const safeMsg = sanitizeErrorMessage(error.message);
    console.error('[Photos API] Erro ao consultar exclusões pendentes:', safeMsg);
    res.status(500).json({ error: 'Falha ao consultar fila de exclusões pendentes.' });
  }
});

// Reprocessa manualmente ou via job a exclusão de arquivos pendentes (Storage fora do lock + atualização OCC)
app.post('/api/work-orders/photos/cleanup-pending', requireAuth, async (req, res) => {
  try {
    if (req.user && req.user.role !== 'admin' && req.user.permissions &&
        (req.user.permissions.workOrdersDelete === false || req.user.permissions.workOrders === false)) {
      return res.status(403).json({ error: 'Você não possui permissão para processar exclusões de fotografias.' });
    }

    const currentDb = getDatabase();
    const snapshotQueue = Array.isArray(currentDb.pendingPhotoDeletions)
      ? currentDb.pendingPhotoDeletions.map((x) => (x ? { ...x } : x))
      : [];
    const workSnap = { pendingPhotoDeletions: snapshotQueue };
    const results = await processPendingDeletions(workSnap);

    if (results.processed > 0) {
      await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
        const freshDb = txGetDb();
        const expectedVersion = txGetVersion();
        const remainingMap = new Map((workSnap.pendingPhotoDeletions || []).map((r) => [r.id, r]));
        const processedIds = new Set(snapshotQueue.map((x) => x.id));
        const nextPending = (Array.isArray(freshDb.pendingPhotoDeletions) ? freshDb.pendingPhotoDeletions : [])
          .filter((item) => !processedIds.has(item.id) || remainingMap.has(item.id))
          .map((item) => remainingMap.get(item.id) || item);
        await txSaveDb({ ...freshDb, pendingPhotoDeletions: nextPending }, expectedVersion);
      });
    }

    res.json({
      success: true,
      message: 'Processamento de exclusões pendentes concluído.',
      results
    });
  } catch (error) {
    const safeMsg = sanitizeErrorMessage(error.message);
    console.error('[Photos API] Erro ao reprocessar exclusões pendentes:', safeMsg);
    res.status(error?.statusCode || 500).json({ error: 'Falha ao processar fila de exclusões pendentes.' });
  }
});

// Endpoint exclusivo para simulação controlada de falhas em testes automatizados
app.post('/api/work-orders/photos/test-simulation', requireAuth, (req, res) => {
  if (process.env.NODE_ENV === 'production' && !process.env.ALLOW_PHOTO_TEST_SIMULATION) {
    return res.status(403).json({ error: 'Simulação desativada em ambiente de produção.' });
  }
  if (req.user && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Acesso restrito ao administrador.' });
  }

  const { enabled, message } = req.body || {};
  setStorageFailureSimulation(Boolean(enabled), message);
  res.json({
    success: true,
    simulationActive: Boolean(enabled),
    message: Boolean(enabled) ? 'Simulação de falha no storage ativada.' : 'Simulação de falha no storage desativada.'
  });
});

// Rota de streaming seguro de fotos para modo de contingência / desenvolvimento local
app.get('/api/work-orders/:id/photos/:photoId/file', (req, res) => {
  // Proibição estrita em ambiente Vercel
  if (process.env.VERCEL) {
    return res.status(403).json({ error: 'O streaming de arquivos locais está desativado em ambiente de produção Vercel.' });
  }

  // 1. Autenticação: verifica token no Header Authorization OU no Query param ?token=
  let token = null;
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else if (req.query && req.query.token) {
    token = String(req.query.token);
  }

  if (!token) {
    return res.status(401).json({ error: 'Acesso negado: autenticação obrigatória para visualizar imagens.' });
  }

  let decodedUser = null;
  try {
    decodedUser = verifyToken(token);
  } catch (err) {
    return res.status(401).json({ error: 'Token de autenticação inválido ou expirado.' });
  }

  // 2. Verificação de permissão do usuário
  if (decodedUser && decodedUser.role !== 'admin' && decodedUser.permissions && decodedUser.permissions.workOrders === false) {
    return res.status(403).json({ error: 'Acesso negado: permissão insuficiente para visualizar documentos da OS.' });
  }

  // 3. Validação dos IDs
  const idOrNum = String(req.params.id || '').trim();
  const photoId = String(req.params.photoId || '').trim();

  if (!idOrNum || !/^[a-zA-Z0-9_-]+$/.test(idOrNum) || !photoId || !/^[a-zA-Z0-9_-]+$/.test(photoId)) {
    return res.status(400).json({ error: 'Parâmetros de requisição inválidos.' });
  }

  const db = getDatabase();
  const idLower = idOrNum.toLowerCase();
  const os = (db.workOrders || []).find(o => 
    String(o.id).toLowerCase() === idLower || String(o.number) === idOrNum
  );

  if (!os) {
    return res.status(404).json({ error: 'Ordem de Serviço não encontrada.' });
  }

  const photo = (os.photos || []).find(p => p.id === photoId);
  if (!photo) {
    return res.status(404).json({ error: 'Fotografia não encontrada nesta Ordem de Serviço.' });
  }

  const filePath = getLocalPhotoPath(os.id, photo);
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Arquivo de imagem não encontrado no armazenamento local.' });
  }

  res.setHeader('Content-Type', photo.mimeType || 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  try {
    const stat = fs.statSync(filePath);
    res.setHeader('Content-Length', stat.size);
  } catch (e) {}
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
  });
  stream.pipe(res);
});

// ==========================================
// VENDAS (PDV)
// ==========================================
app.get('/api/sales', requireAuth, requireSalesReadPermission, (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  res.json((db.sales || []).map((s) => sanitizeSaleFinancialForUser(s, effectiveUser)));
});

function requirePosPermission(req, res, next) {
  const currentDb = getDatabase();
  const users = Array.isArray(currentDb?.users) ? currentDb.users : [];
  const freshUser = req.user?.id ? users.find((u) => u && u.id === req.user.id) : null;
  const effectiveUser = freshUser || req.user;
  if (
    effectiveUser &&
    effectiveUser.role !== 'admin' &&
    effectiveUser.permissions &&
    effectiveUser.permissions.pos === false
  ) {
    return res.status(403).json({
      error: 'Você não possui permissão para operar o PDV e gerenciar vendas.',
      code: 'FORBIDDEN_POS_PERMISSION'
    });
  }
  next();
}

app.post('/api/sales', requireAuth, requirePosPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);

    let result;
    try {
      result = createSaleTransactional(db, req.body || {}, {
        findOrCreateCustomer,
        generateSecureToken,
        resolveItemCost,
        resolveItemWarranty,
        computeWarrantyFromItems,
        resolveSellerInfo,
        clientRequestId,
        user: req.user,
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao registrar a venda. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.status(result.idempotentReplay ? 200 : 201).json(
      sanitizeSaleFinancialForUser(result.sale, resolveEffectiveUser(req))
    );
  });
});

// Atualizar vendedor vinculado a uma venda
app.put('/api/sales/:id/seller', requireAuth, requirePosPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);

    let result;
    try {
      result = updateSaleSellerTransactional(db, req.params.id, req.body || {}, {
        resolveSellerInfo,
        clientRequestId,
        user: req.user,
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao atualizar vendedor da venda. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.json(sanitizeSaleFinancialForUser(result.sale, resolveEffectiveUser(req)));
  });
});

// Cancelamento de Venda com estorno automático de estoque
app.post('/api/sales/:id/cancel', requireAuth, requirePosPermission, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);

    let result;
    try {
      result = cancelSaleTransactional(db, req.params.id, {
        clientRequestId,
        user: req.user,
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao cancelar a venda. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.json({
      success: true,
      message: 'Venda cancelada e estoque estornado com sucesso',
      sale: sanitizeSaleFinancialForUser(result.sale, resolveEffectiveUser(req)),
      movements: result.movements,
      stockAudit: result.stockAudit,
      ...(result.idempotentReplay ? { idempotentReplay: true } : {}),
    });
  });
});

// Exclusão definitiva de venda
app.delete('/api/sales/:id', requireAuth, requirePosPermission, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);

    let result;
    try {
      result = deleteSaleTransactional(db, req.params.id, {
        clientRequestId,
        user: req.user,
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao remover a venda. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.json({
      success: true,
      message: 'Venda removida com sucesso',
      deletedSale: sanitizeSaleFinancialForUser(result.deletedSale, resolveEffectiveUser(req)),
      movements: result.movements,
      stockAudit: result.stockAudit,
      ...(result.idempotentReplay ? { idempotentReplay: true } : {}),
    });
  });
});

// ==========================================
// ORÇAMENTOS
// ==========================================
function requireQuotesReadPermission(req, res, next) {
  const effectiveUser = resolveEffectiveUser(req);
  if (!canReadQuotesForUser(effectiveUser)) {
    return res.status(403).json({
      error: 'Você não possui permissão para consultar orçamentos.',
      code: 'FORBIDDEN_QUOTES_PERMISSION'
    });
  }
  next();
}

function requireQuotesPermission(req, res, next) {
  const effectiveUser = resolveEffectiveUser(req);
  if (
    effectiveUser &&
    effectiveUser.role !== 'admin' &&
    effectiveUser.permissions &&
    effectiveUser.permissions.quotes === false
  ) {
    return res.status(403).json({
      error: 'Você não possui permissão para cadastrar, editar ou excluir orçamentos.',
      code: 'FORBIDDEN_QUOTES_PERMISSION'
    });
  }
  next();
}

app.get('/api/quotes', requireAuth, requireQuotesReadPermission, (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  res.json((db.quotes || []).map((q) => sanitizeQuoteFinancialForUser(q, effectiveUser)));
});

app.post('/api/quotes', requireAuth, requireQuotesPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const effectiveUser = resolveEffectiveUser(req);
    const clientRequestId = extractClientRequestId(req);
    const scopedResolveCost = createScopedItemCostResolver(effectiveUser);

    let result;
    try {
      result = createQuoteTransactional(db, req.body || {}, {
        resolveItemCost: scopedResolveCost,
        resolveItemWarranty,
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao cadastrar orçamento. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.status(result.idempotentReplay ? 200 : 201).json(
      sanitizeQuoteFinancialForUser(result.quote, effectiveUser)
    );
  });
});

app.put('/api/quotes/:id', requireAuth, requireQuotesPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const effectiveUser = resolveEffectiveUser(req);
    const existing = (Array.isArray(db?.quotes) ? db.quotes : []).find((q) => q && q.id === req.params.id) || null;
    const scopedResolveCost = createScopedItemCostResolver(effectiveUser, existing?.items || []);

    let result;
    try {
      result = updateQuoteTransactional(db, req.params.id, req.body || {}, {
        resolveItemCost: scopedResolveCost,
        resolveItemWarranty,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    const committed = await commitTransactionalDb(
      txSaveDb,
      result.nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao atualizar orçamento. Recarregue e tente novamente.'
    );
    if (!committed) return;

    res.json(sanitizeQuoteFinancialForUser(result.quote, effectiveUser));
  });
});

app.delete('/api/quotes/:id', requireAuth, requireQuotesPermission, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const confirmApproved = req.body?.confirmApproved === true || req.query?.confirmApproved === 'true';

    let result;
    try {
      result = deleteQuoteTransactional(db, req.params.id, { confirmApproved });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    const committed = await commitTransactionalDb(
      txSaveDb,
      result.nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao excluir orçamento. Recarregue e tente novamente.'
    );
    if (!committed) return;

    res.json({ success: true, message: 'Orçamento removido com sucesso' });
  });
});

function requireQuoteConvertToSalePermission(req, res, next) {
  const effectiveUser = resolveEffectiveUser(req);
  if (effectiveUser && effectiveUser.role !== 'admin' && effectiveUser.permissions) {
    if (effectiveUser.permissions.quotes === false) {
      return res.status(403).json({
        error: 'Você não possui permissão para converter Orçamentos em venda.',
        code: 'FORBIDDEN_QUOTES_PERMISSION'
      });
    }
    if (effectiveUser.permissions.pos === false) {
      return res.status(403).json({
        error: 'Você não possui permissão para registrar vendas no PDV a partir de Orçamentos.',
        code: 'FORBIDDEN_POS_PERMISSION'
      });
    }
  }
  next();
}

// Converter Orçamento em Venda no PDV
app.post('/api/quotes/:id/convert-to-sale', requireAuth, requireQuoteConvertToSalePermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);

    let result;
    try {
      result = convertQuoteToSaleTransactional(db, req.params.id, req.body || {}, {
        findOrCreateCustomer,
        generateSecureToken,
        resolveItemCost: createScopedItemCostResolver(effectiveUser),
        resolveItemWarranty,
        computeWarrantyFromItems,
        resolveSellerInfo,
        clientRequestId,
        user: effectiveUser
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao converter orçamento em venda. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.status(result.idempotentReplay ? 200 : 201).json({
      message: `Orçamento convertido na Venda #${result.sale?.number || ''} com sucesso!`,
      sale: sanitizeSaleFinancialForUser(result.sale, effectiveUser),
      quote: sanitizeQuoteFinancialForUser(result.quote, effectiveUser),
      movements: (result.movements || []).map((m) => sanitizeStockMovementFinancialForUser(m, effectiveUser)),
      ...(result.idempotentReplay ? { idempotentReplay: true } : {})
    });
  });
});

// Converter Orçamento em Ordem de Serviço em 1 clique
app.post('/api/quotes/:id/convert-to-os', requireAuth, requireQuoteConvertPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);

    let result;
    try {
      result = convertQuoteToWorkOrderTransactional(db, req.params.id, req.body || {}, {
        generateSecureToken,
        resolveItemWarranty,
        computeWorkOrderWarrantyFromItems,
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao converter orçamento em OS. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    const effectiveUser = resolveEffectiveUser(req);
    res.status(result.idempotentReplay ? 200 : 201).json({
      message: `Orçamento convertido na OS #${result.workOrder?.number || ''} com sucesso!`,
      workOrder: sanitizeWorkOrderFinancialForUser(result.workOrder, effectiveUser),
      quote: sanitizeQuoteFinancialForUser(result.quote, effectiveUser),
      movements: (result.movements || []).map((m) => sanitizeStockMovementFinancialForUser(m, effectiveUser)),
      ...(result.idempotentReplay ? { idempotentReplay: true } : {})
    });
  });
});

// ==========================================
// PRODUTOS & PEÇAS (ESTOQUE E MOVIMENTAÇÕES)
// ==========================================
function requireInventoryPermission(req, res, next) {
  const currentDb = getDatabase();
  const users = Array.isArray(currentDb?.users) ? currentDb.users : [];
  const freshUser = req.user?.id ? users.find((u) => u && u.id === req.user.id) : null;
  const effectiveUser = freshUser || req.user;
  if (
    effectiveUser &&
    effectiveUser.role !== 'admin' &&
    effectiveUser.permissions &&
    effectiveUser.permissions.inventory === false
  ) {
    return res.status(403).json({
      error: 'Você não possui permissão para cadastrar, editar, inativar ou movimentar produtos e estoque.',
      code: 'FORBIDDEN_INVENTORY_PERMISSION'
    });
  }
  next();
}

function sendStockErrorResponse(res, err) {
  if (err instanceof StockServiceError || (err && err.name === 'StockServiceError' && err.statusCode)) {
    return res.status(err.statusCode || 400).json({
      error: err.message,
      code: err.code || 'STOCK_ERROR',
      ...(err.details ? { details: err.details } : {})
    });
  }
  throw err;
}

function extractClientRequestId(req) {
  const bodyKey = req.body && req.body.clientRequestId !== undefined && req.body.clientRequestId !== null
    ? String(req.body.clientRequestId).trim()
    : '';
  const headerKey = req.headers['x-idempotency-key'] !== undefined && req.headers['x-idempotency-key'] !== null
    ? String(req.headers['x-idempotency-key']).trim()
    : '';
  return bodyKey || headerKey || undefined;
}

app.get('/api/products', requireAuth, (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  res.json((db.products || []).map((p) => sanitizeProductFinancialForUser(p, effectiveUser)));
});

app.post('/api/products', requireAuth, requireInventoryPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);
    const safeBody = canViewFinancialCostsForUser(effectiveUser)
      ? (req.body || {})
      : omitFields(req.body || {}, FINANCIAL_ITEM_PROTECTED_FIELDS);

    let result;
    try {
      result = createProductTransactional(db, safeBody, {
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao cadastrar produto. Tente novamente.'
      );
      if (!committed) return;
    }

    res.status(result.idempotentReplay ? 200 : 201).json(
      sanitizeProductFinancialForUser(result.product, effectiveUser)
    );
  });
});

app.put('/api/products/:id', requireAuth, requireInventoryPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);
    const safeBody = canViewFinancialCostsForUser(effectiveUser)
      ? (req.body || {})
      : omitFields(req.body || {}, FINANCIAL_ITEM_PROTECTED_FIELDS);

    let result;
    try {
      result = updateProductTransactional(db, req.params.id, safeBody, {
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao atualizar produto. Tente novamente.'
      );
      if (!committed) return;
    }

    res.json(sanitizeProductFinancialForUser(result.product, effectiveUser));
  });
});

app.post('/api/products/:id/inactivate', requireAuth, requireInventoryPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);

    let result;
    try {
      result = inactivateProductTransactional(db, req.params.id, {
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao inativar produto. Tente novamente.'
      );
      if (!committed) return;
    }

    res.json({
      success: true,
      product: sanitizeProductFinancialForUser(result.product, effectiveUser),
      idempotentReplay: result.idempotentReplay
    });
  });
});

app.delete('/api/products/:id', requireAuth, requireInventoryPermission, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();

    let result;
    try {
      result = deleteProductTransactional(db, req.params.id);
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    const committed = await commitTransactionalDb(
      txSaveDb,
      result.nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao excluir produto. Tente novamente.'
    );
    if (!committed) return;

    res.json({ success: true });
  });
});

app.get('/api/stock-movements', requireAuth, requireInventoryPermission, (req, res) => {
  const db = getDatabase();
  const productId = req.query.productId ? String(req.query.productId).trim() : '';
  const type = req.query.type ? String(req.query.type).trim() : '';
  const referenceType = req.query.referenceType ? String(req.query.referenceType).trim() : '';
  const limitParam = req.query.limit ? Number(req.query.limit) : 0;

  let list = Array.isArray(db.stockMovements) ? [...db.stockMovements] : [];
  if (productId) {
    list = list.filter((m) => m && m.productId === productId);
  }
  if (type) {
    list = list.filter((m) => m && m.type === type);
  }
  if (referenceType) {
    list = list.filter((m) => m && m.referenceType === referenceType);
  }

  list = list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ta = a.item?.createdAt ? Date.parse(a.item.createdAt) : 0;
      const tb = b.item?.createdAt ? Date.parse(b.item.createdAt) : 0;
      if (tb !== ta) return tb - ta;
      return b.idx - a.idx;
    })
    .map((entry) => entry.item);

  if (Number.isFinite(limitParam) && limitParam > 0) {
    list = list.slice(0, Math.min(limitParam, 1000));
  }

  const effectiveUser = resolveEffectiveUser(req);
  res.json(list.map((m) => sanitizeStockMovementFinancialForUser(m, effectiveUser)));
});

app.post('/api/stock-movements', requireAuth, requireInventoryPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const body = req.body || {};
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);

    let result;
    try {
      result = applyManualStockMovement(db, {
        productId: body.productId,
        type: body.type,
        quantity: body.quantity,
        reason: body.reason,
        unitCost: canViewFinancialCostsForUser(effectiveUser) ? body.unitCost : undefined,
        clientRequestId,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao registrar movimentação de estoque. Tente novamente.'
      );
      if (!committed) return;
    }

    res.status(result.idempotentReplay ? 200 : 201).json({
      success: true,
      movement: sanitizeStockMovementFinancialForUser(result.movement, effectiveUser),
      product: sanitizeProductFinancialForUser(result.product, effectiveUser),
      idempotentReplay: result.idempotentReplay
    });
  });
});

app.all('/api/stock-movements/:id', requireAuth, requireInventoryPermission, (req, res) => {
  return res.status(405).json({
    error: 'Movimentações de estoque são imutáveis (append-only) e não podem ser alteradas ou excluídas.',
    code: 'STOCK_MOVEMENT_IMMUTABLE'
  });
});

// ==========================================
// SERVIÇOS & MÃO DE OBRA
// ==========================================
function requireServicesPermission(req, res, next) {
  const currentDb = getDatabase();
  const users = Array.isArray(currentDb?.users) ? currentDb.users : [];
  const freshUser = req.user?.id ? users.find((u) => u && u.id === req.user.id) : null;
  const effectiveUser = freshUser || req.user;
  if (
    effectiveUser &&
    effectiveUser.role !== 'admin' &&
    effectiveUser.permissions &&
    effectiveUser.permissions.services === false
  ) {
    return res.status(403).json({
      error: 'Você não possui permissão para cadastrar, editar ou excluir serviços.',
      code: 'FORBIDDEN_SERVICES_PERMISSION'
    });
  }
  next();
}

app.get('/api/services', requireAuth, (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  res.json((db.services || []).map((s) => sanitizeServiceFinancialForUser(s, effectiveUser)));
});

app.post('/api/services', requireAuth, requireServicesPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);
    const canViewCost = canViewFinancialCostsForUser(effectiveUser);
    const safeBody = canViewCost
      ? (req.body || {})
      : omitFields(req.body || {}, FINANCIAL_ITEM_PROTECTED_FIELDS);

    let result;
    try {
      result = createServiceTransactional(db, safeBody, {
        clientRequestId,
        canEditCost: canViewCost,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao cadastrar serviço. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.status(result.idempotentReplay ? 200 : 201).json(
      sanitizeServiceFinancialForUser(result.service, effectiveUser)
    );
  });
});

app.put('/api/services/:id', requireAuth, requireServicesPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const clientRequestId = extractClientRequestId(req);
    const effectiveUser = resolveEffectiveUser(req);
    const canViewCost = canViewFinancialCostsForUser(effectiveUser);
    const safeBody = canViewCost
      ? (req.body || {})
      : omitFields(req.body || {}, FINANCIAL_ITEM_PROTECTED_FIELDS);

    let result;
    try {
      result = updateServiceTransactional(db, req.params.id, safeBody, {
        clientRequestId,
        canEditCost: canViewCost,
        user: req.user
      });
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    if (!result.idempotentReplay) {
      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao atualizar serviço. Recarregue e tente novamente.'
      );
      if (!committed) return;
    }

    res.json(sanitizeServiceFinancialForUser(result.service, effectiveUser));
  });
});

app.delete('/api/services/:id', requireAuth, requireServicesPermission, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();

    let result;
    try {
      result = deleteServiceTransactional(db, req.params.id);
    } catch (err) {
      if (err instanceof StockServiceError || (err && err.name === 'StockServiceError')) {
        return sendStockErrorResponse(res, err);
      }
      throw err;
    }

    const committed = await commitTransactionalDb(
      txSaveDb,
      result.nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao excluir serviço. Recarregue e tente novamente.'
    );
    if (!committed) return;

    res.json({ success: true });
  });
});

// ==========================================
// CLIENTES
// ==========================================
app.get('/api/customers', requireAuth, (req, res) => {
  const db = getDatabase();
  res.json(db.customers || []);
});

app.post('/api/customers', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingCustomers = Array.isArray(db.customers) ? db.customers : [];
    const body = req.body || {};

    const normalizedName = toUpper(body.name);
    if (!normalizedName) {
      return res.status(400).json({
        error: 'Informe o nome ou razão social do cliente.',
        code: 'CUSTOMER_NAME_REQUIRED'
      });
    }

    const personType =
      body.personType === 'pf' || body.personType === 'pj' ? body.personType : undefined;
    const rawDoc = body.document !== undefined ? String(body.document || '').trim() : '';
    const docValidation = validateCustomerDocumentValue(rawDoc, personType);
    if (!docValidation.valid) {
      return res.status(400).json({
        error: docValidation.error,
        code: docValidation.code
      });
    }

    let newId = `cust-${Date.now()}`;
    while (existingCustomers.some(c => c && c.id === newId)) {
      newId = `cust-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const nowIso = new Date().toISOString();
    const newCust = {
      id: newId,
      ...(personType ? { personType } : {}),
      name: normalizedName,
      tradeName: toUpper(body.tradeName),
      document: docValidation.formatted || '',
      stateRegistration: toUpper(body.stateRegistration),
      status: toUpper(body.status),
      openingDate: toUpper(body.openingDate),
      cnae: toUpper(body.cnae),
      legalNature: toUpper(body.legalNature),
      porte: toUpper(body.porte),
      simplesNacional: toUpper(body.simplesNacional),
      partners: toUpper(body.partners),
      phone: body.phone || '',
      whatsapp: body.whatsapp || '',
      email: (body.email || '').trim().toLowerCase(),
      street: toUpper(body.street),
      number: toUpper(body.number),
      complement: toUpper(body.complement),
      neighborhood: toUpper(body.neighborhood),
      city: toUpper(body.city),
      state: toUpper(body.state),
      cep: toUpper(body.cep),
      notes: toUpper(body.notes),
      createdAt: nowIso
    };

    const nextDb = {
      ...db,
      customers: [...existingCustomers, newCust]
    };

    const committed = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao cadastrar cliente. Tente novamente.'
    );
    if (!committed) return;

    res.status(201).json(newCust);
  });
});

app.put('/api/customers/:id', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingCustomers = Array.isArray(db.customers) ? db.customers : [];
    const index = existingCustomers.findIndex(c => c && c.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Cliente não encontrado' });
    }

    const current = existingCustomers[index];
    const body = req.body || {};

    if (body.name !== undefined && !toUpper(body.name)) {
      return res.status(400).json({
        error: 'Informe o nome ou razão social do cliente.',
        code: 'CUSTOMER_NAME_REQUIRED'
      });
    }

    const nextPersonType =
      body.personType === 'pf' || body.personType === 'pj'
        ? body.personType
        : current.personType;

    let nextDocument = current.document;
    if (body.document !== undefined) {
      const incomingRaw = String(body.document || '').trim();
      const unchangedLegacyDoc =
        cleanCnpjValue(incomingRaw) === cleanCnpjValue(current.document);
      if (incomingRaw === '') {
        nextDocument = '';
      } else if (!unchangedLegacyDoc) {
        const docValidation = validateCustomerDocumentValue(incomingRaw, nextPersonType);
        if (!docValidation.valid) {
          return res.status(400).json({
            error: docValidation.error,
            code: docValidation.code
          });
        }
        nextDocument = docValidation.formatted;
      } else {
        nextDocument = toUpper(incomingRaw);
      }
    }

    const updated = {
      ...current,
      ...body,
      id: current.id,
      ...(nextPersonType ? { personType: nextPersonType } : {}),
      name: body.name !== undefined ? toUpper(body.name) : current.name,
      tradeName: body.tradeName !== undefined ? toUpper(body.tradeName) : current.tradeName,
      document: nextDocument,
      stateRegistration: body.stateRegistration !== undefined ? toUpper(body.stateRegistration) : current.stateRegistration,
      status: body.status !== undefined ? toUpper(body.status) : current.status,
      openingDate: body.openingDate !== undefined ? toUpper(body.openingDate) : current.openingDate,
      cnae: body.cnae !== undefined ? toUpper(body.cnae) : current.cnae,
      legalNature: body.legalNature !== undefined ? toUpper(body.legalNature) : current.legalNature,
      porte: body.porte !== undefined ? toUpper(body.porte) : current.porte,
      simplesNacional: body.simplesNacional !== undefined ? toUpper(body.simplesNacional) : current.simplesNacional,
      partners: body.partners !== undefined ? toUpper(body.partners) : current.partners,
      phone: body.phone !== undefined ? body.phone : current.phone,
      whatsapp: body.whatsapp !== undefined ? body.whatsapp : current.whatsapp,
      email: body.email !== undefined ? (body.email || '').trim().toLowerCase() : current.email,
      street: body.street !== undefined ? toUpper(body.street) : current.street,
      number: body.number !== undefined ? toUpper(body.number) : current.number,
      complement: body.complement !== undefined ? toUpper(body.complement) : current.complement,
      neighborhood: body.neighborhood !== undefined ? toUpper(body.neighborhood) : current.neighborhood,
      city: body.city !== undefined ? toUpper(body.city) : current.city,
      state: body.state !== undefined ? toUpper(body.state) : current.state,
      cep: body.cep !== undefined ? toUpper(body.cep) : current.cep,
      notes: body.notes !== undefined ? toUpper(body.notes) : current.notes,
      updatedAt: new Date().toISOString()
    };

    const nextDb = {
      ...db,
      customers: existingCustomers.map((c, idx) => (idx === index ? updated : c))
    };

    const committed = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao atualizar cliente. Recarregue os dados e tente novamente.'
    );
    if (!committed) return;

    res.json(updated);
  });
});

app.delete('/api/customers/:id', requireAuth, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingCustomers = Array.isArray(db.customers) ? db.customers : [];
    const targetId = req.params.id;
    const existing = existingCustomers.find(c => c && c.id === targetId);
    if (!existing) {
      return res.status(404).json({ error: 'Cliente não encontrado.' });
    }

    const linkedCompaniesCount = (db.companies || []).filter(
      c => c && c.customerId === targetId
    ).length;
    const linkedCrmCount = (db.crmOpportunities || []).filter(
      o => o && o.convertedCustomerId === targetId
    ).length;

    if (linkedCompaniesCount > 0 || linkedCrmCount > 0) {
      const depParts = [];
      if (linkedCompaniesCount > 0) depParts.push(`${linkedCompaniesCount} empresa(s)`);
      if (linkedCrmCount > 0) depParts.push(`${linkedCrmCount} oportunidade(s) convertida(s) do CRM`);
      const depSummary =
        depParts.length === 1 ? depParts[0] : `${depParts[0]} e ${depParts[1]}`;

      return res.status(409).json({
        error: `Não é possível excluir o cliente porque existem vínculos com ${depSummary}. Remova ou corrija os vínculos antes de excluir o cliente.`,
        code: 'HAS_DEPENDENCIES',
        dependencies: {
          companies: linkedCompaniesCount,
          crmOpportunities: linkedCrmCount
        }
      });
    }

    const nextDb = {
      ...db,
      customers: existingCustomers.filter(c => c && c.id !== targetId)
    };

    const committed = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao excluir cliente. Tente novamente.'
    );
    if (!committed) return;

    res.json({ success: true });
  });
});

// Histórico consolidado do cliente (Ordens de Serviço e Vendas)
app.get('/api/customers/:id/history', requireAuth, (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  const history = getCustomerHistory(db, req.params.id);
  if (!history) {
    return res.status(404).json({ error: 'Cliente não encontrado' });
  }
  const safeWorkOrders = (history.workOrders || []).map((wo) =>
    sanitizeWorkOrderFinancialForUser(wo, effectiveUser)
  );
  const safeSales = canReadSalesForUser(effectiveUser)
    ? (history.sales || []).map((s) => sanitizeSaleFinancialForUser(s, effectiveUser))
    : [];
  const safeQuotes = canReadQuotesForUser(effectiveUser)
    ? (history.quotes || []).map((q) => sanitizeQuoteFinancialForUser(q, effectiveUser))
    : [];
  res.json({
    ...history,
    workOrders: safeWorkOrders,
    sales: safeSales,
    quotes: safeQuotes,
  });
});

// ==========================================
// CONSULTA AUTOMÁTICA DE CNPJ E VALIDAÇÃO ALFANUMÉRICA (RFB)
// ==========================================
const CNPJ_ALNUM_REGEX = /^[A-Z0-9]{12}[0-9]{2}$/;
const CNPJ_REPEATED_REGEX = /^([A-Z0-9])\1{13}$/;
const CNPJ_WEIGHTS_DV1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const CNPJ_WEIGHTS_DV2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

function cleanCnpjValue(value) {
  return String(value || '')
    .replace(/[.\-\/\s]/g, '')
    .toUpperCase();
}

function formatCnpjValue(value) {
  const clean = cleanCnpjValue(value);
  if (!clean) return '';
  if (clean.length === 14 && CNPJ_ALNUM_REGEX.test(clean)) {
    return clean.replace(/^([A-Z0-9]{2})([A-Z0-9]{3})([A-Z0-9]{3})([A-Z0-9]{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  }
  return clean;
}

function calculateCnpjDvServer(base, weights) {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    sum += (base.charCodeAt(i) - 48) * weights[i];
  }
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

function validateCnpjValue(value) {
  const normalized = cleanCnpjValue(value);
  const isAlphanumeric = /[A-Z]/.test(normalized);

  if (!normalized) {
    return { valid: false, normalized, isAlphanumeric, error: 'Informe o CNPJ.' };
  }

  if (!/^[A-Z0-9]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: 'CNPJ contém caracteres não permitidos. Utilize apenas letras (A-Z) nas 12 primeiras posições e números (0-9).'
    };
  }

  if (normalized.length !== 14) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: `CNPJ inválido: deve conter exatamente 14 caracteres (informado: ${normalized.length}).`
    };
  }

  if (!CNPJ_ALNUM_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: 'CNPJ inválido: os dois últimos dígitos verificadores devem ser exclusivamente numéricos.'
    };
  }

  if (CNPJ_REPEATED_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: 'CNPJ inválido: sequência de caracteres repetidos não é permitida.'
    };
  }

  const dv1 = calculateCnpjDvServer(normalized.slice(0, 12), CNPJ_WEIGHTS_DV1);
  const dv2 = calculateCnpjDvServer(normalized.slice(0, 12) + String(dv1), CNPJ_WEIGHTS_DV2);

  if (Number(normalized[12]) !== dv1 || Number(normalized[13]) !== dv2) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: 'CNPJ inválido: dígitos verificadores não conferem.'
    };
  }

  return { valid: true, normalized, isAlphanumeric };
}

function validateCpfValue(value) {
  const raw = String(value || '').trim();
  if (!raw) {
    return { valid: false, normalized: '', error: 'Informe o CPF.' };
  }
  if (/[A-Za-z]/.test(raw)) {
    return { valid: false, normalized: '', error: 'CPF inválido: deve conter apenas números.' };
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 11) {
    return {
      valid: false,
      normalized: digits,
      error: `CPF inválido: deve conter exatamente 11 dígitos (informado: ${digits.length}).`
    };
  }
  if (/^(\d)\1{10}$/.test(digits)) {
    return {
      valid: false,
      normalized: digits,
      error: 'CPF inválido: sequência de dígitos repetidos não é permitida.'
    };
  }
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits[i]) * (10 - i);
  }
  let remainder = (sum * 10) % 11;
  if (remainder === 10 || remainder === 11) remainder = 0;
  if (remainder !== Number(digits[9])) {
    return { valid: false, normalized: digits, error: 'CPF inválido: dígitos verificadores não conferem.' };
  }
  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * (11 - i);
  }
  remainder = (sum * 10) % 11;
  if (remainder === 10 || remainder === 11) remainder = 0;
  if (remainder !== Number(digits[10])) {
    return { valid: false, normalized: digits, error: 'CPF inválido: dígitos verificadores não conferem.' };
  }
  return {
    valid: true,
    normalized: digits,
    formatted: `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`
  };
}

function validateCustomerDocumentValue(value, personType) {
  const raw = String(value || '').trim();
  if (!raw) {
    return { valid: true, normalized: '', formatted: '' };
  }
  const cleanAlnum = cleanCnpjValue(raw);
  const hasLetters = /[A-Z]/.test(cleanAlnum);
  const treatAsCnpj =
    personType === 'pj' ||
    (personType !== 'pf' && (hasLetters || cleanAlnum.length > 11));

  if (treatAsCnpj) {
    const cnpjResult = validateCnpjValue(raw);
    if (!cnpjResult.valid) {
      return { valid: false, code: 'INVALID_CNPJ', error: cnpjResult.error };
    }
    return {
      valid: true,
      normalized: cnpjResult.normalized,
      formatted: formatCnpjValue(cnpjResult.normalized)
    };
  }

  const cpfResult = validateCpfValue(raw);
  if (!cpfResult.valid) {
    return { valid: false, code: 'INVALID_CPF', error: cpfResult.error };
  }
  return {
    valid: true,
    normalized: cpfResult.normalized,
    formatted: cpfResult.formatted
  };
}

app.get('/api/cnpj/:cnpj', requireAuth, async (req, res) => {
  const validation = validateCnpjValue(req.params.cnpj);
  if (!validation.valid) {
    return res.status(400).json({ error: validation.error, code: 'INVALID_CNPJ' });
  }

  const cleanCnpj = validation.normalized;
  const formattedCnpj = formatCnpjValue(cleanCnpj);

  function normalizeCnpj(raw, extraIe = '', extraPhone = '', extraFantasia = '') {
    let phone = '';
    const phoneRaw = raw.ddd_telefone_1 || raw.telefone || raw.ddd_telefone_2 || extraPhone || '';
    if (phoneRaw) {
      const d = String(phoneRaw).replace(/\D/g, '');
      if (d.length === 10) {
        phone = `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
      } else if (d.length === 11) {
        phone = `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
      } else {
        phone = phoneRaw;
      }
    }

    let cep = '';
    const cepRaw = raw.cep || '';
    if (cepRaw) {
      const d = String(cepRaw).replace(/\D/g, '');
      cep = d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : String(cepRaw);
    }

    const street = [raw.descricao_tipo_de_logradouro, raw.logradouro].filter(Boolean).join(' ').trim() || (raw.logradouro || '').trim();
    const number = (raw.numero || 'S/N').trim();
    const complement = (raw.complemento || '').trim();
    const neighborhood = (raw.bairro || '').trim();
    const city = (raw.municipio || raw.cidade || '').trim();
    const state = (raw.uf || raw.estado || '').trim();
    const companyName = (raw.razao_social || raw.nome || '').trim();
    const tradeName = (raw.nome_fantasia || raw.fantasia || extraFantasia || companyName).trim();

    let stateRegistration = extraIe || raw.inscricao_estadual || raw.ie || '';
    if (!stateRegistration && Array.isArray(raw.inscricoes_estaduais) && raw.inscricoes_estaduais.length > 0) {
      const activeIe = raw.inscricoes_estaduais.find(i => i.ativo);
      stateRegistration = (activeIe || raw.inscricoes_estaduais[0])?.inscricao_estadual || '';
    }

    let openingDate = raw.data_inicio_atividade || raw.abertura || '';
    if (openingDate && openingDate.includes('-') && openingDate.length >= 10) {
      const [y, m, d] = openingDate.split('T')[0].split('-');
      openingDate = `${d}/${m}/${y}`;
    }

    const cnaeCode = raw.cnae_fiscal || (raw.atividade_principal && raw.atividade_principal[0] ? raw.atividade_principal[0].code : '');
    const cnaeDesc = raw.cnae_fiscal_descricao || (raw.atividade_principal && raw.atividade_principal[0] ? raw.atividade_principal[0].text : '');
    const cnae = cnaeCode && cnaeDesc ? `${cnaeCode} - ${cnaeDesc}` : cnaeDesc || cnaeCode || '';

    let partners = '';
    if (Array.isArray(raw.qsa) && raw.qsa.length > 0) {
      partners = raw.qsa
        .map(s => `${s.nome_socio || s.nome || ''}${s.qualificacao_socio || s.qual ? ` (${s.qualificacao_socio || s.qual})` : ''}`.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join(', ');
    }

    const formattedAddress = [
      street ? `${street}${number ? `, ${number}` : ''}` : '',
      complement ? `(${complement})` : '',
      neighborhood,
      city && state ? `${city} - ${state}` : city || state,
      cep ? `CEP: ${cep}` : ''
    ].filter(Boolean).join(', ');

    return {
      cnpj: cleanCnpj,
      formattedCnpj,
      name: companyName || tradeName,
      razaoSocial: companyName,
      nomeFantasia: tradeName,
      stateRegistration: stateRegistration || 'ISENTO',
      phone,
      whatsapp: phone,
      email: (raw.email || '').toLowerCase().trim(),
      street,
      number,
      complement,
      neighborhood,
      city,
      state,
      cep,
      address: formattedAddress,
      status: raw.descricao_situacao_cadastral || raw.situacao_cadastral || raw.situacao || 'ATIVA',
      openingDate,
      cnae,
      legalNature: raw.natureza_juridica || '',
      porte: raw.porte || raw.porte_empresa || '',
      tipo: raw.descricao_identificador_matriz_filial || (raw.identificador_matriz_filial === 1 ? 'MATRIZ' : raw.identificador_matriz_filial === 2 ? 'FILIAL' : ''),
      simplesNacional: raw.opcao_pelo_simples === true ? 'SIM' : raw.opcao_pelo_simples === false ? 'NÃO' : 'NÃO OPTANTE',
      mei: raw.data_opcao_pelo_mei ? 'SIM' : 'NÃO',
      partners
    };
  }

  let extraIe = '';
  let extraPhone = '';
  let extraFantasia = '';
  let hadNotFound = false;
  let hadExternalUnavailable = false;

  try {
    const wsController = new AbortController();
    const wsTimer = setTimeout(() => wsController.abort(), 3500);
    const wsResp = await fetch(`https://publica.cnpj.ws/cnpj/${cleanCnpj}`, {
      signal: wsController.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PowerTech/1.0' }
    });
    clearTimeout(wsTimer);
    if (wsResp.ok) {
      const wsData = await wsResp.json();
      const ies = wsData.estabelecimento?.inscricoes_estaduais || [];
      const activeIe = ies.find(i => i.ativo);
      extraIe = (activeIe || ies[0])?.inscricao_estadual || '';
      if (wsData.estabelecimento?.nome_fantasia) {
        extraFantasia = wsData.estabelecimento.nome_fantasia;
      }
      if (wsData.estabelecimento?.ddd1 && wsData.estabelecimento?.telefone1) {
        extraPhone = `${wsData.estabelecimento.ddd1}${wsData.estabelecimento.telefone1}`;
      }
    }
  } catch (err) {}

  // 1. Tenta MinhaReceita
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(`https://minhareceita.org/${cleanCnpj}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PowerTech/1.0' }
    });
    clearTimeout(timer);
    if (resp.ok) {
      const data = await resp.json();
      return res.json(normalizeCnpj(data, extraIe, extraPhone, extraFantasia));
    } else if (resp.status === 404) {
      hadNotFound = true;
    } else {
      hadExternalUnavailable = true;
    }
  } catch (err) {
    hadExternalUnavailable = true;
  }

  // 2. Fallback ReceitaWS (suporta apenas formato numérico tradicional)
  if (!validation.isAlphanumeric) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const resp = await fetch(`https://receitaws.com.br/v1/cnpj/${cleanCnpj}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PowerTech/1.0' }
      });
      clearTimeout(timer);
      if (resp.ok) {
        const data = await resp.json();
        if (data.status !== 'ERROR') {
          return res.json(normalizeCnpj(data, extraIe, extraPhone, extraFantasia));
        }
        hadNotFound = true;
      } else if (resp.status === 404) {
        hadNotFound = true;
      } else {
        hadExternalUnavailable = true;
      }
    } catch (err) {
      hadExternalUnavailable = true;
    }
  }

  // 3. Fallback BrasilAPI
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cleanCnpj}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PowerTech/1.0' }
    });
    clearTimeout(timer);
    if (resp.ok) {
      const data = await resp.json();
      return res.json(normalizeCnpj(data, extraIe, extraPhone, extraFantasia));
    } else if (resp.status === 404) {
      hadNotFound = true;
    } else {
      hadExternalUnavailable = true;
    }
  } catch (err) {
    hadExternalUnavailable = true;
  }

  if (hadExternalUnavailable && !hadNotFound) {
    return res.status(503).json({
      error: validation.isAlphanumeric
        ? 'CNPJ alfanumérico válido matematicamente, mas a consulta externa está indisponível para este formato no momento.'
        : 'CNPJ válido matematicamente, mas os serviços externos de consulta estão indisponíveis no momento.',
      code: 'EXTERNAL_UNAVAILABLE',
      validCnpj: true,
      cnpj: cleanCnpj,
      formattedCnpj
    });
  }

  return res.status(404).json({
    error: validation.isAlphanumeric
      ? 'CNPJ alfanumérico válido matematicamente, mas não localizado na base externa da Receita Federal.'
      : 'CNPJ não localizado na Receita Federal.',
    code: 'CNPJ_NOT_FOUND',
    validCnpj: true,
    cnpj: cleanCnpj,
    formattedCnpj
  });
});

// ==========================================
// MÓDULO FISCAL (NF-e & NFS-e)
// ==========================================
const FISCAL_CONFIG_PUBLIC_FIELDS = [
  'companyName',
  'tradeName',
  'cnpj',
  'stateRegistration',
  'municipalRegistration',
  'taxRegime',
  'cscId',
  'apiProvider',
  'environment',
  'defaultNfeCfop',
  'defaultNfseCnae',
  'defaultNfseServiceCode',
  'issRate',
];
const FISCAL_CONFIG_SECRET_FIELDS = ['apiToken', 'cscToken'];
const ALLOWED_FISCAL_TAX_REGIMES = new Set(['simples_nacional', 'mei', 'lucro_presumido']);
const ALLOWED_FISCAL_PROVIDERS = new Set(['nuvem_fiscal', 'focus_nfe', 'simulador']);
const ALLOWED_FISCAL_ENVIRONMENTS = new Set(['homologacao', 'producao']);

function sanitizeFiscalConfigForResponse(config) {
  const source = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
  const sanitized = {};
  for (const key of FISCAL_CONFIG_PUBLIC_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined) {
      sanitized[key] = source[key];
    }
  }
  sanitized.hasApiToken = Boolean(typeof source.apiToken === 'string' && source.apiToken.trim().length > 0);
  sanitized.hasCscToken = Boolean(typeof source.cscToken === 'string' && source.cscToken.trim().length > 0);
  return sanitized;
}

function buildUpdatedFiscalConfig(existingConfig, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_FISCAL_CONFIG_PAYLOAD',
      error: 'Payload de configuração fiscal inválido.',
    };
  }
  const current =
    existingConfig && typeof existingConfig === 'object' && !Array.isArray(existingConfig)
      ? existingConfig
      : {};
  const nextConfig = {};

  for (const key of FISCAL_CONFIG_PUBLIC_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(current, key) && current[key] !== undefined) {
      nextConfig[key] = current[key];
    }
  }
  for (const secretKey of FISCAL_CONFIG_SECRET_FIELDS) {
    if (typeof current[secretKey] === 'string' && current[secretKey].length > 0) {
      nextConfig[secretKey] = current[secretKey];
    }
  }

  for (const key of FISCAL_CONFIG_PUBLIC_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
    const rawVal = body[key];
    if (rawVal === undefined) continue;

    if (key === 'issRate') {
      const numericRate = Number(rawVal);
      if (
        rawVal === '' ||
        rawVal === null ||
        typeof rawVal === 'boolean' ||
        !Number.isFinite(numericRate) ||
        numericRate < 0
      ) {
        return {
          ok: false,
          statusCode: 400,
          code: 'INVALID_FISCAL_CONFIG_FIELD',
          error: 'Alíquota ISS inválida.',
        };
      }
      nextConfig.issRate = numericRate;
      continue;
    }

    if (typeof rawVal !== 'string') {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_FISCAL_CONFIG_FIELD',
        error: `Campo fiscal inválido: ${key}.`,
      };
    }

    const trimmedVal = rawVal.trim();
    if (key === 'taxRegime' && trimmedVal && !ALLOWED_FISCAL_TAX_REGIMES.has(trimmedVal)) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_FISCAL_CONFIG_FIELD',
        error: 'Regime tributário inválido.',
      };
    }
    if (key === 'apiProvider' && trimmedVal && !ALLOWED_FISCAL_PROVIDERS.has(trimmedVal)) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_FISCAL_CONFIG_FIELD',
        error: 'Provedor fiscal inválido.',
      };
    }
    if (key === 'environment' && trimmedVal && !ALLOWED_FISCAL_ENVIRONMENTS.has(trimmedVal)) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_FISCAL_CONFIG_FIELD',
        error: 'Ambiente fiscal inválido.',
      };
    }

    nextConfig[key] = trimmedVal;
  }

  for (const secretKey of FISCAL_CONFIG_SECRET_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, secretKey)) continue;
    const rawSecret = body[secretKey];
    if (rawSecret === undefined || rawSecret === null) continue;
    if (typeof rawSecret !== 'string') {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_FISCAL_SECRET_VALUE',
        error: `Valor inválido para credencial fiscal (${secretKey}).`,
      };
    }
    const trimmedSecret = rawSecret.trim();
    if (trimmedSecret.length > 0) {
      nextConfig[secretKey] = trimmedSecret;
    }
  }

  return { ok: true, nextConfig };
}

function requireFiscalPermission(req, res, next) {
  const effectiveUser = resolveEffectiveUser(req);
  if (
    effectiveUser &&
    effectiveUser.role !== 'admin' &&
    effectiveUser.permissions &&
    effectiveUser.permissions.fiscal === false
  ) {
    return res.status(403).json({
      error: 'Você não possui permissão para emitir notas fiscais ou alterar configurações fiscais.',
      code: 'FORBIDDEN_FISCAL_PERMISSION'
    });
  }
  next();
}

app.get('/api/fiscal/invoices', requireAuth, requireFiscalPermission, (req, res) => {
  const db = getDatabase();
  res.json(db.fiscalInvoices || []);
});

app.post('/api/fiscal/emit', requireAuth, requireFiscalPermission, async (req, res) => {
  const { type, referenceType, referenceId, recipient, items, total } = req.body;
  const result = await emitInvoice({ type, referenceType, referenceId, recipient, items, total });
  if (result.success) {
    res.json(result);
  } else {
    res.status(result.statusCode || 400).json(result);
  }
});

app.get('/api/fiscal/config', requireAuth, requireFiscalPermission, (req, res) => {
  const db = getDatabase();
  res.json(sanitizeFiscalConfigForResponse(db.fiscalConfig));
});

app.put('/api/fiscal/config', requireAuth, requireFiscalPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const validation = buildUpdatedFiscalConfig(db.fiscalConfig, req.body);
    if (!validation.ok) {
      return res.status(validation.statusCode).json({
        error: validation.error,
        code: validation.code
      });
    }
    const nextConfig = validation.nextConfig;
    const nextDb = {
      ...db,
      fiscalConfig: nextConfig
    };

    const committed = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao atualizar configurações fiscais. Tente novamente.'
    );
    if (!committed) return;

    res.json(sanitizeFiscalConfigForResponse(nextConfig));
  });
});

// ==========================================
// BACKUP DIÁRIO & RESTAURAÇÃO
// ==========================================
function requireBackupPermission(req, res, next) {
  const currentDb = getDatabase();
  const users = Array.isArray(currentDb?.users) ? currentDb.users : [];
  const freshUser = req.user?.id ? users.find((u) => u && u.id === req.user.id) : null;
  const effectiveUser = freshUser || req.user;
  if (
    effectiveUser &&
    effectiveUser.role !== 'admin' &&
    effectiveUser.permissions &&
    effectiveUser.permissions.backup === false
  ) {
    return res.status(403).json({
      error: 'Você não possui permissão para executar ou restaurar backups.',
      code: 'FORBIDDEN_BACKUP_PERMISSION'
    });
  }
  next();
}

function timingSafeBearerEquals(authHeader, expectedSecret) {
  if (!authHeader || !expectedSecret) return false;
  const expected = `Bearer ${expectedSecret}`;
  const a = Buffer.from(String(authHeader), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

app.get('/api/backup/cron', async (req, res) => {
  const cronSecret = typeof process.env.CRON_SECRET === 'string' ? process.env.CRON_SECRET.trim() : '';
  if (!cronSecret) {
    return res.status(503).json({
      success: false,
      code: 'CRON_SECRET_NOT_CONFIGURED',
      error: 'CRON_SECRET não está configurado no servidor.'
    });
  }
  const authHeader = req.headers.authorization || '';
  if (!timingSafeBearerEquals(authHeader, cronSecret)) {
    return res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED_CRON',
      error: 'Autorização Cron inválida.'
    });
  }
  const db = getDatabase();
  if (db?.backupSettings && db.backupSettings.autoDailyBackup === false) {
    return res.json({
      success: true,
      skipped: true,
      code: 'AUTO_BACKUP_DISABLED',
      message: 'Backup automático diário está desativado nas configurações.'
    });
  }
  const result = await executeBackup('automatico', {
    source: 'vercel-cron',
    createdBy: 'vercel-cron'
  });
  if (result.success) {
    return res.json(result);
  }
  return res.status(result.statusCode || 500).json(result);
});

app.get('/api/backup', requireAuth, async (req, res) => {
  const db = getDatabase();
  const settings = db.backupSettings || {};
  const effectiveBackupDirectory = resolveBackupDirectory(settings);
  const physicalFiles = isSupabaseConfigured() || process.env.VERCEL ? [] : listPhysicalBackups(effectiveBackupDirectory);
  const cloudStatus = await getCloudBackupStatusSummary(db);

  res.json({
    settings,
    effectiveBackupDirectory,
    history: db.backupHistory || [],
    files: physicalFiles,
    cloudStatus
  });
});

app.post('/api/backup/run', requireAuth, requireBackupPermission, async (req, res) => {
  const { customDestination, passphrase } = req.body || {};
  const result = await executeBackup('manual', {
    customDestination,
    passphrase,
    force: true,
    createdBy: req.user?.username || 'admin'
  });
  if (result.success) {
    res.json(result);
  } else {
    res.status(result.statusCode || 500).json(result);
  }
});

app.post('/api/backup/export', requireAuth, requireBackupPermission, async (req, res) => {
  try {
    const { backupId, passphrase, includeMedia } = req.body || {};
    const exported = await buildPortableZipExport({
      backupId: backupId || null,
      passphrase: typeof passphrase === 'string' ? passphrase : '',
      includeMedia: includeMedia !== false
    });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
    res.setHeader('X-Backup-Id', exported.backupId);
    res.setHeader('X-Backup-Checksum-Sha256', exported.checksumSha256);
    res.setHeader('X-Backup-File-Name', exported.fileName);
    res.send(exported.zipBuffer);
  } catch (err) {
    res.status(err?.statusCode || 500).json({
      success: false,
      code: err?.code || 'BACKUP_EXPORT_FAILED',
      error: err?.message || 'Falha ao exportar pacote de backup.'
    });
  }
});

app.get('/api/backup/snapshots/:id/download', requireAuth, requireBackupPermission, async (req, res) => {
  try {
    const exported = await buildPortableZipExport({
      backupId: req.params.id,
      passphrase: '',
      includeMedia: req.query.includeMedia !== 'false'
    });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
    res.setHeader('X-Backup-Id', exported.backupId);
    res.setHeader('X-Backup-Checksum-Sha256', exported.checksumSha256);
    res.setHeader('X-Backup-File-Name', exported.fileName);
    res.send(exported.zipBuffer);
  } catch (err) {
    res.status(err?.statusCode || 500).json({
      success: false,
      code: err?.code || 'BACKUP_DOWNLOAD_FAILED',
      error: err?.message || 'Falha ao baixar snapshot de backup.'
    });
  }
});

app.post('/api/backup/local-sync', requireAuth, requireBackupPermission, async (req, res) => {
  try {
    const { backupId, folderName, status, errorMessage, fileName, sizeBytes } = req.body || {};
    const updated = await recordLocalSyncStatus({
      backupId,
      folderName,
      status: status === 'erro' ? 'erro' : 'sucesso',
      errorMessage,
      fileName,
      sizeBytes
    });
    res.json({ success: true, ...updated });
  } catch (err) {
    res.status(err?.statusCode || 500).json({
      success: false,
      error: err?.message || 'Falha ao registrar sincronização local.'
    });
  }
});

app.put('/api/backup/settings', requireAuth, requireBackupPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const body = req.body || {};
    const prevSettings = db.backupSettings || {};
    const nextSettings = {
      ...prevSettings,
      ...(body.autoDailyBackup !== undefined ? { autoDailyBackup: Boolean(body.autoDailyBackup) } : {}),
      ...(body.retainDays !== undefined ? { retainDays: Math.max(1, Math.min(365, Math.round(Number(body.retainDays) || 30))) } : {}),
      ...(typeof body.backupTime === 'string' && /^\d{2}:\d{2}$/.test(body.backupTime.trim())
        ? { backupTime: body.backupTime.trim() }
        : {}),
      ...(body.autoLocalSyncEnabled !== undefined ? { autoLocalSyncEnabled: Boolean(body.autoLocalSyncEnabled) } : {}),
      ...(typeof body.localDefaultFolderName === 'string'
        ? { localDefaultFolderName: body.localDefaultFolderName.trim().slice(0, 120) }
        : {}),
      ...(!isSupabaseConfigured() && !process.env.VERCEL && typeof body.backupDirectory === 'string'
        ? { backupDirectory: body.backupDirectory.trim() }
        : {})
    };
    const nextDb = {
      ...db,
      backupSettings: nextSettings
    };

    const committed = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao atualizar configurações de backup. Tente novamente.'
    );
    if (!committed) return;

    res.json(nextSettings);
  });
});

app.post('/api/backup/inspect', requireAuth, requireBackupPermission, async (req, res) => {
  try {
    const { source, backupId, fileBase64, fileName, passphrase, backupFilePath } = req.body || {};
    let fileBuffer = null;
    if (typeof fileBase64 === 'string' && fileBase64.trim()) {
      const cleanB64 = fileBase64.includes(',') ? fileBase64.split(',').pop() : fileBase64;
      fileBuffer = Buffer.from(cleanB64, 'base64');
    }
    const summary = await inspectBackupSource({
      source: source || (backupId ? 'cloud' : (fileBuffer ? 'upload' : 'path')),
      backupId,
      fileBuffer,
      fileName,
      backupFilePath,
      passphrase: typeof passphrase === 'string' ? passphrase : ''
    });
    res.json(summary);
  } catch (err) {
    res.status(err?.statusCode || 400).json({
      valid: false,
      code: err?.code || 'INVALID_BACKUP_FILE',
      error: err?.message || 'Não foi possível validar o arquivo de backup.'
    });
  }
});

app.post('/api/backup/restore', requireAuth, requireBackupPermission, requireAdminPassword, async (req, res) => {
  const { source, backupId, fileBase64, fileName, passphrase, backupFilePath } = req.body || {};
  let fileBuffer = null;
  if (typeof fileBase64 === 'string' && fileBase64.trim()) {
    const cleanB64 = fileBase64.includes(',') ? fileBase64.split(',').pop() : fileBase64;
    fileBuffer = Buffer.from(cleanB64, 'base64');
  }

  if (!backupId && !fileBuffer && !backupFilePath) {
    return res.status(400).json({ error: 'Selecione um snapshot da nuvem ou envie um arquivo de backup válido.' });
  }

  const result = await restoreBackup({
    source: source || (backupId ? 'cloud' : (fileBuffer ? 'upload' : 'path')),
    backupId,
    fileBuffer,
    fileName,
    backupFilePath,
    passphrase: typeof passphrase === 'string' ? passphrase : ''
  });
  if (result.success) {
    res.json(result);
  } else {
    res.status(result.statusCode || 500).json(result);
  }
});

// ==========================================
// VENDEDORES (CADASTRO PARA VENDAS E OS)
// ==========================================
app.get('/api/sellers', requireAuth, (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  res.json((db.sellers || []).map((s) => sanitizeSellerFinancialForUser(s, effectiveUser)));
});

app.post('/api/sellers', requireAuth, async (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  const canViewCommission = canViewFinancialCostsForUser(effectiveUser);
  const { name, nickname, document, phone, email, commissionRate, active, notes } = req.body || {};
  const cleanName = toUpper(name);
  if (!cleanName) {
    return res.status(400).json({ error: 'O nome do vendedor é obrigatório.' });
  }

  if (!db.sellers) db.sellers = [];
  const exists = db.sellers.some(s => toUpper(s.name) === cleanName);
  if (exists) {
    return res.status(409).json({ error: 'Já existe um vendedor cadastrado com este nome.' });
  }

  const newSeller = {
    id: `seller-${Date.now()}`,
    name: cleanName,
    nickname: toUpper(nickname),
    document: document ? String(document).trim() : '',
    phone: phone ? String(phone).trim() : '',
    email: email ? String(email).trim().toLowerCase() : '',
    commissionRate:
      canViewCommission && commissionRate !== undefined && commissionRate !== ''
        ? Number(commissionRate)
        : 0,
    active: active !== false,
    notes: toUpper(notes),
    createdAt: new Date().toISOString()
  };

  db.sellers.push(newSeller);
  await saveDatabase(db);
  res.status(201).json(sanitizeSellerFinancialForUser(newSeller, effectiveUser));
});

app.put('/api/sellers/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  const effectiveUser = resolveEffectiveUser(req);
  const canViewCommission = canViewFinancialCostsForUser(effectiveUser);
  if (!db.sellers) db.sellers = [];
  const index = db.sellers.findIndex(s => s.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Vendedor não encontrado.' });
  }

  const existing = db.sellers[index];
  const nextName = req.body.name !== undefined ? toUpper(req.body.name) : existing.name;
  if (!nextName) {
    return res.status(400).json({ error: 'O nome do vendedor é obrigatório.' });
  }

  const duplicate = db.sellers.some(s => s.id !== existing.id && toUpper(s.name) === nextName);
  if (duplicate) {
    return res.status(409).json({ error: 'Já existe outro vendedor cadastrado com este nome.' });
  }

  const updated = {
    ...existing,
    name: nextName,
    nickname: req.body.nickname !== undefined ? toUpper(req.body.nickname) : (existing.nickname || ''),
    document: req.body.document !== undefined ? String(req.body.document).trim() : (existing.document || ''),
    phone: req.body.phone !== undefined ? String(req.body.phone).trim() : (existing.phone || ''),
    email: req.body.email !== undefined ? String(req.body.email).trim().toLowerCase() : (existing.email || ''),
    commissionRate:
      canViewCommission && req.body.commissionRate !== undefined
        ? Number(req.body.commissionRate)
        : (existing.commissionRate || 0),
    active: req.body.active !== undefined ? Boolean(req.body.active) : (existing.active !== false),
    notes: req.body.notes !== undefined ? toUpper(req.body.notes) : (existing.notes || ''),
    updatedAt: new Date().toISOString()
  };

  db.sellers[index] = updated;

  // Sincroniza nome atualizado nos registros vinculados para manter consistência nos relatórios
  if (updated.name !== existing.name) {
    (db.sales || []).forEach(sale => {
      if (sale.sellerId === updated.id) {
        sale.sellerName = updated.name;
      }
    });
    (db.workOrders || []).forEach(os => {
      if (os.sellerId === updated.id) {
        os.sellerName = updated.name;
      }
    });
  }

  await saveDatabase(db);
  res.json(sanitizeSellerFinancialForUser(updated, effectiveUser));
});

app.delete('/api/sellers/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  if (!db.sellers) db.sellers = [];
  db.sellers = db.sellers.filter(s => s.id !== req.params.id);
  await saveDatabase(db);
  res.json({ success: true });
});

// ==========================================
// GASTOS E DESPESAS DA EMPRESA (MÓDULO FINANCEIRO)
// ==========================================

function normalizeExpense(exp) {
  if (!exp) return exp;
  const todayStr = getBrasiliaIsoDate();
  const date =
    (exp.date ? resolveBrasiliaDateOnly(exp.date) || exp.date.substring(0, 10) : undefined) ||
    (exp.createdAt ? resolveBrasiliaDateOnly(exp.createdAt) || exp.createdAt.substring(0, 10) : undefined) ||
    todayStr;
  const dueDate =
    (exp.dueDate ? resolveBrasiliaDateOnly(exp.dueDate) || exp.dueDate.substring(0, 10) : undefined) ||
    date;

  // Resolução de status com retrocompatibilidade:
  // Registros antigos sem status são considerados 'pago' para preservar o histórico
  let status = exp.status;
  if (!status) {
    status = 'pago';
  } else if (status === 'pendente') {
    // Dinamicamente vencido se a data de vencimento for anterior a hoje
    if (dueDate < todayStr) {
      status = 'atrasado';
    }
  }

  return {
    ...exp,
    date,
    dueDate,
    paidDate: exp.paidDate ? (resolveBrasiliaDateOnly(exp.paidDate) || exp.paidDate) : (status === 'pago' ? date : undefined),
    status,
    costCenter: exp.costCenter || 'LOJA',
    supplierName: exp.supplierName || undefined,
    subcategory: exp.subcategory || undefined,
    paymentMethod: exp.paymentMethod || 'DINHEIRO',
    isRecurring: Boolean(exp.isRecurring),
    isInstallment: Boolean(exp.isInstallment)
  };
}

function requireExpensesPermission(req, res, next) {
  if (
    req.user &&
    req.user.role !== 'admin' &&
    req.user.permissions &&
    req.user.permissions.expenses === false
  ) {
    return res.status(403).json({
      error: 'Você não possui permissão para acessar ou movimentar o módulo Financeiro (Despesas e Contas a Receber).',
      code: 'FORBIDDEN_EXPENSES_PERMISSION'
    });
  }
  next();
}

app.use('/api/expenses', requireAuth, requireExpensesPermission);

app.get('/api/expenses', requireAuth, requireExpensesPermission, (req, res) => {
  const db = getDatabase();
  const list = db.expenses || [];
  const normalized = list.map(normalizeExpense);
  const sorted = [...normalized].sort((a, b) => {
    const dateA = new Date(a.dueDate || a.date || a.createdAt || 0).getTime();
    const dateB = new Date(b.dueDate || b.date || b.createdAt || 0).getTime();
    return dateB - dateA;
  });
  res.json(sorted);
});

app.post('/api/expenses', requireAuth, requireExpensesPermission, async (req, res) => {
  const db = getDatabase();
  const {
    description,
    amount,
    category,
    subcategory,
    date,
    dueDate,
    paidDate,
    status: initialStatus,
    sellerId,
    sellerName,
    supplierName,
    costCenter,
    paymentMethod,
    paidAmount,
    notes,
    receiptUrl,
    isRecurring,
    recurringFrequency,
    recurringGroupId,
    isInstallment,
    installmentNumber,
    totalInstallments,
    installmentGroupId
  } = req.body || {};

  const cleanDesc = toUpper(description);
  if (!cleanDesc) {
    return res.status(400).json({ error: 'A descrição do gasto é obrigatória.' });
  }

  const numAmount = Math.max(0, Number(amount || 0));
  if (numAmount <= 0) {
    return res.status(400).json({ error: 'O valor do gasto deve ser maior que zero.' });
  }

  const todayStr = getBrasiliaIsoDate();
  const cleanDate = date || todayStr;
  const cleanDueDate = dueDate || cleanDate;

  let resolvedSellerName = '';
  if (sellerId) {
    const sObj = (db.sellers || []).find(s => s.id === sellerId);
    if (sObj) resolvedSellerName = sObj.name;
    else if (sellerName) resolvedSellerName = toUpper(sellerName);
  } else if (sellerName) {
    resolvedSellerName = toUpper(sellerName);
  }

  let resolvedStatus = initialStatus;
  if (!resolvedStatus) {
    resolvedStatus = paidDate ? 'pago' : 'pendente';
  }
  if (resolvedStatus === 'pendente' && cleanDueDate < todayStr) {
    resolvedStatus = 'atrasado';
  }

  if (!db.expenses) db.expenses = [];
  const newExpense = {
    id: `exp-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    description: cleanDesc,
    amount: numAmount,
    category: category || 'outros',
    subcategory: subcategory ? toUpper(subcategory) : undefined,
    date: cleanDate,
    dueDate: cleanDueDate,
    paidDate: resolvedStatus === 'pago' ? (paidDate || cleanDate) : undefined,
    status: resolvedStatus,
    sellerId: sellerId || undefined,
    sellerName: resolvedSellerName || undefined,
    supplierName: supplierName ? toUpper(supplierName) : undefined,
    costCenter: costCenter ? toUpper(costCenter) : 'LOJA',
    paymentMethod: toUpper(paymentMethod, 'DINHEIRO'),
    paidAmount: paidAmount !== undefined ? Number(paidAmount) : undefined,
    notes: toUpper(notes),
    receiptUrl: receiptUrl || undefined,
    isRecurring: Boolean(isRecurring),
    recurringFrequency: recurringFrequency || undefined,
    recurringGroupId: recurringGroupId || undefined,
    isInstallment: Boolean(isInstallment),
    installmentNumber: installmentNumber !== undefined ? Number(installmentNumber) : undefined,
    totalInstallments: totalInstallments !== undefined ? Number(totalInstallments) : undefined,
    installmentGroupId: installmentGroupId || undefined,
    createdAt: new Date().toISOString()
  };

  db.expenses.unshift(newExpense);
  await saveDatabase(db);
  res.status(201).json(normalizeExpense(newExpense));
});

// Ação Rápida: Dar baixa / Marcar como pago
app.put('/api/expenses/:id/pay', requireAuth, requireExpensesPermission, async (req, res) => {
  const db = getDatabase();
  if (!db.expenses) db.expenses = [];
  const index = db.expenses.findIndex(e => e.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Gasto não encontrado.' });
  }

  const existing = db.expenses[index];
  if (existing.receiptUrl && req.body && req.body.receiptUrl !== undefined && existing.receiptUrl !== req.body.receiptUrl) {
    try {
      const otherExpenses = db.expenses.filter(e => e.id !== existing.id);
      await deleteReceiptFile(existing.receiptUrl, otherExpenses);
    } catch (err) {
      console.error('[Receipt Cleanup Warning]', err.message);
    }
  }
  const { paidDate, paymentMethod, paidAmount, notes } = req.body || {};
  const todayStr = getBrasiliaIsoDate();

  const updated = {
    ...existing,
    status: 'pago',
    paidDate: paidDate || todayStr,
    paymentMethod: paymentMethod ? toUpper(paymentMethod) : (existing.paymentMethod || 'DINHEIRO'),
    paidAmount: paidAmount !== undefined ? Number(paidAmount) : (existing.paidAmount ?? existing.amount),
    notes: notes !== undefined ? toUpper(notes) : existing.notes,
    updatedAt: new Date().toISOString()
  };

  db.expenses[index] = updated;
  await saveDatabase(db);
  res.json(normalizeExpense(updated));
});

// Cálculo de vencimento preservando o dia e ajustando para o último dia válido em meses mais curtos (ex: 31/01 -> 28/02)
function computeInstallmentDueDate(baseDateStr, installmentIndex) {
  if (installmentIndex === 0) return baseDateStr;
  const parts = baseDateStr.split('-').map(Number);
  const baseYear = parts[0];
  const baseMonth = parts[1];
  const baseDay = parts[2];
  const totalMonths = baseYear * 12 + (baseMonth - 1) + installmentIndex;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDaysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const targetDay = Math.min(baseDay, maxDaysInTargetMonth);
  const pad = (n) => String(n).padStart(2, '0');
  return `${targetYear}-${pad(targetMonth)}-${pad(targetDay)}`;
}

// Lançamento de Despesa Parcelada (Divide valor com soma exata de centavos)
app.post('/api/expenses/installments', requireAuth, requireExpensesPermission, async (req, res) => {
  const db = getDatabase();
  const {
    description,
    totalAmount,
    installmentsCount,
    firstDueDate,
    category,
    subcategory,
    supplierName,
    costCenter,
    paymentMethod,
    notes,
    receiptUrl,
    sellerId,
    sellerName
  } = req.body || {};

  const cleanDesc = toUpper(description);
  if (!cleanDesc) {
    return res.status(400).json({ error: 'A descrição da despesa parcelada é obrigatória.' });
  }

  const numTotal = Math.max(0, Number(totalAmount || 0));
  if (numTotal <= 0) {
    return res.status(400).json({ error: 'O valor total da despesa deve ser maior que zero.' });
  }

  const count = parseInt(installmentsCount || (req.body && req.body.totalInstallments), 10);
  if (!count || count < 2 || count > 60) {
    return res.status(400).json({ error: 'O número de parcelas deve ser entre 2 e 60.' });
  }

  const todayStr = getBrasiliaIsoDate();
  const baseDateStr = (firstDueDate && typeof firstDueDate === 'string' && firstDueDate.includes('-'))
    ? firstDueDate.substring(0, 10)
    : todayStr;

  // Cálculo de rateio exato em centavos para evitar qualquer perda ou ganho de centavo
  const totalCents = Math.round(numTotal * 100);
  const baseCents = Math.floor(totalCents / count);
  const remainderCents = totalCents % count;

  let resolvedSellerName = '';
  if (sellerId) {
    const sObj = (db.sellers || []).find(s => s.id === sellerId);
    if (sObj) resolvedSellerName = sObj.name;
    else if (sellerName) resolvedSellerName = toUpper(sellerName);
  } else if (sellerName) {
    resolvedSellerName = toUpper(sellerName);
  }

  const installmentGroupId = `inst-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const createdInstallments = [];

  for (let i = 1; i <= count; i++) {
    const installmentCents = baseCents + (i <= remainderCents ? 1 : 0);
    const installmentAmount = installmentCents / 100;

    const dueDateStr = computeInstallmentDueDate(baseDateStr, i - 1);

    const isPastDue = dueDateStr < todayStr;
    const instExpense = {
      id: `exp-${Date.now()}-${i}-${Math.random().toString(36).substring(2, 5)}`,
      description: `${cleanDesc} (${i}/${count})`,
      amount: installmentAmount,
      category: category || 'compra_mercadoria',
      subcategory: subcategory ? toUpper(subcategory) : undefined,
      date: todayStr,
      dueDate: dueDateStr,
      paidDate: undefined,
      status: isPastDue ? 'atrasado' : 'pendente',
      sellerId: sellerId || undefined,
      sellerName: resolvedSellerName || undefined,
      supplierName: supplierName ? toUpper(supplierName) : undefined,
      costCenter: costCenter ? toUpper(costCenter) : 'LOJA',
      paymentMethod: toUpper(paymentMethod, 'CARTÃO DE CRÉDITO'),
      notes: notes ? toUpper(notes) : `PARCELA ${i} DE ${count}`,
      isInstallment: true,
      installmentNumber: i,
      totalInstallments: count,
      installmentGroupId,
      receiptUrl: receiptUrl || undefined,
      createdAt: new Date().toISOString()
    };

    createdInstallments.push(instExpense);
  }

  if (!db.expenses) db.expenses = [];
  db.expenses.unshift(...createdInstallments);
  await saveDatabase(db);

  res.status(201).json({
    success: true,
    count,
    totalInstallments: count,
    installmentGroupId,
    groupId: installmentGroupId,
    installments: createdInstallments.map(normalizeExpense),
    expenses: createdInstallments.map(normalizeExpense)
  });
});

// Exclusão Controlada de Grupo de Parcelas (Exige senha de administrador)
app.delete('/api/expenses/installments-group/:groupId', requireAuth, requireExpensesPermission, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  const groupId = req.params.groupId;
  if (!db.expenses) db.expenses = [];
  const groupExpenses = db.expenses.filter(e => e.installmentGroupId === groupId);
  const remaining = db.expenses.filter(e => e.installmentGroupId !== groupId);

  for (const exp of groupExpenses) {
    if (exp.receiptUrl) {
      try {
        await deleteReceiptFile(exp.receiptUrl, remaining);
      } catch (err) {
        console.error('[Receipt Deletion Warning]', err.message);
      }
    }
  }

  const deletedCount = groupExpenses.length;
  db.expenses = remaining;
  await saveDatabase(db);
  res.json({ success: true, deletedCount });
});

// Geração Controlada de Despesas Recorrentes (Idempotente)
app.post('/api/expenses/recurring/generate', requireAuth, requireExpensesPermission, async (req, res) => {
  const db = getDatabase();
  const settings = db.storeSettings || {};
  const rules = settings.recurringExpenses || [];
  const targetMonth = req.body?.targetMonth || getBrasiliaYearMonth();
  const todayStr = getBrasiliaIsoDate();

  if (!db.expenses) db.expenses = [];
  const generated = [];

  for (const rule of rules) {
    if (!rule.active) continue;

    const exists = db.expenses.some(
      e => e.recurringGroupId === rule.id && (e.dueDate || e.date || '').startsWith(targetMonth)
    );

    if (!exists) {
      const day = Math.min(Math.max(1, Number(rule.dueDay || 1)), 28);
      const dayStr = String(day).padStart(2, '0');
      const dueDateStr = `${targetMonth}-${dayStr}`;
      const isPast = dueDateStr < todayStr;

      const newExp = {
        id: `exp-rec-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        description: toUpper(rule.description),
        amount: Number(rule.amount || 0),
        category: rule.category || 'outros',
        subcategory: rule.subcategory ? toUpper(rule.subcategory) : undefined,
        date: todayStr,
        dueDate: dueDateStr,
        paidDate: undefined,
        status: isPast ? 'atrasado' : 'pendente',
        supplierName: rule.supplierName ? toUpper(rule.supplierName) : undefined,
        costCenter: rule.costCenter ? toUpper(rule.costCenter) : 'LOJA',
        paymentMethod: toUpper(rule.paymentMethod, 'BOLETO'),
        notes: rule.notes ? toUpper(rule.notes) : `DESPESA FIXA RECORRENTE (${targetMonth})`,
        isRecurring: true,
        recurringGroupId: rule.id,
        createdAt: new Date().toISOString()
      };

      generated.push(newExp);
    }
  }

  if (generated.length > 0) {
    db.expenses.unshift(...generated);
    await saveDatabase(db);
  }

  res.json({
    success: true,
    targetMonth,
    generatedCount: generated.length,
    expenses: generated.map(normalizeExpense)
  });
});

// Upload Seguro de Comprovante de Despesa (Local e Supabase Storage)
app.post('/api/expenses/upload-receipt', requireAuth, requireExpensesPermission, async (req, res) => {
  try {
    const { base64, dataUrl, filename, originalName } = req.body || {};
    const filePayload = base64 || dataUrl;
    if (!filePayload) {
      return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
    }

    const matches = filePayload.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
    const dataBuffer = matches ? Buffer.from(matches[2], 'base64') : Buffer.from(filePayload, 'base64');
    const inputName = filename || originalName || 'comprovante.jpg';
    const mimeType = matches ? matches[1] : undefined;

    const result = await saveReceiptFile({
      buffer: dataBuffer,
      originalName: inputName,
      mimeType,
      username: req.user?.username
    });

    res.status(201).json(result);
  } catch (err) {
    console.error('[Receipt Upload Error]', err.message);
    res.status(400).json({ error: err.message || 'Falha ao salvar comprovante da despesa.' });
  }
});

// Servir Comprovante de Despesa Protegido por Autenticação (Local e Supabase Storage)
app.get('/api/expenses/receipts/:filename', requireAuth, requireExpensesPermission, async (req, res) => {
  try {
    const filename = req.params.filename;
    const fileData = await getReceiptFile(filename);

    res.setHeader('Content-Type', fileData.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Length', fileData.size);
    res.send(fileData.buffer);
  } catch (err) {
    res.status(404).json({ error: 'Comprovante não encontrado.' });
  }
});

app.put('/api/expenses/:id', requireAuth, requireExpensesPermission, async (req, res) => {
  const db = getDatabase();
  if (!db.expenses) db.expenses = [];
  const index = db.expenses.findIndex(e => e.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Gasto não encontrado.' });
  }

  const existing = db.expenses[index];
  const {
    description,
    amount,
    category,
    subcategory,
    date,
    dueDate,
    paidDate,
    status,
    sellerId,
    sellerName,
    supplierName,
    costCenter,
    paymentMethod,
    paidAmount,
    notes,
    receiptUrl,
    isRecurring,
    recurringFrequency,
    recurringGroupId,
    isInstallment,
    installmentNumber,
    totalInstallments,
    installmentGroupId
  } = req.body || {};

  const cleanDesc = description !== undefined ? toUpper(description) : existing.description;
  if (!cleanDesc) {
    return res.status(400).json({ error: 'A descrição do gasto é obrigatória.' });
  }

  const numAmount = amount !== undefined ? Math.max(0, Number(amount)) : existing.amount;

  let resolvedSellerName = existing.sellerName;
  const nextSellerId = sellerId !== undefined ? (sellerId || undefined) : existing.sellerId;
  if (sellerId !== undefined) {
    if (sellerId) {
      const sObj = (db.sellers || []).find(s => s.id === sellerId);
      resolvedSellerName = sObj ? sObj.name : toUpper(sellerName);
    } else {
      resolvedSellerName = undefined;
    }
  }

  const cleanDate = date !== undefined ? date : existing.date;
  const cleanDueDate = dueDate !== undefined ? dueDate : (existing.dueDate || cleanDate);

  let nextStatus = status !== undefined ? status : existing.status;
  if (!nextStatus) nextStatus = 'pago';

  const updated = {
    ...existing,
    description: cleanDesc,
    amount: numAmount,
    category: category !== undefined ? category : existing.category,
    subcategory: subcategory !== undefined ? (subcategory ? toUpper(subcategory) : undefined) : existing.subcategory,
    date: cleanDate,
    dueDate: cleanDueDate,
    paidDate: paidDate !== undefined ? paidDate : existing.paidDate,
    status: nextStatus,
    sellerId: nextSellerId,
    sellerName: resolvedSellerName,
    supplierName: supplierName !== undefined ? (supplierName ? toUpper(supplierName) : undefined) : existing.supplierName,
    costCenter: costCenter !== undefined ? toUpper(costCenter) : (existing.costCenter || 'LOJA'),
    paymentMethod: paymentMethod !== undefined ? toUpper(paymentMethod) : existing.paymentMethod,
    paidAmount: paidAmount !== undefined ? Number(paidAmount) : existing.paidAmount,
    notes: notes !== undefined ? toUpper(notes) : existing.notes,
    receiptUrl: receiptUrl !== undefined ? receiptUrl : existing.receiptUrl,
    isRecurring: isRecurring !== undefined ? Boolean(isRecurring) : existing.isRecurring,
    recurringFrequency: recurringFrequency !== undefined ? recurringFrequency : existing.recurringFrequency,
    recurringGroupId: recurringGroupId !== undefined ? recurringGroupId : existing.recurringGroupId,
    isInstallment: isInstallment !== undefined ? Boolean(isInstallment) : existing.isInstallment,
    installmentNumber: installmentNumber !== undefined ? Number(installmentNumber) : existing.installmentNumber,
    totalInstallments: totalInstallments !== undefined ? Number(totalInstallments) : existing.totalInstallments,
    installmentGroupId: installmentGroupId !== undefined ? installmentGroupId : existing.installmentGroupId,
    updatedAt: new Date().toISOString()
  };

  db.expenses[index] = updated;
  await saveDatabase(db);
  res.json(normalizeExpense(updated));
});

app.delete('/api/expenses/:id', requireAuth, requireExpensesPermission, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  if (!db.expenses) db.expenses = [];
  const existing = db.expenses.find(e => e.id === req.params.id);
  const remaining = db.expenses.filter(e => e.id !== req.params.id);

  if (existing && existing.receiptUrl) {
    try {
      await deleteReceiptFile(existing.receiptUrl, remaining);
    } catch (err) {
      console.error('[Receipt Deletion Warning]', err.message);
    }
  }

  db.expenses = remaining;
  await saveDatabase(db);
  res.json({ success: true });
});

// ==========================================
// EMPRESAS, PLANOS & PARQUE DE EQUIPAMENTOS (B2B)
// ==========================================

function normalizeCompanyRecord(comp) {
  if (!comp) return comp;
  const active = comp.active !== false;
  const planStatus = comp.planStatus || 'ativo';
  const countsForActiveMrr = active && planStatus === 'ativo';
  return {
    ...comp,
    active,
    planStatus,
    countsForActiveMrr
  };
}

function normalizeCompanyPlanRecord(plan) {
  if (!plan) return plan;
  return {
    ...plan,
    active: plan.active !== false
  };
}

function normalizeCompanyEquipmentRecord(eq) {
  if (!eq) return eq;
  const isInactive = eq.active === false || eq.status === 'baixado';
  return {
    ...eq,
    status: isInactive ? 'baixado' : (eq.status || 'operacional'),
    active: !isInactive
  };
}

function normalizeCompanyMaintenanceRecord(maint, companies = [], equipments = []) {
  if (!maint) return maint;
  const hasCompany = !maint.companyId || companies.some(c => c.id === maint.companyId);
  const hasEquipment = !maint.equipmentId || equipments.some(e => e.id === maint.equipmentId);
  return {
    ...maint,
    isOrphanCompany: !hasCompany,
    isOrphanEquipment: !hasEquipment
  };
}

function requireCompaniesPermission(req, res, next) {
  if (
    req.user &&
    req.user.role !== 'admin' &&
    req.user.permissions &&
    req.user.permissions.companies === false
  ) {
    return res.status(403).json({
      error: 'Você não possui permissão para acessar ou alterar o módulo Empresas e CRM.',
      code: 'FORBIDDEN_COMPANIES_PERMISSION'
    });
  }
  next();
}

function resolveDashboardContractAccess(user) {
  if (!user || user.role === 'admin' || !user.permissions) {
    return { canViewRealized: true, canViewReceivablesStatus: true };
  }
  const hasExpenses = user.permissions.expenses !== false;
  const hasReports = user.permissions.reports !== false;
  return {
    canViewRealized: hasExpenses || hasReports,
    canViewReceivablesStatus: hasExpenses
  };
}

function requireReportsOrExpensesPermission(req, res, next) {
  const access = resolveDashboardContractAccess(req.user);
  if (!access.canViewRealized) {
    return res.status(403).json({
      error: 'Você não possui permissão para consultar receitas realizadas de contratos (Relatórios/DRE ou Financeiro).',
      code: 'FORBIDDEN_REPORTS_OR_EXPENSES_PERMISSION'
    });
  }
  next();
}

async function commitTransactionalDb(txSaveFn, nextDb, expectedVersion, res, conflictMessage) {
  try {
    await txSaveFn(nextDb, expectedVersion);
    return true;
  } catch (err) {
    if (
      err &&
      (err.code === 'OCC_CONFLICT' ||
        (err.message && err.message.includes('CONFLITO_CONCORRENCIA')))
    ) {
      if (typeof invalidateDatabaseCache === 'function') {
        invalidateDatabaseCache();
      }
      res.status(409).json({
        success: false,
        error:
          conflictMessage ||
          'Conflito de concorrência ao salvar dados: outro processo alterou o registro simultaneamente. Recarregue e tente novamente.',
        code: 'OCC_CONFLICT'
      });
      return false;
    }
    // Fail-closed preservando cache e estado anterior em RAM em caso de erro de schema OCC ou falha de persistência
    res.status(503).json({
      success: false,
      error:
        (err && err.message) ||
        'Falha ao persistir os dados no banco. Nenhuma alteração foi aplicada em memória.',
      code: (err && err.code) || 'PERSISTENCE_FAILED'
    });
    return false;
  }
}

app.use(
  [
    '/api/companies',
    '/api/company-plans',
    '/api/company-contracts',
    '/api/company-equipments',
    '/api/company-maintenances',
    '/api/crm'
  ],
  requireAuth,
  requireCompaniesPermission
);

const VALID_COMPANY_PLAN_STATUSES = new Set(['ativo', 'em_negociacao', 'suspenso', 'cancelado']);

function validateCompanyPlanStatus(rawPlanStatus) {
  if (typeof rawPlanStatus !== 'string') {
    return {
      ok: false,
      error: 'Status do contrato inválido. Valores permitidos: ativo, em_negociacao, suspenso ou cancelado.',
      code: 'INVALID_PLAN_STATUS'
    };
  }
  const normalized = rawPlanStatus.trim();
  if (!normalized || !VALID_COMPANY_PLAN_STATUSES.has(normalized)) {
    return {
      ok: false,
      error: 'Status do contrato inválido. Valores permitidos: ativo, em_negociacao, suspenso ou cancelado.',
      code: 'INVALID_PLAN_STATUS'
    };
  }
  return { ok: true, value: normalized };
}

// 1. EMPRESAS
app.get('/api/companies', requireAuth, (req, res) => {
  const db = getDatabase();
  let list = (db.companies || []).map(normalizeCompanyRecord);
  if (req.query.activeOnly === 'true') {
    list = list.filter(c => c.active !== false);
  }
  const sorted = [...list].sort((a, b) => (a.corporateName || '').localeCompare(b.corporateName || ''));
  res.json(sorted);
});

app.post('/api/companies', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingCompanies = Array.isArray(db.companies) ? db.companies : [];
    const body = req.body || {};
    const corporateName = toUpper(body.corporateName);
    if (!corporateName) {
      return res.status(400).json({ error: 'A Razão Social da empresa é obrigatória.' });
    }

    const rawCnpj = body.cnpj !== undefined ? String(body.cnpj).trim() : '';
    let normalizedCnpj = '';

    if (rawCnpj !== '') {
      const validation = validateCnpjValue(rawCnpj);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.error, code: 'INVALID_CNPJ' });
      }
      normalizedCnpj = validation.normalized;

      const duplicate = existingCompanies.find(c => c && cleanCnpjValue(c.cnpj) === normalizedCnpj);
      if (duplicate) {
        return res.status(409).json({
          error: `Já existe uma empresa cadastrada com este CNPJ: ${duplicate.tradeName || duplicate.corporateName}.`,
          code: 'DUPLICATE_CNPJ',
          existingCompanyId: duplicate.id
        });
      }
    }

    const nowIso = new Date().toISOString();
    const initialActive = body.active !== false;
    let initialPlanStatus = 'ativo';
    if (body.planStatus !== undefined) {
      const planStatusValidation = validateCompanyPlanStatus(body.planStatus);
      if (!planStatusValidation.ok) {
        return res.status(400).json({
          error: planStatusValidation.error,
          code: planStatusValidation.code
        });
      }
      initialPlanStatus = planStatusValidation.value;
    }
    if (!initialActive && (initialPlanStatus === 'ativo' || initialPlanStatus === 'em_negociacao')) {
      initialPlanStatus = 'cancelado';
    }

    const newCompany = {
      id: `comp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      cnpj: normalizedCnpj,
      corporateName,
      tradeName: toUpper(body.tradeName) || corporateName,
      stateRegistration: toUpper(body.stateRegistration),
      municipalRegistration: toUpper(body.municipalRegistration),
      cnae: body.cnae ? toUpper(body.cnae) : undefined,
      porte: body.porte ? toUpper(body.porte) : undefined,
      legalNature: body.legalNature ? toUpper(body.legalNature) : undefined,
      openingDate: body.openingDate || undefined,
      contactName: toUpper(body.contactName) || 'RESPONSÁVEL',
      contactRole: toUpper(body.contactRole),
      contactPhone: (body.contactPhone || '').trim(),
      contactWhatsapp: (body.contactWhatsapp || '').trim(),
      contactEmail: (body.contactEmail || '').trim().toLowerCase(),
      street: toUpper(body.street),
      number: toUpper(body.number),
      complement: toUpper(body.complement),
      neighborhood: toUpper(body.neighborhood),
      city: toUpper(body.city),
      state: toUpper(body.state),
      cep: (body.cep || '').trim(),
      planId: body.planId || undefined,
      planName: body.planName || undefined,
      planStatus: initialPlanStatus,
      planValue: Math.max(0, Number(body.planValue || 0)),
      billingDay: Math.max(1, Math.min(31, Number(body.billingDay || 10))),
      contractStartDate: body.contractStartDate || nowIso.substring(0, 10),
      contractEndDate: body.contractEndDate || undefined,
      notes: toUpper(body.notes),
      customerId: body.customerId || undefined,
      active: initialActive,
      inactivatedAt: !initialActive ? (body.inactivatedAt || nowIso) : undefined,
      inactivationReason: !initialActive && body.inactivationReason ? toUpper(body.inactivationReason) : undefined,
      createdAt: nowIso
    };

    const nextCompanies = [...existingCompanies, newCompany];
    const nextDb = { ...db, companies: nextCompanies };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao cadastrar empresa. Tente novamente.'
    );
    if (!saved) return;

    res.status(201).json(normalizeCompanyRecord(newCompany));
  });
});

app.put('/api/companies/:id', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingCompanies = Array.isArray(db.companies) ? db.companies : [];
    const index = existingCompanies.findIndex(c => c && c.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    const existing = existingCompanies[index];
    const body = req.body || {};

    const corporateName = body.corporateName !== undefined ? toUpper(body.corporateName) : existing.corporateName;
    if (!corporateName) {
      return res.status(400).json({ error: 'A Razão Social da empresa é obrigatória.' });
    }

    let nextCnpj = existing.cnpj || '';
    if (body.cnpj !== undefined) {
      const rawCnpj = String(body.cnpj || '').trim();
      if (rawCnpj === '') {
        nextCnpj = '';
      } else {
        const validation = validateCnpjValue(rawCnpj);
        if (!validation.valid) {
          return res.status(400).json({ error: validation.error, code: 'INVALID_CNPJ' });
        }
        const duplicate = existingCompanies.find(
          c => c && c.id !== existing.id && cleanCnpjValue(c.cnpj) === validation.normalized
        );
        if (duplicate) {
          return res.status(409).json({
            error: `Já existe outra empresa cadastrada com este CNPJ: ${duplicate.tradeName || duplicate.corporateName}.`,
            code: 'DUPLICATE_CNPJ',
            existingCompanyId: duplicate.id
          });
        }
        nextCnpj = validation.normalized;
      }
    }

    const nowIso = new Date().toISOString();
    const wasActive = existing.active !== false;
    const nextActive = body.active !== undefined ? Boolean(body.active) : wasActive;

    if (!nextActive) {
      const activeContractsCount = (db.companyContracts || []).filter(
        c => c && c.companyId === existing.id && c.status === 'ativo'
      ).length;
      if (activeContractsCount > 0) {
        return res.status(409).json({
          error: `Não é possível inativar a empresa porque existem ${activeContractsCount} contrato(s) ativo(s) vinculados a ela. Suspenda ou cancele os contratos ativos antes de inativar a empresa.`,
          code: 'HAS_ACTIVE_CONTRACTS',
          dependencies: { activeContracts: activeContractsCount }
        });
      }
    }

    let nextPlanStatus = existing.planStatus;
    if (body.planStatus !== undefined) {
      const planStatusValidation = validateCompanyPlanStatus(body.planStatus);
      if (!planStatusValidation.ok) {
        return res.status(400).json({
          error: planStatusValidation.error,
          code: planStatusValidation.code
        });
      }
      nextPlanStatus = planStatusValidation.value;
    }
    let nextInactivatedAt = existing.inactivatedAt;
    let nextInactivationReason = existing.inactivationReason;

    if (!nextActive) {
      nextInactivatedAt = body.inactivatedAt || existing.inactivatedAt || nowIso;
      if (body.inactivationReason !== undefined) {
        nextInactivationReason = toUpper(body.inactivationReason);
      }
      if (
        body.planStatus === undefined &&
        (nextPlanStatus === 'ativo' || nextPlanStatus === 'em_negociacao' || nextPlanStatus === undefined)
      ) {
        nextPlanStatus = 'cancelado';
      }
    } else {
      nextInactivatedAt = undefined;
      nextInactivationReason = undefined;
      if (!wasActive && body.planStatus === undefined && existing.planStatus === 'cancelado') {
        nextPlanStatus = 'ativo';
      }
    }

    const updated = {
      ...existing,
      cnpj: nextCnpj,
      corporateName,
      tradeName: body.tradeName !== undefined ? toUpper(body.tradeName) : existing.tradeName,
      stateRegistration: body.stateRegistration !== undefined ? toUpper(body.stateRegistration) : existing.stateRegistration,
      municipalRegistration: body.municipalRegistration !== undefined ? toUpper(body.municipalRegistration) : existing.municipalRegistration,
      cnae: body.cnae !== undefined ? (body.cnae ? toUpper(body.cnae) : undefined) : existing.cnae,
      porte: body.porte !== undefined ? (body.porte ? toUpper(body.porte) : undefined) : existing.porte,
      legalNature: body.legalNature !== undefined ? (body.legalNature ? toUpper(body.legalNature) : undefined) : existing.legalNature,
      openingDate: body.openingDate !== undefined ? body.openingDate : existing.openingDate,
      contactName: body.contactName !== undefined ? toUpper(body.contactName) : existing.contactName,
      contactRole: body.contactRole !== undefined ? toUpper(body.contactRole) : existing.contactRole,
      contactPhone: body.contactPhone !== undefined ? (body.contactPhone || '').trim() : existing.contactPhone,
      contactWhatsapp: body.contactWhatsapp !== undefined ? (body.contactWhatsapp || '').trim() : existing.contactWhatsapp,
      contactEmail: body.contactEmail !== undefined ? (body.contactEmail || '').trim().toLowerCase() : existing.contactEmail,
      street: body.street !== undefined ? toUpper(body.street) : existing.street,
      number: body.number !== undefined ? toUpper(body.number) : existing.number,
      complement: body.complement !== undefined ? toUpper(body.complement) : existing.complement,
      neighborhood: body.neighborhood !== undefined ? toUpper(body.neighborhood) : existing.neighborhood,
      city: body.city !== undefined ? toUpper(body.city) : existing.city,
      state: body.state !== undefined ? toUpper(body.state) : existing.state,
      cep: body.cep !== undefined ? (body.cep || '').trim() : existing.cep,
      planId: body.planId !== undefined ? body.planId : existing.planId,
      planName: body.planName !== undefined ? body.planName : existing.planName,
      planStatus: nextPlanStatus,
      planValue: body.planValue !== undefined ? Math.max(0, Number(body.planValue)) : existing.planValue,
      billingDay: body.billingDay !== undefined ? Math.max(1, Math.min(31, Number(body.billingDay))) : existing.billingDay,
      contractStartDate: body.contractStartDate !== undefined ? body.contractStartDate : existing.contractStartDate,
      contractEndDate: body.contractEndDate !== undefined ? body.contractEndDate : existing.contractEndDate,
      notes: body.notes !== undefined ? toUpper(body.notes) : existing.notes,
      customerId: body.customerId !== undefined ? (body.customerId || undefined) : existing.customerId,
      active: nextActive,
      inactivatedAt: nextInactivatedAt,
      inactivationReason: nextInactivationReason,
      updatedAt: nowIso
    };

    const nextCompanies = existingCompanies.map((c, idx) => (idx === index ? updated : c));
    const displayCompanyName = updated.tradeName || updated.corporateName;
    const nextEquipments = Array.isArray(db.companyEquipments)
      ? db.companyEquipments.map(eq =>
          eq && eq.companyId === updated.id ? { ...eq, companyName: displayCompanyName } : eq
        )
      : db.companyEquipments;

    const nextDb = {
      ...db,
      companies: nextCompanies,
      ...(nextEquipments !== undefined ? { companyEquipments: nextEquipments } : {})
    };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao atualizar empresa. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json(normalizeCompanyRecord(updated));
  });
});

app.delete('/api/companies/:id', requireAuth, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingCompanies = Array.isArray(db.companies) ? db.companies : [];
    const targetId = req.params.id;
    const existing = existingCompanies.find(c => c && c.id === targetId);
    if (!existing) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }

    const eqCount = (db.companyEquipments || []).filter(e => e && e.companyId === targetId).length;
    const maintCount = (db.companyMaintenances || []).filter(m => m && m.companyId === targetId).length;
    const crmCount = (db.crmOpportunities || []).filter(
      o => o && (o.companyId === targetId || o.convertedCompanyId === targetId)
    ).length;
    const contractsCount = (db.companyContracts || []).filter(c => c && c.companyId === targetId).length;
    const receivablesCount = (db.receivables || []).filter(r => r && r.companyId === targetId).length;
    if (eqCount > 0 || maintCount > 0 || crmCount > 0 || contractsCount > 0 || receivablesCount > 0) {
      const depParts = [];
      if (eqCount > 0) depParts.push(`${eqCount} equipamento(s)`);
      if (maintCount > 0) depParts.push(`${maintCount} manutenção(ões)`);
      if (crmCount > 0) depParts.push(`${crmCount} oportunidade(s) do CRM`);
      if (contractsCount > 0) depParts.push(`${contractsCount} contrato(s)`);
      if (receivablesCount > 0) depParts.push(`${receivablesCount} cobrança(s)`);
      const depSummary =
        depParts.length === 1
          ? depParts[0]
          : `${depParts.slice(0, -1).join(', ')} e ${depParts[depParts.length - 1]}`;
      return res.status(409).json({
        error: `Não é possível excluir a empresa porque há vínculo com ${depSummary}. Utilize a opção Inativar para preservar os históricos e vínculos.`,
        code: 'HAS_DEPENDENCIES',
        dependencies: {
          equipments: eqCount,
          maintenances: maintCount,
          crmOpportunities: crmCount,
          ...(contractsCount > 0 ? { contracts: contractsCount } : {}),
          ...(receivablesCount > 0 ? { receivables: receivablesCount } : {})
        }
      });
    }

    const nextCompanies = existingCompanies.filter(c => c && c.id !== targetId);
    const nextDb = { ...db, companies: nextCompanies };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao excluir empresa. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json({ success: true });
  });
});

// 2. PLANOS CORPORATIVOS
app.get('/api/company-plans', requireAuth, (req, res) => {
  const db = getDatabase();
  let list = (db.companyPlans || []).map(normalizeCompanyPlanRecord);
  if (req.query.activeOnly === 'true') {
    list = list.filter(p => p.active !== false);
  }
  res.json(list);
});

app.post('/api/company-plans', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingPlans = Array.isArray(db.companyPlans) ? db.companyPlans : [];
    const body = req.body || {};
    const name = toUpper(body.name);
    if (!name) {
      return res.status(400).json({ error: 'O nome do plano é obrigatório.' });
    }

    const newPlan = {
      id: `plan-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name,
      code: toUpper(body.code),
      description: body.description || '',
      monthlyFee: Math.max(0, Number(body.monthlyFee || 0)),
      billingCycle: body.billingCycle || 'mensal',
      slaHours: Number(body.slaHours || 24),
      equipmentLimit: Number(body.equipmentLimit || 0),
      preventiveVisitsPerMonth: Number(body.preventiveVisitsPerMonth || 1),
      includesRemoteSupport: body.includesRemoteSupport !== false,
      includesParts: Boolean(body.includesParts),
      coverageDetails: body.coverageDetails || '',
      active: body.active !== false,
      createdAt: new Date().toISOString()
    };

    const nextPlans = [...existingPlans, newPlan];
    const nextDb = { ...db, companyPlans: nextPlans };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao criar plano corporativo. Tente novamente.'
    );
    if (!saved) return;

    res.status(201).json(normalizeCompanyPlanRecord(newPlan));
  });
});

app.put('/api/company-plans/:id', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingPlans = Array.isArray(db.companyPlans) ? db.companyPlans : [];
    const index = existingPlans.findIndex(p => p && p.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Plano não encontrado.' });
    }

    const existing = existingPlans[index];
    const body = req.body || {};

    const updated = {
      ...existing,
      name: body.name !== undefined ? toUpper(body.name) : existing.name,
      code: body.code !== undefined ? toUpper(body.code) : existing.code,
      description: body.description !== undefined ? body.description : existing.description,
      monthlyFee: body.monthlyFee !== undefined ? Math.max(0, Number(body.monthlyFee)) : existing.monthlyFee,
      billingCycle: body.billingCycle !== undefined ? body.billingCycle : existing.billingCycle,
      slaHours: body.slaHours !== undefined ? Number(body.slaHours) : existing.slaHours,
      equipmentLimit: body.equipmentLimit !== undefined ? Number(body.equipmentLimit) : existing.equipmentLimit,
      preventiveVisitsPerMonth: body.preventiveVisitsPerMonth !== undefined ? Number(body.preventiveVisitsPerMonth) : existing.preventiveVisitsPerMonth,
      includesRemoteSupport: body.includesRemoteSupport !== undefined ? Boolean(body.includesRemoteSupport) : existing.includesRemoteSupport,
      includesParts: body.includesParts !== undefined ? Boolean(body.includesParts) : existing.includesParts,
      coverageDetails: body.coverageDetails !== undefined ? body.coverageDetails : existing.coverageDetails,
      active: body.active !== undefined ? Boolean(body.active) : (existing.active !== false),
      updatedAt: new Date().toISOString()
    };

    const nextPlans = existingPlans.map((p, idx) => (idx === index ? updated : p));
    const nextDb = { ...db, companyPlans: nextPlans };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao atualizar plano corporativo. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json(normalizeCompanyPlanRecord(updated));
  });
});

app.delete('/api/company-plans/:id', requireAuth, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingPlans = Array.isArray(db.companyPlans) ? db.companyPlans : [];
    const targetId = req.params.id;
    const existing = existingPlans.find(p => p && p.id === targetId);
    if (!existing) {
      return res.status(404).json({ error: 'Plano não encontrado.' });
    }

    const linkedCompaniesCount = (db.companies || []).filter(c => c && c.planId === targetId).length;
    const linkedContractsCount = (db.companyContracts || []).filter(c => c && c.planId === targetId).length;
    if (linkedCompaniesCount > 0 || linkedContractsCount > 0) {
      const depParts = [];
      if (linkedCompaniesCount > 0) depParts.push(`${linkedCompaniesCount} empresa(s)`);
      if (linkedContractsCount > 0) depParts.push(`${linkedContractsCount} contrato(s)`);
      return res.status(409).json({
        error: `Não é possível excluir o plano porque existem ${depParts.join(' e ')} vinculados a ele. Utilize a opção Inativar plano.`,
        code: 'HAS_DEPENDENCIES',
        dependencies: {
          companies: linkedCompaniesCount,
          ...(linkedContractsCount > 0 ? { contracts: linkedContractsCount } : {})
        }
      });
    }

    const nextPlans = existingPlans.filter(p => p && p.id !== targetId);
    const nextDb = { ...db, companyPlans: nextPlans };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao excluir plano corporativo. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json({ success: true });
  });
});

// 2B. CONTRATOS DE EMPRESAS (FASE 3 - BLOCO 3.2)
function generateNextContractCode(contracts) {
  let maxNumber = 0;
  const usedCodes = new Set();
  for (const contract of contracts || []) {
    if (!contract || !contract.code) continue;
    const upperCode = String(contract.code).trim().toUpperCase();
    usedCodes.add(upperCode);
    const match = /^CTR-(\d+)$/.exec(upperCode);
    if (match) {
      const n = Number(match[1]);
      if (Number.isInteger(n) && n > maxNumber) {
        maxNumber = n;
      }
    }
  }
  let candidateNum = maxNumber + 1;
  let candidateCode = `CTR-${String(candidateNum).padStart(4, '0')}`;
  while (usedCodes.has(candidateCode)) {
    candidateNum += 1;
    candidateCode = `CTR-${String(candidateNum).padStart(4, '0')}`;
  }
  return candidateCode;
}

function normalizeIncludedServicesSnapshot(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const normalized = [];
  rawItems.forEach((item, idx) => {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (!trimmed) return;
      normalized.push({
        id: `srv-${Date.now()}-${idx}`,
        name: trimmed,
        quantity: 1,
        includedInBase: true
      });
      return;
    }
    if (!item || typeof item !== 'object') return;
    const name = String(item.name || '').trim();
    if (!name) return;
    const qtyRaw = Number(item.quantity);
    const quantity = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
    const entry = {
      id: String(item.id || `srv-${Date.now()}-${idx}`),
      name,
      quantity,
      includedInBase: item.includedInBase !== false
    };
    if (item.description !== undefined && String(item.description).trim()) {
      entry.description = String(item.description).trim();
    }
    if (item.unitPrice !== undefined && item.unitPrice !== null && item.unitPrice !== '') {
      const parsedPrice = Number(item.unitPrice);
      if (Number.isFinite(parsedPrice) && parsedPrice >= 0) {
        entry.unitPrice = Math.round(parsedPrice * 100) / 100;
      }
    }
    normalized.push(entry);
  });
  return normalized;
}

function buildPlanServicesSnapshot(plan) {
  if (!plan) return [];
  if (Array.isArray(plan.services) && plan.services.length > 0) {
    return normalizeIncludedServicesSnapshot(plan.services);
  }
  if (Array.isArray(plan.includedServices) && plan.includedServices.length > 0) {
    return normalizeIncludedServicesSnapshot(plan.includedServices);
  }
  const derived = [];
  if (plan.includesRemoteSupport !== false) {
    derived.push({
      id: `srv-plan-${plan.id}-remote`,
      name: 'Suporte Remoto',
      quantity: 1,
      includedInBase: true
    });
  }
  if (Number(plan.preventiveVisitsPerMonth || 0) > 0) {
    derived.push({
      id: `srv-plan-${plan.id}-preventive`,
      name: 'Visita Preventiva Mensal',
      quantity: Number(plan.preventiveVisitsPerMonth),
      includedInBase: true
    });
  }
  if (plan.includesParts) {
    derived.push({
      id: `srv-plan-${plan.id}-parts`,
      name: 'Cobertura de Peças',
      quantity: 1,
      includedInBase: true
    });
  }
  if (derived.length === 0 && plan.coverageDetails) {
    derived.push({
      id: `srv-plan-${plan.id}-coverage`,
      name: String(plan.coverageDetails).trim(),
      quantity: 1,
      includedInBase: true
    });
  }
  return derived;
}

function getContractDependencyCounts(db, contractId) {
  const maintenanceCount = (db.companyMaintenances || []).filter(
    m => m && m.contractId === contractId
  ).length;
  const financialCollections = [
    db.receivables,
    db.companyContractCharges,
    db.financialEntries,
    db.expenses
  ];
  let financialCount = 0;
  for (const collection of financialCollections) {
    if (Array.isArray(collection)) {
      financialCount += collection.filter(item => item && item.contractId === contractId).length;
    }
  }
  return { maintenanceCount, financialCount };
}

function normalizeCompanyContractRecord(contract, db) {
  const companies = db.companies || [];
  const plans = db.companyPlans || [];
  const company = companies.find(c => c && c.id === contract.companyId);
  const plan = contract.planId ? plans.find(p => p && p.id === contract.planId) : undefined;
  const deps = getContractDependencyCounts(db, contract.id);
  const deleteCheck = canPhysicallyDeleteContract(contract, deps);
  const history = sortContractHistoryChronological(contract.history || [], 'asc');

  return {
    ...contract,
    history,
    includedServicesSnapshot: Array.isArray(contract.includedServicesSnapshot)
      ? contract.includedServicesSnapshot
      : [],
    currentCompanyName: company ? (company.tradeName || company.corporateName) : undefined,
    isOrphanCompany: !company,
    isOrphanPlan: Boolean(contract.planId && !plan),
    monthlyEquivalentValue: calculateMonthlyEquivalentValue(
      contract.billingAmount,
      contract.billingCycle,
      contract.customCycleMonths
    ),
    canDeletePhysically: deleteCheck.allowed
  };
}

function validateBillingCycleAndMonths(billingCycle, customCycleMonths) {
  if (!VALID_BILLING_CYCLES.includes(billingCycle)) {
    return {
      ok: false,
      error: `Periodicidade de cobrança inválida: ${billingCycle || '(vazia)'}.`
    };
  }
  if (billingCycle === 'personalizado') {
    const parsed = Number(customCycleMonths);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 120) {
      return {
        ok: false,
        error: 'Para periodicidade personalizada, informe customCycleMonths como inteiro entre 1 e 120.'
      };
    }
    return { ok: true, billingCycle, customCycleMonths: parsed };
  }
  return { ok: true, billingCycle, customCycleMonths: undefined };
}

async function commitContractsDb(db, nextContracts, res, expectedVersion) {
  const nextDb = {
    ...db,
    companyContracts: nextContracts
  };
  try {
    await saveDatabase(nextDb, expectedVersion);
    return true;
  } catch (err) {
    if (
      err &&
      (err.code === 'OCC_CONFLICT' ||
        (err.message && err.message.includes('CONFLITO_CONCORRENCIA')))
    ) {
      if (typeof invalidateDatabaseCache === 'function') {
        invalidateDatabaseCache();
      }
      res.status(409).json({
        success: false,
        error:
          'Conflito de concorrência ao salvar contrato: os dados foram alterados por outra requisição simultânea. Recarregue e tente novamente.',
        code: 'OCC_CONFLICT'
      });
      return false;
    }
    throw err;
  }
}

app.get('/api/company-contracts', requireAuth, (req, res) => {
  const db = getDatabase();
  let list = (db.companyContracts || []).map(c => normalizeCompanyContractRecord(c, db));

  if (req.query.companyId) {
    list = list.filter(c => c.companyId === req.query.companyId);
  }
  if (req.query.planId) {
    list = list.filter(c => c.planId === req.query.planId);
  }
  if (req.query.status) {
    list = list.filter(c => c.status === req.query.status);
  }
  if (req.query.billingCycle) {
    list = list.filter(c => c.billingCycle === req.query.billingCycle);
  }
  if (req.query.activeOnly === 'true') {
    list = list.filter(c => c.status === 'ativo');
  }
  if (req.query.search) {
    const q = String(req.query.search).trim().toLowerCase();
    if (q) {
      list = list.filter(c =>
        (c.code && c.code.toLowerCase().includes(q)) ||
        (c.title && c.title.toLowerCase().includes(q)) ||
        (c.companyNameSnapshot && c.companyNameSnapshot.toLowerCase().includes(q)) ||
        (c.currentCompanyName && c.currentCompanyName.toLowerCase().includes(q)) ||
        (c.planNameSnapshot && c.planNameSnapshot.toLowerCase().includes(q))
      );
    }
  }

  list.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
  res.json(list);
});

app.get('/api/company-contracts/:id', requireAuth, (req, res) => {
  const db = getDatabase();
  const existing = (db.companyContracts || []).find(c => c && c.id === req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Contrato não encontrado.' });
  }
  res.json(normalizeCompanyContractRecord(existing, db));
});

app.get('/api/company-contracts/:id/history', requireAuth, (req, res) => {
  const db = getDatabase();
  const existing = (db.companyContracts || []).find(c => c && c.id === req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Contrato não encontrado.' });
  }
  const order = req.query.order === 'desc' ? 'desc' : 'asc';
  res.json({
    contractId: existing.id,
    code: existing.code,
    history: sortContractHistoryChronological(existing.history || [], order)
  });
});

app.post('/api/company-contracts', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion }) => {
  const db = txGetDb();
  const expectedVersion = txGetVersion();
  const existingContracts = Array.isArray(db.companyContracts) ? db.companyContracts : [];
  const body = req.body || {};
  const clientRequestId = body.clientRequestId ? String(body.clientRequestId).trim() : undefined;

  if (clientRequestId) {
    const duplicateByRequest = existingContracts.find(
      c =>
        c &&
        (c.clientRequestId === clientRequestId ||
          (Array.isArray(c.history) &&
            c.history.some(evt => evt && evt.clientRequestId === clientRequestId)))
    );
    if (duplicateByRequest) {
      return res.status(200).json(normalizeCompanyContractRecord(duplicateByRequest, db));
    }
  }

  const companyId = String(body.companyId || '').trim();
  if (!companyId) {
    return res.status(400).json({ error: 'Selecione uma empresa para vincular o contrato.' });
  }
  const company = (db.companies || []).find(c => c && c.id === companyId);
  if (!company) {
    return res.status(404).json({ error: 'Empresa não encontrada.' });
  }

  const title = String(body.title || '').trim();
  if (!title) {
    return res.status(400).json({ error: 'O título do contrato é obrigatório.' });
  }

  const initialStatus = body.status !== undefined ? String(body.status).trim() : 'em_negociacao';
  if (!['em_negociacao', 'ativo'].includes(initialStatus)) {
    return res.status(400).json({
      error: 'Na criação, o contrato só pode iniciar como em_negociacao ou ativo.'
    });
  }
  if (initialStatus === 'ativo' && company.active === false) {
    return res.status(409).json({
      error: 'Não é possível criar contrato ativo para uma empresa inativa. Crie como Em negociação ou reative a empresa primeiro.',
      code: 'COMPANY_INACTIVE'
    });
  }

  let plan;
  if (body.planId !== undefined && body.planId !== null && String(body.planId).trim() !== '') {
    plan = (db.companyPlans || []).find(p => p && p.id === String(body.planId).trim());
    if (!plan) {
      return res.status(404).json({ error: 'Plano de referência não encontrado.' });
    }
  }

  const cycleCheck = validateBillingCycleAndMonths(
    body.billingCycle || 'mensal',
    body.customCycleMonths
  );
  if (!cycleCheck.ok) {
    return res.status(400).json({ error: cycleCheck.error });
  }

  const rawAmount =
    body.billingAmount !== undefined && body.billingAmount !== null
      ? Number(body.billingAmount)
      : (plan ? Number(plan.monthlyFee ?? plan.baseValue ?? 0) : NaN);
  if (!Number.isFinite(rawAmount) || rawAmount < 0) {
    return res.status(400).json({ error: 'Valor da cobrança inválido. Informe um valor numérico >= 0.' });
  }
  const billingAmount = Math.round(rawAmount * 100) / 100;

  const billingDay = Number(body.billingDay);
  if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 31) {
    return res.status(400).json({ error: 'Dia de vencimento inválido. Informe um inteiro entre 1 e 31.' });
  }

  const startDate = normalizeIsoDateOnly(body.startDate);
  if (!startDate) {
    return res.status(400).json({ error: 'Data de início (startDate) inválida ou ausente (formato YYYY-MM-DD).' });
  }

  let endDate;
  if (body.endDate !== undefined && body.endDate !== null && String(body.endDate).trim() !== '') {
    endDate = normalizeIsoDateOnly(body.endDate);
    if (!endDate) {
      return res.status(400).json({ error: 'Data de término (endDate) inválida (formato YYYY-MM-DD).' });
    }
    if (endDate < startDate) {
      return res.status(400).json({ error: 'A data de término não pode ser anterior à data de início.' });
    }
  }

  const includedServicesSnapshot =
    Array.isArray(body.includedServicesSnapshot)
      ? normalizeIncludedServicesSnapshot(body.includedServicesSnapshot)
      : buildPlanServicesSnapshot(plan);

  const nowIso = new Date().toISOString();
  const changedBy = (req.user && (req.user.username || req.user.name)) || 'sistema';
  const nextDueDate = calculateNextDueDate({
    startDate,
    billingCycle: cycleCheck.billingCycle,
    billingDay,
    customCycleMonths: cycleCheck.customCycleMonths,
    endDate
  });

  const contractId = 'ctr-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
  const creationEvent = {
    id: 'cevt-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
    type: 'criacao',
    timestamp: nowIso,
    changedBy,
    reason: 'Criação do contrato',
    effectiveDate: startDate,
    clientRequestId,
    newStatus: initialStatus,
    newBillingAmount: billingAmount,
    newBillingCycle: cycleCheck.billingCycle,
    newCustomCycleMonths: cycleCheck.customCycleMonths ?? null
  };

  const newContract = {
    id: contractId,
    code: generateNextContractCode(existingContracts),
    companyId: company.id,
    companyNameSnapshot: company.tradeName || company.corporateName,
    planId: plan ? plan.id : undefined,
    planNameSnapshot: plan ? plan.name : undefined,
    title,
    description: body.description ? String(body.description).trim() : undefined,
    status: initialStatus,
    billingCycle: cycleCheck.billingCycle,
    customCycleMonths: cycleCheck.customCycleMonths,
    billingAmount,
    billingDay,
    startDate,
    endDate,
    activatedAt: initialStatus === 'ativo' ? nowIso : undefined,
    nextDueDate,
    autoRenew: Boolean(body.autoRenew),
    includedServicesSnapshot,
    notes: body.notes ? String(body.notes).trim() : undefined,
    clientRequestId,
    createdBy: changedBy,
    createdAt: nowIso,
    updatedAt: nowIso,
    history: [creationEvent]
  };

  const nextContracts = [...existingContracts, newContract];
  const saved = await commitContractsDb(db, nextContracts, res, expectedVersion);
  if (!saved) return;

  res.status(201).json(normalizeCompanyContractRecord(newContract, { ...db, companyContracts: nextContracts }));
  });
});

app.put('/api/company-contracts/:id', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion }) => {
  const db = txGetDb();
  const expectedVersion = txGetVersion();
  const existingContracts = Array.isArray(db.companyContracts) ? db.companyContracts : [];
  const index = existingContracts.findIndex(c => c && c.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Contrato não encontrado.' });
  }

  const existing = existingContracts[index];
  const body = req.body || {};

  if (
    body.status !== undefined ||
    body.billingAmount !== undefined ||
    body.billingCycle !== undefined ||
    body.customCycleMonths !== undefined ||
    body.history !== undefined
  ) {
    return res.status(400).json({
      error:
        'Alterações de valor, periodicidade, status ou histórico não podem ser feitas via PUT direto. Utilize /adjust ou /status.',
      code: 'USE_DEDICATED_ENDPOINT'
    });
  }

  if (existing.status === 'cancelado' || existing.status === 'encerrado') {
    return res.status(409).json({
      error: `Contratos com status "${existing.status}" não permitem edição cadastral.`,
      code: 'CONTRACT_CLOSED'
    });
  }

  const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
  if (!nextTitle) {
    return res.status(400).json({ error: 'O título do contrato não pode ficar vazio.' });
  }

  let nextBillingDay = existing.billingDay;
  if (body.billingDay !== undefined) {
    const parsedDay = Number(body.billingDay);
    if (!Number.isInteger(parsedDay) || parsedDay < 1 || parsedDay > 31) {
      return res.status(400).json({ error: 'Dia de vencimento inválido. Informe um inteiro entre 1 e 31.' });
    }
    nextBillingDay = parsedDay;
  }

  let nextStartDate = existing.startDate;
  if (body.startDate !== undefined) {
    const parsedStart = normalizeIsoDateOnly(body.startDate);
    if (!parsedStart) {
      return res.status(400).json({ error: 'Data de início (startDate) inválida.' });
    }
    nextStartDate = parsedStart;
  }

  let nextEndDate = existing.endDate;
  if (body.endDate !== undefined) {
    if (body.endDate === null || String(body.endDate).trim() === '') {
      nextEndDate = undefined;
    } else {
      const parsedEnd = normalizeIsoDateOnly(body.endDate);
      if (!parsedEnd) {
        return res.status(400).json({ error: 'Data de término (endDate) inválida.' });
      }
      nextEndDate = parsedEnd;
    }
  }
  if (nextEndDate && nextEndDate < nextStartDate) {
    return res.status(400).json({ error: 'A data de término não pode ser anterior à data de início.' });
  }

  let nextPlanId = existing.planId;
  let nextPlanNameSnapshot = existing.planNameSnapshot;
  if (body.planId !== undefined) {
    if (body.planId === null || String(body.planId).trim() === '') {
      nextPlanId = undefined;
    } else {
      const plan = (db.companyPlans || []).find(p => p && p.id === String(body.planId).trim());
      if (!plan) {
        return res.status(404).json({ error: 'Plano de referência não encontrado.' });
      }
      nextPlanId = plan.id;
      nextPlanNameSnapshot = plan.name;
    }
  }

  const nextServices =
    body.includedServicesSnapshot !== undefined
      ? normalizeIncludedServicesSnapshot(body.includedServicesSnapshot)
      : existing.includedServicesSnapshot;

  const nowIso = new Date().toISOString();
  const changedBy = (req.user && (req.user.username || req.user.name)) || 'sistema';
  const nextDueDate = calculateNextDueDate({
    startDate: nextStartDate,
    billingCycle: existing.billingCycle,
    billingDay: nextBillingDay,
    customCycleMonths: existing.customCycleMonths,
    lastBilledPeriodKey: existing.lastBilledPeriodKey,
    endDate: nextEndDate
  });

  const updateEvent = {
    id: 'cevt-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
    type: 'atualizacao',
    timestamp: nowIso,
    changedBy,
    reason: 'Atualização de dados operacionais do contrato'
  };

  const updatedContract = {
    ...existing,
    // Snapshot da empresa permanece imutável após criação
    companyId: existing.companyId,
    companyNameSnapshot: existing.companyNameSnapshot,
    planId: nextPlanId,
    planNameSnapshot: nextPlanNameSnapshot,
    title: nextTitle,
    description:
      body.description !== undefined
        ? (String(body.description || '').trim() || undefined)
        : existing.description,
    billingDay: nextBillingDay,
    startDate: nextStartDate,
    endDate: nextEndDate,
    nextDueDate,
    autoRenew: body.autoRenew !== undefined ? Boolean(body.autoRenew) : existing.autoRenew,
    includedServicesSnapshot: nextServices,
    notes:
      body.notes !== undefined
        ? (String(body.notes || '').trim() || undefined)
        : existing.notes,
    updatedAt: nowIso,
    history: [...(existing.history || []), updateEvent]
  };

  const nextContracts = existingContracts.map((c, idx) => (idx === index ? updatedContract : c));
  const saved = await commitContractsDb(db, nextContracts, res, expectedVersion);
  if (!saved) return;

  res.json(normalizeCompanyContractRecord(updatedContract, { ...db, companyContracts: nextContracts }));
  });
});

app.post('/api/company-contracts/:id/adjust', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion }) => {
  const db = txGetDb();
  const expectedVersion = txGetVersion();
  const existingContracts = Array.isArray(db.companyContracts) ? db.companyContracts : [];
  const index = existingContracts.findIndex(c => c && c.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Contrato não encontrado.' });
  }

  const existing = existingContracts[index];
  const body = req.body || {};
  const clientRequestId = body.clientRequestId ? String(body.clientRequestId).trim() : undefined;

  if (
    clientRequestId &&
    Array.isArray(existing.history) &&
    existing.history.some(evt => evt && evt.clientRequestId === clientRequestId)
  ) {
    return res.status(200).json(normalizeCompanyContractRecord(existing, db));
  }

  if (existing.status === 'cancelado' || existing.status === 'encerrado') {
    return res.status(409).json({
      error: `Não é possível reajustar um contrato com status "${existing.status}".`,
      code: 'CONTRACT_CLOSED'
    });
  }

  const reason = String(body.reason || '').trim();
  if (!reason) {
    return res.status(400).json({ error: 'Informe o motivo do reajuste (reason).' });
  }

  const rawAmount = Number(body.billingAmount);
  if (!Number.isFinite(rawAmount) || rawAmount < 0) {
    return res.status(400).json({ error: 'Novo valor de cobrança inválido. Informe um número >= 0.' });
  }
  const newBillingAmount = Math.round(rawAmount * 100) / 100;

  const targetCycle = body.billingCycle !== undefined ? String(body.billingCycle).trim() : existing.billingCycle;
  const targetCustomMonths =
    targetCycle === 'personalizado'
      ? (body.customCycleMonths !== undefined ? body.customCycleMonths : existing.customCycleMonths)
      : undefined;
  const cycleCheck = validateBillingCycleAndMonths(targetCycle, targetCustomMonths);
  if (!cycleCheck.ok) {
    return res.status(400).json({ error: cycleCheck.error });
  }

  let effectiveDate = getBrasiliaIsoDate();
  if (body.effectiveDate !== undefined && String(body.effectiveDate).trim() !== '') {
    const parsedEffective = normalizeIsoDateOnly(body.effectiveDate);
    if (!parsedEffective) {
      return res.status(400).json({ error: 'Data de vigência do reajuste (effectiveDate) inválida.' });
    }
    effectiveDate = parsedEffective;
  }

  const amountChanged = Number(existing.billingAmount) !== newBillingAmount;
  const cycleChanged =
    existing.billingCycle !== cycleCheck.billingCycle ||
    Number(existing.customCycleMonths || 0) !== Number(cycleCheck.customCycleMonths || 0);

  if (!amountChanged && !cycleChanged) {
    return res.status(400).json({
      error: 'O reajuste precisa alterar o valor ou a periodicidade do contrato.',
      code: 'NO_CHANGES'
    });
  }

  const nowIso = new Date().toISOString();
  const changedBy = (req.user && (req.user.username || req.user.name)) || 'sistema';
  const nextDueDate = calculateNextDueDate({
    startDate: existing.startDate,
    billingCycle: cycleCheck.billingCycle,
    billingDay: existing.billingDay,
    customCycleMonths: cycleCheck.customCycleMonths,
    lastBilledPeriodKey: existing.lastBilledPeriodKey,
    endDate: existing.endDate
  });

  const adjustEvent = {
    id: 'cevt-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
    type: 'reajuste',
    timestamp: nowIso,
    changedBy,
    reason,
    effectiveDate,
    clientRequestId,
    previousBillingAmount: Number(existing.billingAmount),
    newBillingAmount,
    previousBillingCycle: existing.billingCycle,
    newBillingCycle: cycleCheck.billingCycle,
    previousCustomCycleMonths: existing.customCycleMonths ?? null,
    newCustomCycleMonths: cycleCheck.customCycleMonths ?? null,
    notes: body.notes ? String(body.notes).trim() : undefined
  };

  const updatedContract = {
    ...existing,
    billingAmount: newBillingAmount,
    billingCycle: cycleCheck.billingCycle,
    customCycleMonths: cycleCheck.customCycleMonths,
    nextDueDate,
    updatedAt: nowIso,
    history: [...(existing.history || []), adjustEvent]
  };

  const nextContracts = existingContracts.map((c, idx) => (idx === index ? updatedContract : c));
  const saved = await commitContractsDb(db, nextContracts, res, expectedVersion);
  if (!saved) return;

  res.json(normalizeCompanyContractRecord(updatedContract, { ...db, companyContracts: nextContracts }));
  });
});

app.post('/api/company-contracts/:id/status', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion }) => {
  const db = txGetDb();
  const expectedVersion = txGetVersion();
  const existingContracts = Array.isArray(db.companyContracts) ? db.companyContracts : [];
  const index = existingContracts.findIndex(c => c && c.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Contrato não encontrado.' });
  }

  const existing = existingContracts[index];
  const body = req.body || {};
  const clientRequestId = body.clientRequestId ? String(body.clientRequestId).trim() : undefined;

  if (
    clientRequestId &&
    Array.isArray(existing.history) &&
    existing.history.some(evt => evt && evt.clientRequestId === clientRequestId)
  ) {
    return res.status(200).json(normalizeCompanyContractRecord(existing, db));
  }

  const nextStatus = String(body.status || '').trim();
  if (!VALID_CONTRACT_STATUSES.includes(nextStatus)) {
    return res.status(400).json({ error: `Status de contrato inválido: ${nextStatus || '(vazio)'}.` });
  }

  if (!canTransitionContractStatus(existing.status, nextStatus)) {
    return res.status(400).json({
      error: `Transição de status inválida de "${existing.status}" para "${nextStatus}".`,
      code: 'INVALID_STATUS_TRANSITION'
    });
  }

  const reason = body.reason ? String(body.reason).trim() : undefined;
  if ((nextStatus === 'suspenso' || nextStatus === 'cancelado') && !reason) {
    return res.status(400).json({
      error: 'Informe o motivo para suspender ou cancelar o contrato.'
    });
  }

  let effectiveDate = getBrasiliaIsoDate();
  if (body.effectiveDate !== undefined && String(body.effectiveDate).trim() !== '') {
    const parsedEffective = normalizeIsoDateOnly(body.effectiveDate);
    if (!parsedEffective) {
      return res.status(400).json({ error: 'Data efetiva (effectiveDate) inválida.' });
    }
    effectiveDate = parsedEffective;
  }

  if (nextStatus === 'ativo') {
    const company = (db.companies || []).find(c => c && c.id === existing.companyId);
    if (!company) {
      return res.status(404).json({ error: 'Empresa vinculada ao contrato não foi encontrada.' });
    }
    if (company.active === false) {
      return res.status(409).json({
        error: 'Não é possível ativar contrato para uma empresa inativa. Reative a empresa primeiro.',
        code: 'COMPANY_INACTIVE'
      });
    }
  }

  const nowIso = new Date().toISOString();
  const changedBy = (req.user && (req.user.username || req.user.name)) || 'sistema';

  let eventType = 'mudanca_status';
  if (nextStatus === 'cancelado') {
    eventType = 'cancelamento';
  } else if (existing.status === 'suspenso' && nextStatus === 'ativo') {
    eventType = 'renovacao';
  }

  const statusEvent = {
    id: 'cevt-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
    type: eventType,
    timestamp: nowIso,
    changedBy,
    reason,
    effectiveDate,
    clientRequestId,
    previousStatus: existing.status,
    newStatus: nextStatus,
    notes: body.notes ? String(body.notes).trim() : undefined
  };

  const nextDueDate =
    nextStatus === 'cancelado' || nextStatus === 'encerrado'
      ? undefined
      : calculateNextDueDate({
          startDate: existing.startDate,
          billingCycle: existing.billingCycle,
          billingDay: existing.billingDay,
          customCycleMonths: existing.customCycleMonths,
          lastBilledPeriodKey: existing.lastBilledPeriodKey,
          endDate: existing.endDate
        });

  const updatedContract = {
    ...existing,
    status: nextStatus,
    activatedAt: nextStatus === 'ativo' ? (existing.activatedAt || nowIso) : existing.activatedAt,
    suspendedAt: nextStatus === 'suspenso' ? nowIso : existing.suspendedAt,
    canceledAt: nextStatus === 'cancelado' ? nowIso : existing.canceledAt,
    endedAt: nextStatus === 'encerrado' ? nowIso : existing.endedAt,
    nextDueDate,
    updatedAt: nowIso,
    history: [...(existing.history || []), statusEvent]
  };

  const nextContracts = existingContracts.map((c, idx) => (idx === index ? updatedContract : c));
  const saved = await commitContractsDb(db, nextContracts, res, expectedVersion);
  if (!saved) return;

  res.json(normalizeCompanyContractRecord(updatedContract, { ...db, companyContracts: nextContracts }));
  });
});

app.delete('/api/company-contracts/:id', requireAuth, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion }) => {
  const db = txGetDb();
  const expectedVersion = txGetVersion();
  const existingContracts = Array.isArray(db.companyContracts) ? db.companyContracts : [];
  const targetId = req.params.id;
  const existing = existingContracts.find(c => c && c.id === targetId);
  if (!existing) {
    return res.status(404).json({ error: 'Contrato não encontrado.' });
  }

  const deps = getContractDependencyCounts(db, targetId);
  const check = canPhysicallyDeleteContract(existing, deps);
  if (!check.allowed) {
    return res.status(409).json({
      error: check.reason,
      code: 'CONTRACT_HAS_HISTORY',
      dependencies: {
        maintenances: deps.maintenanceCount,
        financial: deps.financialCount
      }
    });
  }

  const nextContracts = existingContracts.filter(c => c && c.id !== targetId);
  const saved = await commitContractsDb(db, nextContracts, res, expectedVersion);
  if (!saved) return;

  res.json({ success: true });
  });
});

// 2C. CONTAS A RECEBER & MOTOR DE COBRANÇA (FASE 3 - BLOCO 3.4)
function generateNextReceivableCode(receivables) {
  let maxNumber = 0;
  const usedCodes = new Set();
  for (const rcv of receivables || []) {
    if (!rcv || !rcv.code) continue;
    const upperCode = String(rcv.code).trim().toUpperCase();
    usedCodes.add(upperCode);
    const match = /^COB-(\d+)$/.exec(upperCode);
    if (match) {
      const n = Number(match[1]);
      if (Number.isInteger(n) && n > maxNumber) {
        maxNumber = n;
      }
    }
  }
  let candidateNum = maxNumber + 1;
  let candidateCode = `COB-${String(candidateNum).padStart(5, '0')}`;
  while (usedCodes.has(candidateCode)) {
    candidateNum += 1;
    candidateCode = `COB-${String(candidateNum).padStart(5, '0')}`;
  }
  return candidateCode;
}

function addOneDayIso(dateIso) {
  const normalized = normalizeIsoDateOnly(dateIso);
  if (!normalized) return undefined;
  const dt = new Date(
    Date.UTC(
      Number(normalized.slice(0, 4)),
      Number(normalized.slice(5, 7)) - 1,
      Number(normalized.slice(8, 10)) + 1
    )
  );
  return dt.toISOString().slice(0, 10);
}

function computeContractNextDueDateAfterBilled(contract, billedDueDate, billedPeriodKey) {
  const dayAfter = addOneDayIso(billedDueDate) || billedDueDate;
  return calculateNextDueDate({
    startDate: contract.startDate,
    billingCycle: contract.billingCycle,
    billingDay: contract.billingDay,
    customCycleMonths: contract.customCycleMonths,
    referenceDateIso: dayAfter,
    lastBilledPeriodKey: billedPeriodKey,
    endDate: contract.endDate
  });
}

function normalizeReceivableRecord(receivable, db, todayIso) {
  const companies = db.companies || [];
  const contracts = db.companyContracts || [];
  const company = companies.find(c => c && c.id === receivable.companyId);
  const contract = contracts.find(c => c && c.id === receivable.contractId);

  const totals = computeReceivableFinancialTotals(receivable);
  const syncedStatus = totals.status;
  const effective = computeReceivableEffectiveStatus(
    { ...receivable, status: syncedStatus },
    todayIso
  );

  return {
    ...receivable,
    paidAmount: totals.paidAmount,
    remainingBalance: totals.remainingBalance,
    status: syncedStatus,
    payments: Array.isArray(receivable.payments) ? receivable.payments : [],
    financialEvents: Array.isArray(receivable.financialEvents) ? receivable.financialEvents : [],
    history: sortReceivableHistoryChronological(receivable.history || [], 'asc'),
    isOverdue: effective.isOverdue,
    effectiveStatus: effective.effectiveStatus,
    isOrphanCompany: !company,
    isOrphanContract: !contract,
    currentCompanyName: company ? (company.tradeName || company.corporateName) : undefined,
    currentContractStatus: contract ? contract.status : undefined
  };
}

async function commitReceivablesDb(db, nextReceivables, nextContractsOrNull, res, expectedVersion) {
  const nextDb = {
    ...db,
    receivables: nextReceivables,
    ...(nextContractsOrNull ? { companyContracts: nextContractsOrNull } : {})
  };
  try {
    await saveDatabase(nextDb, expectedVersion);
    return true;
  } catch (err) {
    if (
      err &&
      (err.code === 'OCC_CONFLICT' ||
        (err.message && err.message.includes('CONFLITO_CONCORRENCIA')))
    ) {
      if (typeof invalidateDatabaseCache === 'function') {
        invalidateDatabaseCache();
      }
      res.status(409).json({
        success: false,
        error:
          'Conflito de concorrência ao salvar cobrança: os dados foram alterados por outra requisição simultânea. Recarregue e tente novamente.',
        code: 'OCC_CONFLICT'
      });
      return false;
    }
    throw err;
  }
}

app.post('/api/receivables/preview', requireAuth, requireCompaniesPermission, (req, res) => {
  const db = getDatabase();
  const body = req.body || {};
  const targetMonth = normalizeYearMonth(
    body.targetMonth || getBrasiliaYearMonth()
  );
  if (!targetMonth) {
    return res.status(400).json({ error: 'Competência alvo inválida (formato esperado YYYY-MM).' });
  }

  let contracts = Array.isArray(db.companyContracts) ? db.companyContracts : [];
  if (body.companyId) {
    contracts = contracts.filter(c => c && c.companyId === String(body.companyId).trim());
  }
  if (Array.isArray(body.contractIds) && body.contractIds.length > 0) {
    const idSet = new Set(body.contractIds.map(id => String(id).trim()));
    contracts = contracts.filter(c => c && idSet.has(c.id));
  }

  const existingReceivables = Array.isArray(db.receivables) ? db.receivables : [];
  const companies = Array.isArray(db.companies) ? db.companies : [];
  const eligibleItems = [];
  const skippedItems = [];

  for (const contract of contracts) {
    const evalResult = evaluateContractForBilling(
      contract,
      targetMonth,
      existingReceivables,
      companies
    );
    if (evalResult.eligible) {
      const { eligible, ...item } = evalResult;
      eligibleItems.push(item);
    } else {
      const { eligible, ...skipped } = evalResult;
      skippedItems.push(skipped);
    }
  }

  const totalAmountCents = eligibleItems.reduce((sum, item) => sum + toCents(item.amount), 0);

  res.json({
    targetMonth,
    issueDate: getBrasiliaIsoDate(),
    summary: {
      totalEvaluated: contracts.length,
      eligibleCount: eligibleItems.length,
      skippedCount: skippedItems.length,
      totalAmount: fromCents(totalAmountCents)
    },
    eligibleItems,
    skippedItems
  });
});

app.post('/api/receivables/generate', requireAuth, requireCompaniesPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion }) => {
  const db = txGetDb();
  const expectedVersion = txGetVersion();
  const existingReceivables = Array.isArray(db.receivables) ? db.receivables : [];
  const existingContracts = Array.isArray(db.companyContracts) ? db.companyContracts : [];
  const companies = Array.isArray(db.companies) ? db.companies : [];
  const body = req.body || {};

  const targetMonth = normalizeYearMonth(
    body.targetMonth || getBrasiliaYearMonth()
  );
  if (!targetMonth) {
    return res.status(400).json({ error: 'Competência alvo inválida (formato esperado YYYY-MM).' });
  }

  let issueDate = getBrasiliaIsoDate();
  if (body.issueDate !== undefined && String(body.issueDate).trim() !== '') {
    const parsedIssue = normalizeIsoDateOnly(body.issueDate);
    if (!parsedIssue) {
      return res.status(400).json({ error: 'Data de emissão (issueDate) inválida (formato YYYY-MM-DD).' });
    }
    issueDate = parsedIssue;
  }

  const clientRequestId = body.clientRequestId ? String(body.clientRequestId).trim() : undefined;
  if (clientRequestId) {
    const existingBatch = existingReceivables.filter(
      r =>
        r &&
        (r.generationBatchId === clientRequestId ||
          r.clientRequestId === clientRequestId ||
          (Array.isArray(r.history) &&
            r.history.some(evt => evt && evt.type === 'emissao' && evt.clientRequestId === clientRequestId)))
    );
    if (existingBatch.length > 0) {
      const todayIso = getBrasiliaIsoDate();
      return res.status(200).json({
        targetMonth,
        issueDate: existingBatch[0].issueDate || issueDate,
        generationBatchId: clientRequestId,
        deduplicated: true,
        createdCount: existingBatch.length,
        receivables: existingBatch.map(r => normalizeReceivableRecord(r, db, todayIso))
      });
    }
  }

  let requestedItems = [];
  if (Array.isArray(body.items) && body.items.length > 0) {
    requestedItems = body.items;
  } else if (body.contractId) {
    requestedItems = [{ contractId: String(body.contractId).trim() }];
  } else {
    return res.status(400).json({
      error: 'Informe um contrato (contractId) ou os itens confirmados após a pré-visualização (items).'
    });
  }

  const seenContractIds = new Set();
  const validatedEligible = [];
  const conflicts = [];

  for (const rawItem of requestedItems) {
    const contractId = String((rawItem && rawItem.contractId) || '').trim();
    if (!contractId) {
      conflicts.push({
        contractId: '',
        contractCode: '',
        companyId: '',
        companyName: '',
        contractStatus: 'em_negociacao',
        reasonCode: 'INVALID_CONTRACT_ID',
        reason: 'Item sem contractId válido.'
      });
      continue;
    }

    if (seenContractIds.has(contractId)) {
      conflicts.push({
        contractId,
        contractCode: '',
        companyId: '',
        companyName: '',
        contractStatus: 'ativo',
        reasonCode: 'DUPLICATE_IN_BATCH',
        reason: 'Contrato informado em duplicidade no mesmo lote.'
      });
      continue;
    }
    seenContractIds.add(contractId);

    const contract = existingContracts.find(c => c && c.id === contractId);
    if (!contract) {
      conflicts.push({
        contractId,
        contractCode: '',
        companyId: '',
        companyName: '',
        contractStatus: 'cancelado',
        reasonCode: 'CONTRACT_NOT_FOUND',
        reason: 'Contrato não encontrado.'
      });
      continue;
    }

    const evalResult = evaluateContractForBilling(
      contract,
      targetMonth,
      existingReceivables,
      companies
    );

    if (!evalResult.eligible) {
      const { eligible, ...skipped } = evalResult;
      conflicts.push(skipped);
      continue;
    }

    if (
      rawItem.billingPeriodKey &&
      String(rawItem.billingPeriodKey).trim() !== evalResult.billingPeriodKey
    ) {
      conflicts.push({
        contractId: contract.id,
        contractCode: contract.code,
        companyId: contract.companyId,
        companyName: evalResult.companyName,
        contractStatus: contract.status,
        reasonCode: 'BILLING_PERIOD_MISMATCH',
        reason: `A competência calculada (${evalResult.billingPeriodKey}) difere da pré-visualizada (${rawItem.billingPeriodKey}).`
      });
      continue;
    }

    validatedEligible.push({ contract, evalResult });
  }

  const allowPartial = Boolean(body.allowPartial);
  if (conflicts.length > 0 && (!allowPartial || validatedEligible.length === 0)) {
    const primaryCode =
      conflicts.length === 1 ? conflicts[0].reasonCode : 'BATCH_CONFLICT';
    const primaryMsg =
      conflicts.length === 1
        ? conflicts[0].reason
        : `${conflicts.length} contrato(s) não atendem às regras de elegibilidade para a competência ${targetMonth}.`;
    return res.status(409).json({
      error: primaryMsg,
      code: primaryCode,
      conflicts
    });
  }

  const nowIso = new Date().toISOString();
  const actor = (req.user && (req.user.username || req.user.name)) || 'sistema';
  const generationBatchId =
    clientRequestId || (validatedEligible.length > 1 ? `batch-${Date.now()}-${Math.floor(Math.random() * 1000)}` : undefined);

  const runningReceivables = [...existingReceivables];
  const createdReceivables = [];
  const updatedContractMap = new Map();

  validatedEligible.forEach(({ contract, evalResult }, idx) => {
    const nextCode = generateNextReceivableCode(runningReceivables);
    const receivableId = `rcv-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`;
    const amount = evalResult.amount;

    const issueEvent = {
      id: `revt-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
      type: 'emissao',
      timestamp: nowIso,
      actor,
      reason: evalResult.isReissueAfterCancel
        ? `Reemissão manual da competência ${evalResult.referenceMonth} após cancelamento anterior`
        : `Emissão manual de cobrança para a competência ${evalResult.referenceMonth}`,
      newStatus: 'em_aberto',
      newPaidAmount: 0,
      effectiveDate: issueDate,
      clientRequestId,
      notes: body.notes ? String(body.notes).trim() : undefined
    };

    const newReceivable = {
      id: receivableId,
      code: nextCode,
      contractId: contract.id,
      companyId: contract.companyId,
      contractCodeSnapshot: contract.code,
      contractTitleSnapshot: contract.title,
      companyNameSnapshot: contract.companyNameSnapshot,
      planIdSnapshot: contract.planId,
      planNameSnapshot: contract.planNameSnapshot,
      billingPeriodKey: evalResult.billingPeriodKey,
      referenceMonth: evalResult.referenceMonth,
      billingCycleSnapshot: contract.billingCycle,
      ...(contract.customCycleMonths !== undefined
        ? { customCycleMonthsSnapshot: contract.customCycleMonths }
        : {}),
      description: `Cobrança ${evalResult.referenceMonth} — ${contract.title}`,
      originalAmount: amount,
      paidAmount: 0,
      remainingBalance: amount,
      dueDate: evalResult.dueDate,
      issueDate,
      status: 'em_aberto',
      ...(generationBatchId ? { generationBatchId } : {}),
      ...(evalResult.previousCanceledReceivableId
        ? { reissuedFromReceivableId: evalResult.previousCanceledReceivableId }
        : {}),
      ...(clientRequestId ? { clientRequestId } : {}),
      ...(body.notes ? { notes: String(body.notes).trim() } : {}),
      payments: [],
      financialEvents: [],
      history: [issueEvent],
      createdBy: actor,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    runningReceivables.push(newReceivable);
    createdReceivables.push(newReceivable);

    const updatedNextDueDate = computeContractNextDueDateAfterBilled(
      contract,
      evalResult.dueDate,
      evalResult.billingPeriodKey
    );
    updatedContractMap.set(contract.id, {
      ...contract,
      lastBilledPeriodKey: evalResult.billingPeriodKey,
      nextDueDate: updatedNextDueDate,
      updatedAt: nowIso
    });
  });

  const nextContracts = existingContracts.map(c =>
    c && updatedContractMap.has(c.id) ? updatedContractMap.get(c.id) : c
  );

  const saved = await commitReceivablesDb(db, runningReceivables, nextContracts, res, expectedVersion);
  if (!saved) return;

  const todayIso = getBrasiliaIsoDate();
  const nextDbSnapshot = { ...db, receivables: runningReceivables, companyContracts: nextContracts };
  res.status(201).json({
    targetMonth,
    issueDate,
    ...(generationBatchId ? { generationBatchId } : {}),
    createdCount: createdReceivables.length,
    receivables: createdReceivables.map(r => normalizeReceivableRecord(r, nextDbSnapshot, todayIso)),
    ...(conflicts.length > 0 ? { skipped: conflicts } : {})
  });
  });
});

app.get('/api/receivables', requireAuth, requireExpensesPermission, (req, res) => {
  const db = getDatabase();
  const todayIso =
    normalizeIsoDateOnly(req.query.asOfDate) || getBrasiliaIsoDate();
  let list = (db.receivables || []).map(r => normalizeReceivableRecord(r, db, todayIso));

  if (req.query.companyId) {
    list = list.filter(r => r.companyId === req.query.companyId);
  }
  if (req.query.contractId) {
    list = list.filter(r => r.contractId === req.query.contractId);
  }
  if (req.query.referenceMonth) {
    list = list.filter(r => r.referenceMonth === req.query.referenceMonth);
  }
  if (req.query.dueDateFrom) {
    list = list.filter(r => r.dueDate >= String(req.query.dueDateFrom));
  }
  if (req.query.dueDateTo) {
    list = list.filter(r => r.dueDate <= String(req.query.dueDateTo));
  }
  if (req.query.overdueOnly === 'true') {
    list = list.filter(r => r.isOverdue);
  }
  if (req.query.status) {
    const statusFilter = String(req.query.status).trim();
    if (statusFilter === 'vencido') {
      list = list.filter(r => r.isOverdue);
    } else {
      list = list.filter(r => r.status === statusFilter);
    }
  }
  if (req.query.search) {
    const q = String(req.query.search).trim().toLowerCase();
    if (q) {
      list = list.filter(
        r =>
          (r.code && r.code.toLowerCase().includes(q)) ||
          (r.companyNameSnapshot && r.companyNameSnapshot.toLowerCase().includes(q)) ||
          (r.currentCompanyName && r.currentCompanyName.toLowerCase().includes(q)) ||
          (r.contractCodeSnapshot && r.contractCodeSnapshot.toLowerCase().includes(q)) ||
          (r.contractTitleSnapshot && r.contractTitleSnapshot.toLowerCase().includes(q))
      );
    }
  }

  list.sort((a, b) => {
    if (b.dueDate !== a.dueDate) return b.dueDate > a.dueDate ? 1 : -1;
    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
  });
  res.json(list);
});

app.get('/api/receivables/:id', requireAuth, requireExpensesPermission, (req, res) => {
  const db = getDatabase();
  const todayIso = normalizeIsoDateOnly(req.query.asOfDate) || getBrasiliaIsoDate();
  const existing = (db.receivables || []).find(r => r && r.id === req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Cobrança não encontrada.' });
  }
  res.json(normalizeReceivableRecord(existing, db, todayIso));
});

app.post('/api/receivables/:id/payments', requireAuth, requireExpensesPermission, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion }) => {
  const db = txGetDb();
  const expectedVersion = txGetVersion();
  const existingReceivables = Array.isArray(db.receivables) ? db.receivables : [];
  const index = existingReceivables.findIndex(r => r && r.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Cobrança não encontrada.' });
  }

  const existing = existingReceivables[index];
  const body = req.body || {};
  const todayIso = getBrasiliaIsoDate();
  const clientRequestId = body.clientRequestId ? String(body.clientRequestId).trim() : undefined;

  if (
    clientRequestId &&
    ((Array.isArray(existing.payments) &&
      existing.payments.some(p => p && p.clientRequestId === clientRequestId)) ||
      (Array.isArray(existing.financialEvents) &&
        existing.financialEvents.some(e => e && e.clientRequestId === clientRequestId)))
  ) {
    return res.status(200).json(normalizeReceivableRecord(existing, db, todayIso));
  }

  if (existing.status === 'cancelado') {
    return res.status(409).json({
      error: 'Não é possível registrar pagamento para uma cobrança cancelada.',
      code: 'RECEIVABLE_CANCELED'
    });
  }

  const totals = computeReceivableFinancialTotals(existing);
  if (totals.remainingCents <= 0) {
    return res.status(409).json({
      error: 'Esta cobrança já está totalmente quitada.',
      code: 'ALREADY_PAID'
    });
  }

  const paymentCents = toCents(body.amount);
  if (!Number.isFinite(Number(body.amount)) || paymentCents <= 0) {
    return res.status(400).json({ error: 'Valor do pagamento inválido. Informe um valor maior que zero.' });
  }
  if (paymentCents > totals.remainingCents) {
    return res.status(400).json({
      error: `O valor informado (R$ ${fromCents(paymentCents).toFixed(2)}) ultrapassa o saldo pendente (R$ ${totals.remainingBalance.toFixed(2)}).`,
      code: 'AMOUNT_EXCEEDS_BALANCE'
    });
  }

  let paymentDate = todayIso;
  if (body.paymentDate !== undefined && String(body.paymentDate).trim() !== '') {
    const parsedPaymentDate = normalizeIsoDateOnly(body.paymentDate);
    if (!parsedPaymentDate) {
      return res.status(400).json({ error: 'Data de pagamento (paymentDate) inválida (formato YYYY-MM-DD).' });
    }
    paymentDate = parsedPaymentDate;
  }

  const paymentMethod = body.paymentMethod
    ? String(body.paymentMethod).trim().toLowerCase()
    : 'pix';
  if (!VALID_RECEIVABLE_PAYMENT_METHODS.includes(paymentMethod)) {
    return res.status(400).json({
      error: `Forma de pagamento inválida: ${paymentMethod}.`
    });
  }

  const nowIso = new Date().toISOString();
  const actor = (req.user && (req.user.username || req.user.name)) || 'sistema';
  const paymentId = `rpay-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const paymentAmount = fromCents(paymentCents);
  const nextPaidCents = totals.netPaidCents + paymentCents;
  const nextRemainingCents = Math.max(0, totals.originalCents - nextPaidCents);
  const nextStatus = nextRemainingCents === 0 ? 'pago' : 'pago_parcial';

  const newPayment = {
    id: paymentId,
    receivableId: existing.id,
    amount: paymentAmount,
    paymentDate,
    paymentMethod,
    status: 'confirmado',
    ...(body.referenceCode ? { referenceCode: String(body.referenceCode).trim() } : {}),
    ...(body.notes ? { notes: String(body.notes).trim() } : {}),
    recordedBy: actor,
    recordedAt: nowIso,
    ...(clientRequestId ? { clientRequestId } : {})
  };

  const newFinancialEvent = {
    id: `rfin-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    receivableId: existing.id,
    paymentId,
    type: 'recebimento',
    effectiveDate: paymentDate,
    amount: paymentAmount,
    paymentMethod,
    actor,
    timestamp: nowIso,
    ...(clientRequestId ? { clientRequestId } : {})
  };

  const historyEvent = {
    id: `revt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    type: nextRemainingCents === 0 ? 'quitacao' : 'pagamento_parcial',
    timestamp: nowIso,
    actor,
    reason:
      nextRemainingCents === 0
        ? `Quitação total via ${paymentMethod.toUpperCase()}`
        : `Pagamento parcial via ${paymentMethod.toUpperCase()}`,
    paymentId,
    amountDelta: paymentAmount,
    previousStatus: existing.status,
    newStatus: nextStatus,
    previousPaidAmount: totals.paidAmount,
    newPaidAmount: fromCents(nextPaidCents),
    effectiveDate: paymentDate,
    ...(clientRequestId ? { clientRequestId } : {}),
    ...(body.notes ? { notes: String(body.notes).trim() } : {})
  };

  const updatedReceivable = {
    ...existing,
    paidAmount: fromCents(nextPaidCents),
    remainingBalance: fromCents(nextRemainingCents),
    status: nextStatus,
    lastPaymentDate: paymentDate,
    paidAt: nextRemainingCents === 0 ? nowIso : existing.paidAt,
    updatedAt: nowIso,
    payments: [...(existing.payments || []), newPayment],
    financialEvents: [...(existing.financialEvents || []), newFinancialEvent],
    history: [...(existing.history || []), historyEvent]
  };

  const nextReceivables = existingReceivables.map((r, idx) =>
    idx === index ? updatedReceivable : r
  );
  const saved = await commitReceivablesDb(db, nextReceivables, null, res, expectedVersion);
  if (!saved) return;

  res.json(normalizeReceivableRecord(updatedReceivable, { ...db, receivables: nextReceivables }, todayIso));
  });
});

app.post(
  '/api/receivables/:id/payments/:paymentId/reverse',
  requireAuth,
  requireExpensesPermission,
  requireAdminPassword,
  async (req, res) => {
    return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingReceivables = Array.isArray(db.receivables) ? db.receivables : [];
    const index = existingReceivables.findIndex(r => r && r.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Cobrança não encontrada.' });
    }

    const existing = existingReceivables[index];
    const body = req.body || {};
    const todayIso = getBrasiliaIsoDate();
    const clientRequestId = body.clientRequestId ? String(body.clientRequestId).trim() : undefined;

    if (
      clientRequestId &&
      ((Array.isArray(existing.payments) &&
        existing.payments.some(p => p && p.reversalClientRequestId === clientRequestId)) ||
        (Array.isArray(existing.financialEvents) &&
          existing.financialEvents.some(e => e && e.clientRequestId === clientRequestId)))
    ) {
      return res.status(200).json(normalizeReceivableRecord(existing, db, todayIso));
    }

    const payments = Array.isArray(existing.payments) ? existing.payments : [];
    const payIndex = payments.findIndex(p => p && p.id === req.params.paymentId);
    if (payIndex === -1) {
      return res.status(404).json({ error: 'Pagamento não encontrado nesta cobrança.' });
    }

    const targetPayment = payments[payIndex];
    if (targetPayment.status === 'estornado') {
      return res.status(409).json({
        error: 'Este pagamento já foi estornado anteriormente.',
        code: 'PAYMENT_ALREADY_REVERSED'
      });
    }

    const reason = String(body.reason || '').trim();
    if (!reason) {
      return res.status(400).json({ error: 'Informe a justificativa do estorno (reason).' });
    }

    let reversalDate;
    if (body.reversalDate !== undefined && body.reversalDate !== null) {
      if (String(body.reversalDate).trim() === '') {
        return res.status(400).json({
          error: 'Data do estorno (reversalDate) inválida (formato YYYY-MM-DD).',
          code: 'INVALID_REVERSAL_DATE'
        });
      }
      const parsedReversalDate = normalizeIsoDateOnly(body.reversalDate);
      if (!parsedReversalDate) {
        return res.status(400).json({
          error: 'Data do estorno (reversalDate) inválida (formato YYYY-MM-DD).',
          code: 'INVALID_REVERSAL_DATE'
        });
      }
      reversalDate = parsedReversalDate;
    } else {
      reversalDate = normalizeIsoDateOnly(todayIso);
    }

    if (!reversalDate) {
      return res.status(400).json({
        error: 'Data efetiva de estorno inválida.',
        code: 'INVALID_REVERSAL_DATE'
      });
    }

    if (targetPayment.paymentDate && reversalDate < targetPayment.paymentDate) {
      return res.status(400).json({
        error: `A data efetiva do estorno (${reversalDate}) não pode ser anterior à data do recebimento original (${targetPayment.paymentDate}).`,
        code: 'INVALID_REVERSAL_DATE'
      });
    }

    const totalsBefore = computeReceivableFinancialTotals(existing);
    const reversalAmount = fromCents(toCents(targetPayment.amount));
    const nowIso = new Date().toISOString();
    const actor = (req.user && (req.user.username || req.user.name)) || 'sistema';

    const nextPayments = payments.map((p, idx) =>
      idx === payIndex
        ? {
            ...p,
            status: 'estornado',
            reversedAt: nowIso,
            reversalDate,
            reversedBy: actor,
            reversalReason: reason,
            ...(clientRequestId ? { reversalClientRequestId: clientRequestId } : {})
          }
        : p
    );

    const reversalFinancialEvent = {
      id: `rfin-rev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      receivableId: existing.id,
      paymentId: targetPayment.id,
      type: 'estorno',
      effectiveDate: reversalDate,
      amount: -reversalAmount,
      paymentMethod: targetPayment.paymentMethod,
      actor,
      reason,
      timestamp: nowIso,
      ...(clientRequestId ? { clientRequestId } : {})
    };

    const nextFinancialEvents = [...(existing.financialEvents || []), reversalFinancialEvent];
    const totalsAfter = computeReceivableFinancialTotals({
      ...existing,
      payments: nextPayments,
      financialEvents: nextFinancialEvents
    });

    const activeConfirmedDates = nextPayments
      .filter(p => p && p.status === 'confirmado' && p.paymentDate)
      .map(p => p.paymentDate)
      .sort();
    const nextLastPaymentDate =
      activeConfirmedDates.length > 0
        ? activeConfirmedDates[activeConfirmedDates.length - 1]
        : undefined;

    const historyEvent = {
      id: `revt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: 'estorno_pagamento',
      timestamp: nowIso,
      actor,
      reason,
      paymentId: targetPayment.id,
      amountDelta: -reversalAmount,
      previousStatus: existing.status,
      newStatus: totalsAfter.status,
      previousPaidAmount: totalsBefore.paidAmount,
      newPaidAmount: totalsAfter.paidAmount,
      effectiveDate: reversalDate,
      ...(clientRequestId ? { clientRequestId } : {}),
      ...(body.notes ? { notes: String(body.notes).trim() } : {})
    };

    const updatedReceivable = {
      ...existing,
      paidAmount: totalsAfter.paidAmount,
      remainingBalance: totalsAfter.remainingBalance,
      status: totalsAfter.status,
      lastPaymentDate: nextLastPaymentDate,
      paidAt: totalsAfter.remainingCents === 0 ? existing.paidAt : undefined,
      updatedAt: nowIso,
      payments: nextPayments,
      financialEvents: nextFinancialEvents,
      history: [...(existing.history || []), historyEvent]
    };

    const nextReceivables = existingReceivables.map((r, idx) =>
      idx === index ? updatedReceivable : r
    );
    const saved = await commitReceivablesDb(db, nextReceivables, null, res, expectedVersion);
    if (!saved) return;

    res.json(
      normalizeReceivableRecord(
        updatedReceivable,
        { ...db, receivables: nextReceivables },
        todayIso
      )
    );
    });
  }
);

app.post(
  '/api/receivables/:id/cancel',
  requireAuth,
  requireExpensesPermission,
  requireAdminPassword,
  async (req, res) => {
    return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingReceivables = Array.isArray(db.receivables) ? db.receivables : [];
    const existingContracts = Array.isArray(db.companyContracts) ? db.companyContracts : [];
    const index = existingReceivables.findIndex(r => r && r.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Cobrança não encontrada.' });
    }

    const existing = existingReceivables[index];
    const body = req.body || {};
    const todayIso = getBrasiliaIsoDate();
    const clientRequestId = body.clientRequestId ? String(body.clientRequestId).trim() : undefined;

    if (
      clientRequestId &&
      existing.status === 'cancelado' &&
      Array.isArray(existing.history) &&
      existing.history.some(evt => evt && evt.clientRequestId === clientRequestId)
    ) {
      return res.status(200).json(normalizeReceivableRecord(existing, db, todayIso));
    }

    if (existing.status === 'cancelado') {
      return res.status(409).json({
        error: 'Esta cobrança já está cancelada.',
        code: 'ALREADY_CANCELED'
      });
    }

    const totals = computeReceivableFinancialTotals(existing);
    if (totals.netPaidCents > 0) {
      return res.status(409).json({
        error:
          'Não é possível cancelar diretamente uma cobrança que possui pagamentos líquidos confirmados. Estorne os pagamentos antes de cancelar.',
        code: 'RECEIVABLE_HAS_PAYMENTS'
      });
    }

    const reason = String(body.reason || '').trim();
    if (!reason) {
      return res.status(400).json({ error: 'Informe a justificativa do cancelamento (reason).' });
    }

    const nowIso = new Date().toISOString();
    const actor = (req.user && (req.user.username || req.user.name)) || 'sistema';

    const cancelEvent = {
      id: `revt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: 'cancelamento',
      timestamp: nowIso,
      actor,
      reason,
      previousStatus: existing.status,
      newStatus: 'cancelado',
      previousPaidAmount: totals.paidAmount,
      newPaidAmount: totals.paidAmount,
      effectiveDate: todayIso,
      ...(clientRequestId ? { clientRequestId } : {}),
      ...(body.notes ? { notes: String(body.notes).trim() } : {})
    };

    const updatedReceivable = {
      ...existing,
      status: 'cancelado',
      canceledAt: nowIso,
      canceledBy: actor,
      cancellationReason: reason,
      updatedAt: nowIso,
      history: [...(existing.history || []), cancelEvent]
    };

    const nextReceivables = existingReceivables.map((r, idx) =>
      idx === index ? updatedReceivable : r
    );

    // Libera lastBilledPeriodKey no contrato apenas se coincidir com a competência cancelada (permite reemissão limpa)
    const nextContracts = existingContracts.map(contract => {
      if (!contract || contract.id !== existing.contractId) return contract;
      if (contract.lastBilledPeriodKey !== existing.billingPeriodKey) return contract;
      const otherActivePeriods = nextReceivables
        .filter(r => r && r.contractId === contract.id && r.status !== 'cancelado')
        .sort((a, b) => (a.dueDate > b.dueDate ? 1 : -1));
      const previousActiveKey =
        otherActivePeriods.length > 0
          ? otherActivePeriods[otherActivePeriods.length - 1].billingPeriodKey
          : undefined;
      return {
        ...contract,
        lastBilledPeriodKey: previousActiveKey,
        nextDueDate: calculateNextDueDate({
          startDate: contract.startDate,
          billingCycle: contract.billingCycle,
          billingDay: contract.billingDay,
          customCycleMonths: contract.customCycleMonths,
          lastBilledPeriodKey: previousActiveKey,
          endDate: contract.endDate
        }),
        updatedAt: nowIso
      };
    });

    const saved = await commitReceivablesDb(db, nextReceivables, nextContracts, res, expectedVersion);
    if (!saved) return;

    const nextDbSnapshot = { ...db, receivables: nextReceivables, companyContracts: nextContracts };
    res.json(normalizeReceivableRecord(updatedReceivable, nextDbSnapshot, todayIso));
    });
  }
);

app.delete(
  '/api/receivables/:id',
  requireAuth,
  requireExpensesPermission,
  requireAdminPassword,
  (req, res) => {
    const db = getDatabase();
    const existing = (db.receivables || []).find(r => r && r.id === req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Cobrança não encontrada.' });
    }
    return res.status(409).json({
      error:
        'Cobranças emitidas não podem ser excluídas fisicamente para preservar a integridade financeira. Utilize o cancelamento.',
      code: 'RECEIVABLE_DELETE_FORBIDDEN'
    });
  }
);

app.get(
  '/api/reports/contract-receivables',
  requireAuth,
  requireReportsOrExpensesPermission,
  (req, res) => {
    const startRaw = req.query.startDate !== undefined ? String(req.query.startDate).trim() : '';
    const endRaw = req.query.endDate !== undefined ? String(req.query.endDate).trim() : '';

    let startDate;
    let endDate;
    if (startRaw) {
      startDate = normalizeIsoDateOnly(startRaw);
      if (!startDate) {
        return res.status(400).json({
          error: 'Parâmetro startDate inválido (use formato YYYY-MM-DD).'
        });
      }
    }
    if (endRaw) {
      endDate = normalizeIsoDateOnly(endRaw);
      if (!endDate) {
        return res.status(400).json({
          error: 'Parâmetro endDate inválido (use formato YYYY-MM-DD).'
        });
      }
    }

    const db = getDatabase();
    const { summary, events } = buildDreContractReceivableEvents(db, {
      startDate,
      endDate
    });

    res.json({
      generatedAt: new Date().toISOString(),
      dateBasis: 'effectiveDate',
      summary,
      events
    });
  }
);

// ==========================================
// CONCILIAÇÃO INFINITEPAY (FINANCEIRO - ETAPA 3)
// ==========================================
function sendInfinitePayReconciliationError(res, err) {
  if (err instanceof InfinitePayReconciliationError || err?.name === 'InfinitePayReconciliationError') {
    return res.status(err.statusCode || 400).json({
      error: err.message,
      code: err.code || 'INFINITEPAY_RECONCILIATION_ERROR',
      ...(err.extra || {})
    });
  }
  throw err;
}

function resolveInfinitePayDbVersionCheck(expectedVersion, reqBody = {}) {
  const raw = reqBody?._expectedVersion ?? reqBody?.expectedVersion;
  if (raw === undefined || raw === null || raw === '') return expectedVersion;
  const num = Number(raw);
  return Number.isFinite(num) ? num : expectedVersion;
}

function filterInfinitePayTransactionsList(transactions = [], query = {}) {
  const startRaw = query.startDate ? String(query.startDate).trim() : '';
  const endRaw = query.endDate ? String(query.endDate).trim() : '';
  const methodRaw = query.method ? String(query.method).trim().toLowerCase() : '';
  const originRaw = query.origin ? String(query.origin).trim().toLowerCase() : '';
  const statusRaw = query.status ? String(query.status).trim().toLowerCase() : '';
  const importIdRaw = query.importId ? String(query.importId).trim() : '';
  const instRaw = query.installments ? String(query.installments).trim() : '';
  const searchRaw = query.search ? String(query.search).trim().toLowerCase() : '';

  return (Array.isArray(transactions) ? transactions : [])
    .filter((tx) => {
      if (!tx) return false;
      const dateOnly = tx.localDate || String(tx.occurredAt || '').slice(0, 10);
      if (startRaw && dateOnly < startRaw) return false;
      if (endRaw && dateOnly > endRaw) return false;
      if (methodRaw && methodRaw !== 'todas' && tx.method !== methodRaw) return false;
      if (originRaw && originRaw !== 'todas' && tx.origem !== originRaw) return false;
      if (statusRaw && statusRaw !== 'todos' && tx.reconciliationStatus !== statusRaw) return false;
      if (importIdRaw && tx.importId !== importIdRaw) return false;
      if (instRaw && instRaw !== 'todas' && Number(tx.installments) !== Number(instRaw)) return false;
      if (searchRaw) {
        const matchNsu = String(tx.nsu || '').toLowerCase().includes(searchRaw);
        const matchCust = String(tx.customer || '').toLowerCase().includes(searchRaw);
        const matchFp = String(tx.fingerprint || '').toLowerCase().includes(searchRaw);
        const matchSale = tx.matchedSaleNumber ? String(tx.matchedSaleNumber).includes(searchRaw) : false;
        if (!matchNsu && !matchCust && !matchFp && !matchSale) return false;
      }
      return true;
    })
    .sort((a, b) => String(b.occurredAt || '').localeCompare(String(a.occurredAt || '')));
}

app.get(
  '/api/financial/infinitepay/transactions',
  requireAuth,
  requireReportsOrExpensesPermission,
  (req, res) => {
    const db = getDatabase();
    const list = filterInfinitePayTransactionsList(db.infinitePayTransactions || [], req.query || {});
    res.json(list);
  }
);

app.get(
  '/api/financial/infinitepay/imports',
  requireAuth,
  requireReportsOrExpensesPermission,
  (req, res) => {
    const db = getDatabase();
    const list = [...(Array.isArray(db.infinitePayImports) ? db.infinitePayImports : [])].sort((a, b) =>
      String(b.importedAt || '').localeCompare(String(a.importedAt || ''))
    );
    res.json(list);
  }
);

app.get(
  '/api/financial/infinitepay/summary',
  requireAuth,
  requireReportsOrExpensesPermission,
  (req, res) => {
    const db = getDatabase();
    const filtered = filterInfinitePayTransactionsList(db.infinitePayTransactions || [], req.query || {});
    res.json(buildInfinitePaySummary(filtered, db.infinitePayImports || []));
  }
);

app.get(
  '/api/financial/infinitepay/integrated',
  requireAuth,
  requireReportsOrExpensesPermission,
  (req, res) => {
    const startRaw = req.query.startDate !== undefined ? String(req.query.startDate).trim() : '';
    const endRaw = req.query.endDate !== undefined ? String(req.query.endDate).trim() : '';
    let startDate;
    let endDate;

    if (startRaw) {
      startDate = normalizeIsoDateOnly(startRaw);
      if (!startDate) {
        return res.status(400).json({ error: 'Parâmetro startDate inválido (use formato YYYY-MM-DD).' });
      }
    }
    if (endRaw) {
      endDate = normalizeIsoDateOnly(endRaw);
      if (!endDate) {
        return res.status(400).json({ error: 'Parâmetro endDate inválido (use formato YYYY-MM-DD).' });
      }
    }

    const db = getDatabase();
    const effectiveUser = resolveEffectiveUser(req);
    const includeDre = canViewFinancialCostsForUser(effectiveUser);
    const contractEvents = includeDre
      ? buildDreContractReceivableEvents(db, { startDate, endDate }).events
      : [];

    const report = buildIntegratedInfinitePayReport(
      db,
      {
        ...(req.query || {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
      },
      {
        includeDre,
        contractEvents,
      }
    );

    res.json(report);
  }
);

app.get(
  '/api/financial/infinitepay/candidate-sales',
  requireAuth,
  requireReportsOrExpensesPermission,
  (req, res) => {
    const db = getDatabase();
    res.json(getSanitizedCandidateSales(db));
  }
);

app.post(
  '/api/financial/infinitepay/preview',
  requireAuth,
  requireExpensesPermission,
  (req, res) => {
    const db = getDatabase();
    try {
      const preview = previewInfinitePayCsv(db, req.body || {});
      res.json(preview);
    } catch (err) {
      return sendInfinitePayReconciliationError(res, err);
    }
  }
);

app.post(
  '/api/financial/infinitepay/import',
  requireAuth,
  requireExpensesPermission,
  async (req, res) => {
    return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const db = txGetDb();
      const expectedVersion = resolveInfinitePayDbVersionCheck(txGetVersion(), req.body || {});
      const effectiveUser = resolveEffectiveUser(req);
      const clientRequestId = extractClientRequestId(req);

      let result;
      try {
        result = importInfinitePayCsvTransactional(db, req.body || {}, {
          user: effectiveUser,
          clientRequestId
        });
      } catch (err) {
        return sendInfinitePayReconciliationError(res, err);
      }

      if (!result.idempotentReplay) {
        const committed = await commitTransactionalDb(
          txSaveDb,
          result.nextDb,
          expectedVersion,
          res,
          'Conflito de concorrência ao importar CSV InfinitePay. Recarregue e tente novamente.'
        );
        if (!committed) return;
      }

      res.status(result.idempotentReplay ? 200 : 201).json({
        batch: result.batch,
        importedTransactions: result.importedTransactions,
        duplicateRows: result.duplicateRows,
        invalidRows: result.invalidRows,
        idempotentReplay: Boolean(result.idempotentReplay)
      });
    });
  }
);

app.post(
  '/api/financial/infinitepay/transactions/:id/reconcile',
  requireAuth,
  requireExpensesPermission,
  async (req, res) => {
    return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const db = txGetDb();
      const expectedVersion = resolveInfinitePayDbVersionCheck(txGetVersion(), req.body || {});
      const effectiveUser = resolveEffectiveUser(req);

      let result;
      try {
        result = reconcileInfinitePayTransactionTransactional(db, req.params.id, req.body || {}, {
          user: effectiveUser
        });
      } catch (err) {
        return sendInfinitePayReconciliationError(res, err);
      }

      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao conciliar movimentação. Recarregue e tente novamente.'
      );
      if (!committed) return;

      res.json(result.transaction);
    });
  }
);

app.post(
  '/api/financial/infinitepay/transactions/:id/unreconcile',
  requireAuth,
  requireExpensesPermission,
  async (req, res) => {
    return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const db = txGetDb();
      const expectedVersion = resolveInfinitePayDbVersionCheck(txGetVersion(), req.body || {});
      const effectiveUser = resolveEffectiveUser(req);

      let result;
      try {
        result = unreconcileInfinitePayTransactionTransactional(db, req.params.id, req.body || {}, {
          user: effectiveUser
        });
      } catch (err) {
        return sendInfinitePayReconciliationError(res, err);
      }

      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao desfazer conciliação. Recarregue e tente novamente.'
      );
      if (!committed) return;

      res.json(result.transaction);
    });
  }
);

app.post(
  '/api/financial/infinitepay/transactions/:id/status',
  requireAuth,
  requireExpensesPermission,
  async (req, res) => {
    return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const db = txGetDb();
      const expectedVersion = resolveInfinitePayDbVersionCheck(txGetVersion(), req.body || {});
      const effectiveUser = resolveEffectiveUser(req);

      let result;
      try {
        result = updateInfinitePayTransactionStatusTransactional(db, req.params.id, req.body || {}, {
          user: effectiveUser
        });
      } catch (err) {
        return sendInfinitePayReconciliationError(res, err);
      }

      const committed = await commitTransactionalDb(
        txSaveDb,
        result.nextDb,
        expectedVersion,
        res,
        'Conflito de concorrência ao atualizar status da movimentação.'
      );
      if (!committed) return;

      res.json(result.transaction);
    });
  }
);

// 3. EQUIPAMENTOS DAS EMPRESAS (PATRIMÔNIO)
app.get('/api/company-equipments', requireAuth, (req, res) => {
  const db = getDatabase();
  let list = (db.companyEquipments || []).map(normalizeCompanyEquipmentRecord);
  if (req.query.companyId) {
    list = list.filter(e => e.companyId === req.query.companyId);
  }
  if (req.query.activeOnly === 'true') {
    list = list.filter(e => e.active !== false && e.status !== 'baixado');
  }
  const sorted = [...list].sort((a, b) => (a.patrimonio || '').localeCompare(b.patrimonio || ''));
  res.json(sorted);
});

app.post('/api/company-equipments', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingEquipments = Array.isArray(db.companyEquipments) ? db.companyEquipments : [];
    const body = req.body || {};
    const patrimonio = toUpper(body.patrimonio);
    if (!patrimonio) {
      return res.status(400).json({ error: 'O número de patrimônio do equipamento é obrigatório.' });
    }
    if (!body.companyId) {
      return res.status(400).json({ error: 'A empresa proprietária do equipamento é obrigatória.' });
    }

    const comp = (db.companies || []).find(c => c && c.id === body.companyId);
    if (!comp) {
      return res.status(404).json({ error: 'Empresa proprietária não encontrada.' });
    }
    if (comp.active === false) {
      return res.status(400).json({
        error: 'Não é possível cadastrar novo equipamento para uma empresa inativa.',
        code: 'COMPANY_INACTIVE'
      });
    }

    const companyName = comp.tradeName || comp.corporateName;
    const nowIso = new Date().toISOString();
    const isBaixado = body.active === false || body.status === 'baixado';
    const resolvedStatus = isBaixado ? 'baixado' : (body.status || 'operacional');

    const newEquip = {
      id: `eq-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      companyId: body.companyId,
      companyName,
      patrimonio,
      type: toUpper(body.type) || 'COMPUTADOR',
      brand: toUpper(body.brand) || 'DIVERSOS',
      model: toUpper(body.model) || 'PADRÃO',
      serialNumber: toUpper(body.serialNumber),
      sector: toUpper(body.sector) || 'GERAL',
      location: toUpper(body.location),
      responsibleUser: toUpper(body.responsibleUser),
      specifications: body.specifications || '',
      status: resolvedStatus,
      active: !isBaixado,
      deactivatedAt: isBaixado ? (body.deactivatedAt || nowIso) : undefined,
      deactivationReason: isBaixado && body.deactivationReason ? toUpper(body.deactivationReason) : undefined,
      acquisitionDate: body.acquisitionDate || undefined,
      warrantyUntil: body.warrantyUntil || undefined,
      notes: body.notes || '',
      createdAt: nowIso
    };

    const nextEquipments = [...existingEquipments, newEquip];
    const nextDb = { ...db, companyEquipments: nextEquipments };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao cadastrar equipamento. Tente novamente.'
    );
    if (!saved) return;

    res.status(201).json(normalizeCompanyEquipmentRecord(newEquip));
  });
});

app.put('/api/company-equipments/:id', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingEquipments = Array.isArray(db.companyEquipments) ? db.companyEquipments : [];
    const index = existingEquipments.findIndex(e => e && e.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Equipamento não encontrado.' });
    }

    const existing = existingEquipments[index];
    const body = req.body || {};

    const patrimonio = body.patrimonio !== undefined ? toUpper(body.patrimonio) : existing.patrimonio;
    if (!patrimonio) {
      return res.status(400).json({ error: 'O número de patrimônio é obrigatório.' });
    }

    const nowIso = new Date().toISOString();
    const wasActive = existing.active !== false && existing.status !== 'baixado';
    let nextActive = wasActive;
    let nextStatus = existing.status || 'operacional';

    if (body.active === false || body.status === 'baixado') {
      nextActive = false;
      nextStatus = 'baixado';
    } else if (body.active === true) {
      nextActive = true;
      if (body.status && body.status !== 'baixado') {
        nextStatus = body.status;
      } else if (existing.status === 'baixado') {
        nextStatus = 'operacional';
      }
    } else if (body.status !== undefined) {
      nextStatus = body.status;
      nextActive = body.status !== 'baixado';
    }

    const updated = {
      ...existing,
      patrimonio,
      type: body.type !== undefined ? toUpper(body.type) : existing.type,
      brand: body.brand !== undefined ? toUpper(body.brand) : existing.brand,
      model: body.model !== undefined ? toUpper(body.model) : existing.model,
      serialNumber: body.serialNumber !== undefined ? toUpper(body.serialNumber) : existing.serialNumber,
      sector: body.sector !== undefined ? toUpper(body.sector) : existing.sector,
      location: body.location !== undefined ? toUpper(body.location) : existing.location,
      responsibleUser: body.responsibleUser !== undefined ? toUpper(body.responsibleUser) : existing.responsibleUser,
      specifications: body.specifications !== undefined ? body.specifications : existing.specifications,
      status: nextStatus,
      active: nextActive,
      deactivatedAt: !nextActive ? (body.deactivatedAt || existing.deactivatedAt || nowIso) : undefined,
      deactivationReason: !nextActive
        ? (body.deactivationReason !== undefined ? toUpper(body.deactivationReason) : existing.deactivationReason)
        : undefined,
      acquisitionDate: body.acquisitionDate !== undefined ? body.acquisitionDate : existing.acquisitionDate,
      warrantyUntil: body.warrantyUntil !== undefined ? body.warrantyUntil : existing.warrantyUntil,
      notes: body.notes !== undefined ? body.notes : existing.notes,
      updatedAt: nowIso
    };

    const nextEquipments = existingEquipments.map((e, idx) => (idx === index ? updated : e));
    const nextDb = { ...db, companyEquipments: nextEquipments };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao atualizar equipamento. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json(normalizeCompanyEquipmentRecord(updated));
  });
});

app.delete('/api/company-equipments/:id', requireAuth, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingEquipments = Array.isArray(db.companyEquipments) ? db.companyEquipments : [];
    const targetId = req.params.id;
    const existing = existingEquipments.find(e => e && e.id === targetId);
    if (!existing) {
      return res.status(404).json({ error: 'Equipamento não encontrado.' });
    }

    const maintCount = (db.companyMaintenances || []).filter(m => m && m.equipmentId === targetId).length;
    if (maintCount > 0) {
      return res.status(409).json({
        error: `Não é possível excluir o equipamento porque existem ${maintCount} registro(s) de manutenção vinculados. Utilize a opção Dar Baixa / Inativar para preservar o histórico.`,
        code: 'HAS_DEPENDENCIES',
        dependencies: { maintenances: maintCount }
      });
    }

    const nextEquipments = existingEquipments.filter(e => e && e.id !== targetId);
    const nextDb = { ...db, companyEquipments: nextEquipments };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao excluir equipamento. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json({ success: true });
  });
});

// 4. HISTÓRICO DE MANUTENÇÕES DOS EQUIPAMENTOS (COM DINÂMICA DE OS)
app.get('/api/company-maintenances', requireAuth, (req, res) => {
  const db = getDatabase();
  const companies = db.companies || [];
  const equipments = db.companyEquipments || [];
  let list = (db.companyMaintenances || []).map(m => normalizeCompanyMaintenanceRecord(m, companies, equipments));
  if (req.query.equipmentId) {
    list = list.filter(m => m.equipmentId === req.query.equipmentId);
  }
  if (req.query.companyId) {
    list = list.filter(m => m.companyId === req.query.companyId);
  }
  const sorted = [...list].sort((a, b) => {
    const numA = Number(a.orderNumber || 0);
    const numB = Number(b.orderNumber || 0);
    return numB - numA;
  });
  res.json(sorted);
});

app.post('/api/company-maintenances', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingMaintenances = Array.isArray(db.companyMaintenances) ? db.companyMaintenances : [];
    const existingEquipments = Array.isArray(db.companyEquipments) ? db.companyEquipments : [];
    const body = req.body || {};
    if (!body.equipmentId) {
      return res.status(400).json({ error: 'O equipamento de destino é obrigatório.' });
    }

    const eqIndex = existingEquipments.findIndex(e => e && e.id === body.equipmentId);
    if (eqIndex === -1) {
      return res.status(404).json({ error: 'Equipamento não encontrado.' });
    }
    const eq = existingEquipments[eqIndex];
    if (eq.active === false || eq.status === 'baixado') {
      return res.status(400).json({
        error: 'Não é possível abrir manutenção para um equipamento baixado ou inativo.',
        code: 'EQUIPMENT_INACTIVE'
      });
    }

    const targetCompanyId = body.companyId || eq.companyId || '';
    const comp = (db.companies || []).find(c => c && c.id === targetCompanyId);
    if (comp && comp.active === false) {
      return res.status(400).json({
        error: 'Não é possível abrir nova manutenção para uma empresa inativa.',
        code: 'COMPANY_INACTIVE'
      });
    }

    const maxNumber = existingMaintenances.reduce((max, m) => Math.max(max, Number((m && m.orderNumber) || 0)), 0);
    const nextOrderNumber = maxNumber + 1;

    const nowIso = new Date().toISOString();
    const initialStatus = body.status || 'aberta';

    const newMaintenance = {
      id: `maint-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      orderNumber: nextOrderNumber,
      companyId: targetCompanyId,
      companyName: toUpper(body.companyName || (comp ? (comp.tradeName || comp.corporateName) : eq.companyName)) || 'EMPRESA',
      equipmentId: body.equipmentId,
      patrimonio: toUpper(body.patrimonio || eq.patrimonio) || '',
      equipmentDescription: toUpper(body.equipmentDescription || `${eq.brand} ${eq.model} (${eq.type})`) || 'EQUIPAMENTO',
      sector: toUpper(body.sector || eq.sector) || '',
      responsibleUser: toUpper(body.responsibleUser || eq.responsibleUser) || '',
      type: body.type || 'preventiva',
      reportedIssue: body.reportedIssue || 'Manutenção preventiva periódica programada.',
      technicalReport: body.technicalReport || '',
      actionsTaken: body.actionsTaken || '',
      status: initialStatus,
      statusDates: {
        [initialStatus]: nowIso
      },
      coveredByPlan: body.coveredByPlan !== false,
      items: Array.isArray(body.items) ? body.items : [],
      partsTotal: Number(body.partsTotal || 0),
      servicesTotal: Number(body.servicesTotal || 0),
      discount: Number(body.discount || 0),
      total: Number(body.total || 0),
      warrantyDays: Number(body.warrantyDays || 90),
      entryDate: body.entryDate || nowIso.substring(0, 10),
      completionDate: body.completionDate || undefined,
      deliveredDate: body.deliveredDate || undefined,
      technicianName: toUpper(body.technicianName) || 'TÉCNICO RESPONSÁVEL',
      notes: body.notes || '',
      workOrderId: body.workOrderId || undefined,
      createdAt: nowIso
    };

    const nextMaintenances = [newMaintenance, ...existingMaintenances];
    let nextEquipments = existingEquipments;
    if (['aberta', 'analise', 'orcamento', 'aprovada', 'manutencao', 'aguardando_peca'].includes(initialStatus)) {
      if (eq.status === 'operacional' && eq.active !== false) {
        nextEquipments = existingEquipments.map((item, idx) =>
          idx === eqIndex ? { ...item, status: 'em_manutencao' } : item
        );
      }
    }

    const nextDb = {
      ...db,
      companyMaintenances: nextMaintenances,
      companyEquipments: nextEquipments
    };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao registrar manutenção. Tente novamente.'
    );
    if (!saved) return;

    res.status(201).json(normalizeCompanyMaintenanceRecord(newMaintenance, db.companies || [], nextEquipments));
  });
});

app.put('/api/company-maintenances/:id', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingMaintenances = Array.isArray(db.companyMaintenances) ? db.companyMaintenances : [];
    const existingEquipments = Array.isArray(db.companyEquipments) ? db.companyEquipments : [];
    const index = existingMaintenances.findIndex(m => m && m.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Registro de manutenção não encontrado.' });
    }

    const existing = existingMaintenances[index];
    const body = req.body || {};
    const nextStatus = body.status !== undefined ? body.status : existing.status;

    const nowIso = new Date().toISOString();
    const nextStatusDates = { ...(existing.statusDates || {}) };
    if (nextStatus !== existing.status && !nextStatusDates[nextStatus]) {
      nextStatusDates[nextStatus] = nowIso;
    }

    const updated = {
      ...existing,
      type: body.type !== undefined ? body.type : existing.type,
      reportedIssue: body.reportedIssue !== undefined ? body.reportedIssue : existing.reportedIssue,
      technicalReport: body.technicalReport !== undefined ? body.technicalReport : existing.technicalReport,
      actionsTaken: body.actionsTaken !== undefined ? body.actionsTaken : existing.actionsTaken,
      status: nextStatus,
      statusDates: nextStatusDates,
      coveredByPlan: body.coveredByPlan !== undefined ? Boolean(body.coveredByPlan) : existing.coveredByPlan,
      items: body.items !== undefined ? body.items : existing.items,
      partsTotal: body.partsTotal !== undefined ? Number(body.partsTotal) : existing.partsTotal,
      servicesTotal: body.servicesTotal !== undefined ? Number(body.servicesTotal) : existing.servicesTotal,
      discount: body.discount !== undefined ? Number(body.discount) : existing.discount,
      total: body.total !== undefined ? Number(body.total) : existing.total,
      warrantyDays: body.warrantyDays !== undefined ? Number(body.warrantyDays) : existing.warrantyDays,
      entryDate: body.entryDate !== undefined ? body.entryDate : existing.entryDate,
      completionDate: body.completionDate !== undefined ? body.completionDate : existing.completionDate,
      deliveredDate: body.deliveredDate !== undefined ? body.deliveredDate : existing.deliveredDate,
      technicianName: body.technicianName !== undefined ? toUpper(body.technicianName) : existing.technicianName,
      notes: body.notes !== undefined ? body.notes : existing.notes,
      workOrderId: body.workOrderId !== undefined ? body.workOrderId : existing.workOrderId,
      updatedAt: nowIso
    };

    const nextMaintenances = existingMaintenances.map((m, idx) => (idx === index ? updated : m));
    let nextEquipments = existingEquipments;
    if (['concluida', 'entregue'].includes(nextStatus)) {
      nextEquipments = existingEquipments.map(eq =>
        eq && eq.id === updated.equipmentId && eq.status === 'em_manutencao' && eq.active !== false
          ? { ...eq, status: 'operacional' }
          : eq
      );
    }

    const nextDb = {
      ...db,
      companyMaintenances: nextMaintenances,
      companyEquipments: nextEquipments
    };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao atualizar manutenção. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json(normalizeCompanyMaintenanceRecord(updated, db.companies || [], nextEquipments));
  });
});

app.delete('/api/company-maintenances/:id', requireAuth, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingMaintenances = Array.isArray(db.companyMaintenances) ? db.companyMaintenances : [];
    const nextMaintenances = existingMaintenances.filter(m => m && m.id !== req.params.id);
    const nextDb = { ...db, companyMaintenances: nextMaintenances };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao excluir manutenção. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json({ success: true });
  });
});

// ==========================================
// 5. CRM COMERCIAL (PROSPECÇÃO & OPORTUNIDADES B2B - FASE 2)
// ==========================================

const CRM_VALID_STAGES = new Set([
  'prospeccao',
  'contato_inicial',
  'levantamento_tecnico',
  'proposta_enviada',
  'negociacao',
  'fechado_ganho',
  'fechado_perdido'
]);
const CRM_CLOSED_STAGES = new Set(['fechado_ganho', 'fechado_perdido']);
const CRM_VALID_SEGMENTS = new Set(['escritorio', 'contabilidade', 'imobiliaria', 'outro']);
const CRM_VALID_PRIORITIES = new Set(['baixa', 'media', 'alta']);
const CRM_VALID_LEAD_SOURCES = new Set([
  'indicacao',
  'visita_presencial',
  'telefone',
  'whatsapp',
  'site',
  'instagram',
  'outro'
]);
const CRM_VALID_NEXT_ACTION_TYPES = new Set([
  'ligacao',
  'whatsapp',
  'visita',
  'reuniao',
  'enviar_proposta',
  'outro'
]);
const CRM_VALID_ACTIVITY_TYPES = new Set([
  'ligacao',
  'whatsapp',
  'email',
  'visita',
  'reuniao',
  'proposta',
  'observacao'
]);
const CRM_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CRM_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const CRM_DATETIME_PREFIX_REGEX = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function isValidIsoDateOnly(value) {
  if (!CRM_DATE_REGEX.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function normalizeCrmActivityDate(rawDate) {
  if (rawDate === undefined || rawDate === null || String(rawDate).trim() === '') {
    return { ok: true, value: new Date().toISOString() };
  }
  const str = String(rawDate).trim();
  const match = CRM_DATETIME_PREFIX_REGEX.exec(str);
  if (!match) {
    return { ok: false, error: 'Data/horário da atividade inválido. Utilize o formato ISO (AAAA-MM-DD ou AAAA-MM-DDTHH:mm).' };
  }
  const [, datePart, hhStr, mmStr, ssStr] = match;
  if (!isValidIsoDateOnly(datePart)) {
    return { ok: false, error: 'Data da atividade inválida no calendário.' };
  }
  if (hhStr !== undefined) {
    const hh = Number(hhStr);
    const mm = Number(mmStr);
    const ss = ssStr !== undefined ? Number(ssStr) : 0;
    if (hh > 23 || mm > 59 || ss > 59) {
      return { ok: false, error: 'Horário da atividade inválido.' };
    }
    const parsed = new Date(str.includes(' ') ? str.replace(' ', 'T') : str);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, error: 'Data/horário da atividade inválido.' };
    }
    return { ok: true, value: str.includes(' ') ? str.replace(' ', 'T') : str };
  }
  return { ok: true, value: datePart };
}

function getCrmActivityTimestampMs(act) {
  const rawDate = String(act?.date || '').trim();
  if (rawDate) {
    const normalized = rawDate.length === 10 ? `${rawDate}T00:00:00` : rawDate.replace(' ', 'T');
    const ms = Date.parse(normalized);
    if (!Number.isNaN(ms)) return ms;
  }
  const createdMs = Date.parse(String(act?.createdAt || ''));
  return Number.isNaN(createdMs) ? 0 : createdMs;
}

function sortCrmActivitiesDescending(activities = []) {
  return [...activities].sort((a, b) => {
    const diff = getCrmActivityTimestampMs(b) - getCrmActivityTimestampMs(a);
    if (diff !== 0) return diff;
    return Date.parse(String(b?.createdAt || '')) - Date.parse(String(a?.createdAt || ''));
  });
}

function normalizeCrmActivityRecord(activity, fallbackOpportunityId = '') {
  if (!activity || typeof activity !== 'object') return activity;
  return {
    ...activity,
    opportunityId: activity.opportunityId || fallbackOpportunityId,
    type: CRM_VALID_ACTIVITY_TYPES.has(activity.type) ? activity.type : 'observacao',
    date: activity.date || activity.createdAt || '',
    summary: String(activity.summary || '').trim(),
    createdAt: activity.createdAt || new Date().toISOString()
  };
}

function generateNextCrmCode(opportunities = []) {
  let maxSeq = 0;
  for (const opp of opportunities) {
    const m = /^CRM-(\d+)$/i.exec(String(opp?.code || '').trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isSafeInteger(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `CRM-${String(maxSeq + 1).padStart(4, '0')}`;
}

function normalizeCrmOpportunityRecord(opp) {
  if (!opp) return opp;
  const stage = CRM_VALID_STAGES.has(opp.stage) ? opp.stage : 'prospeccao';
  const segment = CRM_VALID_SEGMENTS.has(opp.segment) ? opp.segment : 'outro';
  const priority = CRM_VALID_PRIORITIES.has(opp.priority) ? opp.priority : 'media';
  const originType = opp.companyId ? 'empresa_existente' : (opp.originType || 'prospecto');
  return {
    ...opp,
    originType,
    stage,
    segment,
    priority,
    estimatedMonthlyValue: Number(opp.estimatedMonthlyValue || 0),
    activities: Array.isArray(opp.activities)
      ? opp.activities.map(a => normalizeCrmActivityRecord(a, opp.id))
      : []
  };
}

function parseOptionalNonNegativeNumber(value, fieldLabel, { integer = false, max = null } = {}) {
  if (value === undefined || value === null || value === '') return { ok: true, value: undefined };
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return { ok: false, error: `${fieldLabel} deve ser um número válido maior ou igual a zero.` };
  }
  if (integer && !Number.isInteger(num)) {
    return { ok: false, error: `${fieldLabel} deve ser um número inteiro.` };
  }
  if (max !== null && num > max) {
    return { ok: false, error: `${fieldLabel} não pode ser maior que ${max}.` };
  }
  return { ok: true, value: num };
}

function validateAndBuildCrmPayload(body, db, existing = null) {
  const companies = db.companies || [];
  const plans = db.companyPlans || [];
  const opportunities = db.crmOpportunities || [];

  // Vínculo opcional com empresa existente
  let linkedCompany = null;
  let resolvedCompanyId = existing ? existing.companyId : undefined;
  if (body.companyId !== undefined) {
    const rawCompId = body.companyId ? String(body.companyId).trim() : '';
    if (!rawCompId) {
      resolvedCompanyId = undefined;
    } else {
      linkedCompany = companies.find(c => c.id === rawCompId);
      if (!linkedCompany) {
        return {
          status: 404,
          error: 'Empresa vinculada não encontrada.',
          code: 'LINKED_COMPANY_NOT_FOUND'
        };
      }
      resolvedCompanyId = linkedCompany.id;
    }
  } else if (resolvedCompanyId) {
    linkedCompany = companies.find(c => c.id === resolvedCompanyId) || null;
  }

  const companyName =
    body.companyName !== undefined
      ? toUpper(body.companyName)
      : existing
      ? existing.companyName
      : linkedCompany
      ? toUpper(linkedCompany.tradeName || linkedCompany.corporateName)
      : '';

  if (!companyName) {
    return { status: 400, error: 'O nome da empresa ou prospecto é obrigatório.', code: 'MISSING_COMPANY_NAME' };
  }

  const contactName =
    body.contactName !== undefined
      ? toUpper(body.contactName)
      : existing
      ? existing.contactName
      : '';

  if (!contactName) {
    return { status: 400, error: 'O nome do contato principal é obrigatório.', code: 'MISSING_CONTACT_NAME' };
  }

  const segment =
    body.segment !== undefined
      ? String(body.segment || '').trim()
      : existing
      ? existing.segment
      : 'outro';
  if (!CRM_VALID_SEGMENTS.has(segment)) {
    return { status: 400, error: 'Segmento comercial inválido.', code: 'INVALID_CRM_SEGMENT' };
  }

  const stage =
    body.stage !== undefined
      ? String(body.stage || '').trim()
      : existing
      ? existing.stage
      : 'prospeccao';
  if (!CRM_VALID_STAGES.has(stage)) {
    return { status: 400, error: 'Etapa comercial inválida.', code: 'INVALID_CRM_STAGE' };
  }

  const existingConvertedCompanyId =
    typeof existing?.convertedCompanyId === 'string' ? existing.convertedCompanyId.trim() : '';
  const hasValidConvertedCompany =
    Boolean(existingConvertedCompanyId) &&
    companies.some(c => c && c.id === existingConvertedCompanyId);
  if (hasValidConvertedCompany && stage !== 'fechado_ganho') {
    return {
      status: 409,
      error: 'Oportunidade já convertida em empresa não pode ter seu estágio alterado para fora de "Fechado Ganho".',
      code: 'CRM_CONVERTED_STAGE_LOCKED'
    };
  }

  const priority =
    body.priority !== undefined
      ? String(body.priority || '').trim()
      : existing
      ? existing.priority
      : 'media';
  if (!CRM_VALID_PRIORITIES.has(priority)) {
    return { status: 400, error: 'Prioridade inválida.', code: 'INVALID_CRM_PRIORITY' };
  }

  let leadSource = existing ? existing.leadSource : undefined;
  if (body.leadSource !== undefined) {
    const rawSource = String(body.leadSource || '').trim();
    if (!rawSource) {
      leadSource = undefined;
    } else if (!CRM_VALID_LEAD_SOURCES.has(rawSource)) {
      return { status: 400, error: 'Origem do lead inválida.', code: 'INVALID_CRM_LEAD_SOURCE' };
    } else {
      leadSource = rawSource;
    }
  }

  let nextActionType = existing ? existing.nextActionType : undefined;
  if (body.nextActionType !== undefined) {
    const rawType = String(body.nextActionType || '').trim();
    if (!rawType) {
      nextActionType = undefined;
    } else if (!CRM_VALID_NEXT_ACTION_TYPES.has(rawType)) {
      return { status: 400, error: 'Tipo de próxima ação inválido.', code: 'INVALID_CRM_NEXT_ACTION_TYPE' };
    } else {
      nextActionType = rawType;
    }
  }

  let nextActionDate = existing ? existing.nextActionDate : undefined;
  if (body.nextActionDate !== undefined) {
    const rawDate = String(body.nextActionDate || '').trim();
    if (!rawDate) {
      nextActionDate = undefined;
    } else if (!isValidIsoDateOnly(rawDate)) {
      return { status: 400, error: 'Data da próxima ação inválida. Utilize o formato YYYY-MM-DD.', code: 'INVALID_DATE' };
    } else {
      nextActionDate = rawDate;
    }
  }

  let contactEmail = existing ? existing.contactEmail : undefined;
  if (body.contactEmail !== undefined) {
    const rawEmail = String(body.contactEmail || '').trim().toLowerCase();
    if (!rawEmail) {
      contactEmail = undefined;
    } else if (!CRM_EMAIL_REGEX.test(rawEmail)) {
      return { status: 400, error: 'E-mail do contato inválido.', code: 'INVALID_EMAIL' };
    } else {
      contactEmail = rawEmail;
    }
  }

  const monthlyCheck = parseOptionalNonNegativeNumber(
    body.estimatedMonthlyValue !== undefined ? body.estimatedMonthlyValue : existing?.estimatedMonthlyValue,
    'Valor mensal estimado'
  );
  if (!monthlyCheck.ok) {
    return { status: 400, error: monthlyCheck.error, code: 'INVALID_NUMERIC_VALUE' };
  }

  const oneTimeCheck = parseOptionalNonNegativeNumber(
    body.estimatedOneTimeValue !== undefined ? body.estimatedOneTimeValue : existing?.estimatedOneTimeValue,
    'Valor avulso/implantação estimado'
  );
  if (!oneTimeCheck.ok) {
    return { status: 400, error: oneTimeCheck.error, code: 'INVALID_NUMERIC_VALUE' };
  }

  const eqCountCheck = parseOptionalNonNegativeNumber(
    body.estimatedEquipmentsCount !== undefined ? body.estimatedEquipmentsCount : existing?.estimatedEquipmentsCount,
    'Quantidade estimada de equipamentos',
    { integer: true }
  );
  if (!eqCountCheck.ok) {
    return { status: 400, error: eqCountCheck.error, code: 'INVALID_NUMERIC_VALUE' };
  }

  const probCheck = parseOptionalNonNegativeNumber(
    body.probability !== undefined ? body.probability : existing?.probability,
    'Probabilidade',
    { integer: true, max: 100 }
  );
  if (!probCheck.ok) {
    return { status: 400, error: probCheck.error, code: 'INVALID_NUMERIC_VALUE' };
  }

  let interestedPlanId = existing ? existing.interestedPlanId : undefined;
  let interestedPlanName = existing ? existing.interestedPlanName : undefined;
  if (body.interestedPlanId !== undefined) {
    const rawPlanId = body.interestedPlanId ? String(body.interestedPlanId).trim() : '';
    if (!rawPlanId) {
      interestedPlanId = undefined;
      interestedPlanName = body.interestedPlanName !== undefined ? (toUpper(body.interestedPlanName) || undefined) : undefined;
    } else {
      const foundPlan = plans.find(p => p.id === rawPlanId);
      if (!foundPlan) {
        return { status: 404, error: 'Plano de interesse não encontrado.', code: 'PLAN_NOT_FOUND' };
      }
      interestedPlanId = foundPlan.id;
      interestedPlanName = foundPlan.name;
    }
  } else if (body.interestedPlanName !== undefined) {
    interestedPlanName = toUpper(body.interestedPlanName) || undefined;
  }

  // Validação de CNPJ quando informado + prevenção de duplicidade sem impedir vínculo explícito
  let rawCnpj = '';
  if (body.cnpj !== undefined) {
    rawCnpj = String(body.cnpj || '').trim();
  } else if (existing) {
    rawCnpj = existing.cnpj || '';
  } else if (linkedCompany) {
    rawCnpj = linkedCompany.cnpj || '';
  }

  let normalizedCnpj = '';
  if (rawCnpj !== '') {
    const validation = validateCnpjValue(rawCnpj);
    if (!validation.valid) {
      return { status: 400, error: validation.error, code: 'INVALID_CNPJ' };
    }
    normalizedCnpj = validation.normalized;

    const existingCompanyWithCnpj = companies.find(c => cleanCnpjValue(c.cnpj) === normalizedCnpj);
    const allowedCompanyIds = new Set(
      [resolvedCompanyId, existing?.convertedCompanyId].filter(Boolean)
    );
    if (existingCompanyWithCnpj && !allowedCompanyIds.has(existingCompanyWithCnpj.id)) {
      return {
        status: 409,
        error: `Este CNPJ já está cadastrado na empresa "${existingCompanyWithCnpj.tradeName || existingCompanyWithCnpj.corporateName}". Vincule a oportunidade a essa empresa existente em vez de duplicar o cadastro.`,
        code: 'DUPLICATE_COMPANY_CNPJ',
        existingCompanyId: existingCompanyWithCnpj.id,
        existingCompanyName: existingCompanyWithCnpj.tradeName || existingCompanyWithCnpj.corporateName
      };
    }

    if (!CRM_CLOSED_STAGES.has(stage)) {
      const duplicateOpenOpp = opportunities.find(
        o =>
          (!existing || o.id !== existing.id) &&
          !CRM_CLOSED_STAGES.has(o.stage) &&
          cleanCnpjValue(o.cnpj) === normalizedCnpj
      );
      if (duplicateOpenOpp) {
        return {
          status: 409,
          error: `Já existe uma oportunidade comercial em aberto para este CNPJ (${duplicateOpenOpp.code || duplicateOpenOpp.companyName}).`,
          code: 'DUPLICATE_OPPORTUNITY_CNPJ',
          existingOpportunityId: duplicateOpenOpp.id,
          existingOpportunityCode: duplicateOpenOpp.code
        };
      }
    }
  }

  const nowIso = new Date().toISOString();
  const closedAt = CRM_CLOSED_STAGES.has(stage)
    ? (existing?.closedAt || nowIso)
    : undefined;

  const corporateName =
    body.corporateName !== undefined
      ? (toUpper(body.corporateName) || undefined)
      : existing
      ? existing.corporateName
      : linkedCompany?.corporateName;

  const record = {
    originType: resolvedCompanyId ? 'empresa_existente' : 'prospecto',
    companyId: resolvedCompanyId,
    companyName,
    corporateName,
    cnpj: normalizedCnpj || undefined,
    segment,
    cnae: body.cnae !== undefined ? (toUpper(body.cnae) || undefined) : (existing ? existing.cnae : linkedCompany?.cnae),
    porte: body.porte !== undefined ? (toUpper(body.porte) || undefined) : (existing ? existing.porte : linkedCompany?.porte),
    city: body.city !== undefined ? (toUpper(body.city) || undefined) : (existing ? existing.city : linkedCompany?.city),
    state: body.state !== undefined ? (toUpper(body.state) || undefined) : (existing ? existing.state : linkedCompany?.state),
    contactName,
    contactRole: body.contactRole !== undefined ? (toUpper(body.contactRole) || undefined) : existing?.contactRole,
    contactPhone: body.contactPhone !== undefined ? (String(body.contactPhone || '').trim() || undefined) : existing?.contactPhone,
    contactWhatsapp: body.contactWhatsapp !== undefined ? (String(body.contactWhatsapp || '').trim() || undefined) : existing?.contactWhatsapp,
    contactEmail,
    leadSource,
    stage,
    priority,
    estimatedEquipmentsCount: eqCountCheck.value,
    interestedPlanId,
    interestedPlanName,
    estimatedMonthlyValue: monthlyCheck.value !== undefined ? monthlyCheck.value : 0,
    estimatedOneTimeValue: oneTimeCheck.value,
    probability: probCheck.value,
    ownerName: body.ownerName !== undefined ? (toUpper(body.ownerName) || undefined) : existing?.ownerName,
    nextAction: body.nextAction !== undefined ? (String(body.nextAction || '').trim() || undefined) : existing?.nextAction,
    nextActionDate,
    nextActionType,
    lastContactAt: existing?.lastContactAt,
    lastContactSummary: existing?.lastContactSummary,
    notes: body.notes !== undefined ? (String(body.notes || '').trim() || undefined) : existing?.notes,
    lostReason:
      stage === 'fechado_perdido'
        ? (body.lostReason !== undefined ? (String(body.lostReason || '').trim() || undefined) : existing?.lostReason)
        : undefined,
    quoteId: body.quoteId !== undefined ? (String(body.quoteId || '').trim() || undefined) : existing?.quoteId,
    closedAt,
    convertedCompanyId: existing?.convertedCompanyId,
    convertedCustomerId: existing?.convertedCustomerId,
    convertedBy: existing?.convertedBy,
    conversionRequestId: existing?.conversionRequestId,
    convertedAt: existing?.convertedAt
  };

  return { ok: true, record, nowIso };
}

app.get('/api/crm/opportunities', requireAuth, (req, res) => {
  const db = getDatabase();
  let list = (db.crmOpportunities || []).map(normalizeCrmOpportunityRecord);

  if (req.query.stage && req.query.stage !== 'todos') {
    list = list.filter(o => o.stage === req.query.stage);
  }
  if (req.query.segment && req.query.segment !== 'todos') {
    list = list.filter(o => o.segment === req.query.segment);
  }
  if (req.query.companyId) {
    list = list.filter(o => o.companyId === req.query.companyId);
  }
  if (req.query.originType && req.query.originType !== 'todos') {
    list = list.filter(o => o.originType === req.query.originType);
  }
  if (req.query.openOnly === 'true') {
    list = list.filter(o => !CRM_CLOSED_STAGES.has(o.stage));
  }
  if (req.query.search) {
    const q = String(req.query.search || '').trim().toLowerCase();
    const qCnpj = cleanCnpjValue(req.query.search);
    list = list.filter(o =>
      (o.companyName || '').toLowerCase().includes(q) ||
      (o.corporateName || '').toLowerCase().includes(q) ||
      (o.contactName || '').toLowerCase().includes(q) ||
      (o.code || '').toLowerCase().includes(q) ||
      (qCnpj && cleanCnpjValue(o.cnpj).includes(qCnpj))
    );
  }

  const sorted = [...list].sort((a, b) =>
    String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
  );
  res.json(sorted);
});

app.get('/api/crm/opportunities/:id', requireAuth, (req, res) => {
  const db = getDatabase();
  const opp = (db.crmOpportunities || []).find(o => o.id === req.params.id);
  if (!opp) {
    return res.status(404).json({ error: 'Oportunidade comercial não encontrada.' });
  }
  res.json(normalizeCrmOpportunityRecord(opp));
});

app.post('/api/crm/opportunities', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingOpps = Array.isArray(db.crmOpportunities) ? db.crmOpportunities : [];

    const result = validateAndBuildCrmPayload(req.body || {}, db, null);
    if (!result.ok) {
      return res.status(result.status).json({
        error: result.error,
        code: result.code,
        existingCompanyId: result.existingCompanyId,
        existingCompanyName: result.existingCompanyName,
        existingOpportunityId: result.existingOpportunityId,
        existingOpportunityCode: result.existingOpportunityCode
      });
    }

    const newOpportunity = {
      id: `crm-opp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      code: generateNextCrmCode(existingOpps),
      ...result.record,
      activities: [],
      createdAt: result.nowIso,
      updatedAt: result.nowIso
    };

    const nextOpps = [newOpportunity, ...existingOpps];
    const nextDb = { ...db, crmOpportunities: nextOpps };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao cadastrar oportunidade comercial. Tente novamente.'
    );
    if (!saved) return;

    res.status(201).json(normalizeCrmOpportunityRecord(newOpportunity));
  });
});

app.put('/api/crm/opportunities/:id', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingOpps = Array.isArray(db.crmOpportunities) ? db.crmOpportunities : [];

    const index = existingOpps.findIndex(o => o && o.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Oportunidade comercial não encontrada.' });
    }

    const existing = existingOpps[index];
    const result = validateAndBuildCrmPayload(req.body || {}, db, existing);
    if (!result.ok) {
      return res.status(result.status).json({
        error: result.error,
        code: result.code,
        existingCompanyId: result.existingCompanyId,
        existingCompanyName: result.existingCompanyName,
        existingOpportunityId: result.existingOpportunityId,
        existingOpportunityCode: result.existingOpportunityCode
      });
    }

    const updatedOpportunity = {
      ...existing,
      ...result.record,
      id: existing.id,
      code: existing.code,
      activities: Array.isArray(existing.activities) ? existing.activities : [],
      createdAt: existing.createdAt,
      updatedAt: result.nowIso
    };

    const nextOpps = existingOpps.map((o, idx) => (idx === index ? updatedOpportunity : o));
    const nextDb = { ...db, crmOpportunities: nextOpps };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao atualizar oportunidade comercial. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json(normalizeCrmOpportunityRecord(updatedOpportunity));
  });
});

app.delete('/api/crm/opportunities/:id', requireAuth, requireAdminPassword, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingOpps = Array.isArray(db.crmOpportunities) ? db.crmOpportunities : [];

    const index = existingOpps.findIndex(o => o && o.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Oportunidade comercial não encontrada.' });
    }

    const nextOpps = existingOpps.filter((_, idx) => idx !== index);
    const nextDb = { ...db, crmOpportunities: nextOpps };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao excluir oportunidade comercial. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.json({ success: true });
  });
});

app.get('/api/crm/opportunities/:id/activities', requireAuth, (req, res) => {
  const db = getDatabase();
  const opp = (db.crmOpportunities || []).find(o => o.id === req.params.id);
  if (!opp) {
    return res.status(404).json({ error: 'Oportunidade comercial não encontrada.' });
  }
  const normalized = normalizeCrmOpportunityRecord(opp);
  res.json(sortCrmActivitiesDescending(normalized.activities));
});

app.post('/api/crm/opportunities/:id/activities', requireAuth, async (req, res) => {
  const body = req.body || {};

  const activityType = String(body.type || '').trim();
  if (!CRM_VALID_ACTIVITY_TYPES.has(activityType)) {
    return res.status(400).json({
      error: 'Tipo de atividade comercial inválido.',
      code: 'INVALID_CRM_ACTIVITY_TYPE'
    });
  }

  const summary = String(body.summary || '').trim();
  if (!summary) {
    return res.status(400).json({
      error: 'A descrição do contato ou anotação é obrigatória.',
      code: 'MISSING_ACTIVITY_SUMMARY'
    });
  }

  const dateCheck = normalizeCrmActivityDate(body.date);
  if (!dateCheck.ok) {
    return res.status(400).json({
      error: dateCheck.error,
      code: 'INVALID_ACTIVITY_DATE'
    });
  }

  const outcome = body.outcome !== undefined ? (String(body.outcome || '').trim() || undefined) : undefined;
  const clientRequestId = body.clientRequestId !== undefined
    ? (String(body.clientRequestId || '').trim() || undefined)
    : undefined;

  let nextActionScheduled;
  let nextActionDateScheduled;
  let nextActionTypeScheduled;

  if (body.nextActionDateScheduled !== undefined) {
    const rawNextDate = String(body.nextActionDateScheduled || '').trim();
    if (!rawNextDate) {
      nextActionDateScheduled = '';
    } else if (!isValidIsoDateOnly(rawNextDate)) {
      return res.status(400).json({
        error: 'Data do próximo retorno inválida. Utilize o formato AAAA-MM-DD.',
        code: 'INVALID_DATE'
      });
    } else {
      nextActionDateScheduled = rawNextDate;
    }
  }

  if (body.nextActionTypeScheduled !== undefined) {
    const rawNextType = String(body.nextActionTypeScheduled || '').trim();
    if (!rawNextType) {
      nextActionTypeScheduled = '';
    } else if (!CRM_VALID_NEXT_ACTION_TYPES.has(rawNextType)) {
      return res.status(400).json({
        error: 'Tipo de próxima ação inválido.',
        code: 'INVALID_CRM_NEXT_ACTION_TYPE'
      });
    } else {
      nextActionTypeScheduled = rawNextType;
    }
  }

  if (body.nextActionScheduled !== undefined) {
    nextActionScheduled = String(body.nextActionScheduled || '').trim();
  }

  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingOpps = Array.isArray(db.crmOpportunities) ? db.crmOpportunities : [];
    const index = existingOpps.findIndex(o => o && o.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Oportunidade comercial não encontrada.' });
    }

    const existing = existingOpps[index];
    const existingActivities = Array.isArray(existing.activities)
      ? existing.activities.map(a => normalizeCrmActivityRecord(a, existing.id))
      : [];

    // Idempotência por clientRequestId (evita duplicidade em duplo clique ou retry)
    if (clientRequestId) {
      const duplicate = existingActivities.find(a => a.clientRequestId === clientRequestId);
      if (duplicate) {
        return res.status(200).json({
          opportunity: normalizeCrmOpportunityRecord(existing),
          activity: duplicate,
          deduplicated: true
        });
      }
    }

    const nowIso = new Date().toISOString();
    const createdBy = String(req.user?.name || req.user?.username || '').trim() || undefined;

    const newActivity = normalizeCrmActivityRecord(
      {
        id: `crm-act-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        opportunityId: existing.id,
        type: activityType,
        date: dateCheck.value,
        summary,
        outcome,
        nextActionScheduled: nextActionScheduled || undefined,
        nextActionDateScheduled: nextActionDateScheduled || undefined,
        nextActionTypeScheduled: nextActionTypeScheduled || undefined,
        createdBy,
        clientRequestId,
        createdAt: nowIso
      },
      existing.id
    );

    const nextActivities = [...existingActivities, newActivity];
    const sortedLatest = sortCrmActivitiesDescending(nextActivities);
    const mostRecentActivity = sortedLatest[0] || newActivity;

    const shouldUpdateNextAction =
      body.updateNextAction === true ||
      body.nextActionScheduled !== undefined ||
      body.nextActionDateScheduled !== undefined ||
      body.nextActionTypeScheduled !== undefined;

    const updatedOpportunity = {
      ...existing,
      activities: nextActivities,
      lastContactAt: mostRecentActivity.date || mostRecentActivity.createdAt || nowIso,
      lastContactSummary: mostRecentActivity.summary,
      nextAction: shouldUpdateNextAction && nextActionScheduled !== undefined
        ? (nextActionScheduled || undefined)
        : existing.nextAction,
      nextActionDate: shouldUpdateNextAction && nextActionDateScheduled !== undefined
        ? (nextActionDateScheduled || undefined)
        : existing.nextActionDate,
      nextActionType: shouldUpdateNextAction && nextActionTypeScheduled !== undefined
        ? (nextActionTypeScheduled || undefined)
        : existing.nextActionType,
      updatedAt: nowIso
    };

    const nextOpps = existingOpps.map((o, idx) => (idx === index ? updatedOpportunity : o));
    const nextDb = { ...db, crmOpportunities: nextOpps };
    const saved = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao registrar atividade no CRM. Recarregue e tente novamente.'
    );
    if (!saved) return;

    res.status(201).json({
      opportunity: normalizeCrmOpportunityRecord(updatedOpportunity),
      activity: newActivity,
      deduplicated: false
    });
  });
});

app.post('/api/crm/opportunities/:id/convert', requireAuth, async (req, res) => {
  await ensureDatabaseLoaded();
  const body = req.body || {};

  // Valida conversionRequestId se fornecido explicitamente
  let conversionRequestId;
  if (body.conversionRequestId !== undefined) {
    if (typeof body.conversionRequestId !== 'string') {
      return res.status(400).json({
        error: 'Identificador de solicitação de conversão inválido.',
        code: 'INVALID_CONVERSION_REQUEST_ID'
      });
    }
    const trimmedReqId = body.conversionRequestId.trim();
    if (!trimmedReqId || trimmedReqId.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(trimmedReqId)) {
      return res.status(400).json({
        error: 'Identificador de solicitação de conversão inválido.',
        code: 'INVALID_CONVERSION_REQUEST_ID'
      });
    }
    conversionRequestId = trimmedReqId;
  }

  // Valida modo se fornecido explicitamente
  let requestedMode = '';
  if (body.mode !== undefined && body.mode !== null && body.mode !== '') {
    requestedMode = String(body.mode).trim();
    if (requestedMode !== 'create_new' && requestedMode !== 'link_existing') {
      return res.status(400).json({
        error: 'Modo de conversão inválido. Utilize "create_new" ou "link_existing".',
        code: 'INVALID_CONVERSION_MODE'
      });
    }
  }

  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const existingOpps = Array.isArray(db.crmOpportunities) ? db.crmOpportunities : [];
    const existingCompanies = Array.isArray(db.companies) ? db.companies : [];
    const existingCustomers = Array.isArray(db.customers) ? db.customers : [];

    const oppIndex = existingOpps.findIndex(o => o && o.id === req.params.id);
    if (oppIndex === -1) {
      return res.status(404).json({
        error: 'Oportunidade comercial não encontrada.',
        code: 'OPPORTUNITY_NOT_FOUND'
      });
    }

    const existingOpp = existingOpps[oppIndex];

    // Idempotência: oportunidade já convertida ou repetição da mesma solicitação
    if (
      existingOpp.convertedCompanyId ||
      (conversionRequestId && existingOpp.conversionRequestId === conversionRequestId)
    ) {
      const linkedComp = existingOpp.convertedCompanyId
        ? existingCompanies.find(c => c && c.id === existingOpp.convertedCompanyId)
        : null;

      if (!linkedComp) {
        return res.status(409).json({
          error:
            'Esta oportunidade já possui registro de conversão, porém a empresa vinculada não foi encontrada no cadastro (possivelmente foi excluída). Intervenção necessária antes de prosseguir.',
          code: 'CONVERTED_COMPANY_MISSING',
          convertedCompanyId: existingOpp.convertedCompanyId
        });
      }

      const linkedCustId = existingOpp.convertedCustomerId || linkedComp.customerId;
      const existingCust = linkedCustId
        ? existingCustomers.find(c => c && c.id === linkedCustId) || null
        : null;

      return res.status(200).json({
        opportunity: normalizeCrmOpportunityRecord(existingOpp),
        company: normalizeCompanyRecord(linkedComp),
        customer: existingCust,
        alreadyConverted: true
      });
    }

    // Somente oportunidades ganhas podem ser convertidas
    if (existingOpp.stage !== 'fechado_ganho') {
      return res.status(400).json({
        error: 'Somente oportunidades na etapa "Fechado Ganho" podem ser convertidas em empresa cliente.',
        code: 'CRM_STAGE_NOT_WON'
      });
    }

    // Valida cliente opcional (não cria cliente automaticamente neste bloco)
    let linkedCustomer = null;
    const requestedCustomerId =
      body.customerId !== undefined ? String(body.customerId || '').trim() : '';
    if (requestedCustomerId) {
      linkedCustomer = existingCustomers.find(c => c && c.id === requestedCustomerId) || null;
      if (!linkedCustomer) {
        return res.status(404).json({
          error: 'Cliente informado para vínculo não foi encontrado no cadastro.',
          code: 'CUSTOMER_NOT_FOUND'
        });
      }
    }

    // Determina empresa de destino vs criação de nova empresa
    const requestedCompanyId =
      body.companyId !== undefined ? String(body.companyId || '').trim() : '';

    if (existingOpp.companyId) {
      const preLinkedCompany = existingCompanies.find(c => c && c.id === existingOpp.companyId);
      if (!preLinkedCompany) {
        return res.status(404).json({
          error: 'A empresa já vinculada a esta oportunidade não existe mais no cadastro.',
          code: 'LINKED_COMPANY_NOT_FOUND',
          companyId: existingOpp.companyId
        });
      }
      if (requestedCompanyId && requestedCompanyId !== existingOpp.companyId) {
        return res.status(409).json({
          error: 'Esta oportunidade já está vinculada a outra empresa cadastrada.',
          code: 'COMPANY_LINK_MISMATCH',
          existingCompanyId: existingOpp.companyId
        });
      }
    }

    const effectiveCompanyId = requestedCompanyId || existingOpp.companyId || '';
    const effectiveMode =
      requestedMode === 'link_existing' || Boolean(effectiveCompanyId)
        ? 'link_existing'
        : 'create_new';

    const normalizedCustDoc = linkedCustomer ? cleanCnpjValue(linkedCustomer.document) : '';
    if (linkedCustomer && normalizedCustDoc.length === 14) {
      const custDocCheck = validateCnpjValue(normalizedCustDoc);
      if (!custDocCheck.valid) {
        return res.status(400).json({
          error: `O CNPJ cadastrado no cliente selecionado é inválido: ${custDocCheck.error}`,
          code: 'CUSTOMER_INVALID_CNPJ'
        });
      }
    }

    let targetCompany = null;
    let targetCompanyIndex = -1;
    let newCompanyPayload = null;

    if (effectiveMode === 'link_existing') {
      if (!effectiveCompanyId) {
        return res.status(400).json({
          error: 'Informe a empresa existente para vincular na conversão.',
          code: 'MISSING_COMPANY_ID'
        });
      }

      targetCompanyIndex = existingCompanies.findIndex(c => c && c.id === effectiveCompanyId);
      if (targetCompanyIndex === -1) {
        return res.status(404).json({
          error: 'Empresa de destino não encontrada no cadastro.',
          code: 'LINKED_COMPANY_NOT_FOUND'
        });
      }

      targetCompany = existingCompanies[targetCompanyIndex];
      const targetCompanyCnpj = cleanCnpjValue(targetCompany.cnpj);

      if (linkedCustomer) {
        if (normalizedCustDoc.length === 14 && targetCompanyCnpj && normalizedCustDoc !== targetCompanyCnpj) {
          return res.status(409).json({
            error: 'O CNPJ do cliente PJ selecionado é incompatível com o CNPJ da empresa vinculada.',
            code: 'CUSTOMER_CNPJ_MISMATCH',
            customerDocument: normalizedCustDoc,
            companyCnpj: targetCompanyCnpj
          });
        }
        if (targetCompany.customerId && targetCompany.customerId !== linkedCustomer.id) {
          return res.status(409).json({
            error: 'A empresa vinculada já está associada a outro cliente cadastrado.',
            code: 'COMPANY_ALREADY_LINKED_TO_OTHER_CUSTOMER',
            existingCustomerId: targetCompany.customerId
          });
        }
      }
    } else {
      // Modo create_new: valida todos os dados antes de qualquer mutação
      const rawCnpj =
        body.cnpj !== undefined
          ? String(body.cnpj || '').trim()
          : String(existingOpp.cnpj || '').trim();

      let normalizedCnpj = '';
      if (rawCnpj !== '') {
        const cnpjValidation = validateCnpjValue(rawCnpj);
        if (!cnpjValidation.valid) {
          return res.status(400).json({
            error: cnpjValidation.error,
            code: 'INVALID_CNPJ'
          });
        }
        normalizedCnpj = cnpjValidation.normalized;

        const duplicateComp = existingCompanies.find(c => c && cleanCnpjValue(c.cnpj) === normalizedCnpj);
        if (duplicateComp) {
          return res.status(409).json({
            error: `Já existe uma empresa cadastrada com este CNPJ: ${duplicateComp.tradeName || duplicateComp.corporateName}.`,
            code: 'DUPLICATE_CNPJ',
            existingCompanyId: duplicateComp.id,
            existingCompanyName: duplicateComp.tradeName || duplicateComp.corporateName
          });
        }
      }

      if (linkedCustomer && normalizedCustDoc.length === 14) {
        if (normalizedCnpj && normalizedCustDoc !== normalizedCnpj) {
          return res.status(409).json({
            error: 'O CNPJ do cliente PJ selecionado é incompatível com o CNPJ informado para a nova empresa.',
            code: 'CUSTOMER_CNPJ_MISMATCH',
            customerDocument: normalizedCustDoc,
            companyCnpj: normalizedCnpj
          });
        }
        if (!normalizedCnpj) {
          const duplicateFromCustomer = existingCompanies.find(c => c && cleanCnpjValue(c.cnpj) === normalizedCustDoc);
          if (duplicateFromCustomer) {
            return res.status(409).json({
              error: `Já existe uma empresa cadastrada com o CNPJ deste cliente PJ: ${duplicateFromCustomer.tradeName || duplicateFromCustomer.corporateName}.`,
              code: 'DUPLICATE_CNPJ',
              existingCompanyId: duplicateFromCustomer.id,
              existingCompanyName: duplicateFromCustomer.tradeName || duplicateFromCustomer.corporateName
            });
          }
          normalizedCnpj = normalizedCustDoc;
        }
      }

      const corporateName = toUpper(
        body.corporateName !== undefined
          ? body.corporateName
          : (existingOpp.corporateName || existingOpp.companyName)
      );
      if (!corporateName) {
        return res.status(400).json({
          error: 'A Razão Social da empresa é obrigatória para concluir a conversão.',
          code: 'MISSING_CORPORATE_NAME'
        });
      }

      const tradeName =
        toUpper(body.tradeName !== undefined ? body.tradeName : existingOpp.companyName) ||
        corporateName;

      const contactName =
        toUpper(body.contactName !== undefined ? body.contactName : existingOpp.contactName) ||
        'RESPONSÁVEL';

      const contactEmail = (
        body.contactEmail !== undefined
          ? String(body.contactEmail || '')
          : String(existingOpp.contactEmail || '')
      )
        .trim()
        .toLowerCase();

      if (contactEmail && !CRM_EMAIL_REGEX.test(contactEmail)) {
        return res.status(400).json({
          error: 'O e-mail de contato informado não é válido.',
          code: 'INVALID_EMAIL'
        });
      }

      const nowIso = new Date().toISOString();
      newCompanyPayload = {
        id: `comp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        cnpj: normalizedCnpj,
        corporateName,
        tradeName,
        cnae: toUpper(body.cnae !== undefined ? body.cnae : existingOpp.cnae) || undefined,
        porte: toUpper(body.porte !== undefined ? body.porte : existingOpp.porte) || undefined,
        city: toUpper(body.city !== undefined ? body.city : existingOpp.city) || undefined,
        state: toUpper(body.state !== undefined ? body.state : existingOpp.state) || undefined,
        contactName,
        contactRole: toUpper(body.contactRole !== undefined ? body.contactRole : existingOpp.contactRole),
        contactPhone: String(
          body.contactPhone !== undefined ? (body.contactPhone || '') : (existingOpp.contactPhone || '')
        ).trim(),
        contactWhatsapp: String(
          body.contactWhatsapp !== undefined
            ? (body.contactWhatsapp || '')
            : (existingOpp.contactWhatsapp || '')
        ).trim(),
        contactEmail,
        notes: String(
          body.notes !== undefined ? (body.notes || '') : (existingOpp.notes || '')
        ).trim(),
        planId: undefined,
        planName: undefined,
        planStatus: 'em_negociacao',
        planValue: 0,
        billingDay: 10,
        customerId: linkedCustomer ? linkedCustomer.id : undefined,
        active: true,
        createdAt: nowIso
      };
    }

    // TODAS as validações aprovadas -> construção imutável e persistência atômica única com OCC
    const conversionTime = new Date().toISOString();
    const convertedBy = String(req.user?.name || req.user?.username || '').trim() || undefined;
    const finalConversionRequestId =
      conversionRequestId || `crm-conv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

    let finalCompany;
    let nextCompanies = existingCompanies;
    if (effectiveMode === 'create_new' && newCompanyPayload) {
      newCompanyPayload.createdAt = conversionTime;
      finalCompany = newCompanyPayload;
      nextCompanies = [...existingCompanies, newCompanyPayload];
    } else {
      finalCompany = targetCompany;
      if (linkedCustomer && !targetCompany.customerId) {
        finalCompany = {
          ...targetCompany,
          customerId: linkedCustomer.id,
          updatedAt: conversionTime
        };
        nextCompanies = existingCompanies.map((c, idx) =>
          idx === targetCompanyIndex ? finalCompany : c
        );
      }
    }

    const updatedOpportunity = {
      ...existingOpp,
      originType: existingOpp.originType || (existingOpp.companyId ? 'empresa_existente' : 'prospecto'),
      convertedCompanyId: finalCompany.id,
      convertedCustomerId: linkedCustomer
        ? linkedCustomer.id
        : (finalCompany.customerId || existingOpp.convertedCustomerId),
      convertedAt: conversionTime,
      convertedBy,
      conversionRequestId: finalConversionRequestId,
      updatedAt: conversionTime,
      activities: Array.isArray(existingOpp.activities)
        ? existingOpp.activities.map(a => normalizeCrmActivityRecord(a, existingOpp.id))
        : []
    };

    const nextDb = {
      ...db,
      companies: nextCompanies,
      crmOpportunities: existingOpps.map((o, idx) => (idx === oppIndex ? updatedOpportunity : o))
    };

    const committed = await commitTransactionalDb(
      txSaveDb,
      nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao concluir conversão da oportunidade. Recarregue os dados e tente novamente.'
    );
    if (!committed) return;

    res.status(201).json({
      opportunity: normalizeCrmOpportunityRecord(updatedOpportunity),
      company: normalizeCompanyRecord(finalCompany),
      customer: linkedCustomer || null,
      alreadyConverted: false
    });
  });
});

// ==========================================
// CONFIGURAÇÕES DA LOJA
// ==========================================
app.get('/api/settings', requireAuth, (req, res) => {
  const db = getDatabase();
  const settings = db.storeSettings || {};
  const localIp = getLocalIpAddress();
  res.json({
    ...settings,
    publicTrackingUrl: '',
    tunnelActive: false,
    detectedLocalIp: localIp,
    isPort80Active,
    detectedLocalUrl: getDetectedLocalUrl()
  });
});

app.put('/api/settings', requireAuth, async (req, res) => {
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const effectiveUser = resolveEffectiveUser(req);

    let result;
    try {
      result = updateSettingsTransactional(db, req.body || {}, effectiveUser);
    } catch (err) {
      if (err instanceof SettingsServiceError || (err && err.name === 'SettingsServiceError')) {
        return res.status(err.statusCode || 400).json({
          success: false,
          error: err.message,
          code: err.code || 'SETTINGS_VALIDATION_ERROR',
          ...(err.extra || {})
        });
      }
      throw err;
    }

    const committed = await commitTransactionalDb(
      txSaveDb,
      result.nextDb,
      expectedVersion,
      res,
      'Conflito de concorrência ao salvar configurações. Recarregue e tente novamente.'
    );
    if (!committed) return;

    const localIp = getLocalIpAddress();
    res.json({
      ...result.storeSettings,
      publicTrackingUrl: '',
      tunnelActive: false,
      detectedLocalIp: localIp,
      isPort80Active,
      detectedLocalUrl: getDetectedLocalUrl()
    });
  });
});

// Endpoints do Túnel Público Cloudflare (Desativados)
app.get('/api/tunnel/status', requireAuth, (req, res) => {
  res.json({ active: false, provider: 'Desativado' });
});

app.post('/api/tunnel/restart', requireAuth, (req, res) => {
  res.json({ message: 'Túnel Cloudflare desativado permanentemente.', status: { active: false } });
});

// Disparo nativo via WhatsApp Desktop / WhatsApp Business no Windows (sem navegador e com envio automático)
app.post('/api/whatsapp/send-desktop', requireAuth, async (req, res) => {
  try {
    let { phone, text, autoSend } = req.body;
    const currentPublicUrl = getPublicUrl();
    if (currentPublicUrl && text) {
      // Garante que o link na mensagem do WhatsApp aponte para o servidor público gratuito Cloudflare
      text = text.replace(/https?:\/\/[a-zA-Z0-9\.\-]+(\.nip\.io)?(:\d+)?(?=\/\?track|\/|\s|$)/gi, currentPublicUrl);
      text = text.replace(/https?:\/\/localhost(:\d+)?(?=\/\?track|\/|\s|$)/gi, currentPublicUrl);
    }
    const result = await sendViaWhatsAppDesktop(phone, text, autoSend !== false);
    res.json(result);
  } catch (err) {
    console.error('Erro ao enviar pelo WhatsApp Desktop:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Disparo nativo de ARQUIVO PDF do recibo via WhatsApp Desktop (ZERO links, apenas o PDF anexo)
app.post('/api/whatsapp/send-sale-pdf', requireAuth, async (req, res) => {
  try {
    const { saleId, phone, autoSend, text } = req.body;
    const db = getDatabase();
    const sale = (db.sales || []).find(s => s.id === saleId || String(s.number) === String(saleId));
    if (!sale) {
      return res.status(404).json({ success: false, error: 'Venda não encontrada' });
    }

    const store = db.storeSettings || {};
    const storeDdd = store.phone || store.whatsapp || '61';
    const targetPhone = phone || sale.customerPhone;
    const result = await sendSalePdfViaWhatsAppDesktop(
      targetPhone,
      sale,
      PORT,
      autoSend !== false,
      storeDdd,
      text,
      resolveDocumentsDirectory(store)
    );
    res.json(result);
  } catch (err) {
    console.error('Erro ao enviar PDF via WhatsApp Desktop:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Disparo nativo de ARQUIVO PDF da Ordem de Serviço via WhatsApp Desktop (ZERO links, apenas o PDF anexo com mensagem simples)
app.post('/api/whatsapp/send-work-order-pdf', requireAuth, async (req, res) => {
  try {
    const { workOrderId, phone, text, autoSend } = req.body;
    const db = getDatabase();
    const os = (db.workOrders || []).find(o => o.id === workOrderId || String(o.number) === String(workOrderId));
    if (!os) {
      return res.status(404).json({ success: false, error: 'Ordem de serviço não encontrada' });
    }

    const store = db.storeSettings || {};
    const storeDdd = store.phone || store.whatsapp || '61';
    const targetPhone = phone || os.customerPhone;
    const result = await sendWorkOrderPdfViaWhatsAppDesktop(
      targetPhone,
      os,
      PORT,
      autoSend !== false,
      storeDdd,
      text,
      resolveDocumentsDirectory(store)
    );
    res.json(result);
  } catch (err) {
    console.error('Erro ao enviar PDF da OS via WhatsApp Desktop:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Salvar relatório físico gerado no diretório configurado
app.post('/api/documents/save-report', requireAuth, (req, res) => {
  try {
    const { fileName, content } = req.body || {};
    if (!fileName || !content) {
      return res.status(400).json({ success: false, error: 'Nome do arquivo e conteúdo são obrigatórios.' });
    }
    const db = getDatabase();
    const store = db.storeSettings || {};
    const documentsDir = resolveDocumentsDirectory(store);
    if (!fs.existsSync(documentsDir)) {
      fs.mkdirSync(documentsDir, { recursive: true });
    }
    const safeName = fileName.replace(/[\\/:*?"<>|]/g, '_');
    const targetPath = path.join(documentsDir, safeName);
    fs.writeFileSync(targetPath, content, { encoding: 'utf-8' });
    res.json({ success: true, filePath: targetPath });
  } catch (err) {
    console.error('Erro ao salvar relatório no diretório de documentos:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Middleware de tratamento global de erros para a API
app.use((err, req, res, next) => {
  if (err && err.message && (err.message.includes('CONFLITO_CONCORRENCIA') || err.code === 'OCC_CONFLICT')) {
    if (typeof invalidateDatabaseCache === 'function') {
      invalidateDatabaseCache();
    }
    return res.status(409).json({
      success: false,
      error: 'Conflito de concorrência: os dados foram alterados por outra requisição simultânea. Recarregue a página para obter a versão mais recente.',
      code: 'OCC_CONFLICT'
    });
  }
  if (res.headersSent) {
    return next(err);
  }
  console.error('[API Error Intercepted]', err.message || err);
  res.status(500).json({
    success: false,
    error: err && err.message ? err.message : 'Erro interno do servidor.'
  });
});

// Servir arquivos estáticos do frontend compilado
const distPath = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    const indexPath = path.join(distPath, 'index.html');
    if (fs.existsSync(indexPath)) {
      res.sendFile(indexPath, (err) => {
        if (err && !res.headersSent) next(err);
      });
    } else {
      next();
    }
  });
}

// Inicia servidor na porta principal (4567) caso não esteja executando no ambiente serverless da Vercel
if (isDirectExecution && !isAutoListenDisabled) {
  app.listen(PORT, async () => {
    console.log(`[InfoTech API] Servidor rodando com sucesso em http://127.0.0.1:${PORT}`);
    try {
      await ensureAppInitialized();
    } catch (e) {
      console.warn('[InfoTech API] Inicialização em segundo plano:', e.message);
    }
  });

  // Tenta iniciar também na porta padrão HTTP (80) para links diretos e limpos no WhatsApp (sem precisar de :4567)
  try {
    const server80 = app.listen(80, () => {
      isPort80Active = true;
      console.log(`[InfoTech API] Porta padrão 80 ativa para links diretos de WhatsApp.`);
    });
    server80.on('error', (err) => {
      isPort80Active = false;
      console.log(`[InfoTech API] Porta 80 não vinculada (${err.message}). Utilizando porta ${PORT}.`);
    });
  } catch (e) {
    isPort80Active = false;
  }
}

app.ensureAppInitialized = ensureAppInitialized;
module.exports = app;
