require('dotenv').config();
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const path = require('path');
const dbModule = require('./db');
const { getDatabase, saveDatabase, ensureDatabaseLoaded } = dbModule;
const { executeBackup, checkDailyBackup, restoreBackup, listPhysicalBackups } = require('./backupService');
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

// Inicia verificação diária de backup ao subir o servidor (apenas ambiente local Windows, desativado na Vercel)
if (!process.env.VERCEL) {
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

function resolveItemWarranty(db, item) {
  if (item.warrantyDays !== undefined && item.warrantyDays !== null && item.warrantyDays !== '') {
    return Math.max(0, Math.round(Number(item.warrantyDays) || 0));
  }
  if (item.serviceId) {
    const srv = (db.services || []).find(s => s.id === item.serviceId);
    if (srv && srv.defaultWarrantyDays !== undefined && srv.defaultWarrantyDays !== null) {
      return Math.max(0, Math.round(Number(srv.defaultWarrantyDays)));
    }
  }
  if (item.productId) {
    const prod = (db.products || []).find(p => p.id === item.productId);
    if (prod && prod.warrantyDays !== undefined && prod.warrantyDays !== null) {
      return Math.max(0, Math.round(Number(prod.warrantyDays)));
    }
    const srvByProdId = (db.services || []).find(s => s.id === item.productId);
    if (srvByProdId && srvByProdId.defaultWarrantyDays !== undefined && srvByProdId.defaultWarrantyDays !== null) {
      return Math.max(0, Math.round(Number(srvByProdId.defaultWarrantyDays)));
    }
  }
  const itemName = toUpper(item.productName || item.description);
  if (itemName) {
    const prodByName = (db.products || []).find(p => toUpper(p.name) === itemName);
    if (prodByName && prodByName.warrantyDays !== undefined && prodByName.warrantyDays !== null) {
      return Math.max(0, Math.round(Number(prodByName.warrantyDays)));
    }
    const srvByName = (db.services || []).find(s => toUpper(s.name) === itemName);
    if (srvByName && srvByName.defaultWarrantyDays !== undefined && srvByName.defaultWarrantyDays !== null) {
      return Math.max(0, Math.round(Number(srvByName.defaultWarrantyDays)));
    }
  }
  return 90;
}

function computeWarrantyFromItems(db, items = [], fallback = 90) {
  if (!Array.isArray(items) || items.length === 0) return fallback;
  const resolved = items.map(it => resolveItemWarranty(db, it));
  return Math.max(0, ...resolved);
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

  const permissions = user.permissions || (user.role === 'admin' ? {
    dashboard: true,
    workOrders: true,
    workOrdersDelete: true,
    pos: true,
    quotes: true,
    inventory: true,
    services: true,
    customers: true,
    fiscal: true,
    backup: true,
    settings: true,
    reports: true
  } : {
    dashboard: true,
    workOrders: true,
    workOrdersDelete: false,
    pos: true,
    quotes: true,
    inventory: false,
    services: false,
    customers: true,
    fiscal: false,
    backup: false,
    settings: false,
    reports: true
  });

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
      permissions
    }
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const db = getDatabase();
  const freshUser = (db.users || []).find((u) => u.id === req.user.id);
  if (!freshUser || freshUser.active === false) {
    return res.status(401).json({ error: 'Usuário inativo ou não encontrado.' });
  }
  const permissions = freshUser.permissions || req.user.permissions;
  res.json({
    user: {
      id: freshUser.id,
      username: freshUser.username,
      name: freshUser.name,
      role: freshUser.role,
      permissions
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
      permissions: updatedPermissions
    }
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
    permissions: u.permissions || (u.role === 'admin' ? {
      dashboard: true,
      workOrders: true,
      workOrdersDelete: true,
      pos: true,
      quotes: true,
      inventory: true,
      services: true,
      customers: true,
      fiscal: true,
      backup: true,
      settings: true
    } : {
      dashboard: true,
      workOrders: true,
      workOrdersDelete: false,
      pos: true,
      quotes: true,
      inventory: false,
      services: false,
      customers: true,
      fiscal: false,
      backup: false,
      settings: false
    }),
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
  const defaultPerms = userRole === 'admin' ? {
    dashboard: true,
    workOrders: true,
    workOrdersDelete: true,
    pos: true,
    quotes: true,
    inventory: true,
    services: true,
    customers: true,
    fiscal: true,
    backup: true,
    settings: true
  } : {
    dashboard: true,
    workOrders: true,
    workOrdersDelete: false,
    pos: true,
    quotes: true,
    inventory: false,
    services: false,
    customers: true,
    fiscal: false,
    backup: false,
    settings: false
  };

  const newUser = {
    id: `usr-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    username: cleanUsername,
    name: cleanName,
    role: userRole,
    permissions: permissions && typeof permissions === 'object' ? { ...defaultPerms, ...permissions } : defaultPerms,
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
    targetUser.permissions = {
      ...(targetUser.permissions || {}),
      ...permissions
    };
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
      const itWarr = it.warrantyDays !== undefined && it.warrantyDays !== null
        ? `<div style="font-size: 8.5px; color: #475569; margin-top: 2px;">Garantia: ${Number(it.warrantyDays) === 0 ? 'Sem garantia' : `${Number(it.warrantyDays)} dias`}</div>`
        : '';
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
          <div>Senha: <strong>${os.checklist?.senhaAparelho || 'Nenhuma'}</strong></div>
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
            | GARANTIA: ${os.warrantyDays === 0 ? 'SEM GARANTIA' : `${os.warrantyDays !== undefined ? os.warrantyDays : 90} DIAS`}
            ${os.paymentMethod ? ` | PAGTO: ${os.paymentMethod.toUpperCase()}${os.paymentStatus === 'pago' ? ' (PAGO)' : ''}` : ''}
          </td>
          <td style="padding: 5px 6px; border: 1px solid #cbd5e1; text-align: right;">TOTAL:</td>
          <td style="padding: 5px 6px; border: 1px solid #cbd5e1; text-align: right; font-size: 12px; font-weight: 900;">R$ ${Number(os.total || 0).toFixed(2)}</td>
        </tr>
      </tfoot>
    </table>

    <div class="warranty">
      <strong>TERMO DE GARANTIA E CONDIÇÕES LEGAIS (CDC):</strong><br>
      ${formatBackendWarrantyTerms(os.warrantyDays, store.warrantyTerms, 'os').replace(/\n/g, '<br>')}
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
      window.onload = function() { setTimeout(function() { window.print(); }, 400); };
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
    const documentsDir = store.documentsDirectory || path.join(osNode.homedir(), 'Documents', 'InfoTech_Documentos');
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
  const customerCpf = sale.customerCpfMasked || maskCpf(sale.customerCpf) || 'NÃO INFORMADO';
  const saleWarrantyDays = sale.warrantyDays !== undefined && sale.warrantyDays !== null
    ? Math.max(0, Number(sale.warrantyDays))
    : computeWarrantyFromItems(db, sale.items || [], 90);

  const itemsHtml = (sale.items || []).map(it => {
    const itWarr = it.warrantyDays !== undefined && it.warrantyDays !== null
      ? `<div style="font-size: 8.5px; color: #475569; margin-top: 2px;">Garantia: ${Number(it.warrantyDays) === 0 ? 'Sem garantia' : `${Number(it.warrantyDays)} dias`}</div>`
      : '';
    return `
    <tr>
      <td style="padding: 4px 6px; border: 1px solid #cbd5e1; font-family: monospace; white-space: nowrap;">${it.code || it.id || '-'}</td>
      <td style="padding: 4px 6px; border: 1px solid #cbd5e1; font-weight: 500; word-break: break-word; white-space: normal; line-height: 1.35;">${it.productName || it.description || 'Produto'}${itWarr}</td>
      <td style="padding: 4px 6px; border: 1px solid #cbd5e1; text-align: center; white-space: nowrap;">${it.quantity}</td>
      <td style="padding: 4px 6px; border: 1px solid #cbd5e1; text-align: right; white-space: nowrap;">R$ ${Number(it.unitPrice).toFixed(2)}</td>
      <td style="padding: 4px 6px; border: 1px solid #cbd5e1; text-align: right; font-weight: bold; white-space: nowrap;">R$ ${Number(it.total).toFixed(2)}</td>
    </tr>
  `;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Recibo_Venda_${sale.number || '0'}_${(sale.customerName || 'Cliente').replace(/\\s+/g, '_')}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    @page { size: A4 portrait; margin: 6mm 8mm; }
    body { font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0; padding: 12px; background: #fff; color: #0f172a; font-size: 11px; }
    .receipt-box { max-width: 200mm; margin: 0 auto; border: 1px solid #e2e8f0; padding: 16px; border-radius: 8px; box-sizing: border-box; }
    .header { display: flex; justify-content: space-between; border-bottom: 1px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 10px; }
    .title { font-size: 14px; font-weight: 900; color: #1e3a8a; text-transform: uppercase; margin: 0 0 2px 0; }
    .badge { display: inline-block; background: #047857; color: #fff; font-size: 10px; font-weight: bold; padding: 2px 8px; border-radius: 4px; text-transform: uppercase; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px; margin-bottom: 10px; font-size: 10px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 10px; }
    th { background: #f1f5f9; padding: 5px 6px; border: 1px solid #cbd5e1; text-align: left; }
    .footer-total { background: #f1f5f9; font-weight: bold; }
    .warranty { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 8px; font-size: 9px; color: #475569; }
    .actions { text-align: center; margin-bottom: 16px; }
    .btn { background: #2563eb; color: #fff; border: none; padding: 8px 16px; font-weight: bold; border-radius: 6px; cursor: pointer; font-size: 12px; text-decoration: none; display: inline-block; }
    @media print {
      body { padding: 0; }
      .receipt-box { border: none; padding: 0; max-width: 100%; }
      .actions { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="actions">
    <button class="btn" onclick="window.print()">🖨️ Baixar em PDF / Imprimir Recibo</button>
  </div>
  <div class="receipt-box">
    <div class="header">
      <div>
        <h1 class="title">${store.storeName || store.tradeName || 'Power Tech - Assistência Técnica & Vendas'}</h1>
        <div style="font-size: 9.5px; font-weight: 600; color: #334155;">CNPJ: ${store.cnpj || ''} ${store.ie ? '| IE: ' + store.ie : ''}</div>
        <div style="font-size: 9px; color: #475569;">${store.street || ''}, ${store.number || ''} - ${store.neighborhood || ''} - ${store.city || ''}/${store.state || ''}</div>
        <div style="font-size: 9px; color: #475569;">Tel: ${store.phone || ''} ${store.pixKey ? '| PIX: ' + store.pixKey : ''}</div>
      </div>
      <div style="text-align: right;">
        <span class="badge">RECIBO DE VENDA</span>
        <div style="font-size: 16px; font-weight: 900; margin-top: 2px;">RECIBO #${sale.number}</div>
        <div style="font-size: 9px; color: #64748b;">${new Date(sale.createdAt).toLocaleString('pt-BR')}</div>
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
        <div style="font-size: 9px; color: #64748b;">${sale.installments && sale.installments > 1 ? 'PARCELADO EM ' + sale.installments + 'X NO CARTÃO' : 'PAGAMENTO À VISTA'}${sale.changeAmount ? ' (TROCO: R$ ' + Number(sale.changeAmount).toFixed(2) + ')' : ''}</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width: 50px;">Cód</th>
          <th>Produto / Peça / Serviço</th>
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
          <td colspan="3" style="padding: 5px 6px; border: 1px solid #cbd5e1;">SUBTOTAL: R$ ${Number(sale.subtotal || sale.total).toFixed(2)}${sale.discount ? ' | DESCONTO: -R$ ' + Number(sale.discount).toFixed(2) : ''}</td>
          <td style="padding: 5px 6px; border: 1px solid #cbd5e1; text-align: right;">TOTAL PAGO:</td>
          <td style="padding: 5px 6px; border: 1px solid #cbd5e1; text-align: right; font-size: 12px; font-weight: 900;">R$ ${Number(sale.total).toFixed(2)}</td>
        </tr>
      </tfoot>
    </table>

    ${sale.notes ? `<div style="background: #fef3c7; border: 1px solid #fde68a; border-radius: 4px; padding: 4px 6px; font-size: 9px; margin-bottom: 6px;"><strong>OBSERVAÇÕES:</strong> ${sale.notes}</div>` : ''}

    <div class="warranty">
      <strong>TERMO DE GARANTIA:</strong> ${formatBackendWarrantyTerms(saleWarrantyDays, store.warrantyTerms, 'sale')}
    </div>
  </div>
  <script>
    if (new URLSearchParams(window.location.search).get('pdf') === '1' || new URLSearchParams(window.location.search).get('print') === '1') {
      window.onload = function() { setTimeout(function() { window.print(); }, 400); };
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

  try {
    const browser = getBrowserExecutable();
    if (!browser) {
      // No Vercel ou ambiente de nuvem sem Chrome/Edge instalado,
      // redireciona para a página de impressão/download sem estourar 500
      return res.redirect(302, `/api/public/sales/receipt/${encodeURIComponent(token)}/imprimir?pdf=1`);
    }

    const pdfPath = await generateReceiptPdf(token, PORT);
    const rawClient = (sale.customerName || 'Cliente').trim();
    const cleanClient = rawClient.replace(/[\\/:*?"<>|]/g, '_');
    const fileName = `Recibo ${sale.number || '0'} - ${cleanClient}.pdf`;
    const safeAsciiFilename = `Recibo_${sale.number || '0'}_${cleanClient.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;

    // Salva cópia física no diretório de documentos configurado
    const store = db.storeSettings || {};
    const documentsDir = store.documentsDirectory || path.join(osNode.homedir(), 'Documents', 'InfoTech_Documentos');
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
    res.redirect(302, `/api/public/sales/receipt/${encodeURIComponent(token)}/imprimir?pdf=1`);
  }
});

// ==========================================
// DASHBOARD (ADMINISTRATIVO)
// ==========================================
app.get('/api/dashboard', requireAuth, (req, res) => {
  const db = getDatabase();
  const todayStr = new Date().toISOString().substring(0, 10);
  const currentMonthStr = todayStr.substring(0, 7);

  // Vendas de hoje
  const todaySales = (db.sales || []).filter(s => s.status !== 'cancelada' && s.createdAt && s.createdAt.startsWith(todayStr));
  const todaySalesTotal = todaySales.reduce((acc, s) => acc + (s.total || 0), 0);

  // Faturamento do mês (vendas + OSs entregues)
  const monthSales = (db.sales || []).filter(s => s.status !== 'cancelada' && s.createdAt && s.createdAt.startsWith(currentMonthStr));
  const monthSalesTotal = monthSales.reduce((acc, s) => acc + (s.total || 0), 0);

  const monthCompletedOS = (db.workOrders || []).filter(os => 
    os.status === 'entregue' && os.deliveredDate && os.deliveredDate.startsWith(currentMonthStr)
  );
  const monthOSTotal = monthCompletedOS.reduce((acc, os) => acc + (os.total || 0), 0);

  // Contadores de OS
  const workOrders = db.workOrders || [];
  const openOS = workOrders.filter(os => ['aberta', 'analise', 'orcamento', 'aprovada', 'manutencao', 'aguardando_peca'].includes(os.status));
  const readyOS = workOrders.filter(os => os.status === 'concluida');
  const deliveredMonthOS = workOrders.filter(os => os.status === 'entregue' && os.deliveredDate?.startsWith(currentMonthStr));

  // Alerta de estoque baixo
  const lowStockProducts = (db.products || []).filter(p => p.isActive && p.stock <= p.minStock);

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

  res.json({
    metrics: {
      todaySalesCount: todaySales.length,
      todaySalesTotal,
      monthRevenueTotal: monthSalesTotal + monthOSTotal,
      openOSCount: openOS.length,
      readyOSCount: readyOS.length,
      deliveredMonthOSCount: deliveredMonthOS.length,
      lowStockCount: lowStockProducts.length
    },
    recentWorkOrders: sortedWorkOrders.slice(0, 5),
    recentSales: (db.sales || []).slice(0, 5),
    lowStockProducts: lowStockProducts.slice(0, 6),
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

  res.json(sortedList);
});

app.post('/api/work-orders', requireAuth, async (req, res) => {
  const db = getDatabase();
  const nextNumber = ((db.workOrders || []).reduce((max, o) => Math.max(max, o.number || 1000), 1000)) + 1;

  // Garante vínculo ou cadastro automático do cliente no banco
  const associatedCust = findOrCreateCustomer(db, req.body, `OS #${nextNumber}`);
  const finalCustomerId = associatedCust ? associatedCust.id : (req.body.customerId || undefined);

  const newOS = {
    id: `os-${Date.now()}`,
    number: nextNumber,
    trackingToken: generateSecureToken(),
    customerId: finalCustomerId,
    customerName: toUpper(req.body.customerName, 'CLIENTE BALCÃO'),
    customerPhone: req.body.customerPhone || '',
    customerAddress: toUpper(req.body.customerAddress),
    customerCpf: req.body.customerCpf ? String(req.body.customerCpf).trim() : '',
    customerEmail: req.body.customerEmail ? String(req.body.customerEmail).trim().toLowerCase() : '',
    customerTradeName: toUpper(req.body.customerTradeName),
    customerStateRegistration: toUpper(req.body.customerStateRegistration),
    customerCnae: toUpper(req.body.customerCnae),
    customerStatus: toUpper(req.body.customerStatus),
    customerOpeningDate: toUpper(req.body.customerOpeningDate),
    customerLegalNature: toUpper(req.body.customerLegalNature),
    customerPartners: toUpper(req.body.customerPartners),
    customerCep: toUpper(req.body.customerCep),
    customerStreet: toUpper(req.body.customerStreet),
    customerNumber: toUpper(req.body.customerNumber),
    customerComplement: toUpper(req.body.customerComplement),
    customerNeighborhood: toUpper(req.body.customerNeighborhood),
    customerCity: toUpper(req.body.customerCity),
    customerState: toUpper(req.body.customerState),
    equipmentType: req.body.equipmentType || 'outro',
    brand: toUpper(req.body.brand),
    model: toUpper(req.body.model),
    serialNumber: toUpper(req.body.serialNumber),
    accessories: toUpper(req.body.accessories),
    configuration: toUpper(req.body.configuration),
    reportedIssue: toUpper(req.body.reportedIssue),
    technicalReport: toUpper(req.body.technicalReport),
    additionalInfo: toUpper(req.body.additionalInfo),
    status: req.body.status || 'aberta',
    checklist: req.body.checklist || {
      ligando: true,
      carregadorFonte: false,
      caboForca: false,
      avariasVisiveis: '',
      senhaAparelho: '',
      testadoNaEntrada: true
    },
    items: (req.body.items || []).map(it => ({
      ...it,
      description: toUpper(it.description),
      costPrice: resolveItemCost(db, it),
      warrantyDays: resolveItemWarranty(db, it)
    })),
    partsTotal: Number(req.body.partsTotal || 0),
    servicesTotal: Number(req.body.servicesTotal || 0),
    discount: Number(req.body.discount || 0),
    total: Number(req.body.total || 0),
    warrantyDays: req.body.warrantyDays !== undefined ? Number(req.body.warrantyDays) : computeWarrantyFromItems(db, req.body.items || [], 90),
    entryDate: req.body.entryDate || new Date().toISOString(),
    estimatedDeliveryDate: req.body.estimatedDeliveryDate,
    completionDate: req.body.status === 'concluida' || req.body.status === 'entregue' ? (req.body.completionDate || new Date().toISOString()) : undefined,
    deliveredDate: req.body.status === 'entregue' ? (req.body.deliveredDate || new Date().toISOString()) : undefined,
    statusDates: {
      aberta: req.body.entryDate || new Date().toISOString(),
      ...(req.body.status ? { [req.body.status]: req.body.entryDate || new Date().toISOString() } : {}),
      ...(req.body.statusDates || {})
    },
    technicianName: toUpper(req.body.technicianName, 'TÉCNICO RESPONSÁVEL'),
    ...resolveSellerInfo(db, req.body.sellerId, req.body.sellerName),
    paymentMethod: req.body.paymentMethod,
    paymentStatus: req.body.paymentStatus || 'pendente'
  };

  // Se foram usadas peças do estoque, dá baixa
  if (Array.isArray(newOS.items)) {
    newOS.items.forEach(item => {
      if (item.type === 'peca' && item.productId) {
        const prod = (db.products || []).find(p => p.id === item.productId);
        if (prod) {
          prod.stock = Math.max(0, prod.stock - (item.quantity || 1));
        }
      }
    });
  }

  if (!db.workOrders) db.workOrders = [];
  db.workOrders.unshift(newOS);
  await saveDatabase(db);

  res.status(201).json(newOS);
});

app.put('/api/work-orders/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  const index = (db.workOrders || []).findIndex(o => o.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Ordem de Serviço não encontrada' });
  }

  const existing = db.workOrders[index];
  const oldStatus = existing.status;
  const newStatus = req.body.status || oldStatus;

  // Atualiza datas conforme transição de status
  let completionDate = existing.completionDate;
  let deliveredDate = existing.deliveredDate;
  const nowIso = new Date().toISOString();

  // Histórico de datas de cada status
  const statusDates = {
    ...(existing.statusDates || {}),
    ...(req.body.statusDates || {})
  };

  if (!statusDates.aberta) {
    statusDates.aberta = req.body.entryDate || existing.entryDate || existing.createdAt || nowIso;
  }

  // Se o status mudou ou se esta etapa ainda não tiver data gravada, registra o momento da atualização
  if (newStatus && (!statusDates[newStatus] || newStatus !== oldStatus)) {
    statusDates[newStatus] = req.body.statusUpdateDate || nowIso;
  }

  if (newStatus === 'concluida' && oldStatus !== 'concluida') {
    completionDate = req.body.completionDate || nowIso;
    statusDates.concluida = completionDate;
  }
  if (newStatus === 'entregue') {
    if (!deliveredDate || oldStatus !== 'entregue' || req.body.deliveredDate) {
      deliveredDate = req.body.deliveredDate || deliveredDate || nowIso;
    }
    if (!completionDate) completionDate = nowIso;
    statusDates.entregue = deliveredDate;
  }

  const body = req.body;
  let finalCustomerId = body.customerId !== undefined ? body.customerId : existing.customerId;
  if (!finalCustomerId && (body.customerName || existing.customerName)) {
    const associatedCust = findOrCreateCustomer(db, {
      ...existing,
      ...body
    }, `OS #${existing.number}`);
    if (associatedCust) finalCustomerId = associatedCust.id;
  }

  const updated = {
    ...existing,
    ...body,
    customerId: finalCustomerId,
    entryDate: body.entryDate !== undefined ? body.entryDate : (existing.entryDate || existing.createdAt || nowIso),
    customerName: body.customerName !== undefined ? toUpper(body.customerName) : existing.customerName,
    customerPhone: body.customerPhone !== undefined ? body.customerPhone : existing.customerPhone,
    customerAddress: body.customerAddress !== undefined ? toUpper(body.customerAddress) : existing.customerAddress,
    customerCpf: body.customerCpf !== undefined ? String(body.customerCpf).trim() : existing.customerCpf,
    customerEmail: body.customerEmail !== undefined ? String(body.customerEmail).trim().toLowerCase() : existing.customerEmail,
    customerTradeName: body.customerTradeName !== undefined ? toUpper(body.customerTradeName) : existing.customerTradeName,
    customerStateRegistration: body.customerStateRegistration !== undefined ? toUpper(body.customerStateRegistration) : existing.customerStateRegistration,
    customerCnae: body.customerCnae !== undefined ? toUpper(body.customerCnae) : existing.customerCnae,
    customerStatus: body.customerStatus !== undefined ? toUpper(body.customerStatus) : existing.customerStatus,
    customerOpeningDate: body.customerOpeningDate !== undefined ? toUpper(body.customerOpeningDate) : existing.customerOpeningDate,
    customerLegalNature: body.customerLegalNature !== undefined ? toUpper(body.customerLegalNature) : existing.customerLegalNature,
    customerPartners: body.customerPartners !== undefined ? toUpper(body.customerPartners) : existing.customerPartners,
    customerCep: body.customerCep !== undefined ? toUpper(body.customerCep) : existing.customerCep,
    customerStreet: body.customerStreet !== undefined ? toUpper(body.customerStreet) : existing.customerStreet,
    customerNumber: body.customerNumber !== undefined ? toUpper(body.customerNumber) : existing.customerNumber,
    customerComplement: body.customerComplement !== undefined ? toUpper(body.customerComplement) : existing.customerComplement,
    customerNeighborhood: body.customerNeighborhood !== undefined ? toUpper(body.customerNeighborhood) : existing.customerNeighborhood,
    customerCity: body.customerCity !== undefined ? toUpper(body.customerCity) : existing.customerCity,
    customerState: body.customerState !== undefined ? toUpper(body.customerState) : existing.customerState,
    brand: body.brand !== undefined ? toUpper(body.brand) : existing.brand,
    model: body.model !== undefined ? toUpper(body.model) : existing.model,
    serialNumber: body.serialNumber !== undefined ? toUpper(body.serialNumber) : existing.serialNumber,
    accessories: body.accessories !== undefined ? toUpper(body.accessories) : existing.accessories,
    configuration: body.configuration !== undefined ? toUpper(body.configuration) : existing.configuration,
    reportedIssue: body.reportedIssue !== undefined ? toUpper(body.reportedIssue) : existing.reportedIssue,
    technicalReport: body.technicalReport !== undefined ? toUpper(body.technicalReport) : existing.technicalReport,
    additionalInfo: body.additionalInfo !== undefined ? toUpper(body.additionalInfo) : existing.additionalInfo,
    technicianName: body.technicianName !== undefined ? toUpper(body.technicianName) : existing.technicianName,
    ...(body.sellerId !== undefined || body.sellerName !== undefined
      ? resolveSellerInfo(db, body.sellerId, body.sellerName)
      : { sellerId: existing.sellerId, sellerName: existing.sellerName }),
    ...(Array.isArray(body.items)
      ? {
          items: body.items.map(it => ({
            ...it,
            description: toUpper(it.description),
            costPrice: resolveItemCost(db, it),
            warrantyDays: resolveItemWarranty(db, it)
          }))
        }
      : {}),
    completionDate,
    deliveredDate,
    statusDates,
    warrantyDays: body.warrantyDays !== undefined ? Number(body.warrantyDays) : (existing.warrantyDays !== undefined ? existing.warrantyDays : 90),
    paymentMethod: body.paymentMethod !== undefined ? toUpper(body.paymentMethod) : existing.paymentMethod,
    paymentStatus: body.paymentStatus !== undefined ? body.paymentStatus : (existing.paymentStatus || 'pendente')
  };

  db.workOrders[index] = updated;
  await saveDatabase(db);

  res.json(updated);
});

