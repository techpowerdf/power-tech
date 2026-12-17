const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

// Isolamento estrito antes de importar módulos do servidor
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-phase1bc-'));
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
process.env.JWT_SECRET = 'isolated_phase1bc_test_secret_12345';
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

function apiRequest(port, method, reqPath, { token, body, adminPassword, headers: extraHeaders } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json', ...(extraHeaders || {}) };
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
  const nowIso = new Date().toISOString();
  const expiredIso = new Date(Date.now() - 5 * 86400000).toISOString();
  const initialFixture = {
    storeSettings: { storeName: 'Power Tech Phase 1B/1C Test' },
    customers: [
      {
        id: 'cust-1',
        name: 'EMPRESA CLIENTE HOMOLOG',
        document: '11122233344',
        phone: '61999991111',
        whatsapp: '61999991111',
        createdAt: nowIso,
      },
    ],
    products: [
      {
        id: 'prod-ssd-1',
        code: 'SSD500',
        name: 'SSD NVME 500GB',
        category: 'pecas',
        brand: 'KINGSTON',
        costPrice: 180,
        sellingPrice: 350,
        stock: 6,
        minStock: 2,
        unit: 'UN',
        warrantyDays: 180,
        isActive: true,
        createdAt: nowIso,
      },
    ],
    services: [
      {
        id: 'srv-clean-1',
        code: 'SRV-LIMP',
        name: 'LIMPEZA PREVENTIVA',
        category: 'limpeza',
        costPrice: 25,
        price: 120,
        estimatedHours: 1.5,
        defaultWarrantyDays: 90,
      },
    ],
    workOrders: [],
    sales: [],
    quotes: [
      {
        id: 'orc-rejected-1',
        number: 501,
        customerId: 'cust-1',
        customerName: 'EMPRESA CLIENTE HOMOLOG',
        customerPhone: '61999991111',
        equipmentDesc: 'NOTEBOOK DELL',
        reportedIssue: 'NAO LIGA',
        items: [
          {
            id: 'qi-rej-1',
            type: 'servico',
            serviceId: 'srv-clean-1',
            description: 'LIMPEZA PREVENTIVA',
            quantity: 1,
            unitPrice: 120,
            costPrice: 25,
            total: 120,
          },
        ],
        subtotal: 120,
        discount: 0,
        total: 120,
        validDays: 10,
        validUntil: new Date(Date.now() + 5 * 86400000).toISOString(),
        status: 'rejeitado',
        createdAt: nowIso,
      },
      {
        id: 'orc-expired-1',
        number: 502,
        customerId: 'cust-1',
        customerName: 'EMPRESA CLIENTE HOMOLOG',
        customerPhone: '61999991111',
        equipmentDesc: 'DESKTOP CORPORATIVO',
        reportedIssue: 'UPGRADE SSD',
        items: [
          {
            id: 'qi-exp-1',
            type: 'peca',
            productId: 'prod-ssd-1',
            description: 'SSD NVME 500GB',
            quantity: 2,
            unitPrice: 350,
            costPrice: 180,
            total: 700,
          },
          {
            id: 'qi-exp-2',
            type: 'servico',
            serviceId: 'srv-clean-1',
            description: 'LIMPEZA PREVENTIVA',
            quantity: 1,
            unitPrice: 120,
            costPrice: 25,
            total: 120,
          },
        ],
        subtotal: 820,
        discount: 20,
        total: 800,
        validDays: 5,
        validUntil: expiredIso,
        status: 'aprovado',
        createdAt: new Date(Date.now() - 10 * 86400000).toISOString(),
      },
      {
        id: 'orc-pending-expired-1',
        number: 503,
        customerId: 'cust-1',
        customerName: 'EMPRESA CLIENTE HOMOLOG',
        customerPhone: '61999991111',
        equipmentDesc: 'MONITOR TESTE PENDENTE',
        reportedIssue: 'NAO LIGA',
        items: [
          {
            id: 'qi-pend-1',
            type: 'peca',
            productId: 'prod-ssd-1',
            description: 'SSD NVME 500GB',
            quantity: 1,
            unitPrice: 350,
            costPrice: 180,
            total: 350,
          },
        ],
        subtotal: 350,
        discount: 0,
        total: 350,
        validDays: 5,
        validUntil: expiredIso,
        status: 'pendente',
        createdAt: new Date(Date.now() - 10 * 86400000).toISOString(),
      },
      {
        id: 'orc-empty-approved-1',
        number: 504,
        customerId: 'cust-1',
        customerName: 'EMPRESA CLIENTE HOMOLOG',
        customerPhone: '61999991111',
        equipmentDesc: 'EQUIPAMENTO LEGADO SEM ITENS',
        reportedIssue: 'SEM ITENS',
        items: [],
        subtotal: 0,
        discount: 0,
        total: 0,
        validDays: 10,
        validUntil: new Date(Date.now() + 5 * 86400000).toISOString(),
        status: 'aprovado',
        createdAt: nowIso,
      },
    ],
    users: [
      {
        id: 'usr-admin-1bc',
        username: 'admin',
        name: 'Admin 1BC',
        role: 'admin',
        active: true,
        permissions: {
          dashboard: true,
          workOrders: true,
          pos: true,
          quotes: true,
          inventory: true,
          services: true,
          customers: true,
          reports: true,
        },
        passwordHash: authService.hashPassword('Admin@123'),
        createdAt: nowIso,
      },
      {
        id: 'usr-no-quotes-only-pdv',
        username: 'caixa_pdv',
        name: 'Caixa Sem Quotes',
        role: 'operator',
        active: true,
        permissions: {
          dashboard: true,
          workOrders: false,
          pos: true,
          quotes: false,
          inventory: false,
          services: false,
          customers: false,
          reports: false,
        },
        passwordHash: authService.hashPassword('Caixa@123'),
        createdAt: nowIso,
      },
      {
        id: 'usr-customers-only',
        username: 'atendente_cli',
        name: 'Atendente Clientes',
        role: 'operator',
        active: true,
        permissions: {
          dashboard: true,
          workOrders: false,
          pos: false,
          quotes: false,
          inventory: false,
          services: false,
          customers: true,
          reports: false,
        },
        passwordHash: authService.hashPassword('Cliente@123'),
        createdAt: nowIso,
      },
    ],
    stockMovements: [],
    stockOperations: [],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialFixture, null, 2));
  dbModule.invalidateDatabaseCache();
  await dbModule.ensureDatabaseLoaded();

  const adminToken = authService.createToken(initialFixture.users[0]);
  const noQuotesToken = authService.createToken(initialFixture.users[1]);
  const customersOnlyToken = authService.createToken(initialFixture.users[2]);
  const { server, port } = await startEphemeralServer(app);

  try {
    await runCase('1. Permissões RBAC em /api/quotes* (bloqueio 403 e leitura preservada para Clientes)', async () => {
      const denyGet = await apiRequest(port, 'GET', '/api/quotes', { token: noQuotesToken });
      assert.strictEqual(denyGet.status, 403);
      assert.strictEqual(denyGet.json.code, 'FORBIDDEN_QUOTES_PERMISSION');

      const denyPost = await apiRequest(port, 'POST', '/api/quotes', {
        token: noQuotesToken,
        body: {
          customerName: 'X',
          items: [{ type: 'servico', description: 'SRV', quantity: 1, unitPrice: 100 }],
        },
      });
      assert.strictEqual(denyPost.status, 403);

      const denyPut = await apiRequest(port, 'PUT', '/api/quotes/orc-rejected-1', {
        token: customersOnlyToken,
        body: { notes: 'BLOQUEADO' },
      });
      assert.strictEqual(denyPut.status, 403);

      const denyDel = await apiRequest(port, 'DELETE', '/api/quotes/orc-rejected-1', {
        token: customersOnlyToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(denyDel.status, 403);

      // Usuário de Clientes continua lendo histórico sem exposição financeira
      const allowCliGet = await apiRequest(port, 'GET', '/api/quotes', { token: customersOnlyToken });
      assert.strictEqual(allowCliGet.status, 200);
      assert.strictEqual('costPrice' in allowCliGet.json[0].items[0], false);

      const allowCliHist = await apiRequest(port, 'GET', '/api/customers/cust-1/history', { token: customersOnlyToken });
      assert.strictEqual(allowCliHist.status, 200);
      assert.strictEqual(allowCliHist.json.quotes.length, 4);
    });

    await runCase('2. Validações financeiras e validade em POST /api/quotes (centavos, vazios, negativos, NaN)', async () => {
      const emptyItems = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: { customerName: 'CLIENTE', items: [], subtotal: 100, total: 100 },
      });
      assert.strictEqual(emptyItems.status, 400);
      assert.strictEqual(emptyItems.json.code, 'EMPTY_QUOTE_ITEMS');

      const missingCustomer = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: { customerName: '  ', items: [{ type: 'servico', description: 'DIAG', quantity: 1, unitPrice: 50 }] },
      });
      assert.strictEqual(missingCustomer.status, 400);
      assert.strictEqual(missingCustomer.json.code, 'QUOTE_CUSTOMER_REQUIRED');

      const badValidDays = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: {
          customerName: 'CLIENTE',
          validDays: 'abc',
          items: [{ type: 'servico', description: 'DIAG', quantity: 1, unitPrice: 50 }],
        },
      });
      assert.strictEqual(badValidDays.status, 400);
      assert.strictEqual(badValidDays.json.code, 'INVALID_QUOTE_VALIDITY');

      const negDiscount = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: {
          customerName: 'CLIENTE',
          discount: -10,
          items: [{ type: 'servico', description: 'DIAG', quantity: 1, unitPrice: 100 }],
        },
      });
      assert.strictEqual(negDiscount.status, 400);
      assert.strictEqual(negDiscount.json.code, 'INVALID_DISCOUNT');

      const exceedDiscount = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: {
          customerName: 'CLIENTE',
          subtotal: 100,
          discount: 150,
          total: 0,
          items: [{ type: 'servico', description: 'DIAG', quantity: 1, unitPrice: 100, total: 100 }],
        },
      });
      assert.strictEqual(exceedDiscount.status, 400);
      assert.strictEqual(exceedDiscount.json.code, 'DISCOUNT_EXCEEDS_SUBTOTAL');

      const tamperedTotal = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: {
          customerName: 'CLIENTE',
          subtotal: 200,
          discount: 10,
          total: 50,
          items: [{ type: 'peca', productId: 'prod-ssd-1', description: 'SSD', quantity: 1, unitPrice: 200, total: 200 }],
        },
      });
      assert.strictEqual(tamperedTotal.status, 400);
      assert.strictEqual(tamperedTotal.json.code, 'QUOTE_TOTAL_MISMATCH');

      // Precisão em centavos recalculada no servidor quando apenas items + discount são enviados
      const preciseCreate = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: {
          customerId: 'cust-1',
          customerName: 'EMPRESA CLIENTE HOMOLOG',
          equipmentDesc: 'NOTEBOOK ACER',
          discount: 10.05,
          validDays: 15,
          items: [
            { type: 'peca', productId: 'prod-ssd-1', description: 'ssd nvme 500gb', quantity: 2, unitPrice: 199.95 },
            { type: 'servico', serviceId: 'srv-clean-1', description: 'cortesia diagnostico', quantity: 1, unitPrice: 0 },
          ],
          clientRequestId: 'q-create-precise-01',
        },
      });
      assert.strictEqual(preciseCreate.status, 201);
      assert.strictEqual(preciseCreate.json.subtotal, 399.9);
      assert.strictEqual(preciseCreate.json.discount, 10.05);
      assert.strictEqual(preciseCreate.json.total, 389.85);
      assert.strictEqual(preciseCreate.json.items[0].description, 'SSD NVME 500GB');
      assert.strictEqual(preciseCreate.json.items[0].warrantyDays, 180);
    });

    await runCase('3. Idempotência opcional em POST /api/quotes (replay pós-poda e conflito 409)', async () => {
      const payload = {
        customerId: 'cust-1',
        customerName: 'EMPRESA CLIENTE HOMOLOG',
        equipmentDesc: 'IMPRESSORA EPSON',
        discount: 0,
        validDays: 7,
        items: [{ type: 'servico', serviceId: 'srv-clean-1', description: 'LIMPEZA PREVENTIVA', quantity: 1, unitPrice: 120 }],
        clientRequestId: 'q-idemp-create-01',
      };

      const first = await apiRequest(port, 'POST', '/api/quotes', { token: adminToken, body: payload });
      assert.strictEqual(first.status, 201);

      const replay = await apiRequest(port, 'POST', '/api/quotes', { token: adminToken, body: payload });
      assert.strictEqual(replay.status, 200);
      assert.strictEqual(replay.json.id, first.json.id);
      assert.strictEqual(replay.json.number, first.json.number);

      const conflict = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: { ...payload, discount: 15 },
      });
      assert.strictEqual(conflict.status, 409);
      assert.strictEqual(conflict.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Replay após poda de stockOperations
      const rawDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawDb.stockOperations = [];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      const afterPrune = await apiRequest(port, 'POST', '/api/quotes', { token: adminToken, body: payload });
      assert.strictEqual(afterPrune.status, 200);
      assert.strictEqual(afterPrune.json.id, first.json.id);

      // Edita para testar whitelist, recálculo de validUntil e recálculo em centavos
      const editOk = await apiRequest(port, 'PUT', `/api/quotes/${first.json.id}`, {
        token: adminToken,
        body: {
          validDays: 20,
          discount: 20,
          status: 'aprovado',
          items: [{ type: 'servico', serviceId: 'srv-clean-1', description: 'limpeza completa', quantity: 2, unitPrice: 120 }],
        },
      });
      assert.strictEqual(editOk.status, 200);
      assert.strictEqual(editOk.json.status, 'aprovado');
      assert.strictEqual(editOk.json.validDays, 20);
      assert.strictEqual(editOk.json.subtotal, 240);
      assert.strictEqual(editOk.json.discount, 20);
      assert.strictEqual(editOk.json.total, 220);
      assert.strictEqual(editOk.json.items[0].description, 'LIMPEZA COMPLETA');
      assert.strictEqual(editOk.json.items[0].warrantyDays, 90);

      // Tentativa de alterar campo protegido no PUT
      const tamperId = await apiRequest(port, 'PUT', `/api/quotes/${first.json.id}`, {
        token: adminToken,
        body: { id: 'orc-hacked' },
      });
      assert.strictEqual(tamperId.status, 400);
      assert.strictEqual(tamperId.json.code, 'QUOTE_IMMUTABLE_FIELD');

      const tamperStatus = await apiRequest(port, 'PUT', `/api/quotes/${first.json.id}`, {
        token: adminToken,
        body: { status: 'convertido_os' },
      });
      assert.strictEqual(tamperStatus.status, 400);
      assert.strictEqual(tamperStatus.json.code, 'INVALID_QUOTE_STATUS');
    });

    await runCase('4. Conversão Fase 1C: exige aprovado, bloqueia pendente/rejeitado/sem itens, exige confirmação em vencidos e protege convertidos', async () => {
      // 4A. Orçamento rejeitado não pode converter (nem com confirmExpired=true)
      const convRejected = await apiRequest(port, 'POST', '/api/quotes/orc-rejected-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-rej-01' },
      });
      assert.strictEqual(convRejected.status, 409);
      assert.strictEqual(convRejected.json.code, 'QUOTE_REJECTED');

      const convRejectedForce = await apiRequest(port, 'POST', '/api/quotes/orc-rejected-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-rej-02', confirmExpired: true },
      });
      assert.strictEqual(convRejectedForce.status, 409);
      assert.strictEqual(convRejectedForce.json.code, 'QUOTE_REJECTED');

      // Excluir orçamento rejeitado (não convertido) é permitido com senha admin
      const delRej = await apiRequest(port, 'DELETE', '/api/quotes/orc-rejected-1', {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delRej.status, 200);

      // 4A2. Orçamento pendente NÃO pode converter sem aprovação prévia (nem com confirmExpired=true)
      const osCountBeforePending = dbModule.getDatabase().workOrders.length;
      const convPending = await apiRequest(port, 'POST', '/api/quotes/orc-pending-expired-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-pend-01' },
      });
      assert.strictEqual(convPending.status, 409);
      assert.strictEqual(convPending.json.code, 'QUOTE_NOT_APPROVED');

      const convPendingForce = await apiRequest(port, 'POST', '/api/quotes/orc-pending-expired-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-pend-02', confirmExpired: true },
      });
      assert.strictEqual(convPendingForce.status, 409);
      assert.strictEqual(convPendingForce.json.code, 'QUOTE_NOT_APPROVED');
      assert.strictEqual(dbModule.getDatabase().workOrders.length, osCountBeforePending);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd-1').stock, 6);

      // 4A3. Orçamento aprovado legado sem itens é bloqueado (400 EMPTY_QUOTE_ITEMS)
      const convEmpty = await apiRequest(port, 'POST', '/api/quotes/orc-empty-approved-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-empty-01' },
      });
      assert.strictEqual(convEmpty.status, 400);
      assert.strictEqual(convEmpty.json.code, 'EMPTY_QUOTE_ITEMS');
      assert.strictEqual(dbModule.getDatabase().workOrders.length, osCountBeforePending);

      // 4B. Orçamento aprovado e vencido sem confirmação explícita -> 409 QUOTE_EXPIRED_CONFIRMATION_REQUIRED (estoque permanece 6)
      const convExpNoConfirm = await apiRequest(port, 'POST', '/api/quotes/orc-expired-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-exp-noconfirm-01' },
      });
      assert.strictEqual(convExpNoConfirm.status, 409);
      assert.strictEqual(convExpNoConfirm.json.code, 'QUOTE_EXPIRED_CONFIRMATION_REQUIRED');
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd-1').stock, 6);

      // 4C. Orçamento vencido COM confirmExpired=true converte, baixa estoque atomicamente e gera trackingToken
      const convExpConfirm = await apiRequest(port, 'POST', '/api/quotes/orc-expired-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-exp-ok-01', confirmExpired: true },
      });
      assert.strictEqual(convExpConfirm.status, 201);
      assert.ok(convExpConfirm.json.workOrder.trackingToken);
      assert.strictEqual(convExpConfirm.json.workOrder.total, 800);
      assert.strictEqual(convExpConfirm.json.workOrder.partsTotal, 700);
      assert.strictEqual(convExpConfirm.json.workOrder.servicesTotal, 120);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd-1').stock, 4);

      // Replay idempotente da conversão vencida confirmada
      const replayExpConfirm = await apiRequest(port, 'POST', '/api/quotes/orc-expired-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-exp-ok-01', confirmExpired: true },
      });
      assert.strictEqual(replayExpConfirm.status, 200);
      assert.strictEqual(replayExpConfirm.json.idempotentReplay, true);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd-1').stock, 4);

      // 4D. Orçamento já convertido bloqueia nova conversão, edição via PUT e exclusão via DELETE
      const convAgain = await apiRequest(port, 'POST', '/api/quotes/orc-expired-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-exp-dup-02', confirmExpired: true },
      });
      assert.strictEqual(convAgain.status, 409);
      assert.strictEqual(convAgain.json.code, 'QUOTE_ALREADY_CONVERTED');

      const editConverted = await apiRequest(port, 'PUT', '/api/quotes/orc-expired-1', {
        token: adminToken,
        body: { status: 'pendente' },
      });
      assert.strictEqual(editConverted.status, 409);
      assert.strictEqual(editConverted.json.code, 'QUOTE_ALREADY_CONVERTED');

      const delConverted = await apiRequest(port, 'DELETE', '/api/quotes/orc-expired-1', {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delConverted.status, 409);
      assert.strictEqual(delConverted.json.code, 'QUOTE_ALREADY_CONVERTED');

      // 404 para exclusão inexistente
      const delMissing = await apiRequest(port, 'DELETE', '/api/quotes/orc-nao-existe', {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delMissing.status, 404);
      assert.strictEqual(delMissing.json.code, 'QUOTE_NOT_FOUND');
    });

    await runCase('5. Verificação estrutural no App.tsx e QuotesView.tsx (guard 403, clientRequestId e confirmação de vencido)', async () => {
      const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
      assert.ok(appSrc.includes('canLoadQuotesForUser'));
      assert.ok(appSrc.includes('FORBIDDEN_QUOTES_PERMISSION'));

      const quotesViewSrc = fs.readFileSync('src/views/QuotesView.tsx', 'utf8');
      assert.ok(quotesViewSrc.includes('createRequestKeyRef'));
      assert.ok(quotesViewSrc.includes('QUOTE_EXPIRED_CONFIRMATION_REQUIRED'));
      assert.ok(quotesViewSrc.includes('QUOTE_NOT_APPROVED'));
      assert.ok(quotesViewSrc.includes('confirmExpired'));
      assert.ok(quotesViewSrc.includes('handleApproveQuote'));
    });

    await runCase('6. Exclusão protegida de orçamentos: confirmação em aprovado e bloqueio de vínculos/históricos', async () => {
      // 6A. Criar orçamento aprovado sem vínculos -> sem confirmApproved retorna 409 QUOTE_APPROVED_CONFIRMATION_REQUIRED
      const qAprRes = await apiRequest(port, 'POST', '/api/quotes', {
        token: adminToken,
        body: {
          customerName: 'CLIENTE DELETE APROVADO',
          items: [{ type: 'servico', description: 'SERVICO DEL APROVADO', quantity: 1, unitPrice: 120 }],
          clientRequestId: 'del-apr-create-1',
        },
      });
      assert.strictEqual(qAprRes.status, 201);
      const putApr = await apiRequest(port, 'PUT', `/api/quotes/${qAprRes.json.id}`, {
        token: adminToken,
        body: { status: 'aprovado' },
      });
      assert.strictEqual(putApr.status, 200);

      const delAprNoConfirm = await apiRequest(port, 'DELETE', `/api/quotes/${qAprRes.json.id}`, {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delAprNoConfirm.status, 409);
      assert.strictEqual(delAprNoConfirm.json.code, 'QUOTE_APPROVED_CONFIRMATION_REQUIRED');
      assert.ok(dbModule.getDatabase().quotes.some((q) => q.id === qAprRes.json.id));

      // Com confirmApproved: true + senha admin -> 200 (e enviar { id: 'orc-pending-expired-1' } no body não apaga outro registro)
      const delAprConfirmed = await apiRequest(port, 'DELETE', `/api/quotes/${qAprRes.json.id}`, {
        token: adminToken,
        adminPassword: 'Admin@123',
        body: { confirmApproved: true, id: 'orc-pending-expired-1' },
      });
      assert.strictEqual(delAprConfirmed.status, 200);
      assert.strictEqual(dbModule.getDatabase().quotes.some((q) => q.id === qAprRes.json.id), false);
      assert.ok(dbModule.getDatabase().quotes.some((q) => q.id === 'orc-pending-expired-1'));

      // 6B. Bloqueio de exclusão por referências em deletedWorkOrdersHistory, sales, deletedSalesHistory e crmOpportunities
      const createLinkedRefQuote = async (suffix) => {
        const res = await apiRequest(port, 'POST', '/api/quotes', {
          token: adminToken,
          body: {
            customerName: `CLIENTE REF ${suffix}`,
            items: [{ type: 'servico', description: `SERVICO REF ${suffix}`, quantity: 1, unitPrice: 100 }],
            clientRequestId: `del-ref-${suffix}`,
          },
        });
        assert.strictEqual(res.status, 201);
        return res.json.id;
      };

      const qDelWoId = await createLinkedRefQuote('delwo');
      const qSaleId = await createLinkedRefQuote('sale');
      const qDelSaleId = await createLinkedRefQuote('delsale');
      const qCrmId = await createLinkedRefQuote('crm');

      const curDb = dbModule.getDatabase();
      await dbModule.saveDatabase(
        {
          ...curDb,
          deletedWorkOrdersHistory: [
            ...(curDb.deletedWorkOrdersHistory || []),
            { id: 'os-del-ref-1', number: 991, deletedWorkOrder: { id: 'os-del-ref-1', originQuoteId: qDelWoId } },
          ],
          sales: [...(curDb.sales || []), { id: 'sale-ref-1', number: 801, originQuoteId: qSaleId }],
          deletedSalesHistory: [
            ...(curDb.deletedSalesHistory || []),
            { id: 'sale-del-ref-1', number: 802, deletedSale: { id: 'sale-del-ref-1', quoteId: qDelSaleId } },
          ],
          crmOpportunities: [
            ...(curDb.crmOpportunities || []),
            { id: 'opp-ref-1', companyName: 'EMPRESA CRM', quoteId: qCrmId },
          ],
        },
        dbModule.getCurrentDbVersion()
      );

      for (const linkedId of [qDelWoId, qSaleId, qDelSaleId, qCrmId]) {
        const res = await apiRequest(port, 'DELETE', `/api/quotes/${linkedId}`, {
          token: adminToken,
          adminPassword: 'Admin@123',
          body: { confirmApproved: true },
        });
        assert.strictEqual(res.status, 409, `Vínculo ${linkedId} deveria retornar 409`);
        assert.strictEqual(res.json.code, 'QUOTE_HAS_REFERENCES');
        assert.ok(dbModule.getDatabase().quotes.some((q) => q.id === linkedId));
      }
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\nResumo Fase 1B/1C (Orçamentos & Conversão): ${passedCount}/${results.length} cenários aprovados.`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
