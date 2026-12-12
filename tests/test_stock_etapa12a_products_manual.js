const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

// Isolamento estrito antes de importar módulos do servidor
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa12a-'));
for (const key of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'DATABASE_URL',
  'POSTGRES_URL',
  'DIRECT_URL',
  'POSTGRES_HOST',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_DATABASE',
  'PGHOST',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  'PORT',
  'VERCEL',
  'VERCEL_ENV',
]) {
  delete process.env[key];
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_etapa12a_test_secret_12345';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const stockService = require('../server/stockService.js');
const app = require('../server/index.js');

assert.ok(
  path.resolve(dbModule.DB_FILE).startsWith(path.resolve(tempDir)),
  `DB_FILE precisa estar isolado em tempDir, recebido: ${dbModule.DB_FILE}`
);

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function apiRequest(port, method, reqPath, { token, body, adminPassword } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (adminPassword) headers['x-admin-password'] = encodeURIComponent(adminPassword);
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {}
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
    console.log(`[PASS] ${name}`);
  } catch (err) {
    results.push({ name, passed: false, error: err?.stack || String(err) });
    console.error(`[FAIL] ${name}:`, err);
  }
}

async function main() {
  // Inicializa fixture limpa no tempDir
  const initialFixture = {
    storeSettings: { storeName: 'Power Tech Teste' },
    customers: [{ id: 'cust-1', name: 'CLIENTE TESTE', document: '', phone: '', whatsapp: '', createdAt: new Date().toISOString() }],
    products: [],
    services: [],
    workOrders: [
      {
        id: 'os-ref-1',
        number: '501',
        customerId: 'cust-1',
        status: 'concluida',
        items: [{ id: 'it-1', type: 'peca', description: 'SSD REF', quantity: 1, unitPrice: 300, total: 300, productId: 'prod-with-os-ref' }],
      },
    ],
    sales: [],
    quotes: [],
    users: [
      {
        id: 'usr-admin-test',
        username: 'admin',
        name: 'Admin Teste',
        role: 'admin',
        active: true,
        permissions: {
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
        },
        passwordHash: authService.hashPassword('Admin@123'),
        createdAt: new Date().toISOString(),
      },
      {
        id: 'usr-op-no-inv',
        username: 'operador',
        name: 'Operador Sem Estoque',
        role: 'technician',
        active: true,
        permissions: {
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
        },
        passwordHash: authService.hashPassword('Oper@123'),
        createdAt: new Date().toISOString(),
      },
    ],
    sellers: [],
    expenses: [],
    stockMovements: [],
    stockOperations: [],
    crmOpportunities: [],
    companyContracts: [],
    receivables: [],
  };
  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialFixture, null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();

  const { server, port } = await startEphemeralServer(app);
  const adminToken = authService.createToken({
    id: 'usr-admin-test',
    username: 'admin',
    name: 'Admin Teste',
    role: 'admin',
    permissions: initialFixture.users[0].permissions,
  });
  const noInvToken = authService.createToken({
    id: 'usr-op-no-inv',
    username: 'operador',
    name: 'Operador Sem Estoque',
    role: 'technician',
    permissions: initialFixture.users[1].permissions,
  });

  let createdPhysicalId = '';
  let createdLaborId = '';
  let prodWithOsRefId = '';
  let cleanZeroProdId = '';

  try {
    await runCase('1. Cadastro de produto físico inicializa saldo via movimentação rastreável', async () => {
      const res = await apiRequest(port, 'POST', '/api/products', {
        token: adminToken,
        body: {
          code: 'SSD500',
          name: 'SSD NVMe 500GB Kingston',
          category: 'pecas',
          brand: 'Kingston',
          costPrice: 180,
          sellingPrice: 320,
          stock: 5,
          minStock: 2,
          unit: 'UN',
          clientRequestId: 'prod-create-req-001',
        },
      });
      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.json.stock, 5);
      assert.strictEqual(res.json.isActive, true);
      createdPhysicalId = res.json.id;

      const movs = await apiRequest(port, 'GET', `/api/stock-movements?productId=${createdPhysicalId}`, { token: adminToken });
      assert.strictEqual(movs.status, 200);
      assert.strictEqual(movs.json.length, 1);
      assert.strictEqual(movs.json[0].type, 'entrada_manual');
      assert.strictEqual(movs.json[0].previousStock, 0);
      assert.strictEqual(movs.json[0].newStock, 5);
      assert.strictEqual(movs.json[0].userName, 'Admin Teste');
    });

    await runCase('2. Edição de produto preserva saldo e bloqueia alteração direta de stock', async () => {
      const validEdit = await apiRequest(port, 'PUT', `/api/products/${createdPhysicalId}`, {
        token: adminToken,
        body: {
          name: 'SSD NVMe 500GB Kingston NV2',
          sellingPrice: 349,
        },
      });
      assert.strictEqual(validEdit.status, 200);
      assert.strictEqual(validEdit.json.name, 'SSD NVME 500GB KINGSTON NV2');
      assert.strictEqual(validEdit.json.stock, 5);

      const directStockAttempt = await apiRequest(port, 'PUT', `/api/products/${createdPhysicalId}`, {
        token: adminToken,
        body: {
          name: 'Tentativa Fraudulenta',
          stock: 99,
        },
      });
      assert.strictEqual(directStockAttempt.status, 400);
      assert.strictEqual(directStockAttempt.json.code, 'STOCK_DIRECT_EDIT_FORBIDDEN');

      const listRes = await apiRequest(port, 'GET', '/api/products', { token: adminToken });
      const current = listRes.json.find((p) => p.id === createdPhysicalId);
      assert.strictEqual(current.stock, 5);
      assert.strictEqual(current.name, 'SSD NVME 500GB KINGSTON NV2');
    });

    await runCase('3. Entrada manual de estoque atualiza saldo e grava histórico com usuário e motivo', async () => {
      const res = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'entrada_manual',
          quantity: 4,
          reason: 'NF 8812 reposição fornecedor',
          unitCost: 175,
          clientRequestId: 'mov-in-001',
        },
      });
      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.json.product.stock, 9);
      assert.strictEqual(res.json.movement.previousStock, 5);
      assert.strictEqual(res.json.movement.newStock, 9);
      assert.strictEqual(res.json.movement.unitCost, 175);
      assert.strictEqual(res.json.movement.userName, 'Admin Teste');

      // Motivo obrigatório deve bloquear string vazia
      const noReason = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'entrada_manual',
          quantity: 1,
          reason: '   ',
        },
      });
      assert.strictEqual(noReason.status, 400);
      assert.strictEqual(noReason.json.code, 'INVALID_REASON');
    });

    await runCase('4. Ajuste positivo registra movimentação rastreável', async () => {
      const res = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'ajuste_positivo',
          quantity: 2,
          reason: 'Sobra identificada na conferência de prateleira',
          clientRequestId: 'mov-adj-pos-001',
        },
      });
      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.json.product.stock, 11);
      assert.strictEqual(res.json.movement.type, 'ajuste_positivo');
      assert.strictEqual(res.json.movement.direction, 'in');
      assert.strictEqual(res.json.movement.previousStock, 9);
      assert.strictEqual(res.json.movement.newStock, 11);
    });

    await runCase('5. Ajuste negativo com saldo suficiente debita corretamente', async () => {
      const res = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'ajuste_negativo',
          quantity: 3,
          reason: 'Item com defeito / perda em bancada',
          clientRequestId: 'mov-adj-neg-001',
        },
      });
      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.json.product.stock, 8);
      assert.strictEqual(res.json.movement.type, 'ajuste_negativo');
      assert.strictEqual(res.json.movement.direction, 'out');
      assert.strictEqual(res.json.movement.previousStock, 11);
      assert.strictEqual(res.json.movement.newStock, 8);
    });

    await runCase('6. Bloqueio HTTP 409 INSUFFICIENT_STOCK quando ajuste negativo geraria saldo negativo', async () => {
      const res = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'ajuste_negativo',
          quantity: 9, // disponível: 8
          reason: 'Tentativa além do saldo',
          clientRequestId: 'mov-neg-block-001',
        },
      });
      assert.strictEqual(res.status, 409);
      assert.strictEqual(res.json.code, 'INSUFFICIENT_STOCK');

      // Rejeição de tipos automáticos reservados na rota manual (ex.: saida_os)
      const spoofType = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'saida_os',
          quantity: 1,
          reason: 'Tentativa manual indevida',
        },
      });
      assert.strictEqual(spoofType.status, 400);
      assert.strictEqual(spoofType.json.code, 'INVALID_MANUAL_MOVEMENT_TYPE');

      const listRes = await apiRequest(port, 'GET', '/api/products', { token: adminToken });
      assert.strictEqual(listRes.json.find((p) => p.id === createdPhysicalId).stock, 8);
    });

    await runCase('7. Produto de mão de obra não possui movimentação física nem saldo', async () => {
      const createLabor = await apiRequest(port, 'POST', '/api/products', {
        token: adminToken,
        body: {
          code: 'MO-FORMAT',
          name: 'Formatação Completa Legada',
          category: 'mao_de_obra',
          sellingPrice: 140,
          stock: 10, // deve ser zerado sem movimento físico
          clientRequestId: 'prod-labor-001',
        },
      });
      assert.strictEqual(createLabor.status, 201);
      assert.strictEqual(createLabor.json.stock, 0);
      createdLaborId = createLabor.json.id;

      const tryMoveLabor = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdLaborId,
          type: 'entrada_manual',
          quantity: 2,
          reason: 'Tentativa em mão de obra',
        },
      });
      assert.strictEqual(tryMoveLabor.status, 400);
      assert.strictEqual(tryMoveLabor.json.code, 'NON_PHYSICAL_PRODUCT');

      const movs = await apiRequest(port, 'GET', `/api/stock-movements?productId=${createdLaborId}`, { token: adminToken });
      assert.strictEqual(movs.json.length, 0);
    });

    await runCase('8. Produto inativo não pode receber novas saídas', async () => {
      const resInact = await apiRequest(port, 'POST', `/api/products/${createdPhysicalId}/inactivate`, {
        token: adminToken,
        body: { clientRequestId: 'inact-prod-001' },
      });
      assert.strictEqual(resInact.status, 200);
      assert.strictEqual(resInact.json.product.isActive, false);
      assert.strictEqual(resInact.json.product.stock, 8);

      const tryOutInactive = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'ajuste_negativo',
          quantity: 1,
          reason: 'Tentativa saída em produto inativo',
          clientRequestId: 'mov-inact-out-001',
        },
      });
      assert.strictEqual(tryOutInactive.status, 409);
      assert.strictEqual(tryOutInactive.json.code, 'INACTIVE_PRODUCT');
    });

    await runCase('9. Inativação preserva referências históricas e permite edição cadastral segura', async () => {
      // Produto com referência histórica em OS prévia ('prod-with-os-ref')
      const seededDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      seededDb.products.push({
        id: 'prod-with-os-ref',
        code: 'OSREF',
        name: 'PEÇA REFERENCIADA EM OS',
        category: 'pecas',
        brand: 'DELL',
        costPrice: 50,
        sellingPrice: 120,
        stock: 0,
        minStock: 1,
        unit: 'UN',
        isActive: true,
      });
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(seededDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      prodWithOsRefId = 'prod-with-os-ref';
      const inactRes = await apiRequest(port, 'POST', `/api/products/${prodWithOsRefId}/inactivate`, {
        token: adminToken,
        body: { clientRequestId: 'inact-osref-001' },
      });
      assert.strictEqual(inactRes.status, 200);
      assert.strictEqual(inactRes.json.product.isActive, false);

      // Edição de descrição sem enviar isActive preserva isActive: false
      const editRes = await apiRequest(port, 'PUT', `/api/products/${prodWithOsRefId}`, {
        token: adminToken,
        body: { brand: 'DELL ORIGINAL' },
      });
      assert.strictEqual(editRes.status, 200);
      assert.strictEqual(editRes.json.isActive, false);
      assert.strictEqual(editRes.json.brand, 'DELL ORIGINAL');
    });

    await runCase('10. Bloqueio de exclusão para produto com saldo ou histórico; exclusão livre apenas sem saldo e sem vínculos', async () => {
      // Produto com saldo (8) e movimentações
      const delPhysical = await apiRequest(port, 'DELETE', `/api/products/${createdPhysicalId}`, {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delPhysical.status, 409);
      assert.strictEqual(delPhysical.json.code, 'PRODUCT_HAS_HISTORY_OR_STOCK');

      // Produto zerado (stock: 0), porém referenciado em OS
      const delOsRef = await apiRequest(port, 'DELETE', `/api/products/${prodWithOsRefId}`, {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delOsRef.status, 409);
      assert.strictEqual(delOsRef.json.code, 'PRODUCT_HAS_HISTORY_OR_STOCK');
      assert.strictEqual(delOsRef.json.details.workOrderCount, 1);

      // Produto criado com stock: 0 e sem movimentações nem vínculos -> exclusão permitida
      const cleanProd = await apiRequest(port, 'POST', '/api/products', {
        token: adminToken,
        body: {
          code: 'CLEAN0',
          name: 'Produto Sem Vínculos',
          category: 'pecas',
          sellingPrice: 50,
          stock: 0,
        },
      });
      assert.strictEqual(cleanProd.status, 201);
      cleanZeroProdId = cleanProd.json.id;

      const delClean = await apiRequest(port, 'DELETE', `/api/products/${cleanZeroProdId}`, {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delClean.status, 200);
      assert.strictEqual(delClean.json.success, true);
    });

    await runCase('11. Idempotência, conflito de chave e proteção após expiração de stockOperations', async () => {
      // Replay de movimentação já executada no caso 3
      const replayMov = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'entrada_manual',
          quantity: 4,
          reason: 'NF 8812 reposição fornecedor',
          unitCost: 175,
          clientRequestId: 'mov-in-001',
        },
      });
      assert.strictEqual(replayMov.status, 200);
      assert.strictEqual(replayMov.json.idempotentReplay, true);
      assert.strictEqual(replayMov.json.product.stock, 8);

      // Reutilização da mesma chave com quantidade divergente -> 409 IDEMPOTENCY_KEY_CONFLICT
      const conflictMov = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'entrada_manual',
          quantity: 99,
          reason: 'NF 8812 reposição fornecedor',
          clientRequestId: 'mov-in-001',
        },
      });
      assert.strictEqual(conflictMov.status, 409);
      assert.strictEqual(conflictMov.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Mesmo após limpar manualmente stockOperations (simulando poda >30d e >500 ops), o fallback persistente em stockMovements impede duplicação!
      const rawDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawDb.stockOperations = [];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      const lateRetryAfterPrune = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'entrada_manual',
          quantity: 4,
          reason: 'NF 8812 reposição fornecedor',
          clientRequestId: 'mov-in-001',
        },
      });
      assert.strictEqual(lateRetryAfterPrune.status, 200);
      assert.strictEqual(lateRetryAfterPrune.json.idempotentReplay, true);
      assert.strictEqual(lateRetryAfterPrune.json.product.stock, 8);

      // Mesmo após poda de stockOperations, criação repetida de produto também não duplica via createdClientRequestId!
      const lateCreateRetry = await apiRequest(port, 'POST', '/api/products', {
        token: adminToken,
        body: {
          code: 'SSD500',
          name: 'SSD NVMe 500GB Kingston',
          category: 'pecas',
          brand: 'Kingston',
          costPrice: 180,
          sellingPrice: 320,
          stock: 5,
          minStock: 2,
          unit: 'UN',
          clientRequestId: 'prod-create-req-001',
        },
      });
      assert.strictEqual(lateCreateRetry.status, 200);
      assert.strictEqual(lateCreateRetry.json.id, createdPhysicalId);
    });

    await runCase('12. Duplo envio concorrente da mesma operação gera apenas uma movimentação', async () => {
      const doubleReqBody = {
        productId: createdPhysicalId,
        type: 'entrada_manual',
        quantity: 2,
        reason: 'Teste de duplo envio simultâneo',
        clientRequestId: 'double-submit-key-01',
      };
      const [r1, r2] = await Promise.all([
        apiRequest(port, 'POST', '/api/stock-movements', { token: adminToken, body: doubleReqBody }),
        apiRequest(port, 'POST', '/api/stock-movements', { token: adminToken, body: doubleReqBody }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepStrictEqual(statuses, [200, 201]);

      const movs = await apiRequest(port, 'GET', `/api/stock-movements?productId=${createdPhysicalId}`, { token: adminToken });
      const matching = movs.json.filter((m) => m.clientRequestId === 'double-submit-key-01');
      assert.strictEqual(matching.length, 1);

      const prods = await apiRequest(port, 'GET', '/api/products', { token: adminToken });
      assert.strictEqual(prods.json.find((p) => p.id === createdPhysicalId).stock, 10);
    });

    await runCase('13. Falha de persistência mantém RAM e disco sem alteração parcial', async () => {
      const diskBefore = fs.readFileSync(dbModule.DB_FILE, 'utf-8');
      await assert.rejects(
        () =>
          dbModule.runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVer, saveDatabase: txSaveDb }) => {
            const db = txGetDb();
            const res = stockService.applyManualStockMovement(db, {
              productId: createdPhysicalId,
              type: 'entrada_manual',
              quantity: 50,
              reason: 'Falha simulada',
              user: { id: 'usr-admin-test', name: 'Admin Teste' },
            });
            assert.strictEqual(res.product.stock, 60);
            await txSaveDb(res.nextDb, txGetVer() + 123);
          }),
        (err) => err && err.code === 'OCC_CONFLICT'
      );
      assert.strictEqual(fs.readFileSync(dbModule.DB_FILE, 'utf-8'), diskBefore);
      const afterDb = await dbModule.runDatabaseTransaction(async ({ getDatabase: txGetDb }) => txGetDb());
      assert.strictEqual(afterDb.products.find((p) => p.id === createdPhysicalId).stock, 10);
    });

    await runCase('14. Conflito OCC entre gravações concorrentes retorna 409 sem sobrescrever saldo', async () => {
      const currentVersion = dbModule.getCurrentDbVersion();
      const staleSnapshot = JSON.parse(JSON.stringify(dbModule.getDatabase()));

      // Primeira escrita avança versão com +1 unidade (10 -> 11)
      const firstCommit = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: createdPhysicalId,
          type: 'entrada_manual',
          quantity: 1,
          reason: 'Gravação vencedora OCC',
          clientRequestId: 'occ-win-001',
        },
      });
      assert.strictEqual(firstCommit.status, 201);
      assert.strictEqual(firstCommit.json.product.stock, 11);

      // Tentativa atrasada usando expectedVersion antiga -> 409 OCC_CONFLICT
      const staleResult = stockService.applyManualStockMovement(staleSnapshot, {
        productId: createdPhysicalId,
        type: 'entrada_manual',
        quantity: 99,
        reason: 'Gravação atrasada OCC',
      });
      await assert.rejects(
        () => dbModule.saveDatabase(staleResult.nextDb, currentVersion),
        (err) => err && err.code === 'OCC_CONFLICT'
      );

      const listRes = await apiRequest(port, 'GET', '/api/products', { token: adminToken });
      assert.strictEqual(listRes.json.find((p) => p.id === createdPhysicalId).stock, 11);
    });

    await runCase('15. Permissões de backend bloqueiam usuário sem permissão inventory (403) mantendo leitura do catálogo', async () => {
      // Sem permissão inventory, leitura de catálogo para PDV/OS segue permitida
      const readCatalog = await apiRequest(port, 'GET', '/api/products', { token: noInvToken });
      assert.strictEqual(readCatalog.status, 200);

      // Sem autenticação -> 401
      const unauth = await apiRequest(port, 'POST', '/api/stock-movements', {
        body: { productId: createdPhysicalId, type: 'entrada_manual', quantity: 1, reason: 'Sem token' },
      });
      assert.strictEqual(unauth.status, 401);

      // Usuário sem permissão inventory não pode criar, editar, inativar, excluir nem movimentar ou consultar ledger
      const fCreate = await apiRequest(port, 'POST', '/api/products', {
        token: noInvToken,
        body: { name: 'Produto Proibido', sellingPrice: 10 },
      });
      assert.strictEqual(fCreate.status, 403);
      assert.strictEqual(fCreate.json.code, 'FORBIDDEN_INVENTORY_PERMISSION');

      const fEdit = await apiRequest(port, 'PUT', `/api/products/${createdPhysicalId}`, {
        token: noInvToken,
        body: { name: 'Edit Proibida' },
      });
      assert.strictEqual(fEdit.status, 403);

      const fInact = await apiRequest(port, 'POST', `/api/products/${createdPhysicalId}/inactivate`, {
        token: noInvToken,
        body: {},
      });
      assert.strictEqual(fInact.status, 403);

      const fMove = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: noInvToken,
        body: { productId: createdPhysicalId, type: 'entrada_manual', quantity: 1, reason: 'Proibido' },
      });
      assert.strictEqual(fMove.status, 403);

      const fLedger = await apiRequest(port, 'GET', '/api/stock-movements', { token: noInvToken });
      assert.strictEqual(fLedger.status, 403);

      const fDelete = await apiRequest(port, 'DELETE', `/api/products/${createdPhysicalId}`, {
        token: noInvToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(fDelete.status, 403);
    });

    await runCase('16. Preservação append-only do histórico de movimentações', async () => {
      const ledger = await apiRequest(port, 'GET', `/api/stock-movements?productId=${createdPhysicalId}`, {
        token: adminToken,
      });
      assert.strictEqual(ledger.status, 200);
      assert.strictEqual(ledger.json.length, 6);
      assert.strictEqual(ledger.json[0].newStock, 11);

      const targetMovId = ledger.json[0].id;
      const tryPut = await apiRequest(port, 'PUT', `/api/stock-movements/${targetMovId}`, {
        token: adminToken,
        body: { quantity: 999 },
      });
      assert.strictEqual(tryPut.status, 405);
      assert.strictEqual(tryPut.json.code, 'STOCK_MOVEMENT_IMMUTABLE');

      const tryDelete = await apiRequest(port, 'DELETE', `/api/stock-movements/${targetMovId}`, {
        token: adminToken,
      });
      assert.strictEqual(tryDelete.status, 405);
      assert.strictEqual(tryDelete.json.code, 'STOCK_MOVEMENT_IMMUTABLE');
    });

    await runCase('17. Dashboard lowStockCount inclui ativos e legados sem isActive, e exclui inativos e mao_de_obra', async () => {
      const seededDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      // Isola lista de produtos para validar exclusivamente os 5 casos do filtro de estoque baixo
      seededDb.products = [
        // 1) Físico ativo abaixo/igual ao mínimo -> CONTA
        { id: 'dash-p1', code: 'D1', name: 'ATIVO BAIXO', category: 'pecas', brand: 'X', costPrice: 10, sellingPrice: 20, stock: 2, minStock: 2, unit: 'UN', isActive: true },
        // 2) Físico legado sem propriedade isActive com estoque baixo -> CONTA
        { id: 'dash-p2', code: 'D2', name: 'LEGADO SEM ISACTIVE', category: 'cabos', brand: 'X', costPrice: 5, sellingPrice: 15, stock: 1, minStock: 3, unit: 'UN' },
        // 3) Físico INATIVO com estoque baixo -> NÃO CONTA
        { id: 'dash-p3', code: 'D3', name: 'INATIVO BAIXO', category: 'pecas', brand: 'X', costPrice: 10, sellingPrice: 20, stock: 0, minStock: 2, unit: 'UN', isActive: false },
        // 4) Categoria mao_de_obra (estoque 0 <= minStock 0) -> NÃO CONTA
        { id: 'dash-p4', code: 'D4', name: 'MAO DE OBRA', category: 'mao_de_obra', brand: 'X', costPrice: 0, sellingPrice: 100, stock: 0, minStock: 0, unit: 'SV', isActive: true },
        // 5) Físico ativo acima do mínimo -> NÃO CONTA
        { id: 'dash-p5', code: 'D5', name: 'ATIVO OK', category: 'pecas', brand: 'X', costPrice: 10, sellingPrice: 20, stock: 5, minStock: 2, unit: 'UN', isActive: true },
      ];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(seededDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      const dashRes = await apiRequest(port, 'GET', '/api/dashboard', { token: adminToken });
      assert.strictEqual(dashRes.status, 200);
      assert.strictEqual(dashRes.json.metrics.lowStockCount, 2, 'Deve contabilizar apenas dash-p1 (ativo) e dash-p2 (legado sem isActive)');
    });

    await runCase('18. Edição de produto sem enviar custo/venda (cenário hideRevenue) preserva valores originais no backend', async () => {
      const seededDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      seededDb.products.push({
        id: 'prod-hide-rev',
        code: 'HREV1',
        name: 'PRODUTO PROTEGIDO HIDEREVENUE',
        category: 'pecas',
        brand: 'ASUS',
        costPrice: 410.75,
        sellingPrice: 799.9,
        stock: 3,
        minStock: 1,
        unit: 'UN',
        isActive: true,
      });
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(seededDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      const editRes = await apiRequest(port, 'PUT', '/api/products/prod-hide-rev', {
        token: adminToken,
        body: {
          name: 'PRODUTO PROTEGIDO HIDEREVENUE EDITADO',
          brand: 'ASUS BRASIL',
          minStock: 2,
          // costPrice e sellingPrice omitidos propositalmente pelo frontend quando hideRevenue=true
        },
      });
      assert.strictEqual(editRes.status, 200);
      assert.strictEqual(editRes.json.name, 'PRODUTO PROTEGIDO HIDEREVENUE EDITADO');
      assert.strictEqual(editRes.json.brand, 'ASUS BRASIL');
      assert.strictEqual(editRes.json.minStock, 2);
      assert.strictEqual(editRes.json.costPrice, 410.75);
      assert.strictEqual(editRes.json.sellingPrice, 799.9);
      assert.strictEqual(editRes.json.stock, 3);
    });

    await runCase('19. Reativação de produto inativo preserva saldo, histórico e preços, sem movimentação e com idempotência', async () => {
      const targetProdRes = await apiRequest(port, 'POST', '/api/products', {
        token: adminToken,
        body: {
          code: 'REACT-01',
          name: 'FONTE ATX 600W TESTE REATIVAÇÃO',
          category: 'pecas',
          brand: 'CORSAIR',
          costPrice: 210,
          sellingPrice: 380,
          stock: 6,
          minStock: 2,
          unit: 'UN',
          clientRequestId: 'prod-react-create-01',
        },
      });
      assert.strictEqual(targetProdRes.status, 201);
      const reactId = targetProdRes.json.id;

      // Inativa o produto
      const inactRes = await apiRequest(port, 'POST', `/api/products/${reactId}/inactivate`, {
        token: adminToken,
        body: { clientRequestId: 'prod-react-inact-01' },
      });
      assert.strictEqual(inactRes.status, 200);
      assert.strictEqual(inactRes.json.product.isActive, false);

      // Usuário sem permissão inventory não pode reativar
      const forbiddenReact = await apiRequest(port, 'PUT', `/api/products/${reactId}`, {
        token: noInvToken,
        body: { isActive: true, clientRequestId: 'prod-react-forbid-01' },
      });
      assert.strictEqual(forbiddenReact.status, 403);
      assert.strictEqual(forbiddenReact.json.code, 'FORBIDDEN_INVENTORY_PERMISSION');

      const movsBefore = await apiRequest(port, 'GET', `/api/stock-movements?productId=${reactId}`, { token: adminToken });
      assert.strictEqual(movsBefore.status, 200);
      const countBefore = movsBefore.json.length;

      // Reativa via PUT com isActive: true e clientRequestId
      const reactRes = await apiRequest(port, 'PUT', `/api/products/${reactId}`, {
        token: adminToken,
        body: { isActive: true, clientRequestId: 'prod-react-ok-01' },
      });
      assert.strictEqual(reactRes.status, 200);
      assert.strictEqual(reactRes.json.isActive, true);
      assert.strictEqual(reactRes.json.stock, 6);
      assert.strictEqual(reactRes.json.costPrice, 210);
      assert.strictEqual(reactRes.json.sellingPrice, 380);

      // Não gera movimentação de estoque na reativação
      const movsAfter = await apiRequest(port, 'GET', `/api/stock-movements?productId=${reactId}`, { token: adminToken });
      assert.strictEqual(movsAfter.json.length, countBefore, 'Reativação não deve criar movimentação de estoque');

      // Registra operação em stockOperations
      const dbSnap = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      const opRecord = (dbSnap.stockOperations || []).find((op) => op && op.key === 'prod-react-ok-01');
      assert.ok(opRecord, 'Reativação com clientRequestId deve registrar stockOperation');
      assert.strictEqual(opRecord.targetScope, reactId);
      assert.deepStrictEqual(opRecord.movementIds, []);

      // Replay idempotente retorna 200 sem duplicar operação
      const replayReact = await apiRequest(port, 'PUT', `/api/products/${reactId}`, {
        token: adminToken,
        body: { isActive: true, clientRequestId: 'prod-react-ok-01' },
      });
      assert.strictEqual(replayReact.status, 200);
      assert.strictEqual(replayReact.json.isActive, true);
      const dbAfterReplay = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      assert.strictEqual(
        (dbAfterReplay.stockOperations || []).filter((op) => op && op.key === 'prod-react-ok-01').length,
        1
      );

      // Reutilização da chave com payload divergente -> 409 IDEMPOTENCY_KEY_CONFLICT
      const conflictReact = await apiRequest(port, 'PUT', `/api/products/${reactId}`, {
        token: adminToken,
        body: { isActive: false, clientRequestId: 'prod-react-ok-01' },
      });
      assert.strictEqual(conflictReact.status, 409);
      assert.strictEqual(conflictReact.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Produto reativado volta a permitir saída manual
      const outAfterReact = await apiRequest(port, 'POST', '/api/stock-movements', {
        token: adminToken,
        body: {
          productId: reactId,
          type: 'ajuste_negativo',
          quantity: 1,
          reason: 'Teste de saída após reativação',
          clientRequestId: 'prod-react-out-01',
        },
      });
      assert.strictEqual(outAfterReact.status, 201);
      assert.strictEqual(outAfterReact.json.product.stock, 5);
    });

    await runCase('20. Sub-aba Serviços respeita permissão services e preserva custo/preço quando omitidos (hideRevenue)', async () => {
      // Usuário sem permissão services (noInvToken possui services: false)
      const readServices = await apiRequest(port, 'GET', '/api/services', { token: noInvToken });
      assert.strictEqual(readServices.status, 200);

      const forbidCreateSrv = await apiRequest(port, 'POST', '/api/services', {
        token: noInvToken,
        body: { code: 'SRV-FORB', name: 'Serviço Sem Permissão', price: 100 },
      });
      assert.strictEqual(forbidCreateSrv.status, 403);
      assert.strictEqual(forbidCreateSrv.json.code, 'FORBIDDEN_SERVICES_PERMISSION');

      // Admin cadastra serviço normalmente
      const createSrv = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: {
          code: 'SRV-HR',
          name: 'LIMPEZA COMPLETA NOTEBOOK',
          category: 'limpeza',
          costPrice: 25,
          price: 160,
          estimatedHours: 2,
          defaultWarrantyDays: 90,
        },
      });
      assert.strictEqual(createSrv.status, 201);
      const srvId = createSrv.json.id;

      // Usuário sem permissão services não edita nem exclui
      const forbidEditSrv = await apiRequest(port, 'PUT', `/api/services/${srvId}`, {
        token: noInvToken,
        body: { name: 'Alterado indevidamente' },
      });
      assert.strictEqual(forbidEditSrv.status, 403);
      assert.strictEqual(forbidEditSrv.json.code, 'FORBIDDEN_SERVICES_PERMISSION');

      const forbidDelSrv = await apiRequest(port, 'DELETE', `/api/services/${srvId}`, {
        token: noInvToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(forbidDelSrv.status, 403);
      assert.strictEqual(forbidDelSrv.json.code, 'FORBIDDEN_SERVICES_PERMISSION');

      // Edição omitindo costPrice e price (cenário hideRevenue) preserva valores financeiros originais
      const editHiddenSrv = await apiRequest(port, 'PUT', `/api/services/${srvId}`, {
        token: adminToken,
        body: {
          name: 'LIMPEZA COMPLETA + PASTA TÉRMICA',
          estimatedHours: 2.5,
        },
      });
      assert.strictEqual(editHiddenSrv.status, 200);
      assert.strictEqual(editHiddenSrv.json.name, 'LIMPEZA COMPLETA + PASTA TÉRMICA');
      assert.strictEqual(editHiddenSrv.json.costPrice, 25);
      assert.strictEqual(editHiddenSrv.json.price, 160);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\nResumo Etapa 1.2A: ${passedCount}/${results.length} cenários aprovados.`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