// Busca uma única OS por ID ou número (administrativo)
app.get('/api/work-orders/:id', requireAuth, (req, res) => {
  const db = getDatabase();
  const idOrNum = String(req.params.id).trim().toLowerCase();
  const os = (db.workOrders || []).find(o => 
    String(o.id).toLowerCase() === idOrNum || String(o.number) === idOrNum
  );
  if (!os) return res.status(404).json({ error: 'Ordem de Serviço não encontrada' });
  res.json(os);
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
app.post('/api/work-orders/:id/items', requireAuth, async (req, res) => {
  const db = getDatabase();
  const index = (db.workOrders || []).findIndex(o => 
    o.id === req.params.id || String(o.number) === req.params.id
  );
  if (index === -1) {
    return res.status(404).json({ error: 'Ordem de Serviço não encontrada' });
  }

  const os = db.workOrders[index];
  const newItems = req.body.items || [];
  if (!Array.isArray(newItems) || newItems.length === 0) {
    return res.status(400).json({ error: 'Nenhum item informado para adição' });
  }

  // Dá baixa no estoque para produtos/peças cadastradas
  newItems.forEach(item => {
    if (item.type === 'peca' && item.productId) {
      const prod = (db.products || []).find(p => p.id === item.productId);
      if (prod) {
        prod.stock = Math.max(0, prod.stock - (Number(item.quantity) || 1));
      }
    }
  });

  const formattedNewItems = newItems.map(it => ({
    id: it.id || `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    type: it.type === 'peca' ? 'peca' : 'servico',
    description: toUpper(it.description),
    quantity: Number(it.quantity) || 1,
    unitPrice: Number(it.unitPrice) || 0,
    costPrice: resolveItemCost(db, it),
    warrantyDays: resolveItemWarranty(db, it),
    total: Number(it.total) || ((Number(it.quantity) || 1) * (Number(it.unitPrice) || 0)),
    productId: it.productId,
    serviceId: it.serviceId,
    isCustom: !!it.isCustom,
    paymentMethod: it.paymentMethod ? toUpper(it.paymentMethod) : undefined
  }));

  const allItems = [...(os.items || []), ...formattedNewItems];
  const partsTotal = allItems.filter(i => i.type === 'peca').reduce((acc, i) => acc + (Number(i.total) || 0), 0);
  const servicesTotal = allItems.filter(i => i.type === 'servico').reduce((acc, i) => acc + (Number(i.total) || 0), 0);
  const discount = Number(os.discount) || 0;
  const total = Math.max(0, (partsTotal + servicesTotal) - discount);

  os.items = allItems;
  os.partsTotal = partsTotal;
  os.servicesTotal = servicesTotal;
  os.total = total;
  os.warrantyDays = req.body.warrantyDays !== undefined
    ? Math.max(0, Number(req.body.warrantyDays))
    : computeWarrantyFromItems(db, allItems, os.warrantyDays !== undefined ? Number(os.warrantyDays) : 90);

  if (req.body.paymentMethod !== undefined && req.body.paymentMethod !== '') {
    os.paymentMethod = toUpper(req.body.paymentMethod);
  }
  if (req.body.paymentStatus !== undefined && req.body.paymentStatus !== '') {
    os.paymentStatus = req.body.paymentStatus;
  }

  await saveDatabase(db);
  res.json(os);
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
  if (req.user && req.user.role !== 'admin' && req.user.permissions && req.user.permissions.workOrdersDelete === false) {
    return res.status(403).json({ error: 'Você não possui permissão para excluir Ordens de Serviço.' });
  }

  const rawParam = req.params.id;
  const targetParam = rawParam !== undefined && rawParam !== null ? String(rawParam).trim() : '';
  if (!targetParam) {
    return res.status(400).json({ error: 'Identificador de Ordem de Serviço não informado.' });
  }

  const db = getDatabase();
  const list = db.workOrders || [];
  const initialLength = list.length;
  const targetLower = targetParam.toLowerCase();

  // 1. Prioriza correspondência exata do ID interno
  let matches = list.filter(o => o && String(o.id || '').trim().toLowerCase() === targetLower);

  // 2. Se não encontrar pelo ID interno, busca por correspondência exata de número sequencial
  if (matches.length === 0) {
    matches = list.filter(o => o && String(o.number || '').trim() === targetParam);
  }

  // 3. Se não encontrar nenhum registro, retorna HTTP 404
  if (matches.length === 0) {
    return res.status(404).json({ error: 'Ordem de Serviço não encontrada.' });
  }

  // 4. Se encontrar mais de um registro (ambiguidade), retorna HTTP 409 e não exclui nada
  if (matches.length > 1) {
    return res.status(409).json({
      error: 'Ambiguidade detectada: múltiplos registros encontrados para este identificador. Operação cancelada por segurança.',
      code: 'AMBIGUOUS_IDENTIFIER'
    });
  }

  // 5. Objeto único identificado
  const targetOS = matches[0];

  // 6. Utiliza list.indexOf(targetOS) para localizar o objeto efetivamente encontrado e impede índice -1
  const targetIndex = list.indexOf(targetOS);
  if (targetIndex === -1) {
    return res.status(500).json({ error: 'Falha interna ao localizar o registro na lista para remoção.' });
  }

  // 7. Abordagem B: Imutabilidade antes do salvamento
  // Não modifica o array list nem o objeto db antes da confirmação da gravação
  const updatedWorkOrders = list.filter((_, idx) => idx !== targetIndex);

  // 8. Confirma que a nova lista possui exatamente um registro a menos
  if (updatedWorkOrders.length !== initialLength - 1) {
    return res.status(500).json({ error: 'Erro de integridade: a remoção afetou quantidade inesperada de registros.' });
  }

  // 9. Cria novo objeto de banco com a nova lista imutável
  const updatedDb = {
    ...db,
    workOrders: updatedWorkOrders
  };

  // 10. Persistência com proteção total de consistência
  try {
    await dbModule.saveDatabase(updatedDb);
  } catch (saveError) {
    console.error('[WorkOrders API] Falha na persistência ao excluir Ordem de Serviço:', saveError.message);
    return res.status(500).json({
      error: 'Falha ao salvar as alterações no banco de dados. A Ordem de Serviço foi mantida íntegra.'
    });
  }

  // 11. Retorna na resposta o ID e o número da OS efetivamente excluída
  res.json({
    success: true,
    message: 'Ordem de Serviço removida com sucesso.',
    deletedWorkOrder: {
      id: targetOS.id,
      number: targetOS.number,
      customerName: targetOS.customerName
    }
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

    // Auto-recuperação oportunista de exclusões pendentes (Serverless self-healing)
    if (Array.isArray(db.pendingPhotoDeletions) && db.pendingPhotoDeletions.length > 0) {
      processPendingDeletions(db, { limit: 3 }).then((cleanupRes) => {
        if (cleanupRes.succeeded > 0) {
          saveDatabase(db).catch(() => {});
        }
      }).catch(() => {});
    }

    res.json({ success: true, photos: resolvedPhotos });
  } catch (error) {
    console.error('[Photos API] Erro ao listar fotos da OS:', error.message);
    res.status(500).json({ error: 'Falha ao recuperar fotografias da Ordem de Serviço.' });
  }
});

// Upload de nova fotografia vinculada à OS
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

    const db = getDatabase();
    const idLower = idOrNum.toLowerCase();
    const osIndex = (db.workOrders || []).findIndex(o => 
      String(o.id).toLowerCase() === idLower || String(o.number) === idOrNum
    );

    if (osIndex === -1) {
      return res.status(404).json({ error: 'Ordem de Serviço não encontrada.' });
    }

    const { stage, fileName, base64Data, mimeType } = req.body || {};

    if (!base64Data) {
      return res.status(400).json({ error: 'Dados da imagem não fornecidos.' });
    }

    // Validação estrita do estágio
    const validStages = ['entrada', 'reparo', 'conclusao'];
    const safeStage = validStages.includes(stage) ? stage : 'entrada';

    // Extrai a parte binária do data URI ou base64 puro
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

    const os = db.workOrders[osIndex];
    const username = req.user?.username || req.user?.name || 'Técnico';

    // 3. Salva o arquivo no Storage (Supabase ou Local)
    const photoMetadata = await savePhotoFile({
      workOrderId: os.id,
      stage: safeStage,
      fileName: fileName || `foto_${Date.now()}.jpg`,
      mimeType: mimeType || 'image/jpeg',
      buffer,
      username
    });

    if (!os.photos) {
      os.photos = [];
    }

    os.photos.push(photoMetadata);

    // 4. Gravação atômica com compensação em caso de falha no banco
    try {
      await saveDatabase(db);
    } catch (dbErr) {
      // Rollback imediato: remove do storage o arquivo recém-salvo para evitar arquivo órfão
      os.photos.pop();
      await deletePhotoFile(photoMetadata).catch(() => {});
      throw new Error(`Falha ao persistir metadados da foto no banco de dados: ${dbErr.message}`);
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
    res.status(500).json({ error: `Falha ao salvar fotografia: ${error.message}` });
  }
});

// Exclusão de fotografia vinculada à OS com fila recuperável (Outbox Pattern) e validação de permissão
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

    const db = getDatabase();
    const idLower = idOrNum.toLowerCase();
    const osIndex = (db.workOrders || []).findIndex(o => 
      String(o.id).toLowerCase() === idLower || String(o.number) === idOrNum
    );

    if (osIndex === -1) {
      return res.status(404).json({ error: 'Ordem de Serviço não encontrada.' });
    }

    const os = db.workOrders[osIndex];
    const photoIndex = (os.photos || []).findIndex(p => p.id === photoId);

    if (photoIndex === -1) {
      return res.status(404).json({ error: 'Fotografia não encontrada nesta Ordem de Serviço.' });
    }

    const username = req.user?.username || req.user?.name || 'Técnico';

    // 3. FASE 1: Desvinculação atômica da OS com registro imediato no Outbox de pendências
    const [removedPhoto] = os.photos.splice(photoIndex, 1);
    const pendingItem = addPendingDeletion({
      db,
      photo: removedPhoto,
      workOrderId: os.id,
      username
    });

    try {
      await saveDatabase(db);
    } catch (dbErr) {
      // Rollback: restaura metadados na OS e remove a pendência se a persistência falhar
      os.photos.splice(photoIndex, 0, removedPhoto);
      removePendingDeletion(db, pendingItem.id);
      throw new Error(`Falha ao persistir alterações no banco de dados: ${dbErr.message}`);
    }

    // 4. FASE 2: Tentativa imediata de exclusão física do arquivo no Storage
    const deleteResult = await deletePhotoFile(removedPhoto);

    if (deleteResult.success) {
      // Sucesso na remoção física: conclui e remove da fila de pendências
      removePendingDeletion(db, pendingItem.id);
      try {
        await saveDatabase(db);
      } catch (saveErr) {
        // Se o salvamento falhar aqui, o arquivo já foi excluído fisicamente;
        // a limpeza futura será idempotente e detectará notFound sem erro
      }

      return res.json({
        success: true,
        message: 'Fotografia excluída com sucesso.'
      });
    }

    // Se a remoção física falhar (ex: Supabase temporariamente indisponível ou erro de rede):
    // A foto permanece desvinculada da OS (sem corromper a OS), e a exclusão fica registrada na fila
    pendingItem.status = 'failed';
    pendingItem.attempts = (pendingItem.attempts || 0) + 1;
    pendingItem.lastAttemptAt = new Date().toISOString();
    pendingItem.lastError = sanitizeErrorMessage(deleteResult.error || 'Erro no storage');

    try {
      await saveDatabase(db);
    } catch (saveErr) {
      console.error('[Photos API] Erro ao registrar falha de storage na pendência:', sanitizeErrorMessage(saveErr.message));
    }

    console.warn(`[Photos API] Exclusão física remota pendente para foto ${photoId} (OS ${os.id}). Registrado para retry.`);

    return res.json({
      success: true,
      message: 'Fotografia removida da OS. A exclusão definitiva no armazenamento remoto está pendente e será reprocessada.',
      pendingStorageDeletion: true,
      pendingId: pendingItem.id
    });
  } catch (error) {
    const safeMsg = sanitizeErrorMessage(error.message);
    console.error('[Photos API] Erro ao excluir fotografia:', safeMsg);
    res.status(500).json({ error: `Falha ao excluir fotografia: ${safeMsg}` });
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

// Reprocessa manualmente ou via job a exclusão de arquivos pendentes
app.post('/api/work-orders/photos/cleanup-pending', requireAuth, async (req, res) => {
  try {
    if (req.user && req.user.role !== 'admin' && req.user.permissions && 
        (req.user.permissions.workOrdersDelete === false || req.user.permissions.workOrders === false)) {
      return res.status(403).json({ error: 'Você não possui permissão para processar exclusões de fotografias.' });
    }

    const db = getDatabase();
    const results = await processPendingDeletions(db);

    if (results.processed > 0) {
      await saveDatabase(db);
    }

    res.json({
      success: true,
      message: 'Processamento de exclusões pendentes concluído.',
      results
    });
  } catch (error) {
    const safeMsg = sanitizeErrorMessage(error.message);
    console.error('[Photos API] Erro ao reprocessar exclusões pendentes:', safeMsg);
    res.status(500).json({ error: 'Falha ao processar fila de exclusões pendentes.' });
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
app.get('/api/sales', requireAuth, (req, res) => {
  const db = getDatabase();
  res.json(db.sales || []);
});

app.post('/api/sales', requireAuth, async (req, res) => {
  const db = getDatabase();
  const nextNumber = ((db.sales || []).reduce((max, s) => Math.max(max, s.number || 100), 100)) + 1;

  const items = (req.body.items || []).map(it => ({
    ...it,
    costPrice: resolveItemCost(db, it),
    warrantyDays: resolveItemWarranty(db, it)
  }));
  // Dá baixa no estoque de cada produto vendido
  items.forEach(item => {
    if (item.productId) {
      const prod = (db.products || []).find(p => p.id === item.productId);
      if (prod) {
        prod.stock = Math.max(0, prod.stock - Number(item.quantity || 1));
      }
    }
  });

  let customerCpf = req.body.customerCpf;
  let customerAddress = toUpper(req.body.customerAddress);
  let customerPhone = req.body.customerPhone;

  if (req.body.customerId) {
    const cust = (db.customers || []).find(c => c.id === req.body.customerId);
    if (cust) {
      if (!customerCpf && (cust.document || cust.cpfCnpj)) {
        customerCpf = cust.document || cust.cpfCnpj;
      }
      if (!customerPhone && (cust.phone || cust.whatsapp)) {
        customerPhone = cust.phone || cust.whatsapp;
      }
      if (!customerAddress) {
        const addrParts = [
          cust.street,
          cust.number,
          cust.neighborhood,
          cust.city ? `${cust.city}/${cust.state || ''}` : ''
        ].filter(Boolean);
        if (addrParts.length > 0) {
          customerAddress = toUpper(addrParts.join(', '));
        }
      }
    }
  }

  // Garante vínculo ou cadastro automático do cliente no banco
  const associatedCust = findOrCreateCustomer(db, {
    customerName: req.body.customerName,
    customerCpf: customerCpf,
    customerPhone: customerPhone,
    customerAddress: customerAddress,
    customerId: req.body.customerId
  }, `Venda #${nextNumber}`);
  const finalCustomerId = associatedCust ? associatedCust.id : (req.body.customerId || undefined);

  const newSale = {
    id: `sale-${Date.now()}`,
    number: nextNumber,
    receiptToken: generateSecureToken(),
    customerId: finalCustomerId,
    customerName: toUpper(req.body.customerName, 'CLIENTE BALCÃO'),
    customerCpf: customerCpf || undefined,
    customerAddress: customerAddress || undefined,
    customerPhone: customerPhone || undefined,
    ...resolveSellerInfo(db, req.body.sellerId, req.body.sellerName),
    notes: toUpper(req.body.notes),
    items,
    subtotal: Number(req.body.subtotal || 0),
    discount: Number(req.body.discount || 0),
    total: Number(req.body.total || 0),
    warrantyDays: req.body.warrantyDays !== undefined && req.body.warrantyDays !== null
      ? Math.max(0, Number(req.body.warrantyDays))
      : computeWarrantyFromItems(db, items, 90),
    paymentMethod: req.body.paymentMethod || 'dinheiro',
    installments: Number(req.body.installments || 1),
    receivedAmount: Number(req.body.receivedAmount || req.body.total || 0),
    changeAmount: Number(req.body.changeAmount || 0),
    createdAt: new Date().toISOString(),
    fiscalStatus: req.body.fiscalStatus || 'nao_emitida'
  };

  if (!db.sales) db.sales = [];
  db.sales.unshift(newSale);
  await saveDatabase(db);

  res.status(201).json(newSale);
});

// Atualizar vendedor vinculado a uma venda
app.put('/api/sales/:id/seller', requireAuth, async (req, res) => {
  const db = getDatabase();
  const idOrNum = String(req.params.id).trim().toLowerCase();
  const index = (db.sales || []).findIndex(s =>
    String(s.id).toLowerCase() === idOrNum || String(s.number) === idOrNum
  );
  if (index === -1) {
    return res.status(404).json({ error: 'Venda não encontrada' });
  }
  const { sellerId, sellerName } = resolveSellerInfo(db, req.body.sellerId, req.body.sellerName);
  db.sales[index] = {
    ...db.sales[index],
    sellerId,
    sellerName
  };
  await saveDatabase(db);
  res.json(db.sales[index]);
});

// Cancelamento de Venda com estorno automático de estoque
app.post('/api/sales/:id/cancel', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  const idOrNum = String(req.params.id).trim().toLowerCase();
  const sale = (db.sales || []).find(s => 
    String(s.id).toLowerCase() === idOrNum || String(s.number) === idOrNum
  );

  if (!sale) {
    return res.status(404).json({ error: 'Venda não encontrada' });
  }

  if (sale.status === 'cancelada') {
    return res.status(400).json({ error: 'Esta venda já está cancelada' });
  }

  // Estorna o estoque dos itens vendidos
  (sale.items || []).forEach(item => {
    if (item.productId) {
      const prod = (db.products || []).find(p => p.id === item.productId);
      if (prod) {
        prod.stock = (Number(prod.stock) || 0) + Number(item.quantity || 1);
      }
    }
  });

  sale.status = 'cancelada';
  sale.cancelledAt = new Date().toISOString();
  await saveDatabase(db);

  res.json({ success: true, message: 'Venda cancelada e estoque estornado com sucesso', sale });
});

// Exclusão definitiva de venda
app.delete('/api/sales/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  const idOrNum = String(req.params.id).trim().toLowerCase();
  const saleIndex = (db.sales || []).findIndex(s => 
    String(s.id).toLowerCase() === idOrNum || String(s.number) === idOrNum
  );

  if (saleIndex === -1) {
    return res.status(404).json({ error: 'Venda não encontrada' });
  }

  const sale = db.sales[saleIndex];
  // Se a venda não estava cancelada, estorna o estoque antes de remover
  if (sale.status !== 'cancelada') {
    (sale.items || []).forEach(item => {
      if (item.productId) {
        const prod = (db.products || []).find(p => p.id === item.productId);
        if (prod) {
          prod.stock = (Number(prod.stock) || 0) + Number(item.quantity || 1);
        }
      }
    });
  }

  db.sales.splice(saleIndex, 1);
  await saveDatabase(db);

  res.json({ success: true, message: 'Venda removida com sucesso' });
});

// ==========================================
// ORÇAMENTOS
// ==========================================
app.get('/api/quotes', requireAuth, (req, res) => {
  const db = getDatabase();
  res.json(db.quotes || []);
});

app.post('/api/quotes', requireAuth, async (req, res) => {
  const db = getDatabase();
  const nextNumber = ((db.quotes || []).reduce((max, q) => Math.max(max, q.number || 500), 500)) + 1;
  const validDays = Number(req.body.validDays || 10);
  const validUntil = new Date(Date.now() + validDays * 86400000).toISOString();

  const newQuote = {
    id: `orc-${Date.now()}`,
    number: nextNumber,
    customerId: req.body.customerId,
    customerName: toUpper(req.body.customerName),
    customerPhone: req.body.customerPhone,
    equipmentDesc: toUpper(req.body.equipmentDesc),
    reportedIssue: toUpper(req.body.reportedIssue),
    items: (req.body.items || []).map(it => ({
      ...it,
      description: toUpper(it.description),
      costPrice: resolveItemCost(db, it),
      warrantyDays: resolveItemWarranty(db, it)
    })),
    subtotal: Number(req.body.subtotal || 0),
    discount: Number(req.body.discount || 0),
    total: Number(req.body.total || 0),
    validDays,
    validUntil,
    status: 'pendente',
    notes: toUpper(req.body.notes),
    createdAt: new Date().toISOString()
  };

  if (!db.quotes) db.quotes = [];
  db.quotes.unshift(newQuote);
  await saveDatabase(db);

  res.status(201).json(newQuote);
});

app.put('/api/quotes/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  const index = (db.quotes || []).findIndex(q => q.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Orçamento não encontrado' });
  }

  const body = req.body;
  const updated = {
    ...db.quotes[index],
    ...body,
    customerName: body.customerName !== undefined ? toUpper(body.customerName) : db.quotes[index].customerName,
    equipmentDesc: body.equipmentDesc !== undefined ? toUpper(body.equipmentDesc) : db.quotes[index].equipmentDesc,
    reportedIssue: body.reportedIssue !== undefined ? toUpper(body.reportedIssue) : db.quotes[index].reportedIssue,
    notes: body.notes !== undefined ? toUpper(body.notes) : db.quotes[index].notes
  };
  db.quotes[index] = updated;
  await saveDatabase(db);
  res.json(updated);
});

