const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

// Isolamento estrito antes de importar módulos do servidor
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa12b1-'));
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
process.env.JWT_SECRET = 'isolated_etapa12b1_test_secret_98765';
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

function apiRequest(port, method, reqPath, { token, body, adminPassword, idempotencyKey } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (adminPassword) headers['x-admin-password'] = encodeURIComponent(adminPassword);
    if (idempotencyKey) headers['x-idempotency-key'] = idempotencyKey;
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
  const initialFixture = {
    storeSettings: { storeName: 'Power Tech Teste 1.2B.1' },
    customers: [
      {
        id: 'cust-1',
        name: 'CLIENTE BASE TESTE',
        document: '11122233344',
        phone: '61999990001',
        whatsapp: '61999990001',
        createdAt: nowIso,
      },
    ],
    products: [
      {
        id: 'prod-ssd',
        code: 'SSD500',
        name: 'SSD NVME 500GB',
        category: 'pecas',
        brand: 'KINGSTON',
        costPrice: 180,
        sellingPrice: 350,
        stock: 10,
        minStock: 2,
        unit: 'UN',
        warrantyDays: 180,
        isActive: true,
        createdAt: nowIso,
      },
      {
        id: 'prod-ram',
        code: 'RAM16',
        name: 'MEMORIA DDR4 16GB',
        category: 'pecas',
        brand: 'CRUCIAL',
        costPrice: 140,
        sellingPrice: 280,
        stock: 5,
        minStock: 2,
        unit: 'UN',
        warrantyDays: 90,
        isActive: true,
        createdAt: nowIso,
      },
      {
        id: 'prod-last-unit',
        code: 'TELA15',
        name: 'TELA 15.6 FULL HD',
        category: 'pecas',
        brand: 'BOE',
        costPrice: 300,
        sellingPrice: 550,
        stock: 1,
        minStock: 1,
        unit: 'UN',
        warrantyDays: 90,
        isActive: true,
        createdAt: nowIso,
      },
      {
        id: 'prod-inactive',
        code: 'OLD1',
        name: 'COOLER DESCONTINUADO',
        category: 'pecas',
        brand: 'GENERIC',
        costPrice: 20,
        sellingPrice: 50,
        stock: 4,
        minStock: 1,
        unit: 'UN',
        isActive: false,
        createdAt: nowIso,
      },
      {
        id: 'prod-labor',
        code: 'MO1',
        name: 'INSTALACAO SISTEMA',
        category: 'mao_de_obra',
        brand: '',
        costPrice: 0,
        sellingPrice: 120,
        stock: 0,
        minStock: 0,
        unit: 'SV',
        isActive: true,
        createdAt: nowIso,
      },
    ],
    services: [
      {
        id: 'srv-1',
        name: 'LIMPEZA COMPLETA',
        price: 150,
        costPrice: 10,
        defaultWarrantyDays: 90,
        active: true,
      },
    ],
    workOrders: [
      // OS legada #901 sem stockTrackingVersion e sem stockMovements
      {
        id: 'os-legacy-901',
        number: 901,
        customerId: 'cust-1',
        customerName: 'CLIENTE BASE TESTE',
        customerPhone: '61999990001',
        equipmentType: 'notebook',
        brand: 'DELL',
        model: 'INSPIRON',
        reportedIssue: 'TELA QUEBRADA',
        status: 'aprovada',
        items: [
          {
            id: 'leg-it-1',
            type: 'peca',
            description: 'SSD NVME 500GB',
            quantity: 2,
            unitPrice: 350,
            costPrice: 180,
            total: 700,
            productId: 'prod-ssd',
          },
        ],
        partsTotal: 700,
        servicesTotal: 0,
        discount: 0,
        total: 700,
        entryDate: nowIso,
        paymentStatus: 'pendente',
      },
      // OS legada #902 para testar exclusão sem estorno presumido
      {
        id: 'os-legacy-902',
        number: 902,
        customerId: 'cust-1',
        customerName: 'CLIENTE BASE TESTE',
        status: 'aberta',
        items: [
          {
            id: 'leg-it-2',
            type: 'peca',
            description: 'MEMORIA DDR4 16GB',
            quantity: 3,
            unitPrice: 280,
            total: 840,
            productId: 'prod-ram',
          },
        ],
        partsTotal: 840,
        servicesTotal: 0,
        discount: 0,
        total: 840,
        entryDate: nowIso,
        paymentStatus: 'pendente',
      },
      // Duas OS com mesmo número 999 para testar bloqueio por ambiguidade
      {
        id: 'os-amb-1',
        number: 999,
        customerId: 'cust-1',
        customerName: 'CLIENTE BASE TESTE',
        status: 'aberta',
        items: [],
        entryDate: nowIso,
      },
      {
        id: 'os-amb-2',
        number: 999,
        customerId: 'cust-1',
        customerName: 'CLIENTE BASE TESTE',
        status: 'aberta',
        items: [],
        entryDate: nowIso,
      },
    ],
    sales: [],
    quotes: [
      {
        id: 'quote-ok-1',
        number: 301,
        customerId: 'cust-1',
        customerName: 'CLIENTE BASE TESTE',
        customerPhone: '61999990001',
        equipmentDesc: 'NOTEBOOK LENOVO',
        reportedIssue: 'UPGRADE SSD',
        status: 'aprovado',
        items: [
          {
            id: 'qit-1',
            type: 'peca',
            description: 'MEMORIA DDR4 16GB',
            quantity: 2,
            unitPrice: 280,
            total: 560,
            productId: 'prod-ram',
          },
          {
            id: 'qit-2',
            type: 'servico',
            description: 'LIMPEZA COMPLETA',
            quantity: 1,
            unitPrice: 150,
            total: 150,
            serviceId: 'srv-1',
          },
        ],
        discount: 0,
        total: 710,
        createdAt: nowIso,
      },
      {
        id: 'quote-fail-stock',
        number: 302,
        customerId: 'cust-1',
        customerName: 'CLIENTE BASE TESTE',
        equipmentDesc: 'PC GAMER',
        reportedIssue: 'SEM ESTOQUE',
        status: 'aprovado',
        items: [
          {
            id: 'qit-3',
            type: 'peca',
            description: 'TELA 15.6 FULL HD',
            quantity: 99,
            unitPrice: 550,
            total: 54450,
            productId: 'prod-last-unit',
          },
        ],
        discount: 0,
        total: 54450,
        createdAt: nowIso,
      },
    ],
    users: [
      {
        id: 'usr-admin',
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
        createdAt: nowIso,
      },
      {
        id: 'usr-no-os',
        username: 'sem_os',
        name: 'Sem Permissao OS',
        role: 'technician',
        active: true,
        permissions: {
          dashboard: true,
          workOrders: false,
          workOrdersDelete: false,
          pos: true,
          quotes: true,
          inventory: true,
          customers: true,
        },
        passwordHash: authService.hashPassword('Oper@123'),
        createdAt: nowIso,
      },
      {
        id: 'usr-no-quote',
        username: 'sem_orcamento',
        name: 'Sem Permissao Orcamento',
        role: 'technician',
        active: true,
        permissions: {
          dashboard: true,
          workOrders: true,
          workOrdersDelete: false,
          pos: true,
          quotes: false,
          inventory: true,
          customers: true,
        },
        passwordHash: authService.hashPassword('Oper@123'),
        createdAt: nowIso,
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
    id: 'usr-admin',
    username: 'admin',
    name: 'Admin Teste',
    role: 'admin',
    permissions: initialFixture.users[0].permissions,
  });
  const noOsToken = authService.createToken({
    id: 'usr-no-os',
    username: 'sem_os',
    name: 'Sem Permissao OS',
    role: 'technician',
    permissions: initialFixture.users[1].permissions,
  });
  const noQuoteToken = authService.createToken({
    id: 'usr-no-quote',
    username: 'sem_orcamento',
    name: 'Sem Permissao Orcamento',
    role: 'technician',
    permissions: initialFixture.users[2].permissions,
  });

  let createdOsId = '';
  let osToDeleteId = '';
  let convertedOsId = '';

  try {
    await runCase('1. POST /api/work-orders baixa peças físicas, vincula cliente e não movimenta avulso/serviço/mão de obra', async () => {
      const res = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          customerId: 'cust-1',
          customerName: 'CLIENTE BASE TESTE',
          equipmentType: 'notebook',
          brand: 'ACER',
          model: 'ASPIRE 5',
          reportedIssue: 'TROCA SSD',
          status: 'aprovada',
          clientRequestId: 'os-create-req-001',
          items: [
            {
              id: 'i-ssd',
              type: 'peca',
              productId: 'prod-ssd',
              description: 'SSD NVME 500GB',
              quantity: 2,
              unitPrice: 350,
              total: 700,
            },
            {
              id: 'i-avulso',
              type: 'peca',
              isCustom: true,
              description: 'PARAFUSO AVULSO',
              quantity: 5,
              unitPrice: 2,
              total: 10,
            },
            {
              id: 'i-mo',
              type: 'peca',
              productId: 'prod-labor',
              description: 'INSTALACAO SISTEMA',
              quantity: 1,
              unitPrice: 120,
              total: 120,
            },
            {
              id: 'i-srv',
              type: 'servico',
              serviceId: 'srv-1',
              description: 'LIMPEZA COMPLETA',
              quantity: 1,
              unitPrice: 150,
              total: 150,
            },
          ],
          partsTotal: 710,
          servicesTotal: 270,
          total: 980,
        },
      });
      assert.strictEqual(res.status, 201);
      assert.ok(res.json.id);
      assert.strictEqual(res.json.stockTrackingVersion, 1);
      createdOsId = res.json.id;

      const prods = await apiRequest(port, 'GET', '/api/products', { token: adminToken });
      assert.strictEqual(prods.json.find((p) => p.id === 'prod-ssd').stock, 8);
      assert.strictEqual(prods.json.find((p) => p.id === 'prod-labor').stock, 0);

      const movs = await apiRequest(port, 'GET', `/api/stock-movements?productId=prod-ssd`, { token: adminToken });
      assert.strictEqual(movs.json.length, 1);
      assert.strictEqual(movs.json[0].type, 'saida_os');
      assert.strictEqual(movs.json[0].quantity, 2);
      assert.strictEqual(movs.json[0].previousStock, 10);
      assert.strictEqual(movs.json[0].newStock, 8);
      assert.strictEqual(movs.json[0].referenceId, createdOsId);
    });

    await runCase('2. POST /api/work-orders com saldo insuficiente bloqueia atomicamente sem criar OS, movimento ou cliente órfão', async () => {
      const dbBefore = dbModule.getDatabase();
      const customersBefore = dbBefore.customers.length;
      const workOrdersBefore = dbBefore.workOrders.length;
      const ssdStockBefore = dbBefore.products.find((p) => p.id === 'prod-ssd').stock;

      const failRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'os-fail-stock-001',
          customerName: 'NOVO CLIENTE QUE NAO DEVE SER SALVO',
          customerPhone: '61988887777',
          customerCpf: '52998224725',
          reportedIssue: 'FALHA ESTOQUE',
          items: [
            // 1º item válido, 2º inválido -> atomicidade tem que reverter tudo!
            { id: 'ok-part', type: 'peca', productId: 'prod-ssd', description: 'SSD', quantity: 1, unitPrice: 350, total: 350 },
            { id: 'bad-part', type: 'peca', productId: 'prod-ram', description: 'RAM', quantity: 50, unitPrice: 280, total: 14000 },
          ],
          partsTotal: 14350,
          total: 14350,
        },
      });

      assert.strictEqual(failRes.status, 409);
      assert.strictEqual(failRes.json.code, 'INSUFFICIENT_STOCK');

      const dbAfter = dbModule.getDatabase();
      assert.strictEqual(dbAfter.customers.length, customersBefore, 'Não deve criar cliente órfão em erro de estoque');
      assert.strictEqual(dbAfter.workOrders.length, workOrdersBefore, 'Não deve criar OS em erro de estoque');
      assert.strictEqual(dbAfter.products.find((p) => p.id === 'prod-ssd').stock, ssdStockBefore, 'Rollback deve preservar saldo do 1º item');
    });

    await runCase('3. POST /api/work-orders bloqueia produto inativo (409 INACTIVE_PRODUCT)', async () => {
      const failInactive = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'os-fail-inactive-001',
          customerId: 'cust-1',
          customerName: 'CLIENTE BASE TESTE',
          items: [
            { id: 'inact-1', type: 'peca', productId: 'prod-inactive', description: 'COOLER', quantity: 1, unitPrice: 50, total: 50 },
          ],
          partsTotal: 50,
          total: 50,
        },
      });
      assert.strictEqual(failInactive.status, 409);
      assert.strictEqual(failInactive.json.code, 'INACTIVE_PRODUCT');
    });

    await runCase('4. POST /api/work-orders/:id/items adiciona peças, baixa delta e bloqueia saldo insuficiente ou OS cancelada', async () => {
      const addRes = await apiRequest(port, 'POST', `/api/work-orders/${createdOsId}/items`, {
        token: adminToken,
        body: {
          clientRequestId: 'os-add-req-001',
          items: [
            { type: 'peca', productId: 'prod-ram', description: 'MEMORIA DDR4 16GB', quantity: 1, unitPrice: 280, total: 280 },
          ],
        },
      });
      assert.strictEqual(addRes.status, 200);
      assert.strictEqual(addRes.json.items.length, 5);

      const ramProd = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ram');
      assert.strictEqual(ramProd.stock, 4);

      const addFail = await apiRequest(port, 'POST', `/api/work-orders/${createdOsId}/items`, {
        token: adminToken,
        body: {
          items: [
            { type: 'peca', productId: 'prod-ram', description: 'MEMORIA DDR4 16GB', quantity: 99, unitPrice: 280, total: 27720 },
          ],
        },
      });
      assert.strictEqual(addFail.status, 409);
      assert.strictEqual(addFail.json.code, 'INSUFFICIENT_STOCK');
    });

    await runCase('5. PUT /api/work-orders/:id ajusta deltas (aumento/redução/remoção) e mantém peças em sem_reparo e descarte', async () => {
      // Aumenta SSD de 2 -> 3 (+1 saida_os: 8 -> 7) e reduz RAM de 1 -> 0 (estorno_os: 4 -> 5)
      const currentRes = await apiRequest(port, 'GET', `/api/work-orders/${createdOsId}`, { token: adminToken });
      assert.strictEqual(currentRes.status, 200);
      const nextItems = currentRes.json.items
        .filter((it) => it.productId !== 'prod-ram')
        .map((it) => (it.productId === 'prod-ssd' ? { ...it, quantity: 3, total: 1050 } : it));

      const editRes = await apiRequest(port, 'PUT', `/api/work-orders/${createdOsId}`, {
        token: adminToken,
        body: {
          clientRequestId: 'os-put-delta-001',
          items: nextItems,
          partsTotal: 1060,
          total: 1330,
        },
      });
      assert.strictEqual(editRes.status, 200);

      let prods = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json;
      assert.strictEqual(prods.find((p) => p.id === 'prod-ssd').stock, 7);
      assert.strictEqual(prods.find((p) => p.id === 'prod-ram').stock, 5);

      // Edição cadastral sem mudar itens não gera movimentação
      const movCountBefore = (await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length;
      const metaOnlyRes = await apiRequest(port, 'PUT', `/api/work-orders/${createdOsId}`, {
        token: adminToken,
        body: { technicalReport: 'TESTE DE LAUDO SEM MUDAR PECAS' },
      });
      assert.strictEqual(metaOnlyRes.status, 200);
      const movCountAfterMeta = (await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length;
      assert.strictEqual(movCountAfterMeta, movCountBefore);

      // Transição para sem_reparo e descarte MANTÉM peças baixadas (zero estorno)
      const semReparoRes = await apiRequest(port, 'PUT', `/api/work-orders/${createdOsId}`, {
        token: adminToken,
        body: { status: 'sem_reparo' },
      });
      assert.strictEqual(semReparoRes.status, 200);
      const descarteRes = await apiRequest(port, 'PUT', `/api/work-orders/${createdOsId}`, {
        token: adminToken,
        body: { status: 'descarte' },
      });
      assert.strictEqual(descarteRes.status, 200);

      prods = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json;
      assert.strictEqual(prods.find((p) => p.id === 'prod-ssd').stock, 7);
      const movCountAfterDiscard = (await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length;
      assert.strictEqual(movCountAfterDiscard, movCountBefore);
    });

    await runCase('6. Cancelamento estorna somente quantidades comprovadas e nunca duplica em cancelamentos repetidos', async () => {
      const cancelRes = await apiRequest(port, 'PUT', `/api/work-orders/${createdOsId}`, {
        token: adminToken,
        body: { status: 'cancelada' },
      });
      assert.strictEqual(cancelRes.status, 200);
      assert.strictEqual(cancelRes.json.status, 'cancelada');

      // SSD havia baixado líquido 3 (7 -> 10)
      let ssdStock = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ssd').stock;
      assert.strictEqual(ssdStock, 10);

      const movsBeforeSecondCancel = (await apiRequest(port, 'GET', `/api/stock-movements?productId=prod-ssd`, { token: adminToken })).json.length;
      const cancelAgainRes = await apiRequest(port, 'PUT', `/api/work-orders/${createdOsId}`, {
        token: adminToken,
        body: { status: 'cancelada', technicalReport: 'RETRY CANCELAMENTO' },
      });
      assert.strictEqual(cancelAgainRes.status, 200);

      ssdStock = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ssd').stock;
      assert.strictEqual(ssdStock, 10);
      const movsAfterSecondCancel = (await apiRequest(port, 'GET', `/api/stock-movements?productId=prod-ssd`, { token: adminToken })).json.length;
      assert.strictEqual(movsAfterSecondCancel, movsBeforeSecondCancel);

      // OS cancelada não aceita inclusão de itens
      const addToCanceled = await apiRequest(port, 'POST', `/api/work-orders/${createdOsId}/items`, {
        token: adminToken,
        body: { items: [{ type: 'peca', productId: 'prod-ssd', description: 'SSD', quantity: 1, unitPrice: 350, total: 350 }] },
      });
      assert.strictEqual(addToCanceled.status, 409);
      assert.strictEqual(addToCanceled.json.code, 'WORK_ORDER_CANCELED');
    });

    await runCase('7. DELETE /api/work-orders/:id preserva prioridade ID vs número, ambiguidade 409, estorno comprovado e histórico append-only', async () => {
      // Cria OS rastreada com 2 SSDs (10 -> 8) para testar exclusão com estorno
      const createDelOs = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'os-create-for-del-001',
          customerId: 'cust-1',
          customerName: 'CLIENTE BASE TESTE',
          items: [{ id: 'del-it', type: 'peca', productId: 'prod-ssd', description: 'SSD', quantity: 2, unitPrice: 350, total: 700 }],
          partsTotal: 700,
          total: 700,
        },
      });
      assert.strictEqual(createDelOs.status, 201);
      osToDeleteId = createDelOs.json.id;
      assert.strictEqual((await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ssd').stock, 8);

      // Ambiguidade por número duplicado 999 -> 409 AMBIGUOUS_IDENTIFIER
      const ambRes = await apiRequest(port, 'DELETE', '/api/work-orders/999', {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(ambRes.status, 409);
      assert.strictEqual(ambRes.json.code, 'AMBIGUOUS_IDENTIFIER');

      // Senha incorreta -> 403
      const wrongPass = await apiRequest(port, 'DELETE', `/api/work-orders/${osToDeleteId}`, {
        token: adminToken,
        adminPassword: 'SenhaErrada!',
      });
      assert.strictEqual(wrongPass.status, 403);

      // Exclusão válida -> 200, contrato deletedWorkOrder mantido, saldo volta para 10 e histórico preserva entrada/estorno
      const delOk = await apiRequest(port, 'DELETE', `/api/work-orders/${osToDeleteId}`, {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delOk.status, 200);
      assert.strictEqual(delOk.json.success, true);
      assert.strictEqual(delOk.json.deletedWorkOrder.id, osToDeleteId);
      assert.strictEqual(delOk.json.stockAudit.movementsCount, 1);

      const ssdAfterDel = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ssd').stock;
      assert.strictEqual(ssdAfterDel, 10);

      const movsForDeletedOs = (await apiRequest(port, 'GET', '/api/stock-movements?productId=prod-ssd', { token: adminToken })).json.filter(
        (m) => m.referenceId === osToDeleteId
      );
      assert.strictEqual(movsForDeletedOs.length, 2);
      assert.ok(movsForDeletedOs.some((m) => m.type === 'saida_os' && m.quantity === 2));
      assert.ok(movsForDeletedOs.some((m) => m.type === 'estorno_os' && m.quantity === 2));
    });

    await runCase('8. OS legadas sem stockMovements: nunca estornam legado; só estornam acréscimo comprovado posterior', async () => {
      // OS 901 começa legada com 2 SSDs (sem movimentos). Reduzir de 2 -> 1 via PUT NÃO estorna SSD!
      const putReduceLegacy = await apiRequest(port, 'PUT', '/api/work-orders/os-legacy-901', {
        token: adminToken,
        body: {
          items: [{ id: 'leg-it-1', type: 'peca', productId: 'prod-ssd', description: 'SSD NVME 500GB', quantity: 1, unitPrice: 350, total: 350 }],
          partsTotal: 350,
          total: 350,
        },
      });
      assert.strictEqual(putReduceLegacy.status, 200);
      assert.strictEqual(putReduceLegacy.json.stockTrackingVersion, 1);
      assert.strictEqual(putReduceLegacy.json.legacyUntrackedQuantities['prod-ssd'], 1);
      assert.strictEqual((await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ssd').stock, 10);

      // Adiciona +2 SSDs nessa OS antiga (baixa 2: 10 -> 8)
      const addLegacyRes = await apiRequest(port, 'POST', '/api/work-orders/os-legacy-901/items', {
        token: adminToken,
        body: {
          items: [{ type: 'peca', productId: 'prod-ssd', description: 'SSD NVME 500GB', quantity: 2, unitPrice: 350, total: 700 }],
        },
      });
      assert.strictEqual(addLegacyRes.status, 200);
      assert.strictEqual((await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ssd').stock, 8);

      // Cancelar OS 901 agora estorna APENAS os 2 adicionados pós-marco (8 -> 10), NÃO os 1 legados (não vai para 11)!
      const cancelLegacyRes = await apiRequest(port, 'PUT', '/api/work-orders/os-legacy-901', {
        token: adminToken,
        body: { status: 'cancelada' },
      });
      assert.strictEqual(cancelLegacyRes.status, 200);
      assert.strictEqual((await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ssd').stock, 10);

      // Excluir OS 902 legada (3 RAMs não rastreadas) NÃO altera saldo da RAM (permanece 5)
      const ramBeforeDelLeg = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ram').stock;
      const delLegacyRes = await apiRequest(port, 'DELETE', '/api/work-orders/os-legacy-902', {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delLegacyRes.status, 200);
      assert.strictEqual(delLegacyRes.json.stockAudit.isLegacyUntracked, true);
      assert.strictEqual(delLegacyRes.json.stockAudit.legacyUntrackedSkipped, 3);
      assert.strictEqual(delLegacyRes.json.stockAudit.movementsCount, 0);
      assert.strictEqual((await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ram').stock, ramBeforeDelLeg);
    });

    await runCase('9. Conversão de orçamento baixa estoque atomicamente, impede duplicidade (409) e protege orçamento em falta de estoque', async () => {
      // Orçamento 302 com falta de estoque -> 409 e status permanece pendente
      const convFail = await apiRequest(port, 'POST', '/api/quotes/quote-fail-stock/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-fail-001' },
      });
      assert.strictEqual(convFail.status, 409);
      assert.strictEqual(convFail.json.code, 'INSUFFICIENT_STOCK');
      const quotesAfterFail = (await apiRequest(port, 'GET', '/api/quotes', { token: adminToken })).json;
      assert.strictEqual(quotesAfterFail.find((q) => q.id === 'quote-fail-stock').status, 'aprovado');

      // Orçamento 301 com 2 RAMs -> 201, RAM 5 -> 3
      const convOk = await apiRequest(port, 'POST', '/api/quotes/quote-ok-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-ok-001' },
      });
      assert.strictEqual(convOk.status, 201);
      assert.ok(convOk.json.workOrder?.id);
      assert.strictEqual(convOk.json.workOrder.originQuoteId, 'quote-ok-1');
      assert.strictEqual(convOk.json.quote.status, 'convertido_os');
      convertedOsId = convOk.json.workOrder.id;

      const ramAfterConv = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ram').stock;
      assert.strictEqual(ramAfterConv, 3);

      // Tentativa duplicada sem mesma chave idempotente -> 409 QUOTE_ALREADY_CONVERTED
      const convDup = await apiRequest(port, 'POST', '/api/quotes/quote-ok-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-other-key-002' },
      });
      assert.strictEqual(convDup.status, 409);
      assert.strictEqual(convDup.json.code, 'QUOTE_ALREADY_CONVERTED');
    });

    await runCase('10. Idempotência sobrevive após expiração/poda de stockOperations e detecta conflito de chave (409)', async () => {
      // Conflito com chave já ativa em stockOperations -> 409 IDEMPOTENCY_KEY_CONFLICT
      const conflictRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          customerId: 'cust-1',
          customerName: 'OUTRO PAYLOAD',
          items: [{ id: 'x', type: 'peca', productId: 'prod-ssd', description: 'SSD', quantity: 1, unitPrice: 350, total: 350 }],
          clientRequestId: 'os-create-req-001',
        },
      });
      assert.strictEqual(conflictRes.status, 409);
      assert.strictEqual(conflictRes.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Simula expiração/poda da fila temporária stockOperations mantendo apenas metadados permanentes e stockMovements
      const rawDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawDb.stockOperations = [];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      // Retry de criação de OS pós-poda
      const replayCreate = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          customerId: 'cust-1',
          customerName: 'CLIENTE BASE TESTE',
          equipmentType: 'notebook',
          brand: 'ACER',
          model: 'ASPIRE 5',
          reportedIssue: 'TROCA SSD',
          status: 'aprovada',
          clientRequestId: 'os-create-req-001',
          items: [
            { id: 'i-ssd', type: 'peca', productId: 'prod-ssd', description: 'SSD NVME 500GB', quantity: 2, unitPrice: 350, total: 700 },
            { id: 'i-avulso', type: 'peca', isCustom: true, description: 'PARAFUSO AVULSO', quantity: 5, unitPrice: 2, total: 10 },
            { id: 'i-mo', type: 'peca', productId: 'prod-labor', description: 'INSTALACAO SISTEMA', quantity: 1, unitPrice: 120, total: 120 },
            { id: 'i-srv', type: 'servico', serviceId: 'srv-1', description: 'LIMPEZA COMPLETA', quantity: 1, unitPrice: 150, total: 150 },
          ],
          partsTotal: 710,
          servicesTotal: 270,
          total: 980,
        },
      });
      assert.strictEqual(replayCreate.status, 200);
      assert.strictEqual(replayCreate.json.id, createdOsId);

      // Retry de conversão de orçamento pós-poda
      const replayQuote = await apiRequest(port, 'POST', '/api/quotes/quote-ok-1/convert-to-os', {
        token: adminToken,
        body: { clientRequestId: 'qconv-ok-001' },
      });
      assert.strictEqual(replayQuote.status, 200);
      assert.strictEqual(replayQuote.json.idempotentReplay, true);
      assert.strictEqual(replayQuote.json.workOrder.id, convertedOsId);

      // Retry de inclusão de itens pós-poda não duplica item nem movimenta estoque novamente
      const ramBeforeReplay = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ram').stock;
      const osItemsCountBefore = (await apiRequest(port, 'GET', `/api/work-orders/${createdOsId}`, { token: adminToken })).json.items.length;
      const replayAddItems = await apiRequest(port, 'POST', `/api/work-orders/${createdOsId}/items`, {
        token: adminToken,
        body: {
          clientRequestId: 'os-add-req-001',
          items: [
            { type: 'peca', productId: 'prod-ram', description: 'MEMORIA DDR4 16GB', quantity: 1, unitPrice: 280, total: 280 },
          ],
        },
      });
      assert.strictEqual(replayAddItems.status, 200);
      assert.strictEqual(replayAddItems.json.items.length, osItemsCountBefore);
      assert.strictEqual((await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ram').stock, ramBeforeReplay);
    });

    await runCase('11. Falha de persistência e conflito OCC preservam RAM e disco sem mutação parcial', async () => {
      const diskBefore = fs.readFileSync(dbModule.DB_FILE, 'utf-8');
      const currentVersion = dbModule.getCurrentDbVersion();
      const staleSnapshot = JSON.parse(diskBefore);

      // Falha simulada por versão obsoleta dentro de transação -> OCC_CONFLICT sem mutar RAM/disco
      await assert.rejects(
        () =>
          dbModule.runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVer, saveDatabase: txSaveDb }) => {
            const txRes = stockService.createWorkOrderTransactional(
              txGetDb(),
              {
                clientRequestId: 'os-occ-temp-001',
                customerName: 'CLIENTE OCC',
                items: [{ type: 'peca', productId: 'prod-ssd', description: 'SSD', quantity: 2, unitPrice: 350, total: 700 }],
              },
              {
                findOrCreateCustomer: () => ({ id: 'cust-occ-temp' }),
                user: { id: 'usr-admin', name: 'Admin' },
              }
            );
            await txSaveDb(txRes.nextDb, txGetVer() + 99);
          }),
        (err) => err && err.code === 'OCC_CONFLICT'
      );
      assert.strictEqual(fs.readFileSync(dbModule.DB_FILE, 'utf-8'), diskBefore);

      // Também valida detecção de OCC via saveDatabase após gravação real avançar a versão
      const winRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: { clientRequestId: 'os-occ-win-001', customerId: 'cust-1', customerName: 'CLIENTE BASE TESTE', items: [] },
      });
      assert.strictEqual(winRes.status, 201);

      const staleValidAttempt = stockService.createWorkOrderTransactional(
        staleSnapshot,
        { clientRequestId: 'os-occ-stale-001', customerId: 'cust-1', items: [] },
        { user: { id: 'usr-admin', name: 'Admin' } }
      );
      await assert.rejects(
        () => dbModule.saveDatabase(staleValidAttempt.nextDb, currentVersion),
        (err) => err && err.code === 'OCC_CONFLICT'
      );
    });

    await runCase('12. Concorrência real disputando a última unidade (stock=1): apenas uma OS aprova (201) e outra recebe 409', async () => {
      const [c1, c2] = await Promise.all([
        apiRequest(port, 'POST', '/api/work-orders', {
          token: adminToken,
          body: {
            customerId: 'cust-1',
            customerName: 'CORRIDA 1',
            clientRequestId: 'race-last-unit-1',
            items: [{ type: 'peca', productId: 'prod-last-unit', description: 'TELA 15.6 FULL HD', quantity: 1, unitPrice: 550, total: 550 }],
            partsTotal: 550,
            total: 550,
          },
        }),
        apiRequest(port, 'POST', '/api/work-orders', {
          token: adminToken,
          body: {
            customerId: 'cust-1',
            customerName: 'CORRIDA 2',
            clientRequestId: 'race-last-unit-2',
            items: [{ type: 'peca', productId: 'prod-last-unit', description: 'TELA 15.6 FULL HD', quantity: 1, unitPrice: 550, total: 550 }],
            partsTotal: 550,
            total: 550,
          },
        }),
      ]);

      const statuses = [c1.status, c2.status].sort((a, b) => a - b);
      assert.deepStrictEqual(statuses, [201, 409]);
      const winner = c1.status === 201 ? c1 : c2;
      const loser = c1.status === 409 ? c1 : c2;
      assert.strictEqual(loser.json.code, 'INSUFFICIENT_STOCK');
      assert.ok(winner.json.id);

      const finalLastUnitStock = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find(
        (p) => p.id === 'prod-last-unit'
      ).stock;
      assert.strictEqual(finalLastUnitStock, 0);
    });

    await runCase('13. Permissões de backend bloqueiam acesso indevido (403) nas 5 rotas', async () => {
      const p1 = await apiRequest(port, 'POST', '/api/work-orders', {
        token: noOsToken,
        body: { customerId: 'cust-1', items: [] },
      });
      assert.strictEqual(p1.status, 403);
      assert.strictEqual(p1.json.code, 'FORBIDDEN_WORK_ORDERS_PERMISSION');

      const p2 = await apiRequest(port, 'PUT', `/api/work-orders/${createdOsId}`, {
        token: noOsToken,
        body: { technicalReport: 'NAO PERMITIDO' },
      });
      assert.strictEqual(p2.status, 403);

      const p3 = await apiRequest(port, 'POST', `/api/work-orders/${createdOsId}/items`, {
        token: noOsToken,
        body: { items: [{ type: 'servico', description: 'X', quantity: 1, unitPrice: 10, total: 10 }] },
      });
      assert.strictEqual(p3.status, 403);

      const p4 = await apiRequest(port, 'DELETE', `/api/work-orders/${createdOsId}`, {
        token: noOsToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(p4.status, 403);

      const p5a = await apiRequest(port, 'POST', '/api/quotes/quote-fail-stock/convert-to-os', {
        token: noQuoteToken,
        body: {},
      });
      assert.strictEqual(p5a.status, 403);
      assert.strictEqual(p5a.json.code, 'FORBIDDEN_QUOTES_PERMISSION');

      const p5b = await apiRequest(port, 'POST', '/api/quotes/quote-fail-stock/convert-to-os', {
        token: noOsToken,
        body: {},
      });
      assert.strictEqual(p5b.status, 403);
      assert.strictEqual(p5b.json.code, 'FORBIDDEN_WORK_ORDERS_PERMISSION');
    });

    await runCase('14. Idempotência durável em PUT /api/work-orders/:id após poda de stockOperations sem sobrescrever edição mais recente', async () => {
      const ssdBefore = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ssd').stock;
      const movsBeforeAll = (await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length;

      // Cria OS específica + insere uma OS legada limpa no fixture isolado
      const createDurRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          customerId: 'cust-1',
          customerName: 'CLIENTE BASE TESTE',
          clientRequestId: 'dur-os-create-1',
          items: [{ id: 'd-1', type: 'peca', productId: 'prod-ssd', description: 'SSD NVME 500GB', quantity: 1, unitPrice: 350, total: 350 }],
          partsTotal: 350,
          total: 350,
        },
      });
      assert.strictEqual(createDurRes.status, 201);
      const durOsId = createDurRes.json.id;
      const movsAfterCreate = (await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length;
      assert.strictEqual(movsAfterCreate, movsBeforeAll + 1);

      // Edição cadastral #1 (zero movimentação de estoque)
      const edit1Payload = {
        clientRequestId: 'dur-edit-key-1',
        technicalReport: 'LAUDO PRIMEIRA EDICAO',
        additionalInfo: 'INFO INICIAL',
      };
      const edit1Res = await apiRequest(port, 'PUT', `/api/work-orders/${durOsId}`, {
        token: adminToken,
        body: edit1Payload,
      });
      assert.strictEqual(edit1Res.status, 200);
      assert.strictEqual(edit1Res.json.technicalReport, 'LAUDO PRIMEIRA EDICAO');

      // Edição cadastral #2 mais recente sobrescrevendo o laudo
      const edit2Res = await apiRequest(port, 'PUT', `/api/work-orders/${durOsId}`, {
        token: adminToken,
        body: {
          clientRequestId: 'dur-edit-key-2',
          technicalReport: 'LAUDO SEGUNDA EDICAO MAIS RECENTE',
        },
      });
      assert.strictEqual(edit2Res.status, 200);
      assert.strictEqual(edit2Res.json.technicalReport, 'LAUDO SEGUNDA EDICAO MAIS RECENTE');

      // Adiciona OS legada no disco e realiza edição cadastral legada com idempotência antes da poda
      const rawBeforeLegacy = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawBeforeLegacy.workOrders.push({
        id: 'os-legacy-durable',
        number: 955,
        customerId: 'cust-1',
        customerName: 'CLIENTE BASE TESTE',
        status: 'aberta',
        items: [{ id: 'leg-d', type: 'peca', productId: 'prod-ram', description: 'MEMORIA DDR4 16GB', quantity: 2, unitPrice: 280, total: 560 }],
        partsTotal: 560,
        total: 560,
        entryDate: nowIso,
      });
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawBeforeLegacy, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      const legEditRes = await apiRequest(port, 'PUT', '/api/work-orders/os-legacy-durable', {
        token: adminToken,
        body: {
          clientRequestId: 'dur-legacy-edit-1',
          technicalReport: 'LAUDO LEGADO COM IDEMPOTENCIA',
        },
      });
      assert.strictEqual(legEditRes.status, 200);
      assert.strictEqual(legEditRes.json.technicalReport, 'LAUDO LEGADO COM IDEMPOTENCIA');

      // Limpa completamente stockOperations (simulando expiração/poda >30d/>500 ops)
      const rawPruned = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawPruned.stockOperations = [];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawPruned, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      // Replay tardio da Edição #1 após poda: reconhece replay (200) e NÃO sobrescreve Edição #2!
      const replayEdit1 = await apiRequest(port, 'PUT', `/api/work-orders/${durOsId}`, {
        token: adminToken,
        body: edit1Payload,
      });
      assert.strictEqual(replayEdit1.status, 200);
      assert.strictEqual(replayEdit1.json.technicalReport, 'LAUDO SEGUNDA EDICAO MAIS RECENTE');
      assert.strictEqual(replayEdit1.json.additionalInfo, 'INFO INICIAL');

      // Reuso da chave 'dur-edit-key-1' com payload divergente -> 409 IDEMPOTENCY_KEY_CONFLICT
      const conflictEdit1 = await apiRequest(port, 'PUT', `/api/work-orders/${durOsId}`, {
        token: adminToken,
        body: {
          clientRequestId: 'dur-edit-key-1',
          technicalReport: 'LAUDO DIVERGENTE',
        },
      });
      assert.strictEqual(conflictEdit1.status, 409);
      assert.strictEqual(conflictEdit1.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Reuso da chave 'dur-edit-key-1' em OUTRA OS -> 409 IDEMPOTENCY_KEY_CONFLICT
      const crossOsConflict = await apiRequest(port, 'PUT', '/api/work-orders/os-legacy-durable', {
        token: adminToken,
        body: edit1Payload,
      });
      assert.strictEqual(crossOsConflict.status, 409);
      assert.strictEqual(crossOsConflict.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Replay e conflito também funcionam na OS legada após poda de stockOperations
      const legReplay = await apiRequest(port, 'PUT', '/api/work-orders/os-legacy-durable', {
        token: adminToken,
        body: {
          clientRequestId: 'dur-legacy-edit-1',
          technicalReport: 'LAUDO LEGADO COM IDEMPOTENCIA',
        },
      });
      assert.strictEqual(legReplay.status, 200);
      assert.strictEqual(legReplay.json.technicalReport, 'LAUDO LEGADO COM IDEMPOTENCIA');

      const legConflict = await apiRequest(port, 'PUT', '/api/work-orders/os-legacy-durable', {
        token: adminToken,
        body: {
          clientRequestId: 'dur-legacy-edit-1',
          technicalReport: 'OUTRO LAUDO LEGADO',
        },
      });
      assert.strictEqual(legConflict.status, 409);
      assert.strictEqual(legConflict.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Garante preservação integral do estoque e das movimentações
      const ssdAfter = (await apiRequest(port, 'GET', '/api/products', { token: adminToken })).json.find((p) => p.id === 'prod-ssd').stock;
      const movsAfterAll = (await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length;
      assert.strictEqual(ssdAfter, ssdBefore - 1);
      assert.strictEqual(movsAfterAll, movsAfterCreate);
    });

    await runCase('15. Idempotência durável em POST /api/work-orders/:id/items somente serviço após poda de stockOperations', async () => {
      const targetOsRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'os-dur-srv-create-001',
          customerId: 'cust-1',
          customerName: 'CLIENTE BASE TESTE',
          items: [],
        },
      });
      assert.strictEqual(targetOsRes.status, 201);
      const osId = targetOsRes.json.id;
      const movCountBefore = (await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length;

      const addServiceBody = {
        clientRequestId: 'dur-srv-add-only-1',
        items: [{ type: 'servico', serviceId: 'srv-1', description: 'LIMPEZA COMPLETA', quantity: 1, unitPrice: 150, total: 150 }],
      };
      const add1 = await apiRequest(port, 'POST', `/api/work-orders/${osId}/items`, {
        token: adminToken,
        body: addServiceBody,
      });
      assert.strictEqual(add1.status, 200);
      assert.strictEqual(add1.json.items.length, 1);

      // Poda stockOperations completamente
      const rawDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawDb.stockOperations = [];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      const replayAdd = await apiRequest(port, 'POST', `/api/work-orders/${osId}/items`, {
        token: adminToken,
        body: addServiceBody,
      });
      assert.strictEqual(replayAdd.status, 200);
      assert.strictEqual(replayAdd.json.items.length, 1);

      const conflictAdd = await apiRequest(port, 'POST', `/api/work-orders/${osId}/items`, {
        token: adminToken,
        body: {
          clientRequestId: 'dur-srv-add-only-1',
          items: [{ type: 'servico', description: 'OUTRO SERVICO', quantity: 1, unitPrice: 90, total: 90 }],
        },
      });
      assert.strictEqual(conflictAdd.status, 409);
      assert.strictEqual(conflictAdd.json.code, 'IDEMPOTENCY_KEY_CONFLICT');
      assert.strictEqual((await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length, movCountBefore);
    });

    await runCase('16. Conflito OCC invalida cache da instância perdedora sem reter dados obsoletos nem regredir versão local', async () => {
      const movCountBefore = (await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length;
      const versionBefore = dbModule.getCurrentDbVersion();
      assert.ok(versionBefore > 1, 'Versão local deve refletir gravações anteriores (>1)');

      // Cria OS inicial na "instância perdedora"
      const osRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'os-occ-cache-inval-001',
          customerId: 'cust-1',
          customerName: 'CLIENTE BASE TESTE',
          technicalReport: 'ESTADO INICIAL',
          items: [],
        },
      });
      assert.strictEqual(osRes.status, 201);
      const targetId = osRes.json.id;
      const staleVersion = dbModule.getCurrentDbVersion();
      const staleDb = JSON.parse(JSON.stringify(dbModule.getDatabase()));

      // Outra gravação vencedora avança a versão (staleVersion -> staleVersion + 1)
      const winnerRes = await apiRequest(port, 'PUT', `/api/work-orders/${targetId}`, {
        token: adminToken,
        body: { technicalReport: 'EDICAO VENCEDORA' },
      });
      assert.strictEqual(winnerRes.status, 200);
      const advancedVersion = dbModule.getCurrentDbVersion();
      assert.strictEqual(advancedVersion, staleVersion + 1);

      // Tentativa atrasada usando versão obsoleta -> OCC_CONFLICT sem mutar RAM/disco + invalidação de cache
      const losingAttempt = stockService.updateWorkOrderTransactional(staleDb, targetId, {
        technicalReport: 'EDICAO PERDEDORA OBSOLETA',
      });
      let occCode = '';
      try {
        await dbModule.saveDatabase(losingAttempt.nextDb, staleVersion);
      } catch (err) {
        occCode = err && err.code;
        dbModule.invalidateDatabaseCache();
      }
      assert.strictEqual(occCode, 'OCC_CONFLICT');

      // Após invalidateDatabaseCache(), a próxima consulta NÃO lê cache obsoleto nem regride versão local!
      await dbModule.ensureDatabaseLoaded();
      assert.ok(dbModule.getCurrentDbVersion() >= advancedVersion, 'Versão local nunca deve regredir após invalidateDatabaseCache()');

      const freshGet = await apiRequest(port, 'GET', `/api/work-orders/${targetId}`, { token: adminToken });
      assert.strictEqual(freshGet.status, 200);
      assert.strictEqual(freshGet.json.technicalReport, 'EDICAO VENCEDORA');

      // Garante que uma gravação antiga com version=1 continua sendo rejeitada após invalidateDatabaseCache()
      await assert.rejects(
        () => dbModule.saveDatabase(losingAttempt.nextDb, 1),
        (err) => err && err.code === 'OCC_CONFLICT'
      );

      assert.strictEqual((await apiRequest(port, 'GET', '/api/stock-movements', { token: adminToken })).json.length, movCountBefore);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\nResumo Etapa 1.2B.1: ${passedCount}/${results.length} cenários aprovados.`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
