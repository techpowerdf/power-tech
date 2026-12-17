const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-p14-sec-'));

for (const key of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
  'PGHOST',
  'PGUSER',
  'PGDATABASE',
  'PGPASSWORD',
]) {
  delete process.env[key];
}

process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_p14_financial_api_secret_55443322';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

const PROTECTED_KEYS = new Set([
  'costPrice',
  'unitCost',
  'commissionRate',
  'totalCost',
  'partsCost',
  'servicesCost',
  'profit',
  'margin',
]);

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function apiRequest(port, method, reqPath, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = raw;
          try {
            parsed = JSON.parse(raw);
          } catch {}
          resolve({ status: res.statusCode, json: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function assertNoProtectedFinancialFields(node, contextLabel) {
  if (node === null || node === undefined || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      assertNoProtectedFinancialFields(node[i], `${contextLabel}[${i}]`);
    }
    return;
  }
  for (const key of Object.keys(node)) {
    assert.strictEqual(
      PROTECTED_KEYS.has(key),
      false,
      `${contextLabel} não deve expor campo financeiro protegido "${key}"`
    );
    assertNoProtectedFinancialFields(node[key], `${contextLabel}.${key}`);
  }
}

async function main() {
  const passwordHash = authService.hashPassword('senha1234');

  const initialDb = {
    storeSettings: {
      storeName: 'Power Tech Teste P1.4',
      tradeName: 'Power Tech',
      adminPasswordHash: passwordHash,
      nextWorkOrderNumber: 2000,
      nextSaleNumber: 3000,
    },
    users: [
      {
        id: 'u-admin',
        username: 'admin',
        name: 'Administrador',
        role: 'admin',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: true,
          workOrdersDelete: true,
          customers: true,
          inventory: true,
          pos: true,
          quotes: true,
          services: true,
          expenses: true,
          reports: true,
        },
      },
      {
        id: 'u-reports-ok',
        username: 'gerente',
        name: 'Gerente Relatórios',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: true,
          customers: true,
          inventory: true,
          pos: true,
          quotes: true,
          services: true,
          expenses: false,
          reports: true,
        },
      },
      {
        id: 'u-no-reports',
        username: 'operacional',
        name: 'Operador Sem Relatórios',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: true,
          workOrdersDelete: false,
          customers: true,
          inventory: false,
          pos: true,
          quotes: true,
          services: true,
          expenses: false,
          reports: false,
        },
      },
      {
        id: 'u-inv-no-rep',
        username: 'estoquista',
        name: 'Estoquista Sem Relatórios',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: false,
          customers: false,
          inventory: true,
          pos: false,
          quotes: false,
          services: false,
          expenses: false,
          reports: false,
        },
      },
      {
        id: 'u-exp-no-rep',
        username: 'financeiro_despesas',
        name: 'Despesas Sem Relatórios',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: false,
          customers: false,
          inventory: false,
          pos: false,
          quotes: false,
          services: false,
          expenses: true,
          reports: false,
        },
      },
    ],
    sellers: [
      {
        id: 'seller-1',
        name: 'MARIA COMISSAO',
        commissionRate: 7.5,
        active: true,
      },
    ],
    customers: [
      {
        id: 'cust-1',
        name: 'CARLOS CLIENTE',
        document: '12345678900',
        phone: '61999990001',
      },
    ],
    products: [
      {
        id: 'prod-ssd',
        code: 'SSD-500',
        name: 'SSD 500GB NVME',
        category: 'pecas',
        brand: 'KINGSTON',
        costPrice: 180.25,
        sellingPrice: 349.9,
        stock: 20,
        minStock: 2,
        unit: 'UN',
        isActive: true,
      },
      {
        id: 'prod-low',
        code: 'CABO-USB',
        name: 'CABO USB C',
        category: 'cabos',
        brand: 'UGREEN',
        costPrice: 9.5,
        sellingPrice: 29.9,
        stock: 1,
        minStock: 5,
        unit: 'UN',
        isActive: true,
      },
    ],
    services: [
      {
        id: 'srv-1',
        code: 'SRV-FMT',
        name: 'FORMATACAO E LIMPEZA',
        category: 'manutencao',
        costPrice: 35.0,
        price: 140.0,
        defaultWarrantyDays: 90,
      },
    ],
    workOrders: [
      {
        id: 'os-1',
        number: 2001,
        customerId: 'cust-1',
        customerName: 'CARLOS CLIENTE',
        status: 'orcamento',
        items: [
          {
            id: 'os-it-1',
            type: 'peca',
            productId: 'prod-ssd',
            description: 'SSD 500GB NVME',
            quantity: 1,
            unitPrice: 349.9,
            costPrice: 180.25,
            total: 349.9,
          },
          {
            id: 'os-it-2',
            type: 'servico',
            serviceId: 'srv-1',
            description: 'FORMATACAO E LIMPEZA',
            quantity: 1,
            unitPrice: 140.0,
            costPrice: 35.0,
            total: 140.0,
          },
        ],
        partsTotal: 349.9,
        servicesTotal: 140.0,
        discount: 0,
        total: 489.9,
        entryDate: '2026-12-12T12:00:00.000Z',
        createdAt: '2026-12-12T12:00:00.000Z',
      },
    ],
    quotes: [
      {
        id: 'orc-1',
        number: 501,
        customerId: 'cust-1',
        customerName: 'CARLOS CLIENTE',
        equipmentDesc: 'NOTEBOOK DELL',
        items: [
          {
            id: 'q-it-1',
            type: 'peca',
            productId: 'prod-ssd',
            description: 'SSD 500GB NVME',
            quantity: 1,
            unitPrice: 349.9,
            costPrice: 180.25,
            total: 349.9,
          },
        ],
        subtotal: 349.9,
        discount: 0,
        total: 349.9,
        status: 'pendente',
        createdAt: '2026-12-12T12:00:00.000Z',
      },
    ],
    sales: [
      {
        id: 'sale-1',
        number: 3001,
        customerId: 'cust-1',
        customerName: 'CARLOS CLIENTE',
        items: [
          {
            id: 's-it-1',
            productId: 'prod-ssd',
            productName: 'SSD 500GB NVME',
            code: 'SSD-500',
            quantity: 1,
            unitPrice: 349.9,
            costPrice: 180.25,
            total: 349.9,
          },
        ],
        subtotal: 349.9,
        discount: 0,
        total: 349.9,
        paymentMethod: 'pix',
        status: 'concluida',
        createdAt: '2026-12-12T12:30:00.000Z',
      },
    ],
    stockMovements: [
      {
        id: 'mov-1',
        productId: 'prod-ssd',
        productCode: 'SSD-500',
        productName: 'SSD 500GB NVME',
        type: 'entrada_manual',
        direction: 'in',
        quantity: 20,
        previousStock: 0,
        newStock: 20,
        unitCost: 180.25,
        referenceType: 'manual',
        reason: 'Saldo inicial',
        createdAt: '2026-12-12T10:00:00.000Z',
      },
    ],
    stockOperations: [],
    expenses: [
      {
        id: 'exp-1',
        description: 'ALUGUEL LOJA',
        amount: 2000,
        status: 'pago',
        date: '2026-12-10',
      },
    ],
    fiscalInvoices: [],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialDb, null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();
  const { server, port } = await startEphemeralServer(app);

  try {
    const login = async (username) => {
      const r = await apiRequest(port, 'POST', '/api/auth/login', {
        body: { username, password: 'senha1234' },
      });
      assert.strictEqual(r.status, 200, `Login ${username} falhou`);
      return r.json.token;
    };

    const adminToken = await login('admin');
    const managerToken = await login('gerente');
    const opToken = await login('operacional');
    const invToken = await login('estoquista');
    const expToken = await login('financeiro_despesas');

    // 1. Admin e operador com reports=true recebem todos os campos financeiros autorizados
    for (const [label, tok] of [['admin', adminToken], ['reports:true', managerToken]]) {
      const osList = await apiRequest(port, 'GET', '/api/work-orders', { token: tok });
      assert.strictEqual(osList.status, 200);
      assert.strictEqual(osList.json[0].items[0].costPrice, 180.25, `${label} GET /api/work-orders`);

      const osOne = await apiRequest(port, 'GET', '/api/work-orders/os-1', { token: tok });
      assert.strictEqual(osOne.status, 200);
      assert.strictEqual(osOne.json.items[1].costPrice, 35.0, `${label} GET /api/work-orders/:id`);

      const quotes = await apiRequest(port, 'GET', '/api/quotes', { token: tok });
      assert.strictEqual(quotes.json[0].items[0].costPrice, 180.25, `${label} GET /api/quotes`);

      const srvs = await apiRequest(port, 'GET', '/api/services', { token: tok });
      assert.strictEqual(srvs.json[0].costPrice, 35.0, `${label} GET /api/services`);

      const movs = await apiRequest(port, 'GET', '/api/stock-movements', { token: tok });
      assert.strictEqual(movs.json[0].unitCost, 180.25, `${label} GET /api/stock-movements`);

      const sellers = await apiRequest(port, 'GET', '/api/sellers', { token: tok });
      assert.strictEqual(sellers.json[0].commissionRate, 7.5, `${label} GET /api/sellers`);

      const dash = await apiRequest(port, 'GET', '/api/dashboard', { token: tok });
      assert.strictEqual(dash.json.recentWorkOrders[0].items[0].costPrice, 180.25, `${label} dashboard.recentWorkOrders`);
      assert.strictEqual(dash.json.recentSales[0].items[0].costPrice, 180.25, `${label} dashboard.recentSales`);
      assert.strictEqual(dash.json.lowStockProducts[0].costPrice, 9.5, `${label} dashboard.lowStockProducts`);

      const custHist = await apiRequest(port, 'GET', '/api/customers/cust-1/history', { token: tok });
      assert.strictEqual(custHist.json.workOrders[0].items[0].costPrice, 180.25, `${label} history.workOrders`);
      assert.strictEqual(custHist.json.sales[0].items[0].costPrice, 180.25, `${label} history.sales`);
      assert.strictEqual(custHist.json.quotes[0].items[0].costPrice, 180.25, `${label} history.quotes`);
    }
    console.log('[PASS] 1. Admin e operador com reports=true mantêm acesso completo aos custos e comissões');

    // 2. Operador sem reports (pos, workOrders, quotes, customers, services = true; reports = false)
    // Não recebe campos financeiros protegidos em nenhuma leitura, mas mantém dados operacionais.
    const opEndpoints = [
      ['GET /api/work-orders', '/api/work-orders'],
      ['GET /api/work-orders/:id', '/api/work-orders/os-1'],
      ['GET /api/quotes', '/api/quotes'],
      ['GET /api/services', '/api/services'],
      ['GET /api/products', '/api/products'],
      ['GET /api/sales', '/api/sales'],
      ['GET /api/sellers', '/api/sellers'],
      ['GET /api/dashboard', '/api/dashboard'],
      ['GET /api/customers/:id/history', '/api/customers/cust-1/history'],
    ];
    for (const [label, ep] of opEndpoints) {
      const res = await apiRequest(port, 'GET', ep, { token: opToken });
      assert.strictEqual(res.status, 200, `${label} deve responder 200 para operacional`);
      assertNoProtectedFinancialFields(res.json, `operador reports=false ${label}`);
    }

    // Confirma preservação de campos operacionais essenciais em OS, Orçamentos, Clientes, Dashboard e Vendedores
    const opOs = await apiRequest(port, 'GET', '/api/work-orders/os-1', { token: opToken });
    assert.strictEqual(opOs.json.total, 489.9);
    assert.strictEqual(opOs.json.items[0].unitPrice, 349.9);
    const opSellers = await apiRequest(port, 'GET', '/api/sellers', { token: opToken });
    assert.strictEqual(opSellers.json[0].name, 'MARIA COMISSAO');
    const opHist = await apiRequest(port, 'GET', '/api/customers/cust-1/history', { token: opToken });
    assert.strictEqual(opHist.json.workOrders.length, 1);
    assert.strictEqual(opHist.json.sales.length, 1);
    assert.strictEqual(opHist.json.quotes.length, 1);
    const opDash = await apiRequest(port, 'GET', '/api/dashboard', { token: opToken });
    assert.ok(typeof opDash.json.metrics.openOSCount === 'number');
    assert.ok(typeof opDash.json.metrics.lowStockCount === 'number');
    console.log('[PASS] 2. Operador sem reports recebe 0 campos financeiros protegidos e preserva dados operacionais');

    // 3. Mutações feitas por operador sem reports (mesmo enviando hideRevenue:false ou costPrice:0) sanitizam resposta E preservam custos reais no DB
    const opOsCreate = await apiRequest(port, 'POST', '/api/work-orders', {
      token: opToken,
      body: {
        clientRequestId: 'p14-os-create-1',
        customerId: 'cust-1',
        customerName: 'CARLOS CLIENTE',
        brand: 'DELL',
        model: 'LATITUDE',
        reportedIssue: 'LENTO',
        partsTotal: 349.9,
        servicesTotal: 140.0,
        total: 489.9,
        hideRevenue: false,
        items: [
          {
            id: 'os-new-1',
            type: 'peca',
            productId: 'prod-ssd',
            description: 'SSD 500GB NVME',
            quantity: 1,
            unitPrice: 349.9,
            costPrice: 0,
            total: 349.9,
          },
          {
            id: 'os-new-2',
            type: 'servico',
            serviceId: 'srv-1',
            description: 'FORMATACAO E LIMPEZA',
            quantity: 1,
            unitPrice: 140.0,
            costPrice: 0,
            total: 140.0,
          },
        ],
      },
    });
    assert.strictEqual(opOsCreate.status, 201);
    assertNoProtectedFinancialFields(opOsCreate.json, 'POST /api/work-orders op');
    const createdOsDb = dbModule.getDatabase().workOrders.find((o) => o.id === opOsCreate.json.id);
    assert.strictEqual(createdOsDb.items[0].costPrice, 180.25, 'OS criada sem reports preserva custo real do produto');
    assert.strictEqual(createdOsDb.items[1].costPrice, 35.0, 'OS criada sem reports preserva custo real do serviço');

    const opOsUpdate = await apiRequest(port, 'PUT', `/api/work-orders/${opOsCreate.json.id}`, {
      token: opToken,
      body: {
        clientRequestId: 'p14-os-upd-1',
        technicalReport: 'AJUSTADO PELO TECNICO',
        items: [
          {
            id: 'os-new-1',
            type: 'peca',
            productId: 'prod-ssd',
            description: 'SSD 500GB NVME',
            quantity: 1,
            unitPrice: 349.9,
            costPrice: 0,
            total: 349.9,
          },
        ],
      },
    });
    assert.strictEqual(opOsUpdate.status, 200);
    assertNoProtectedFinancialFields(opOsUpdate.json, 'PUT /api/work-orders/:id op');
    assert.strictEqual(
      dbModule.getDatabase().workOrders.find((o) => o.id === opOsCreate.json.id).items[0].costPrice,
      180.25,
      'PUT /api/work-orders/:id sem reports não zera costPrice no banco'
    );

    const opAddItems = await apiRequest(port, 'POST', `/api/work-orders/${opOsCreate.json.id}/items`, {
      token: opToken,
      body: {
        clientRequestId: 'p14-os-items-1',
        items: [
          {
            type: 'servico',
            serviceId: 'srv-1',
            description: 'FORMATACAO E LIMPEZA',
            quantity: 1,
            unitPrice: 140.0,
            costPrice: 0,
          },
        ],
      },
    });
    assert.strictEqual(opAddItems.status, 200);
    assertNoProtectedFinancialFields(opAddItems.json, 'POST /api/work-orders/:id/items op');

    // Quotes create, edit e convert-to-os por operador sem reports
    const opQuoteCreate = await apiRequest(port, 'POST', '/api/quotes', {
      token: opToken,
      body: {
        customerId: 'cust-1',
        customerName: 'CARLOS CLIENTE',
        equipmentDesc: 'PC GAMER',
        items: [
          {
            id: 'oq-1',
            type: 'peca',
            productId: 'prod-ssd',
            description: 'SSD 500GB NVME',
            quantity: 1,
            unitPrice: 349.9,
            costPrice: 0,
            total: 349.9,
          },
        ],
        subtotal: 349.9,
        total: 349.9,
      },
    });
    assert.strictEqual(opQuoteCreate.status, 201);
    assertNoProtectedFinancialFields(opQuoteCreate.json, 'POST /api/quotes op');
    assert.strictEqual(
      dbModule.getDatabase().quotes.find((q) => q.id === opQuoteCreate.json.id).items[0].costPrice,
      180.25,
      'Orçamento criado sem reports preserva custo real do produto'
    );

    const opQuotePut = await apiRequest(port, 'PUT', `/api/quotes/${opQuoteCreate.json.id}`, {
      token: opToken,
      body: {
        status: 'aprovado',
        notes: 'OBS ATUALIZADA',
        items: [
          {
            id: 'oq-1',
            type: 'peca',
            productId: 'prod-ssd',
            description: 'SSD 500GB NVME',
            quantity: 1,
            unitPrice: 349.9,
            costPrice: 0,
            total: 349.9,
          },
        ],
      },
    });
    assert.strictEqual(opQuotePut.status, 200);
    assertNoProtectedFinancialFields(opQuotePut.json, 'PUT /api/quotes/:id op');

    const opQuoteConv = await apiRequest(port, 'POST', `/api/quotes/${opQuoteCreate.json.id}/convert-to-os`, {
      token: opToken,
      body: { clientRequestId: 'p14-quote-conv-1' },
    });
    assert.strictEqual(opQuoteConv.status, 201);
    assertNoProtectedFinancialFields(opQuoteConv.json, 'POST /api/quotes/:id/convert-to-os op');

    // PUT /api/services/:id por operador sem reports preserva costPrice real no DB e não retorna costPrice
    const opSrvPut = await apiRequest(port, 'PUT', '/api/services/srv-1', {
      token: opToken,
      body: { name: 'FORMATACAO COMPLETA V2', costPrice: 0, price: 155 },
    });
    assert.strictEqual(opSrvPut.status, 200);
    assertNoProtectedFinancialFields(opSrvPut.json, 'PUT /api/services/:id op');
    assert.strictEqual(dbModule.getDatabase().services[0].costPrice, 35.0, 'PUT /api/services/:id preserva custo original no DB');

    // DELETE /api/work-orders/:id por admin vs limpeza
    const delOsAdmin = await apiRequest(port, 'DELETE', `/api/work-orders/${opQuoteConv.json.workOrder.id}`, {
      token: adminToken,
      body: { adminPassword: 'senha1234', clientRequestId: 'p14-del-os-1' },
    });
    assert.strictEqual(delOsAdmin.status, 200);
    assert.strictEqual(delOsAdmin.json.deletedWorkOrder.id, opQuoteConv.json.workOrder.id);
    assert.strictEqual(
      dbModule.getDatabase().deletedWorkOrdersHistory.find((h) => h.id === opQuoteConv.json.workOrder.id)
        .deletedWorkOrder.items[0].costPrice,
      180.25,
      'Histórico de exclusão da OS preservou costPrice real gravado na conversão'
    );
    console.log('[PASS] 3. Mutações de OS, orçamentos e serviços sanitizam respostas e preservam custos no DB');

    // 4. Usuário com inventory=true e reports=false
    const invCreateProd = await apiRequest(port, 'POST', '/api/products', {
      token: invToken,
      body: {
        clientRequestId: 'p14-inv-prod-1',
        code: 'MEM-16GB',
        name: 'MEMORIA 16GB DDR4',
        category: 'pecas',
        brand: 'CORSAIR',
        costPrice: 999, // deve ser ignorado para !reports
        sellingPrice: 280,
        stock: 5,
        minStock: 1,
      },
    });
    assert.strictEqual(invCreateProd.status, 201);
    assertNoProtectedFinancialFields(invCreateProd.json, 'POST /api/products estoquista');

    const invPutProd = await apiRequest(port, 'PUT', '/api/products/prod-ssd', {
      token: invToken,
      body: {
        clientRequestId: 'p14-inv-edit-1',
        brand: 'KINGSTON BR',
        costPrice: 0, // deve preservar 180.25 no banco
      },
    });
    assert.strictEqual(invPutProd.status, 200);
    assertNoProtectedFinancialFields(invPutProd.json, 'PUT /api/products/:id estoquista');
    assert.strictEqual(
      dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').costPrice,
      180.25,
      'Estoquista sem reports preserva costPrice real no DB ao editar produto'
    );

    const invMovPost = await apiRequest(port, 'POST', '/api/stock-movements', {
      token: invToken,
      body: {
        clientRequestId: 'p14-inv-mov-1',
        productId: 'prod-ssd',
        type: 'entrada_manual',
        quantity: 2,
        reason: 'Reposicao autorizada',
        unitCost: 1, // ignorado para !reports; banco usa costPrice do catálogo
      },
    });
    assert.strictEqual(invMovPost.status, 201);
    assertNoProtectedFinancialFields(invMovPost.json, 'POST /api/stock-movements estoquista');

    const invMovGet = await apiRequest(port, 'GET', '/api/stock-movements', { token: invToken });
    assert.strictEqual(invMovGet.status, 200);
    assertNoProtectedFinancialFields(invMovGet.json, 'GET /api/stock-movements estoquista');

    const invInact = await apiRequest(port, 'POST', `/api/products/${invCreateProd.json.id}/inactivate`, {
      token: invToken,
      body: { clientRequestId: 'p14-inv-inact-1' },
    });
    assert.strictEqual(invInact.status, 200);
    assertNoProtectedFinancialFields(invInact.json, 'POST /api/products/:id/inactivate estoquista');
    console.log('[PASS] 4. Usuário com inventory=true e reports=false opera estoque sem expor nem corromper custos');

    // 5. Usuário com expenses=true e reports=false acessa Financeiro, mas não recebe custos/comissões
    const expGetExpenses = await apiRequest(port, 'GET', '/api/expenses', { token: expToken });
    assert.strictEqual(expGetExpenses.status, 200, 'expenses=true acessa /api/expenses');
    for (const [label, ep] of [
      ['GET /api/products', '/api/products'],
      ['GET /api/work-orders', '/api/work-orders'],
      ['GET /api/services', '/api/services'],
      ['GET /api/sellers', '/api/sellers'],
      ['GET /api/dashboard', '/api/dashboard'],
      ['GET /api/customers/cust-1/history', '/api/customers/cust-1/history'],
    ]) {
      const r = await apiRequest(port, 'GET', ep, { token: expToken });
      assert.strictEqual(r.status, 200);
      assertNoProtectedFinancialFields(r.json, `expenses=true reports=false ${label}`);
    }
    const expForbiddenSales = await apiRequest(port, 'GET', '/api/sales', { token: expToken });
    assert.strictEqual(expForbiddenSales.status, 403, 'expenses=true sem pos/reports/workOrders/customers recebe 403 em /api/sales');
    const expForbiddenQuotes = await apiRequest(port, 'GET', '/api/quotes', { token: expToken });
    assert.strictEqual(expForbiddenQuotes.status, 403, 'expenses=true sem quotes/reports/workOrders/customers recebe 403 em /api/quotes');
    console.log('[PASS] 5. Usuário com expenses=true e reports=false acessa Despesas sem vazar custos ou vendas');

    // 6. PDV (venda por operador sem reports) continua funcional e sanitizado
    const opSaleRes = await apiRequest(port, 'POST', '/api/sales', {
      token: opToken,
      body: {
        clientRequestId: 'p14-sale-op-1',
        customerId: 'cust-1',
        customerName: 'CARLOS CLIENTE',
        paymentMethod: 'pix',
        subtotal: 349.9,
        discount: 0,
        total: 349.9,
        items: [
          {
            productId: 'prod-ssd',
            productName: 'SSD 500GB NVME',
            code: 'SSD-500',
            quantity: 1,
            unitPrice: 349.9,
            total: 349.9,
          },
        ],
      },
    });
    assert.strictEqual(opSaleRes.status, 201);
    assertNoProtectedFinancialFields(opSaleRes.json, 'POST /api/sales operador');
    assert.strictEqual(
      dbModule.getDatabase().sales.find((s) => s.id === opSaleRes.json.id).items[0].costPrice,
      180.25,
      'CMV gravado corretamente no banco'
    );
    console.log('[PASS] 6. PDV continua operacional sem expor custos e gravando CMV correto');

    console.log('ALL P1.4 FINANCIAL API SECURITY TESTS PASSED (6/6 blocks verified)');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('P1.4 SECURITY TEST FAILED:', err);
  process.exit(1);
});