app.delete('/api/quotes/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  const initialCount = (db.quotes || []).length;
  db.quotes = (db.quotes || []).filter(q => q.id !== req.params.id);
  if (db.quotes.length === initialCount) {
    return res.status(404).json({ error: 'Orçamento não encontrado' });
  }
  await saveDatabase(db);
  res.json({ success: true, message: 'Orçamento removido com sucesso' });
});

// Converter Orçamento em Ordem de Serviço em 1 clique
app.post('/api/quotes/:id/convert-to-os', requireAuth, async (req, res) => {
  const db = getDatabase();
  const quote = (db.quotes || []).find(q => q.id === req.params.id);
  if (!quote) {
    return res.status(404).json({ error: 'Orçamento não encontrado' });
  }

  const nextOSNumber = ((db.workOrders || []).reduce((max, o) => Math.max(max, o.number || 1000), 1000)) + 1;

  let partsTotal = 0;
  let servicesTotal = 0;
  quote.items.forEach(it => {
    if (it.type === 'peca') partsTotal += it.total;
    else servicesTotal += it.total;
  });

  const customer = quote.customerId ? (db.customers || []).find(c => c.id === quote.customerId) : null;
  const customerAddress = customer ? [
    customer.street ? `${customer.street}${customer.number ? ', ' + customer.number : ''}` : '',
    customer.complement ? `(${customer.complement})` : '',
    customer.neighborhood,
    customer.city ? `${customer.city}${customer.state ? '/' + customer.state : ''}` : '',
    customer.cep ? `CEP: ${customer.cep}` : ''
  ].filter(Boolean).join(' - ') : '';

  const newOS = {
    id: `os-${Date.now()}`,
    number: nextOSNumber,
    trackingToken: generateSecureToken(),
    customerId: quote.customerId,
    customerName: quote.customerName,
    customerPhone: quote.customerPhone,
    customerAddress: toUpper(customerAddress),
    customerCpf: customer ? (customer.document || '') : '',
    customerEmail: customer ? (customer.email || '') : '',
    equipmentType: 'outro',
    brand: '',
    model: quote.equipmentDesc || 'Equipamento do Orçamento',
    serialNumber: '',
    accessories: '',
    reportedIssue: quote.reportedIssue || 'Aprovado a partir de Orçamento prévio',
    technicalReport: `Gerado a partir do Orçamento #${quote.number}`,
    additionalInfo: quote.notes ? toUpper(quote.notes) : '',
    status: 'aprovada',
    checklist: {
      ligando: true,
      carregadorFonte: false,
      caboForca: false,
      avariasVisiveis: '',
      senhaAparelho: '',
      testadoNaEntrada: true
    },
    items: quote.items,
    partsTotal,
    servicesTotal,
    discount: quote.discount || 0,
    total: quote.total,
    warrantyDays: computeWarrantyFromItems(db, quote.items || [], 90),
    entryDate: new Date().toISOString(),
    technicianName: 'Técnico Responsável',
    paymentStatus: 'pendente'
  };

  quote.status = 'convertido_os';

  if (!db.workOrders) db.workOrders = [];
  db.workOrders.unshift(newOS);
  await saveDatabase(db);

  res.status(201).json({ message: 'Orçamento convertido em OS com sucesso!', workOrder: newOS });
});

