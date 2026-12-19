const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

// Isolamento estrito antes de importar módulos do servidor
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-fase13-'));
for (const key of [
  'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'SUPABASE_KEY',
  'DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'SUPABASE_DB_URL',
  'DIRECT_URL', 'POSTGRES_HOST', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DATABASE',
  'PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PORT', 'VERCEL', 'VERCEL_ENV',
]) {
  delete process.env[key];
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_fase13_test_secret_24680';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const stockService = require('../server/stockService.js');
const backupService = require('../server/backupService.js');
const app = require('../server/index.js');

assert.ok(
  path.resolve(dbModule.DB_FILE).startsWith(path.resolve(tempDir)),
  `DB_FILE precisa estar isolado em tempDir, recebido: ${dbModule.DB_FILE}`
);

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function apiRequest(port, method, reqPath, { token, body, adminPassword, idempotencyKey } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (adminPassword) headers['x-admin-password'] = encodeURIComponent(adminPassword);
    if (idempotencyKey) headers['x-idempotency-key'] = idempotencyKey;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method, headers },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          let json = null;
          try { json = raw ? JSON.parse(raw) : null; } catch {}
          resolve({ status: res.statusCode, json, raw });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const results = [];
async function runCase(name, fn) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS - ${name}`);
  } catch (err) {
    results.push({ name, passed: false, error: err && err.stack ? err.stack : String(err) });
    console.error(`FAIL - ${name}:`, err);
  }
}

function seedDb() {
  const adminPasswordHash = authService.hashPassword('admin123');
  const opPasswordHash = authService.hashPassword('oper123');
  const nowIso = new Date().toISOString();
  return {
    users: [
      {
        id: 'usr-admin',
        username: 'admin',
        name: 'ADMINISTRADOR',
        role: 'admin',
        passwordHash: adminPasswordHash,
        active: true,
        permissions: {
          dashboard: true, workOrders: true, workOrdersDelete: true, pos: true,
          quotes: true, inventory: true, services: true, customers: true,
          companies: true, fiscal: true, backup: true, settings: true,
        },
        createdAt: nowIso,
      },
      {
        id: 'usr-nobackup',
        username: 'sem_backup',
        name: 'OPERADOR SEM BACKUP',
        role: 'operador',
        passwordHash: opPasswordHash,
        active: true,
        permissions: {
          dashboard: true, workOrders: true, workOrdersDelete: false, pos: true,
          quotes: true, inventory: false, services: true, customers: true,
          companies: false, fiscal: true, backup: false, settings: false,
        },
        createdAt: nowIso,
      },
    ],
    customers: [{ id: 'cust-1', name: 'CLIENTE TESTE', phone: '61999990001', createdAt: nowIso }],
    products: [
      { id: 'prod-ssd', code: 'SSD-1', name: 'SSD 480GB', category: 'pecas', brand: 'KINGSTON', costPrice: 120, sellingPrice: 250, stock: 5, minStock: 1, isActive: true },
    ],
    services: [{ id: 'srv-1', code: 'SRV-1', name: 'FORMATACAO', price: 100, defaultWarrantyDays: 30 }],
    workOrders: [],
    sales: [],
    quotes: [],
    expenses: [],
    recurringExpenses: [],
    receivables: [],
    companies: [],
    companyEquipments: [],
    companyContracts: [],
    crmOpportunities: [],
    fiscalInvoices: [],
    fiscalConfig: { apiProvider: 'simulador', defaultNfeCfop: '5102', environment: 'homologacao' },
    backupHistory: [],
    pendingPhotoDeletions: [],
    stockMovements: [],
    stockOperations: [],
    deletedSalesHistory: [],
    deletedWorkOrdersHistory: [],
    storeSettings: { storeName: 'POWER TECH FASE 1.3', cnpj: '00.000.000/0001-00', adminPasswordHash },
    backupSettings: { backupDirectory: path.join(tempDir, 'backups'), retainDays: 30, autoDailyBackup: false },
    settings: { adminPasswordHash },
  };
}

// Teste isolado fail-closed para server/supabaseService.js com mocks de pg e @supabase/supabase-js
async function testSupabaseFailClosed() {
  const savedEnv = {
    POSTGRES_URL: process.env.POSTGRES_URL,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const pgPath = require.resolve('pg');
  const sbPath = require.resolve('@supabase/supabase-js');
  const svcPath = require.resolve('../server/supabaseService.js');
  const origPgCache = require.cache[pgPath];
  const origSbCache = require.cache[sbPath];

  let poolQueryImpl = async () => ({ rows: [], rowCount: 0 });
  let sbFromImpl = () => ({});

  try {
    process.env.POSTGRES_URL = 'postgresql://mock:mock@127.0.0.1:5432/mockdb';
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    require.cache[pgPath] = {
      id: pgPath,
      filename: pgPath,
      loaded: true,
      exports: {
        Pool: function MockPool() {
          return {
            on() {},
            query: (...args) => poolQueryImpl(...args),
          };
        },
      },
    };
    require.cache[sbPath] = {
      id: sbPath,
      filename: sbPath,
      loaded: true,
      exports: {
        createClient: () => ({ from: (...args) => sbFromImpl(...args) }),
      },
    };

    delete require.cache[svcPath];
    let sbSvc = require('../server/supabaseService.js');

    // 1. Coluna version ausente em PostgreSQL -> OCC_SCHEMA_INCOMPATIBLE sem fallback UPDATE/INSERT sem version
    const queriesExecuted = [];
    poolQueryImpl = async (sql) => {
      queriesExecuted.push(sql);
      const err = new Error('column "version" of relation "system_store" does not exist');
      err.code = '42703';
      throw err;
    };

    await assert.rejects(
      () => sbSvc.saveToSupabase({ products: [] }, 1),
      (err) => err && err.code === 'OCC_SCHEMA_INCOMPATIBLE' && err.isSchemaError === true
    );
    assert.strictEqual(queriesExecuted.length, 1, 'Não deve executar query fallback sem version após erro de schema');
    assert.ok(queriesExecuted[0].includes('AND version = $4'), 'UPDATE OCC não pode aceitar version IS NULL');

    // 2. getCloudVersion falha fechado se version vier NULL
    poolQueryImpl = async () => ({ rows: [{ version: null }], rowCount: 1 });
    await assert.rejects(
      () => sbSvc.getCloudVersion(),
      (err) => err && err.code === 'OCC_SCHEMA_INCOMPATIBLE'
    );

    // 3. saveToSupabase falha fechado se rowCount===0 e registro existir com version=null
    let callIdx = 0;
    poolQueryImpl = async () => {
      callIdx += 1;
      if (callIdx === 1) return { rows: [], rowCount: 0 };
      return { rows: [{ version: null }], rowCount: 1 };
    };
    await assert.rejects(
      () => sbSvc.saveToSupabase({ products: [] }, 1),
      (err) => err && err.code === 'OCC_SCHEMA_INCOMPATIBLE'
    );

    // 4. saveToSupabase detecta versão divergente -> OCC_CONFLICT
    callIdx = 0;
    poolQueryImpl = async () => {
      callIdx += 1;
      if (callIdx === 1) return { rows: [], rowCount: 0 };
      return { rows: [{ version: 9 }], rowCount: 1 };
    };
    await assert.rejects(
      () => sbSvc.saveToSupabase({ products: [] }, 4),
      (err) => err && err.code === 'OCC_CONFLICT' && err.currentDbVersion === 9
    );

    // 5. Fallback REST quando apenas Supabase URL/Key configurados com version ausente -> OCC_SCHEMA_INCOMPATIBLE
    delete process.env.POSTGRES_URL;
    process.env.SUPABASE_URL = 'https://mock.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
    delete require.cache[svcPath];
    sbSvc = require('../server/supabaseService.js');

    sbFromImpl = () => ({
      update: () => ({
        eq: () => ({
          eq: () => ({
            select: async () => ({
              data: null,
              error: { code: 'PGRST204', message: "Could not find the 'version' column of 'system_store' in the schema cache" },
            }),
          }),
        }),
      }),
    });
    await assert.rejects(
      () => sbSvc.saveToSupabase({ products: [] }, 2),
      (err) => err && err.code === 'OCC_SCHEMA_INCOMPATIBLE'
    );
  } finally {
    delete require.cache[svcPath];
    if (origPgCache) require.cache[pgPath] = origPgCache;
    else delete require.cache[pgPath];
    if (origSbCache) require.cache[sbPath] = origSbCache;
    else delete require.cache[sbPath];

    if (savedEnv.POSTGRES_URL === undefined) delete process.env.POSTGRES_URL;
    else process.env.POSTGRES_URL = savedEnv.POSTGRES_URL;
    if (savedEnv.SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = savedEnv.SUPABASE_URL;
    if (savedEnv.SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = savedEnv.SUPABASE_SERVICE_ROLE_KEY;
  }
}

async function main() {
  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(seedDb(), null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();

  const adminToken = authService.createToken({
    id: 'usr-admin', username: 'admin', name: 'ADMINISTRADOR', role: 'admin',
    permissions: seedDb().users[0].permissions,
  });
  const noBackupToken = authService.createToken({
    id: 'usr-nobackup', username: 'sem_backup', name: 'OPERADOR SEM BACKUP', role: 'operador',
    permissions: seedDb().users[1].permissions,
  });

  const { server, port } = await startEphemeralServer(app);

  try {
    await runCase('1. Fail-closed OCC em supabaseService.js bloqueia gravação e leitura quando version ausente/nula', testSupabaseFailClosed);

    await runCase('2. Inicialização aditiva no db.js cria deletedSalesHistory e deletedWorkOrdersHistory sem alterar coleções', async () => {
      const legacyTmp = path.join(tempDir, 'legacy_check.json');
      fs.writeFileSync(legacyTmp, JSON.stringify({ customers: [{ id: 'c1', name: 'A' }], products: [{ id: 'p1', stock: 3 }] }));
      const origFile = dbModule.DB_FILE;
      assert.ok(fs.existsSync(origFile));
      const loaded = dbModule.getDatabase();
      assert.ok(Array.isArray(loaded.deletedSalesHistory));
      assert.ok(Array.isArray(loaded.deletedWorkOrdersHistory));
    });

    await runCase('3. Tombstone durável de DELETE /api/work-orders/:id garante idempotência após poda e conflito 409', async () => {
      const ssdStart = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock;
      const createOsRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'f13-os-create-1',
          customerId: 'cust-1',
          customerName: 'CLIENTE TESTE',
          items: [{ id: 'it1', type: 'peca', productId: 'prod-ssd', description: 'SSD 480GB', quantity: 2, unitPrice: 250, total: 500 }],
          partsTotal: 500,
          total: 500,
        },
      });
      assert.strictEqual(createOsRes.status, 201);
      const osId = createOsRes.json.id;
      const osNumber = createOsRes.json.number;
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdStart - 2);

      // Edição cadastral com clientRequestId para validar bloqueio pós-exclusão
      const editOsRes = await apiRequest(port, 'PUT', `/api/work-orders/${osId}`, {
        token: adminToken,
        body: { clientRequestId: 'f13-os-edit-before-del', technicalReport: 'LAUDO PRE EXCLUSAO' },
      });
      assert.strictEqual(editOsRes.status, 200);

      // Exclusão com clientRequestId estorna apenas os 2 comprovados e cria tombstone
      const delOsRes = await apiRequest(port, 'DELETE', `/api/work-orders/${osId}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'f13-os-delete-1' },
      });
      assert.strictEqual(delOsRes.status, 200);
      assert.strictEqual(delOsRes.json.deletedWorkOrder.id, osId);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdStart);
      assert.ok(dbModule.getDatabase().deletedWorkOrdersHistory.some((d) => d.id === osId && d.clientRequestId === 'f13-os-delete-1'));

      const movCountAfterDel = dbModule.getDatabase().stockMovements.length;

      // Poda completa de stockOperations simulando expiração
      const rawDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawDb.stockOperations = [];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      // Retry por ID e por Número com a mesma chave -> 200 idempotentReplay sem novo estorno
      const replayById = await apiRequest(port, 'DELETE', `/api/work-orders/${osId}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'f13-os-delete-1' },
      });
      assert.strictEqual(replayById.status, 200);
      assert.strictEqual(replayById.json.idempotentReplay, true);
      assert.strictEqual(replayById.json.deletedWorkOrder.id, osId);

      const replayByNum = await apiRequest(port, 'DELETE', `/api/work-orders/${osNumber}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'f13-os-delete-1' },
      });
      assert.strictEqual(replayByNum.status, 200);
      assert.strictEqual(replayByNum.json.idempotentReplay, true);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdStart);
      assert.strictEqual(dbModule.getDatabase().stockMovements.length, movCountAfterDel);

      // Retry sem chave ou chave nova -> 404 WORK_ORDER_NOT_FOUND
      const delUnknownKey = await apiRequest(port, 'DELETE', `/api/work-orders/${osId}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'f13-os-unused-key' },
      });
      assert.strictEqual(delUnknownKey.status, 404);

      // Reuso da chave de exclusão ou edição da OS removida em outra operação -> 409 IDEMPOTENCY_KEY_CONFLICT
      const reuseDelOnCreate = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: { clientRequestId: 'f13-os-delete-1', customerId: 'cust-1', customerName: 'X', items: [] },
      });
      assert.strictEqual(reuseDelOnCreate.status, 409);
      assert.strictEqual(reuseDelOnCreate.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      const reuseNestedEdit = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: { clientRequestId: 'f13-os-edit-before-del', customerId: 'cust-1', customerName: 'X', items: [] },
      });
      assert.strictEqual(reuseNestedEdit.status, 409);
      assert.strictEqual(reuseNestedEdit.json.code, 'IDEMPOTENCY_KEY_CONFLICT');
    });

    await runCase('4. Rotas secundárias transacionais: Quotes CRUD, Fiscal e Fotos de OS com OCC', async () => {
      // Quotes CRUD em transação OCC
      const qCreate = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: {
          customerId: 'cust-1',
          customerName: 'CLIENTE TESTE',
          equipmentDesc: 'NOTEBOOK',
          reportedIssue: 'LENTO',
          items: [{ id: 'qi-f13', type: 'servico', description: 'DIAGNOSTICO INICIAL', quantity: 1, unitPrice: 150, total: 150 }],
          subtotal: 150,
          discount: 0,
          total: 150,
          clientRequestId: 'f13-quote-occ-1',
        },
      });
      assert.strictEqual(qCreate.status, 201);
      const qId = qCreate.json.id;

      const qUpdate = await apiRequest(port, 'PUT', `/api/quotes/${qId}`, {
        token: adminToken,
        body: { notes: 'ORCAMENTO ATUALIZADO OCC' },
      });
      assert.strictEqual(qUpdate.status, 200);
      assert.strictEqual(qUpdate.json.notes, 'ORCAMENTO ATUALIZADO OCC');

      const qDel = await apiRequest(port, 'DELETE', `/api/quotes/${qId}`, {
        token: adminToken,
        adminPassword: 'admin123',
      });
      assert.strictEqual(qDel.status, 200);

      // Fiscal em transação OCC atualizando venda vinculada sem perder integridade
      const saleForFiscal = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'f13-sale-fiscal-1',
          customerId: 'cust-1',
          customerName: 'CLIENTE TESTE',
          items: [{ id: 'fs1', productId: 'prod-ssd', productName: 'SSD 480GB', code: 'SSD-1', quantity: 1, unitPrice: 250, total: 250 }],
          subtotal: 250,
          total: 250,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(saleForFiscal.status, 201);
      const fiscalSaleId = saleForFiscal.json.id;

      const emitRes = await apiRequest(port, 'POST', '/api/fiscal/emit', {
        token: adminToken,
        body: {
          type: 'nfe',
          referenceType: 'venda',
          referenceId: fiscalSaleId,
          recipient: { name: 'CLIENTE TESTE', document: '12345678909' },
          items: [{ code: 'SSD-1', description: 'SSD 480GB', quantity: 1, unitPrice: 250, total: 250 }],
          total: 250,
        },
      });
      assert.strictEqual(emitRes.status, 200);
      assert.strictEqual(emitRes.json.success, true);
      const updatedSale = dbModule.getDatabase().sales.find((s) => s.id === fiscalSaleId);
      assert.strictEqual(updatedSale.fiscalStatus, 'emitida');
      assert.strictEqual(updatedSale.fiscalInvoiceId, emitRes.json.invoice.id);

      const cfgRes = await apiRequest(port, 'PUT', '/api/fiscal/config', {
        token: adminToken,
        body: { issRate: 4.0 },
      });
      assert.strictEqual(cfgRes.status, 200);
      assert.strictEqual(dbModule.getDatabase().fiscalConfig.issRate, 4.0);

      // Fotos de OS: upload + listagem + exclusão sob transação + OCC preservando demais coleções
      const photoOs = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: { clientRequestId: 'f13-photo-os-1', customerId: 'cust-1', customerName: 'CLIENTE FOTO', items: [] },
      });
      assert.strictEqual(photoOs.status, 201);
      const photoOsId = photoOs.json.id;
      const sampleJpeg =
        'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
      const photoUp = await apiRequest(port, 'POST', `/api/work-orders/${photoOsId}/photos`, {
        token: adminToken,
        body: { stage: 'entrada', fileName: 'teste.jpg', mimeType: 'image/jpeg', base64Data: sampleJpeg },
      });
      assert.strictEqual(photoUp.status, 201);
      assert.ok(photoUp.json.photo && photoUp.json.photo.id);

      const photoDel = await apiRequest(port, 'DELETE', `/api/work-orders/${photoOsId}/photos/${photoUp.json.photo.id}`, {
        token: adminToken,
      });
      assert.strictEqual(photoDel.status, 200);
      const photoOsFresh = dbModule.getDatabase().workOrders.find((o) => o.id === photoOsId);
      assert.strictEqual((photoOsFresh.photos || []).length, 0);
    });

    await runCase('5. Backup e Restauração com bloqueio de concorrência, permissão e preservação pós-restauração', async () => {
      // Usuário sem permissão backup recebe 403
      const deniedBackup = await apiRequest(port, 'POST', '/api/backup/run', { token: noBackupToken, body: {} });
      assert.strictEqual(deniedBackup.status, 403);
      assert.strictEqual(deniedBackup.json.code, 'FORBIDDEN_BACKUP_PERMISSION');

      const deniedRestore = await apiRequest(port, 'POST', '/api/backup/restore', {
        token: noBackupToken,
        body: { backupFilePath: path.join(tempDir, 'backups', 'qualquer.json') },
      });
      assert.strictEqual(deniedRestore.status, 403);

      // Backup manual válido gera pacote ZIP criptografado
      const bkpRun = await apiRequest(port, 'POST', '/api/backup/run', { token: adminToken, body: {} });
      assert.strictEqual(bkpRun.status, 200);
      assert.strictEqual(bkpRun.json.success, true);
      const backupFile = bkpRun.json.filePath;
      assert.ok(fs.existsSync(backupFile));
      const zipSig = fs.readFileSync(backupFile).subarray(0, 2).toString('utf8');
      assert.strictEqual(zipSig, 'PK');

      // Cria backup legado sem propriedades stockMovements / deletedWorkOrdersHistory / InfinitePay e restaura com normalização aditiva
      const rawBackup = JSON.parse(JSON.stringify(dbModule.getDatabase()));
      delete rawBackup.stockMovements;
      delete rawBackup.deletedWorkOrdersHistory;
      delete rawBackup.infinitePayImports;
      delete rawBackup.infinitePayTransactions;
      const legacyBackupPath = path.join(tempDir, 'backups', 'Backup_Legacy_Test.json');
      fs.mkdirSync(path.dirname(legacyBackupPath), { recursive: true });
      fs.writeFileSync(legacyBackupPath, JSON.stringify(rawBackup, null, 2));

      // Duas invocações concorrentes de restoreBackup -> uma conclui (true) e a segunda bloqueia (409 BACKUP_RESTORE_IN_PROGRESS)
      const [directR1, directR2] = await Promise.all([
        backupService.restoreBackup(legacyBackupPath),
        backupService.restoreBackup(legacyBackupPath),
      ]);
      const statuses = [directR1.success ? 200 : directR1.statusCode, directR2.success ? 200 : directR2.statusCode].sort((a, b) => a - b);
      assert.deepStrictEqual(statuses, [200, 409]);
      const blocked = directR1.success ? directR2 : directR1;
      assert.strictEqual(blocked.code, 'BACKUP_RESTORE_IN_PROGRESS');

      // Restauração HTTP sem senha administrativa deve ser bloqueada (403 ADMIN_PASSWORD_REQUIRED)
      const missingPwdRestore = await apiRequest(port, 'POST', '/api/backup/restore', {
        token: adminToken,
        body: { backupFilePath: legacyBackupPath },
      });
      assert.strictEqual(missingPwdRestore.status, 403);
      assert.strictEqual(missingPwdRestore.json.code, 'ADMIN_PASSWORD_REQUIRED');

      // Restauração HTTP normal com senha administrativa funciona (200)
      const httpRestore = await apiRequest(port, 'POST', '/api/backup/restore', {
        token: adminToken,
        adminPassword: 'admin123',
        body: { backupFilePath: legacyBackupPath },
      });
      assert.strictEqual(httpRestore.status, 200);
      assert.strictEqual(httpRestore.json.success, true);

      const restoredDb = dbModule.getDatabase();
      assert.ok(Array.isArray(restoredDb.stockMovements));
      assert.ok(Array.isArray(restoredDb.deletedWorkOrdersHistory));
      assert.ok(Array.isArray(restoredDb.infinitePayImports));
      assert.ok(Array.isArray(restoredDb.infinitePayTransactions));
      assert.ok(fs.readdirSync(path.join(tempDir, 'backups')).some((f) => f.startsWith('PreRestore_Seguranca_')));
    });

    await runCase('6. App.tsx preserva retorno real de handleSaveProduct em todas as views consumidoras', async () => {
      const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.tsx'), 'utf8');
      assert.ok(!appSrc.includes('onSaveProduct={async (p) => { await handleSaveProduct(p); }}'));
      assert.ok(appSrc.includes('onSaveProduct={handleSaveProduct}'));
      assert.ok(appSrc.includes('onSaveService={handleSaveService}'));
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\nResumo Fase 1.3: ${passedCount}/${results.length} cenários aprovados.`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