// ==========================================
// PRODUTOS & PEÇAS (ESTOQUE)
// ==========================================
app.get('/api/products', requireAuth, (req, res) => {
  const db = getDatabase();
  res.json(db.products || []);
});

app.post('/api/products', requireAuth, async (req, res) => {
  const db = getDatabase();
  const newProduct = {
    id: `prod-${Date.now()}`,
    code: toUpper(req.body.code, `PRD${Date.now().toString().slice(-4)}`),
    name: toUpper(req.body.name),
    category: req.body.category || 'pecas',
    brand: toUpper(req.body.brand),
    costPrice: Number(req.body.costPrice || 0),
    sellingPrice: Number(req.body.sellingPrice || 0),
    stock: Number(req.body.stock || 0),
    minStock: Number(req.body.minStock || 2),
    unit: toUpper(req.body.unit, 'UN'),
    ncm: toUpper(req.body.ncm, '84717090'),
    cfop: toUpper(req.body.cfop, '5102'),
    warrantyDays: req.body.warrantyDays !== undefined && req.body.warrantyDays !== '' ? Math.max(0, Number(req.body.warrantyDays)) : 90,
    imageUrl: req.body.imageUrl || undefined,
    isActive: true
  };

  if (!db.products) db.products = [];
  db.products.push(newProduct);
  await saveDatabase(db);

  res.status(201).json(newProduct);
});

app.put('/api/products/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  const index = (db.products || []).findIndex(p => p.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Produto não encontrado' });
  }

  const body = req.body;
  const updated = {
    ...db.products[index],
    ...body,
    code: body.code !== undefined ? toUpper(body.code) : db.products[index].code,
    name: body.name !== undefined ? toUpper(body.name) : db.products[index].name,
    brand: body.brand !== undefined ? toUpper(body.brand) : db.products[index].brand,
    unit: body.unit !== undefined ? toUpper(body.unit) : db.products[index].unit,
    ncm: body.ncm !== undefined ? toUpper(body.ncm) : db.products[index].ncm,
    cfop: body.cfop !== undefined ? toUpper(body.cfop) : db.products[index].cfop,
    costPrice: Number(body.costPrice !== undefined ? body.costPrice : db.products[index].costPrice),
    sellingPrice: Number(body.sellingPrice !== undefined ? body.sellingPrice : db.products[index].sellingPrice),
    stock: Number(body.stock !== undefined ? body.stock : db.products[index].stock),
    minStock: Number(body.minStock !== undefined ? body.minStock : db.products[index].minStock),
    warrantyDays: body.warrantyDays !== undefined && body.warrantyDays !== ''
      ? Math.max(0, Number(body.warrantyDays))
      : (db.products[index].warrantyDays !== undefined ? Number(db.products[index].warrantyDays) : 90),
    imageUrl: body.imageUrl !== undefined ? body.imageUrl : db.products[index].imageUrl
  };

  db.products[index] = updated;
  await saveDatabase(db);
  res.json(updated);
});

app.delete('/api/products/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  db.products = (db.products || []).filter(p => p.id !== req.params.id);
  await saveDatabase(db);
  res.json({ success: true });
});

// ==========================================
// SERVIÇOS & MÃO DE OBRA
// ==========================================
app.get('/api/services', requireAuth, (req, res) => {
  const db = getDatabase();
  res.json(db.services || []);
});

app.post('/api/services', requireAuth, async (req, res) => {
  const db = getDatabase();
  const newService = {
    id: `serv-${Date.now()}`,
    code: toUpper(req.body.code, `SRV${Date.now().toString().slice(-4)}`),
    name: toUpper(req.body.name),
    category: req.body.category || 'outro',
    costPrice: Number(req.body.costPrice || 0),
    price: Number(req.body.price || 0),
    estimatedHours: Number(req.body.estimatedHours || 1),
    defaultWarrantyDays: req.body.defaultWarrantyDays !== undefined && req.body.defaultWarrantyDays !== '' ? Math.max(0, Number(req.body.defaultWarrantyDays)) : 90,
    description: toUpper(req.body.description || req.body.name),
    serviceCode: toUpper(req.body.serviceCode, '14.01'),
    cnae: toUpper(req.body.cnae, '9511-8/00'),
    issRate: Number(req.body.issRate !== undefined ? req.body.issRate : 3.5),
    issRetention: Boolean(req.body.issRetention || false),
    municipalTaxCode: toUpper(req.body.municipalTaxCode)
  };

  if (!db.services) db.services = [];
  db.services.push(newService);
  await saveDatabase(db);

  res.status(201).json(newService);
});

app.put('/api/services/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  const index = (db.services || []).findIndex(s => s.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Serviço não encontrado' });
  }

  const body = req.body;
  const updated = {
    ...db.services[index],
    ...body,
    code: body.code !== undefined ? toUpper(body.code) : db.services[index].code,
    name: body.name !== undefined ? toUpper(body.name) : db.services[index].name,
    description: body.description !== undefined ? toUpper(body.description) : db.services[index].description,
    serviceCode: body.serviceCode !== undefined ? toUpper(body.serviceCode) : db.services[index].serviceCode,
    cnae: body.cnae !== undefined ? toUpper(body.cnae) : db.services[index].cnae,
    municipalTaxCode: body.municipalTaxCode !== undefined ? toUpper(body.municipalTaxCode) : db.services[index].municipalTaxCode,
    costPrice: Number(body.costPrice !== undefined ? body.costPrice : (db.services[index].costPrice || 0)),
    price: Number(body.price !== undefined ? body.price : db.services[index].price),
    defaultWarrantyDays: body.defaultWarrantyDays !== undefined && body.defaultWarrantyDays !== ''
      ? Math.max(0, Number(body.defaultWarrantyDays))
      : (db.services[index].defaultWarrantyDays !== undefined ? Number(db.services[index].defaultWarrantyDays) : 90)
  };

  db.services[index] = updated;
  await saveDatabase(db);
  res.json(updated);
});

app.delete('/api/services/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  db.services = (db.services || []).filter(s => s.id !== req.params.id);
  await saveDatabase(db);
  res.json({ success: true });
});

// ==========================================
// CLIENTES
// ==========================================
app.get('/api/customers', requireAuth, (req, res) => {
  const db = getDatabase();
  res.json(db.customers || []);
});

app.post('/api/customers', requireAuth, async (req, res) => {
  const db = getDatabase();
  const newCust = {
    id: `cust-${Date.now()}`,
    name: toUpper(req.body.name),
    tradeName: toUpper(req.body.tradeName),
    document: toUpper(req.body.document),
    stateRegistration: toUpper(req.body.stateRegistration),
    status: toUpper(req.body.status),
    openingDate: toUpper(req.body.openingDate),
    cnae: toUpper(req.body.cnae),
    legalNature: toUpper(req.body.legalNature),
    porte: toUpper(req.body.porte),
    simplesNacional: toUpper(req.body.simplesNacional),
    partners: toUpper(req.body.partners),
    phone: req.body.phone || '',
    whatsapp: req.body.whatsapp || '',
    email: (req.body.email || '').trim().toLowerCase(),
    street: toUpper(req.body.street),
    number: toUpper(req.body.number),
    complement: toUpper(req.body.complement),
    neighborhood: toUpper(req.body.neighborhood),
    city: toUpper(req.body.city),
    state: toUpper(req.body.state),
    cep: toUpper(req.body.cep),
    notes: toUpper(req.body.notes),
    createdAt: new Date().toISOString()
  };

  if (!db.customers) db.customers = [];
  db.customers.push(newCust);
  await saveDatabase(db);

  res.status(201).json(newCust);
});

app.put('/api/customers/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  const index = (db.customers || []).findIndex(c => c.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Cliente não encontrado' });
  }

  const body = req.body;
  const updated = {
    ...db.customers[index],
    ...body,
    name: body.name !== undefined ? toUpper(body.name) : db.customers[index].name,
    tradeName: body.tradeName !== undefined ? toUpper(body.tradeName) : db.customers[index].tradeName,
    document: body.document !== undefined ? toUpper(body.document) : db.customers[index].document,
    stateRegistration: body.stateRegistration !== undefined ? toUpper(body.stateRegistration) : db.customers[index].stateRegistration,
    status: body.status !== undefined ? toUpper(body.status) : db.customers[index].status,
    openingDate: body.openingDate !== undefined ? toUpper(body.openingDate) : db.customers[index].openingDate,
    cnae: body.cnae !== undefined ? toUpper(body.cnae) : db.customers[index].cnae,
    legalNature: body.legalNature !== undefined ? toUpper(body.legalNature) : db.customers[index].legalNature,
    porte: body.porte !== undefined ? toUpper(body.porte) : db.customers[index].porte,
    simplesNacional: body.simplesNacional !== undefined ? toUpper(body.simplesNacional) : db.customers[index].simplesNacional,
    partners: body.partners !== undefined ? toUpper(body.partners) : db.customers[index].partners,
    phone: body.phone !== undefined ? body.phone : db.customers[index].phone,
    whatsapp: body.whatsapp !== undefined ? body.whatsapp : db.customers[index].whatsapp,
    email: body.email !== undefined ? (body.email || '').trim().toLowerCase() : db.customers[index].email,
    street: body.street !== undefined ? toUpper(body.street) : db.customers[index].street,
    number: body.number !== undefined ? toUpper(body.number) : db.customers[index].number,
    complement: body.complement !== undefined ? toUpper(body.complement) : db.customers[index].complement,
    neighborhood: body.neighborhood !== undefined ? toUpper(body.neighborhood) : db.customers[index].neighborhood,
    city: body.city !== undefined ? toUpper(body.city) : db.customers[index].city,
    state: body.state !== undefined ? toUpper(body.state) : db.customers[index].state,
    cep: body.cep !== undefined ? toUpper(body.cep) : db.customers[index].cep,
    notes: body.notes !== undefined ? toUpper(body.notes) : db.customers[index].notes
  };

  db.customers[index] = updated;
  await saveDatabase(db);
  res.json(updated);
});

app.delete('/api/customers/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  db.customers = (db.customers || []).filter(c => c.id !== req.params.id);
  await saveDatabase(db);
  res.json({ success: true });
});

// Histórico consolidado do cliente (Ordens de Serviço e Vendas)
app.get('/api/customers/:id/history', requireAuth, (req, res) => {
  const db = getDatabase();
  const history = getCustomerHistory(db, req.params.id);
  if (!history) {
    return res.status(404).json({ error: 'Cliente não encontrado' });
  }
  res.json(history);
});

// ==========================================
// CONSULTA AUTOMÁTICA DE CNPJ (RECEITA FEDERAL)
// ==========================================
app.get('/api/cnpj/:cnpj', requireAuth, async (req, res) => {
  const cleanCnpj = (req.params.cnpj || '').replace(/\D/g, '');
  if (cleanCnpj.length !== 14) {
    return res.status(400).json({ error: 'CNPJ deve conter exatamente 14 dígitos numéricos.' });
  }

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
    // Se não tiver nome fantasia cadastrado na Receita, preenche com a Razão Social para não deixar em branco
    const tradeName = (raw.nome_fantasia || raw.fantasia || extraFantasia || companyName).trim();

    // Inscrição Estadual (SEFAZ)
    let stateRegistration = extraIe || raw.inscricao_estadual || raw.ie || '';
    if (!stateRegistration && Array.isArray(raw.inscricoes_estaduais) && raw.inscricoes_estaduais.length > 0) {
      const activeIe = raw.inscricoes_estaduais.find(i => i.ativo);
      stateRegistration = (activeIe || raw.inscricoes_estaduais[0])?.inscricao_estadual || '';
    }

    // Data de abertura
    let openingDate = raw.data_inicio_atividade || raw.abertura || '';
    if (openingDate && openingDate.includes('-') && openingDate.length >= 10) {
      const [y, m, d] = openingDate.split('T')[0].split('-');
      openingDate = `${d}/${m}/${y}`;
    }

    // CNAE Principal
    const cnaeCode = raw.cnae_fiscal || (raw.atividade_principal && raw.atividade_principal[0] ? raw.atividade_principal[0].code : '');
    const cnaeDesc = raw.cnae_fiscal_descricao || (raw.atividade_principal && raw.atividade_principal[0] ? raw.atividade_principal[0].text : '');
    const cnae = cnaeCode && cnaeDesc ? `${cnaeCode} - ${cnaeDesc}` : cnaeDesc || cnaeCode || '';

    // Sócios / QSA
    let partners = '';
    if (Array.isArray(raw.qsa) && raw.qsa.length > 0) {
      partners = raw.qsa
        .map(s => `${s.nome_socio || s.nome || ''}${s.qualificacao_socio || s.qual ? ` (${s.qualificacao_socio || s.qual})` : ''}`.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join(', ');
    }

    // Formatação do CNPJ
    const formattedCnpj = cleanCnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');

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

  // Tenta buscar Inscrição Estadual e dados extras via SEFAZ / publica.cnpj.ws em paralelo
  let extraIe = '';
  let extraPhone = '';
  let extraFantasia = '';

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
    }
  } catch (err) {}

  // 2. Fallback ReceitaWS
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
    }
  } catch (err) {}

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
    }
  } catch (err) {}

  return res.status(404).json({ error: 'CNPJ não localizado na Receita Federal.' });
});

// ==========================================
// MÓDULO FISCAL (NF-e & NFS-e)
// ==========================================
app.get('/api/fiscal/invoices', requireAuth, (req, res) => {
  const db = getDatabase();
  res.json(db.fiscalInvoices || []);
});

app.post('/api/fiscal/emit', requireAuth, async (req, res) => {
  const { type, referenceType, referenceId, recipient, items, total } = req.body;
  const result = await emitInvoice({ type, referenceType, referenceId, recipient, items, total });
  if (result.success) {
    res.json(result);
  } else {
    res.status(400).json(result);
  }
});

app.get('/api/fiscal/config', requireAuth, (req, res) => {
  const db = getDatabase();
  res.json(db.fiscalConfig || {});
});

app.put('/api/fiscal/config', requireAuth, async (req, res) => {
  const db = getDatabase();
  db.fiscalConfig = {
    ...db.fiscalConfig,
    ...req.body
  };
  await saveDatabase(db);
  res.json(db.fiscalConfig);
});

// ==========================================
// BACKUP DIÁRIO & RESTAURAÇÃO
// ==========================================
app.get('/api/backup', requireAuth, (req, res) => {
  const db = getDatabase();
  const settings = db.backupSettings || {};
  const physicalFiles = listPhysicalBackups(settings.backupDirectory);

  res.json({
    settings,
    history: db.backupHistory || [],
    files: physicalFiles
  });
});

app.post('/api/backup/run', requireAuth, (req, res) => {
  const { customDestination } = req.body;
  const result = executeBackup('manual', customDestination);
  if (result.success) {
    res.json(result);
  } else {
    res.status(500).json(result);
  }
});

app.put('/api/backup/settings', requireAuth, async (req, res) => {
  const db = getDatabase();
  db.backupSettings = {
    ...db.backupSettings,
    ...req.body
  };
  await saveDatabase(db);
  res.json(db.backupSettings);
});

app.post('/api/backup/restore', requireAuth, (req, res) => {
  const { backupFilePath } = req.body;
  if (!backupFilePath) {
    return res.status(400).json({ error: 'Caminho do arquivo de backup é obrigatório' });
  }

  const result = restoreBackup(backupFilePath);
  if (result.success) {
    res.json(result);
  } else {
    res.status(500).json(result);
  }
});

// ==========================================
// VENDEDORES (CADASTRO PARA VENDAS E OS)
// ==========================================
app.get('/api/sellers', requireAuth, (req, res) => {
  const db = getDatabase();
  res.json(db.sellers || []);
});

app.post('/api/sellers', requireAuth, async (req, res) => {
  const db = getDatabase();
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
    commissionRate: commissionRate !== undefined && commissionRate !== '' ? Number(commissionRate) : 0,
    active: active !== false,
    notes: toUpper(notes),
    createdAt: new Date().toISOString()
  };

  db.sellers.push(newSeller);
  await saveDatabase(db);
  res.status(201).json(newSeller);
});

app.put('/api/sellers/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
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
    commissionRate: req.body.commissionRate !== undefined ? Number(req.body.commissionRate) : (existing.commissionRate || 0),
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
  res.json(updated);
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
  const todayStr = new Date().toISOString().substring(0, 10);
  const date = exp.date || (exp.createdAt ? exp.createdAt.substring(0, 10) : todayStr);
  const dueDate = exp.dueDate || date;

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
    paidDate: exp.paidDate || (status === 'pago' ? date : undefined),
    status,
    costCenter: exp.costCenter || 'LOJA',
    supplierName: exp.supplierName || undefined,
    subcategory: exp.subcategory || undefined,
    paymentMethod: exp.paymentMethod || 'DINHEIRO',
    isRecurring: Boolean(exp.isRecurring),
    isInstallment: Boolean(exp.isInstallment)
  };
}

app.get('/api/expenses', requireAuth, (req, res) => {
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

app.post('/api/expenses', requireAuth, async (req, res) => {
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

  const todayStr = new Date().toISOString().substring(0, 10);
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
app.put('/api/expenses/:id/pay', requireAuth, async (req, res) => {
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
  const todayStr = new Date().toISOString().substring(0, 10);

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
  const maxDaysInTargetMonth = new Date(targetYear, targetMonth, 0).getDate();
  const targetDay = Math.min(baseDay, maxDaysInTargetMonth);
  const pad = (n) => String(n).padStart(2, '0');
  return `${targetYear}-${pad(targetMonth)}-${pad(targetDay)}`;
}

// Lançamento de Despesa Parcelada (Divide valor com soma exata de centavos)
app.post('/api/expenses/installments', requireAuth, async (req, res) => {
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

  const todayStr = new Date().toISOString().substring(0, 10);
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
app.delete('/api/expenses/installments-group/:groupId', requireAuth, requireAdminPassword, async (req, res) => {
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
app.post('/api/expenses/recurring/generate', requireAuth, async (req, res) => {
  const db = getDatabase();
  const settings = db.storeSettings || {};
  const rules = settings.recurringExpenses || [];
  const targetMonth = req.body?.targetMonth || new Date().toISOString().substring(0, 7);
  const todayStr = new Date().toISOString().substring(0, 10);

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
app.post('/api/expenses/upload-receipt', requireAuth, async (req, res) => {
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
app.get('/api/expenses/receipts/:filename', requireAuth, async (req, res) => {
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

app.put('/api/expenses/:id', requireAuth, async (req, res) => {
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

app.delete('/api/expenses/:id', requireAuth, requireAdminPassword, async (req, res) => {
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

// 1. EMPRESAS
app.get('/api/companies', requireAuth, (req, res) => {
  const db = getDatabase();
  const list = db.companies || [];
  const sorted = [...list].sort((a, b) => (a.corporateName || '').localeCompare(b.corporateName || ''));
  res.json(sorted);
});

app.post('/api/companies', requireAuth, async (req, res) => {
  const db = getDatabase();
  const body = req.body || {};
  const corporateName = toUpper(body.corporateName);
  if (!corporateName) {
    return res.status(400).json({ error: 'A Razão Social da empresa é obrigatória.' });
  }

  if (!db.companies) db.companies = [];

  const newCompany = {
    id: `comp-${Date.now()}`,
    cnpj: (body.cnpj || '').trim(),
    corporateName,
    tradeName: toUpper(body.tradeName) || corporateName,
    stateRegistration: toUpper(body.stateRegistration),
    municipalRegistration: toUpper(body.municipalRegistration),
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
    planStatus: body.planStatus || 'ativo',
    planValue: Math.max(0, Number(body.planValue || 0)),
    billingDay: Math.max(1, Math.min(31, Number(body.billingDay || 10))),
    contractStartDate: body.contractStartDate || new Date().toISOString().substring(0, 10),
    contractEndDate: body.contractEndDate || undefined,
    notes: toUpper(body.notes),
    customerId: body.customerId || undefined,
    createdAt: new Date().toISOString()
  };

  db.companies.push(newCompany);
  await saveDatabase(db);
  res.status(201).json(newCompany);
});

app.put('/api/companies/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  if (!db.companies) db.companies = [];
  const index = db.companies.findIndex(c => c.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Empresa não encontrada.' });
  }

  const existing = db.companies[index];
  const body = req.body || {};

  const corporateName = body.corporateName !== undefined ? toUpper(body.corporateName) : existing.corporateName;
  if (!corporateName) {
    return res.status(400).json({ error: 'A Razão Social da empresa é obrigatória.' });
  }

  const updated = {
    ...existing,
    cnpj: body.cnpj !== undefined ? (body.cnpj || '').trim() : existing.cnpj,
    corporateName,
    tradeName: body.tradeName !== undefined ? toUpper(body.tradeName) : existing.tradeName,
    stateRegistration: body.stateRegistration !== undefined ? toUpper(body.stateRegistration) : existing.stateRegistration,
    municipalRegistration: body.municipalRegistration !== undefined ? toUpper(body.municipalRegistration) : existing.municipalRegistration,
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
    planStatus: body.planStatus !== undefined ? body.planStatus : existing.planStatus,
    planValue: body.planValue !== undefined ? Math.max(0, Number(body.planValue)) : existing.planValue,
    billingDay: body.billingDay !== undefined ? Math.max(1, Math.min(31, Number(body.billingDay))) : existing.billingDay,
    contractStartDate: body.contractStartDate !== undefined ? body.contractStartDate : existing.contractStartDate,
    contractEndDate: body.contractEndDate !== undefined ? body.contractEndDate : existing.contractEndDate,
    notes: body.notes !== undefined ? toUpper(body.notes) : existing.notes,
    updatedAt: new Date().toISOString()
  };

  db.companies[index] = updated;

  // Atualiza nome da empresa nos equipamentos relacionados
  if (db.companyEquipments) {
    db.companyEquipments.forEach(eq => {
      if (eq.companyId === updated.id) {
        eq.companyName = updated.tradeName || updated.corporateName;
      }
    });
  }

  await saveDatabase(db);
  res.json(updated);
});

app.delete('/api/companies/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  if (!db.companies) db.companies = [];
  db.companies = db.companies.filter(c => c.id !== req.params.id);
  await saveDatabase(db);
  res.json({ success: true });
});

// 2. PLANOS CORPORATIVOS
app.get('/api/company-plans', requireAuth, (req, res) => {
  const db = getDatabase();
  const list = db.companyPlans || [];
  res.json(list);
});

app.post('/api/company-plans', requireAuth, async (req, res) => {
  const db = getDatabase();
  const body = req.body || {};
  const name = toUpper(body.name);
  if (!name) {
    return res.status(400).json({ error: 'O nome do plano é obrigatório.' });
  }

  if (!db.companyPlans) db.companyPlans = [];

  const newPlan = {
    id: `plan-${Date.now()}`,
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

  db.companyPlans.push(newPlan);
  await saveDatabase(db);
  res.status(201).json(newPlan);
});

app.put('/api/company-plans/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  if (!db.companyPlans) db.companyPlans = [];
  const index = db.companyPlans.findIndex(p => p.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Plano não encontrado.' });
  }

  const existing = db.companyPlans[index];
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
    active: body.active !== undefined ? Boolean(body.active) : existing.active,
    updatedAt: new Date().toISOString()
  };

  db.companyPlans[index] = updated;
  await saveDatabase(db);
  res.json(updated);
});

app.delete('/api/company-plans/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  if (!db.companyPlans) db.companyPlans = [];
  db.companyPlans = db.companyPlans.filter(p => p.id !== req.params.id);
  await saveDatabase(db);
  res.json({ success: true });
});

// 3. EQUIPAMENTOS DAS EMPRESAS (PATRIMÔNIO)
app.get('/api/company-equipments', requireAuth, (req, res) => {
  const db = getDatabase();
  let list = db.companyEquipments || [];
  if (req.query.companyId) {
    list = list.filter(e => e.companyId === req.query.companyId);
  }
  const sorted = [...list].sort((a, b) => (a.patrimonio || '').localeCompare(b.patrimonio || ''));
  res.json(sorted);
});

app.post('/api/company-equipments', requireAuth, async (req, res) => {
  const db = getDatabase();
  const body = req.body || {};
  const patrimonio = toUpper(body.patrimonio);
  if (!patrimonio) {
    return res.status(400).json({ error: 'O número de patrimônio do equipamento é obrigatório.' });
  }
  if (!body.companyId) {
    return res.status(400).json({ error: 'A empresa proprietária do equipamento é obrigatória.' });
  }

  if (!db.companyEquipments) db.companyEquipments = [];

  // Busca nome da empresa
  const comp = (db.companies || []).find(c => c.id === body.companyId);
  const companyName = comp ? (comp.tradeName || comp.corporateName) : (body.companyName || '');

  const newEquip = {
    id: `eq-${Date.now()}`,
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
    status: body.status || 'operacional',
    acquisitionDate: body.acquisitionDate || undefined,
    warrantyUntil: body.warrantyUntil || undefined,
    notes: body.notes || '',
    createdAt: new Date().toISOString()
  };

  db.companyEquipments.push(newEquip);
  await saveDatabase(db);
  res.status(201).json(newEquip);
});

app.put('/api/company-equipments/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  if (!db.companyEquipments) db.companyEquipments = [];
  const index = db.companyEquipments.findIndex(e => e.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Equipamento não encontrado.' });
  }

  const existing = db.companyEquipments[index];
  const body = req.body || {};

  const patrimonio = body.patrimonio !== undefined ? toUpper(body.patrimonio) : existing.patrimonio;
  if (!patrimonio) {
    return res.status(400).json({ error: 'O número de patrimônio é obrigatório.' });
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
    status: body.status !== undefined ? body.status : existing.status,
    acquisitionDate: body.acquisitionDate !== undefined ? body.acquisitionDate : existing.acquisitionDate,
    warrantyUntil: body.warrantyUntil !== undefined ? body.warrantyUntil : existing.warrantyUntil,
    notes: body.notes !== undefined ? body.notes : existing.notes,
    updatedAt: new Date().toISOString()
  };

  db.companyEquipments[index] = updated;
  await saveDatabase(db);
  res.json(updated);
});

app.delete('/api/company-equipments/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  if (!db.companyEquipments) db.companyEquipments = [];
  db.companyEquipments = db.companyEquipments.filter(e => e.id !== req.params.id);
  await saveDatabase(db);
  res.json({ success: true });
});

// 4. HISTÓRICO DE MANUTENÇÕES DOS EQUIPAMENTOS (COM DINÂMICA DE OS)
app.get('/api/company-maintenances', requireAuth, (req, res) => {
  const db = getDatabase();
  let list = db.companyMaintenances || [];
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
  const db = getDatabase();
  const body = req.body || {};
  if (!body.equipmentId) {
    return res.status(400).json({ error: 'O equipamento de destino é obrigatório.' });
  }

  if (!db.companyMaintenances) db.companyMaintenances = [];

  // Próximo número sequencial
  const maxNumber = db.companyMaintenances.reduce((max, m) => Math.max(max, Number(m.orderNumber || 0)), 0);
  const nextOrderNumber = maxNumber + 1;

  const nowIso = new Date().toISOString();
  const initialStatus = body.status || 'aberta';

  const newMaintenance = {
    id: `maint-${Date.now()}`,
    orderNumber: nextOrderNumber,
    companyId: body.companyId || '',
    companyName: toUpper(body.companyName) || 'EMPRESA',
    equipmentId: body.equipmentId,
    patrimonio: toUpper(body.patrimonio) || '',
    equipmentDescription: toUpper(body.equipmentDescription) || 'EQUIPAMENTO',
    sector: toUpper(body.sector) || '',
    responsibleUser: toUpper(body.responsibleUser) || '',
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

  db.companyMaintenances.unshift(newMaintenance);

  // Se a manutenção estiver aberta ou em andamento, atualiza status do equipamento para 'em_manutencao'
  if (['aberta', 'analise', 'orcamento', 'aprovada', 'manutencao', 'aguardando_peca'].includes(initialStatus)) {
    const eq = (db.companyEquipments || []).find(e => e.id === body.equipmentId);
    if (eq && eq.status === 'operacional') {
      eq.status = 'em_manutencao';
    }
  }

  await saveDatabase(db);
  res.status(201).json(newMaintenance);
});

app.put('/api/company-maintenances/:id', requireAuth, async (req, res) => {
  const db = getDatabase();
  if (!db.companyMaintenances) db.companyMaintenances = [];
  const index = db.companyMaintenances.findIndex(m => m.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Registro de manutenção não encontrado.' });
  }

  const existing = db.companyMaintenances[index];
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

  db.companyMaintenances[index] = updated;

  // Atualiza status do equipamento se concluída/entregue
  if (['concluida', 'entregue'].includes(nextStatus)) {
    const eq = (db.companyEquipments || []).find(e => e.id === updated.equipmentId);
    if (eq && eq.status === 'em_manutencao') {
      eq.status = 'operacional';
    }
  }

  await saveDatabase(db);
  res.json(updated);
});

app.delete('/api/company-maintenances/:id', requireAuth, requireAdminPassword, async (req, res) => {
  const db = getDatabase();
  if (!db.companyMaintenances) db.companyMaintenances = [];
  db.companyMaintenances = db.companyMaintenances.filter(m => m.id !== req.params.id);
  await saveDatabase(db);
  res.json({ success: true });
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
  const db = getDatabase();
  db.storeSettings = {
    ...db.storeSettings,
    ...req.body
  };
  await saveDatabase(db);
  res.json(db.storeSettings);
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
      store.documentsDirectory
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
      store.documentsDirectory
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
    const documentsDir = store.documentsDirectory || path.join(osNode.homedir(), 'Documents', 'InfoTech_Documentos');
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
if (!process.env.VERCEL) {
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

module.exports = app;
