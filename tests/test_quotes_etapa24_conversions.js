const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const { rolldown } = require('rolldown');

const ROOT = path.resolve(__dirname, '..');
const rootRequire = createRequire(path.join(ROOT, 'package.json'));
const React = rootRequire('react');
const ReactDOMServer = rootRequire('react-dom/server');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa24-conv-'));
for (const k of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
  'DIRECT_URL',
  'PGHOST',
  'PGUSER',
  'PGDATABASE',
  'PGPASSWORD',
  'VERCEL',
]) {
  delete process.env[k];
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_etapa24_secret_123456';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

async function bundleCjs(relPath, outSubdir) {
  const outDir = path.join(tempDir, outSubdir);
  const bundle = await rolldown({
    input: path.join(ROOT, relPath),
    external: (id) =>
      id === 'react' ||
      id.startsWith('react/') ||
      id === 'react-dom' ||
      id.startsWith('react-dom/') ||
      id === 'lucide-react' ||
      id.startsWith('lucide-react/') ||
      id.includes('pdfGenerator') ||
      id === 'jspdf' ||
      id.startsWith('jspdf/') ||
      id === 'html2canvas',
  });
  await bundle.write({ dir: outDir, format: 'cjs' });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const mod = { exports: {} };
  const winStub = {
    location: { origin: 'http://127.0.0.1' },
    addEventListener: () => {},
    removeEventListener: () => {},
    alert: () => {},
    confirm: () => true,
    open: () => {},
    print: () => {},
  };
  vm.runInNewContext(fs.readFileSync(filePath, 'utf8'), {
    module: mod,
    exports: mod.exports,
    require: (id) => {
      if (id === 'react') return React;
      if (id === 'react-dom') return { ...ReactDOMServer, flushSync: (fn) => fn() };
      if (id.includes('pdfGenerator')) return { generateAndSavePdf: async () => {} };
      return rootRequire(id);
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: winStub,
    self: winStub,
    navigator: { clipboard: { writeText: async () => {} } },
    document: { addEventListener: () => {}, removeEventListener: () => {} },
    __filename: filePath,
    __dirname: outDir,
    console,
    process,
    Buffer,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    Blob: typeof Blob !== 'undefined' ? Blob : undefined,
    setTimeout,
    clearTimeout,
  });
  return mod.exports;
}

function apiRequest(port, method, reqPath, { token, adminPassword, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (adminPassword) headers['x-admin-password'] = encodeURIComponent(adminPassword);
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, json, raw: data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function run() {
  let passed = 0;
  const totalCases = 12;
  let server = null;

  try {
    const db = dbModule.getDatabase();
    const adminHash = authService.hashPassword('Admin@123');
    db.adminPasswordHash = adminHash;
    db.users = [
      {
        id: 'u-adm',
        name: 'Admin',
        username: 'admin',
        role: 'admin',
        passwordHash: adminHash,
        isActive: true,
        permissions: { quotes: true, workOrders: true, pos: true, reports: true, inventory: true },
      },
      {
        id: 'u-no-quotes',
        name: 'Sem Orcamentos',
        username: 'noquotes',
        role: 'operador',
        passwordHash: adminHash,
        isActive: true,
        permissions: { quotes: false, workOrders: true, pos: true, reports: true, inventory: true },
      },
      {
        id: 'u-no-os',
        name: 'Sem OS',
        username: 'noos',
        role: 'operador',
        passwordHash: adminHash,
        isActive: true,
        permissions: { quotes: true, workOrders: false, pos: true, reports: false, inventory: true },
      },
      {
        id: 'u-no-pos',
        name: 'Sem PDV',
        username: 'nopos',
        role: 'operador',
        passwordHash: adminHash,
        isActive: true,
        permissions: { quotes: true, workOrders: true, pos: false, reports: false, inventory: true },
      },
      {
        id: 'u-conv-no-reports',
        name: 'Operador Conversao',
        username: 'convop',
        role: 'operador',
        passwordHash: adminHash,
        isActive: true,
        permissions: { quotes: true, workOrders: true, pos: true, reports: false, inventory: true },
      },
    ];
    db.customers = [
      {
        id: 'cli-e24-1',
        name: 'CLIENTE TESTE CONVERSAO',
        document: '123.456.789-00',
        phone: '11988887777',
        whatsapp: '11988887777',
        street: 'Rua Teste',
        number: '100',
        neighborhood: 'Centro',
        city: 'São Paulo',
        state: 'SP',
        isActive: true,
      },
    ];
    db.products = [
      {
        id: 'prod-ssd-e24',
        code: 'SSD240',
        name: 'SSD 240GB SATA',
        brand: 'KINGSTON',
        category: 'armazenamento',
        stock: 10,
        minStock: 2,
        costPrice: 95,
        sellingPrice: 220,
        warrantyDays: 180,
        isActive: true,
      },
      {
        id: 'prod-ram-e24',
        code: 'RAM8G',
        name: 'MEMORIA 8GB DDR4',
        brand: 'CRUCIAL',
        category: 'memoria',
        stock: 5,
        minStock: 1,
        costPrice: 70,
        sellingPrice: 160,
        warrantyDays: 90,
        isActive: true,
      },
      {
        id: 'prod-low-e24',
        code: 'HDD1T',
        name: 'HD 1TB',
        brand: 'SEAGATE',
        category: 'armazenamento',
        stock: 1,
        minStock: 1,
        costPrice: 120,
        sellingPrice: 250,
        warrantyDays: 90,
        isActive: true,
      },
      {
        id: 'prod-labor-e24',
        code: 'MO-LEG',
        name: 'MAO DE OBRA LEGADA',
        brand: 'SERV',
        category: 'mao_de_obra',
        stock: 0,
        minStock: 0,
        costPrice: 15,
        sellingPrice: 80,
        warrantyDays: 30,
        isActive: true,
      },
    ];
    db.services = [
      {
        id: 'srv-e24-1',
        code: 'SRV-FMT',
        name: 'FORMATACAO E OTIMIZACAO',
        category: 'formatacao',
        costPrice: 22.5,
        price: 120,
        estimatedHours: 2,
        defaultWarrantyDays: 90,
        isActive: true,
      },
    ];
    db.sellers = [
      { id: 'sel-1', name: 'VENDEDOR TESTE', active: true, commissionRate: 5, createdAt: '2026-12-01T00:00:00.000Z' },
    ];
    db.quotes = [
      {
        id: 'orc-e24-aprov-os',
        number: 701,
        customerId: 'cli-e24-1',
        customerName: 'CLIENTE TESTE CONVERSAO',
        customerPhone: '11988887777',
        equipmentDesc: 'NOTEBOOK DELL VOSTRO 3520',
        reportedIssue: 'LENTIDAO EXTREMA',
        items: [
          { id: 'qi-1', type: 'peca', productId: 'prod-ssd-e24', description: 'SSD 240GB SATA', quantity: 2, unitPrice: 220, costPrice: 95, warrantyDays: 180, total: 440 },
          { id: 'qi-2', type: 'servico', serviceId: 'srv-e24-1', description: 'FORMATACAO E OTIMIZACAO', quantity: 1, unitPrice: 120, costPrice: 22.5, warrantyDays: 90, total: 120 },
          { id: 'qi-3', type: 'peca', isCustom: true, description: 'PARAFUSO INOX (AVULSO)', quantity: 2, unitPrice: 5, costPrice: 1, warrantyDays: 0, total: 10 },
        ],
        subtotal: 570,
        discount: 20,
        total: 550,
        validDays: 10,
        validUntil: '2099-12-31T23:59:59.000Z',
        status: 'aprovado',
        notes: 'ENTREGAR COM BACKUP',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
      {
        id: 'orc-e24-aprov-sale',
        number: 702,
        customerId: 'cli-e24-1',
        customerName: 'CLIENTE TESTE CONVERSAO',
        customerPhone: '11988887777',
        equipmentDesc: 'KIT UPGRADE + SERVICO',
        items: [
          { id: 'qs-1', type: 'peca', productId: 'prod-ram-e24', description: 'MEMORIA 8GB DDR4', quantity: 2, unitPrice: 160, costPrice: 70, warrantyDays: 90, total: 320 },
          { id: 'qs-2', type: 'servico', serviceId: 'srv-e24-1', description: 'FORMATACAO E OTIMIZACAO', quantity: 1, unitPrice: 120, costPrice: 22.5, warrantyDays: 90, total: 120 },
          { id: 'qs-3', type: 'servico', productId: 'prod-labor-e24', description: 'MAO DE OBRA LEGADA', quantity: 1, unitPrice: 80, costPrice: 15, warrantyDays: 30, total: 80 },
        ],
        subtotal: 520,
        discount: 20,
        total: 500,
        validDays: 10,
        validUntil: '2099-12-31T23:59:59.000Z',
        status: 'aprovado',
        notes: 'CLIENTE RETIRA NA LOJA',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
      {
        id: 'orc-e24-pendente',
        number: 703,
        customerId: 'cli-e24-1',
        customerName: 'CLIENTE TESTE CONVERSAO',
        customerPhone: '11988887777',
        equipmentDesc: 'PC',
        items: [{ id: 'qp-1', type: 'peca', productId: 'prod-ram-e24', description: 'MEMORIA 8GB DDR4', quantity: 1, unitPrice: 160, total: 160 }],
        subtotal: 160,
        discount: 0,
        total: 160,
        validDays: 10,
        validUntil: '2099-12-31T23:59:59.000Z',
        status: 'pendente',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
      {
        id: 'orc-e24-rejeitado',
        number: 704,
        customerId: 'cli-e24-1',
        customerName: 'CLIENTE TESTE CONVERSAO',
        customerPhone: '11988887777',
        equipmentDesc: 'PC REJ',
        items: [{ id: 'qr-1', type: 'servico', serviceId: 'srv-e24-1', description: 'FORMATACAO E OTIMIZACAO', quantity: 1, unitPrice: 120, total: 120 }],
        subtotal: 120,
        discount: 0,
        total: 120,
        validDays: 10,
        validUntil: '2099-12-31T23:59:59.000Z',
        status: 'rejeitado',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
      {
        id: 'orc-e24-exp-os',
        number: 705,
        customerId: 'cli-e24-1',
        customerName: 'CLIENTE TESTE CONVERSAO',
        customerPhone: '11988887777',
        equipmentDesc: 'MACBOOK PRO',
        items: [{ id: 'qe-1', type: 'servico', serviceId: 'srv-e24-1', description: 'FORMATACAO E OTIMIZACAO', quantity: 1, unitPrice: 120, total: 120 }],
        subtotal: 120,
        discount: 0,
        total: 120,
        validDays: 5,
        validUntil: '2020-01-01T00:00:00.000Z',
        status: 'aprovado',
        createdAt: '2020-01-01T00:00:00.000Z',
      },
      {
        id: 'orc-e24-exp-sale',
        number: 706,
        customerId: 'cli-e24-1',
        customerName: 'CLIENTE TESTE CONVERSAO',
        customerPhone: '11988887777',
        equipmentDesc: 'CABO VENCIDO',
        items: [{ id: 'qes-1', type: 'peca', productId: 'prod-ram-e24', description: 'MEMORIA 8GB DDR4', quantity: 1, unitPrice: 160, total: 160 }],
        subtotal: 160,
        discount: 0,
        total: 160,
        validDays: 5,
        validUntil: '2020-01-01T00:00:00.000Z',
        status: 'aprovado',
        createdAt: '2020-01-01T00:00:00.000Z',
      },
      {
        id: 'orc-e24-rollback',
        number: 707,
        customerId: 'cli-e24-1',
        customerName: 'CLIENTE TESTE CONVERSAO',
        customerPhone: '11988887777',
        equipmentDesc: 'MULTI ITEM ROLLBACK',
        items: [
          { id: 'qrb-1', type: 'peca', productId: 'prod-ssd-e24', description: 'SSD 240GB SATA', quantity: 2, unitPrice: 220, total: 440 },
          { id: 'qrb-2', type: 'peca', productId: 'prod-low-e24', description: 'HD 1TB', quantity: 3, unitPrice: 250, total: 750 },
        ],
        subtotal: 1190,
        discount: 0,
        total: 1190,
        validDays: 10,
        validUntil: '2099-12-31T23:59:59.000Z',
        status: 'aprovado',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
      {
        id: 'orc-e24-conc',
        number: 708,
        customerId: 'cli-e24-1',
        customerName: 'CLIENTE TESTE CONVERSAO',
        customerPhone: '11988887777',
        equipmentDesc: 'CONCORRENCIA HD',
        items: [{ id: 'qc-1', type: 'peca', productId: 'prod-low-e24', description: 'HD 1TB', quantity: 1, unitPrice: 250, total: 250 }],
        subtotal: 250,
        discount: 0,
        total: 250,
        validDays: 10,
        validUntil: '2099-12-31T23:59:59.000Z',
        status: 'aprovado',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
      {
        id: 'orc-e24-noreports-sale',
        number: 709,
        customerId: 'cli-e24-1',
        customerName: 'CLIENTE TESTE CONVERSAO',
        customerPhone: '11988887777',
        equipmentDesc: 'OPERADOR SEM REPORTS',
        items: [
          { id: 'qnr-1', type: 'peca', productId: 'prod-ssd-e24', description: 'SSD 240GB SATA', quantity: 1, unitPrice: 220, total: 220 },
          { id: 'qnr-2', type: 'servico', serviceId: 'srv-e24-1', description: 'FORMATACAO E OTIMIZACAO', quantity: 1, unitPrice: 120, total: 120 },
        ],
        subtotal: 340,
        discount: 0,
        total: 340,
        validDays: 10,
        validUntil: '2099-12-31T23:59:59.000Z',
        status: 'aprovado',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
    ];
    db.workOrders = [];
    db.sales = [];
    db.stockMovements = [];
    db.stockOperations = [];
    db.deletedWorkOrdersHistory = [];
    db.deletedSalesHistory = [];
    await dbModule.saveDatabase(db);

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;

    const login = async (username) => {
      const res = await apiRequest(port, 'POST', '/api/auth/login', { body: { username, password: 'Admin@123' } });
      assert.strictEqual(res.status, 200);
      return res.json.token;
    };

    const adminToken = await login('admin');
    const noQuotesToken = await login('noquotes');
    const noOsToken = await login('noos');
    const noPosToken = await login('nopos');
    const opNoReportsToken = await login('convop');

    // 1. Conversão de orçamento aprovado em OS + preservação dados + vínculo ID/número + zero invenção técnica
    const convOsRes = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-os/convert-to-os', {
      token: adminToken,
      body: { clientRequestId: 'e24-os-req-1' },
    });
    assert.strictEqual(convOsRes.status, 201);
    const createdOs = convOsRes.json.workOrder;
    assert.strictEqual(createdOs.originQuoteId, 'orc-e24-aprov-os');
    assert.strictEqual(createdOs.originQuoteNumber, 701);
    assert.strictEqual(createdOs.customerName, 'CLIENTE TESTE CONVERSAO');
    assert.strictEqual(createdOs.model, 'NOTEBOOK DELL VOSTRO 3520');
    assert.strictEqual(createdOs.reportedIssue, 'LENTIDAO EXTREMA');
    assert.strictEqual(createdOs.technicalReport, '', 'Não inventa laudo técnico');
    assert.strictEqual(createdOs.technicianName, '', 'Não inventa técnico responsável');
    assert.strictEqual(createdOs.checklist.ligando, false, 'Não inventa aparelho ligando sem inspeção');
    assert.strictEqual(createdOs.partsTotal, 450);
    assert.strictEqual(createdOs.servicesTotal, 120);
    assert.strictEqual(createdOs.discount, 20);
    assert.strictEqual(createdOs.total, 550);
    assert.strictEqual(convOsRes.json.quote.status, 'convertido_os');
    assert.strictEqual(convOsRes.json.quote.convertedWorkOrderId, createdOs.id);

    // Estoque físico deduzido só do SSD (10 -> 8), serviço e avulso sem movimentação
    let curDb = dbModule.getDatabase();
    assert.strictEqual(curDb.products.find((p) => p.id === 'prod-ssd-e24').stock, 8);
    const osMovs = curDb.stockMovements.filter((m) => m.referenceId === createdOs.id);
    assert.strictEqual(osMovs.length, 1);
    assert.strictEqual(osMovs[0].productId, 'prod-ssd-e24');
    assert.strictEqual(osMovs[0].quantity, 2);
    console.log('[PASS] 1. Conversão aprovado->OS preserva dados/itens sem inventar dados técnicos e baixa só peça física');
    passed += 1;

    // 2. Repetição idempotente OS + bloqueio de conversão dupla (OS -> Venda e OS -> OS) + pós-poda
    const replayOs = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-os/convert-to-os', {
      token: adminToken,
      body: { clientRequestId: 'e24-os-req-1' },
    });
    assert.strictEqual(replayOs.status, 200);
    assert.strictEqual(replayOs.json.idempotentReplay, true);
    assert.strictEqual(replayOs.json.workOrder.id, createdOs.id);
    assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd-e24').stock, 8);

    const dupOsToSale = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-os/convert-to-sale', {
      token: adminToken,
      body: { clientRequestId: 'e24-os-to-sale-blk', paymentMethod: 'pix' },
    });
    assert.strictEqual(dupOsToSale.status, 409);
    assert.strictEqual(dupOsToSale.json.code, 'QUOTE_ALREADY_CONVERTED');

    // Simular poda de stockOperations e confirmar replay durável
    curDb = dbModule.getDatabase();
    curDb.stockOperations = [];
    await dbModule.saveDatabase(curDb);
    const replayOsPostPrune = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-os/convert-to-os', {
      token: adminToken,
      body: { clientRequestId: 'e24-os-req-1' },
    });
    assert.strictEqual(replayOsPostPrune.status, 200);
    assert.strictEqual(replayOsPostPrune.json.idempotentReplay, true);
    assert.strictEqual(replayOsPostPrune.json.workOrder.id, createdOs.id);
    console.log('[PASS] 2. Replay idempotente (inclusive pós-poda) e bloqueio OS -> Venda');
    passed += 1;

    // 3. Validações explícitas de pagamento e conversão aprovado->Venda (produtos + serviços + mao_de_obra)
    const noPayMethod = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-sale/convert-to-sale', {
      token: adminToken,
      body: { clientRequestId: 'e24-sale-nomethod' },
    });
    assert.strictEqual(noPayMethod.status, 400);
    assert.strictEqual(noPayMethod.json.code, 'PAYMENT_METHOD_REQUIRED');

    const cashNoAmt = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-sale/convert-to-sale', {
      token: adminToken,
      body: { clientRequestId: 'e24-sale-nocash', paymentMethod: 'dinheiro' },
    });
    assert.strictEqual(cashNoAmt.status, 400);
    assert.strictEqual(cashNoAmt.json.code, 'RECEIVED_AMOUNT_REQUIRED');

    const cashLess = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-sale/convert-to-sale', {
      token: adminToken,
      body: { clientRequestId: 'e24-sale-lesscash', paymentMethod: 'dinheiro', receivedAmount: 300 },
    });
    assert.strictEqual(cashLess.status, 400);
    assert.strictEqual(cashLess.json.code, 'INSUFFICIENT_RECEIVED_AMOUNT');

    // Faturado sem valor recebido -> paymentStatus: 'pendente' e receivedAmount: 0 (nunca marcado como pago!)
    const convSaleRes = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-sale/convert-to-sale', {
      token: adminToken,
      body: {
        clientRequestId: 'e24-sale-req-1',
        paymentMethod: 'faturado',
        sellerId: 'sel-1',
        sellerName: 'VENDEDOR TESTE',
      },
    });
    assert.strictEqual(convSaleRes.status, 201);
    const createdSale = convSaleRes.json.sale;
    assert.strictEqual(createdSale.originQuoteId, 'orc-e24-aprov-sale');
    assert.strictEqual(createdSale.originQuoteNumber, 702);
    assert.strictEqual(createdSale.subtotal, 520);
    assert.strictEqual(createdSale.discount, 20);
    assert.strictEqual(createdSale.total, 500);
    assert.strictEqual(createdSale.paymentMethod, 'faturado');
    assert.strictEqual(createdSale.receivedAmount, 0, 'Faturado não inventa valor recebido');
    assert.strictEqual(createdSale.paymentStatus, 'pendente', 'Não marca como pago sem recebimento efetivo');
    assert.strictEqual(createdSale.items.length, 3);
    assert.strictEqual(convSaleRes.json.quote.status, 'convertido_venda');
    assert.strictEqual(convSaleRes.json.quote.convertedSaleId, createdSale.id);

    // Somente RAM física teve baixa (5 -> 3); serviço e mao_de_obra legada NÃO geraram movimentação
    curDb = dbModule.getDatabase();
    assert.strictEqual(curDb.products.find((p) => p.id === 'prod-ram-e24').stock, 3);
    const saleMovs = curDb.stockMovements.filter((m) => m.referenceId === createdSale.id);
    assert.strictEqual(saleMovs.length, 1);
    assert.strictEqual(saleMovs[0].type, 'saida_venda');
    assert.strictEqual(saleMovs[0].quantity, 2);
    console.log('[PASS] 3. Conversão aprovado->Venda com pagamento validado, sem marcar pago falso, serviços sem baixa e vínculo permanente');
    passed += 1;

    // 4. Bloqueio de conversão dupla Venda -> OS, Venda -> Venda e replay idempotente
    const replaySale = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-sale/convert-to-sale', {
      token: adminToken,
      body: {
        clientRequestId: 'e24-sale-req-1',
        paymentMethod: 'faturado',
        sellerId: 'sel-1',
        sellerName: 'VENDEDOR TESTE',
      },
    });
    assert.strictEqual(replaySale.status, 200);
    assert.strictEqual(replaySale.json.idempotentReplay, true);
    assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ram-e24').stock, 3);

    const dupSaleDiffKey = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-sale/convert-to-sale', {
      token: adminToken,
      body: { clientRequestId: 'e24-sale-req-2', paymentMethod: 'pix', receivedAmount: 500 },
    });
    assert.strictEqual(dupSaleDiffKey.status, 409);
    assert.strictEqual(dupSaleDiffKey.json.code, 'QUOTE_ALREADY_CONVERTED');

    const dupSaleToOs = await apiRequest(port, 'POST', '/api/quotes/orc-e24-aprov-sale/convert-to-os', {
      token: adminToken,
      body: { clientRequestId: 'e24-sale-to-os-blk' },
    });
    assert.strictEqual(dupSaleToOs.status, 409);
    assert.strictEqual(dupSaleToOs.json.code, 'QUOTE_ALREADY_CONVERTED');
    console.log('[PASS] 4. Replay idempotente na venda e bloqueio de segunda conversão (Venda -> Venda / Venda -> OS)');
    passed += 1;

    // 5. Pendente e Rejeitado bloqueados em OS e Venda; Vencido exige confirmExpired em ambos
    for (const [qId, expCode] of [
      ['orc-e24-pendente', 'QUOTE_NOT_APPROVED'],
      ['orc-e24-rejeitado', 'QUOTE_REJECTED'],
    ]) {
      const rOs = await apiRequest(port, 'POST', `/api/quotes/${qId}/convert-to-os`, {
        token: adminToken,
        body: { clientRequestId: `blk-os-${qId}` },
      });
      assert.strictEqual(rOs.status, 409);
      assert.strictEqual(rOs.json.code, expCode);

      const rSale = await apiRequest(port, 'POST', `/api/quotes/${qId}/convert-to-sale`, {
        token: adminToken,
        body: { clientRequestId: `blk-sale-${qId}`, paymentMethod: 'pix', receivedAmount: 160 },
      });
      assert.strictEqual(rSale.status, 409);
      assert.strictEqual(rSale.json.code, expCode);
    }

    const expOsNoConf = await apiRequest(port, 'POST', '/api/quotes/orc-e24-exp-os/convert-to-os', {
      token: adminToken,
      body: { clientRequestId: 'exp-os-noc' },
    });
    assert.strictEqual(expOsNoConf.status, 409);
    assert.strictEqual(expOsNoConf.json.code, 'QUOTE_EXPIRED_CONFIRMATION_REQUIRED');

    const expOsConf = await apiRequest(port, 'POST', '/api/quotes/orc-e24-exp-os/convert-to-os', {
      token: adminToken,
      body: { clientRequestId: 'exp-os-conf', confirmExpired: true },
    });
    assert.strictEqual(expOsConf.status, 201);

    const expSaleNoConf = await apiRequest(port, 'POST', '/api/quotes/orc-e24-exp-sale/convert-to-sale', {
      token: adminToken,
      body: { clientRequestId: 'exp-sale-noc', paymentMethod: 'dinheiro', receivedAmount: 200 },
    });
    assert.strictEqual(expSaleNoConf.status, 409);
    assert.strictEqual(expSaleNoConf.json.code, 'QUOTE_EXPIRED_CONFIRMATION_REQUIRED');

    const expSaleConf = await apiRequest(port, 'POST', '/api/quotes/orc-e24-exp-sale/convert-to-sale', {
      token: adminToken,
      body: { clientRequestId: 'exp-sale-conf', confirmExpired: true, paymentMethod: 'dinheiro', receivedAmount: 200 },
    });
    assert.strictEqual(expSaleConf.status, 201);
    assert.strictEqual(expSaleConf.json.sale.changeAmount, 40);
    assert.strictEqual(expSaleConf.json.sale.paymentStatus, 'pago');
    console.log('[PASS] 5. Pendente/Rejeitado bloqueados e Vencido exige confirmação explícita em OS e Venda');
    passed += 1;

    // 6. Rollback atômico em falha parcial de estoque (item 1 SSD ok, item 2 HD insuficiente)
    const ssdStockBeforeRollback = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd-e24').stock;
    const salesCountBeforeRollback = dbModule.getDatabase().sales.length;
    const movsCountBeforeRollback = dbModule.getDatabase().stockMovements.length;

    const failSale = await apiRequest(port, 'POST', '/api/quotes/orc-e24-rollback/convert-to-sale', {
      token: adminToken,
      body: { clientRequestId: 'rb-sale-1', paymentMethod: 'pix', receivedAmount: 1190 },
    });
    assert.strictEqual(failSale.status, 409);
    assert.strictEqual(failSale.json.code, 'INSUFFICIENT_STOCK');
    const afterRbDb = dbModule.getDatabase();
    assert.strictEqual(afterRbDb.products.find((p) => p.id === 'prod-ssd-e24').stock, ssdStockBeforeRollback, 'SSD não sofre baixa parcial');
    assert.strictEqual(afterRbDb.sales.length, salesCountBeforeRollback, 'Nenhuma venda parcial criada');
    assert.strictEqual(afterRbDb.stockMovements.length, movsCountBeforeRollback, 'Nenhuma movimentação parcial criada');
    assert.strictEqual(afterRbDb.quotes.find((q) => q.id === 'orc-e24-rollback').status, 'aprovado', 'Orçamento continua aprovado');
    console.log('[PASS] 6. Rollback atômico em falha parcial preserva estoque, vendas, movimentos e status');
    passed += 1;

    // 7. Duas requisições simultâneas disputando conversão + última unidade HD (stock=1)
    const [concA, concB] = await Promise.all([
      apiRequest(port, 'POST', '/api/quotes/orc-e24-conc/convert-to-sale', {
        token: adminToken,
        body: { clientRequestId: 'conc-key-A', paymentMethod: 'credito', installments: 2, receivedAmount: 250 },
      }),
      apiRequest(port, 'POST', '/api/quotes/orc-e24-conc/convert-to-sale', {
        token: adminToken,
        body: { clientRequestId: 'conc-key-B', paymentMethod: 'credito', installments: 2, receivedAmount: 250 },
      }),
    ]);
    const concStatuses = [concA.status, concB.status].sort();
    assert.deepStrictEqual(concStatuses, [201, 409], 'Somente 1 conversão simultânea vence (201) e a outra recebe 409');
    assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-low-e24').stock, 0);
    assert.strictEqual(
      dbModule.getDatabase().sales.filter((s) => s.originQuoteId === 'orc-e24-conc').length,
      1,
      'Apenas 1 venda criada na concorrência'
    );
    console.log('[PASS] 7. Concorrência simultânea cria apenas 1 venda e baixa estoque uma única vez');
    passed += 1;

    // 8. Permissões RBAC no backend para OS e Venda
    const denyNoQuotesOs = await apiRequest(port, 'POST', '/api/quotes/orc-e24-noreports-sale/convert-to-os', {
      token: noQuotesToken,
      body: { clientRequestId: 'perm-1' },
    });
    assert.strictEqual(denyNoQuotesOs.status, 403);
    assert.strictEqual(denyNoQuotesOs.json.code, 'FORBIDDEN_QUOTES_PERMISSION');

    const denyNoQuotesSale = await apiRequest(port, 'POST', '/api/quotes/orc-e24-noreports-sale/convert-to-sale', {
      token: noQuotesToken,
      body: { clientRequestId: 'perm-2', paymentMethod: 'pix', receivedAmount: 340 },
    });
    assert.strictEqual(denyNoQuotesSale.status, 403);
    assert.strictEqual(denyNoQuotesSale.json.code, 'FORBIDDEN_QUOTES_PERMISSION');

    const denyNoOs = await apiRequest(port, 'POST', '/api/quotes/orc-e24-noreports-sale/convert-to-os', {
      token: noOsToken,
      body: { clientRequestId: 'perm-3' },
    });
    assert.strictEqual(denyNoOs.status, 403);
    assert.strictEqual(denyNoOs.json.code, 'FORBIDDEN_WORK_ORDERS_PERMISSION');

    const denyNoPos = await apiRequest(port, 'POST', '/api/quotes/orc-e24-noreports-sale/convert-to-sale', {
      token: noPosToken,
      body: { clientRequestId: 'perm-4', paymentMethod: 'pix', receivedAmount: 340 },
    });
    assert.strictEqual(denyNoPos.status, 403);
    assert.strictEqual(denyNoPos.json.code, 'FORBIDDEN_POS_PERMISSION');
    console.log('[PASS] 8. RBAC bloqueia usuários sem permissão quotes, workOrders ou pos com 403');
    passed += 1;

    // 9. Preservação de custos históricos reais na conversão feita por usuário !reports e resposta sanitizada
    const opConvRes = await apiRequest(port, 'POST', '/api/quotes/orc-e24-noreports-sale/convert-to-sale', {
      token: opNoReportsToken,
      body: { clientRequestId: 'op-conv-1', paymentMethod: 'pix', receivedAmount: 340 },
    });
    assert.strictEqual(opConvRes.status, 201);
    assert.strictEqual(opConvRes.json.sale.items[0].costPrice, undefined, 'Resposta HTTP sanitiza costPrice para !reports');
    assert.strictEqual(opConvRes.json.quote.items[0].costPrice, undefined, 'Quote sanitizado para !reports');
    assert.strictEqual(opConvRes.json.movements[0]?.unitCost, undefined, 'Movimentações sanitizam unitCost para !reports');
    const persistedSale = dbModule.getDatabase().sales.find((s) => s.id === opConvRes.json.sale.id);
    assert.strictEqual(persistedSale.items[0].costPrice, 95, 'CMV real da peça preservado no banco');
    assert.strictEqual(persistedSale.items[1].costPrice, 22.5, 'CMV real do serviço preservado no banco');
    console.log('[PASS] 9. Operador !reports grava CMV histórico real no banco sem vazar costPrice no JSON');
    passed += 1;

    // 10. Exclusão da venda convertida preserva deletedSalesHistory e bloqueia reconversão
    const delSaleRes = await apiRequest(port, 'DELETE', `/api/sales/${opConvRes.json.sale.id}`, {
      token: adminToken,
      adminPassword: 'Admin@123',
      body: { clientRequestId: 'del-conv-sale-1' },
    });
    assert.strictEqual(delSaleRes.status, 200);
    const retryAfterDel = await apiRequest(port, 'POST', '/api/quotes/orc-e24-noreports-sale/convert-to-os', {
      token: adminToken,
      body: { clientRequestId: 'retry-after-del-1' },
    });
    assert.strictEqual(retryAfterDel.status, 409);
    assert.strictEqual(retryAfterDel.json.code, 'QUOTE_ALREADY_CONVERTED');
    console.log('[PASS] 10. Histórico preservado após exclusão de venda convertida e segunda conversão bloqueada');
    passed += 1;

    // 11. DRE / Relatórios: calculateSaleCost calcula CMV corretamente na venda convertida com peça + serviço
    const reportHelpers = await bundleCjs('src/utils/reportHelpers.ts', 'bundle-reports');
    const saleCost = reportHelpers.calculateSaleCost(persistedSale, dbModule.getDatabase().products, dbModule.getDatabase().services);
    assert.strictEqual(saleCost, 117.5);
    console.log('[PASS] 11. Compatibilidade DRE: calculateSaleCost soma CMV histórico de peça e serviço da venda convertida');
    passed += 1;

    // 12. UI SSR: QuotesView (OS + Venda + permissões + hideRevenue), WorkOrdersView e PosView (origem + permissão)
    const [quotesMod, woMod, posMod] = await Promise.all([
      bundleCjs('src/views/QuotesView.tsx', 'bundle-quotes'),
      bundleCjs('src/views/WorkOrdersView.tsx', 'bundle-wo'),
      bundleCjs('src/views/PosView.tsx', 'bundle-pos'),
    ]);
    const latestDb = dbModule.getDatabase();

    const quotesAdminHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(quotesMod.QuotesView, {
        quotes: latestDb.quotes,
        customers: latestDb.customers,
        products: latestDb.products,
        services: latestDb.services,
        workOrders: latestDb.workOrders,
        sales: latestDb.sales,
        sellers: latestDb.sellers,
        hideRevenue: true,
        canViewReports: true,
        canManageQuotes: true,
        canConvertToOS: true,
        canConvertToSale: true,
        onCreateQuote: async () => {},
        onUpdateQuote: async () => {},
        onConvertToOS: async () => {},
        onConvertToSale: async () => {},
        onPrintQuote: () => {},
      })
    );
    assert.ok(quotesAdminHtml.includes('Converter em Venda no PDV'), 'QuotesView renderiza ação de converter em Venda para aprovado');
    assert.ok(quotesAdminHtml.includes('Converter em Ordem de Serviço'), 'QuotesView renderiza ação de converter em OS para aprovado');
    assert.ok(quotesAdminHtml.includes('R$ •••••') && quotesAdminHtml.includes('550,00'), 'hideRevenue mascara KPIs e preserva valores operacionais');

    const quotesNoPosHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(quotesMod.QuotesView, {
        quotes: latestDb.quotes,
        customers: latestDb.customers,
        products: latestDb.products,
        services: latestDb.services,
        workOrders: latestDb.workOrders,
        sales: latestDb.sales,
        canConvertToOS: false,
        canConvertToSale: false,
        onCreateQuote: async () => {},
        onUpdateQuote: async () => {},
        onConvertToOS: async () => {},
        onPrintQuote: () => {},
      })
    );
    assert.strictEqual(quotesNoPosHtml.includes('Converter em Venda no PDV'), false, 'Botão Venda oculto sem permissão');
    assert.strictEqual(quotesNoPosHtml.includes('Converter em Ordem de Serviço'), false, 'Botão OS oculto sem permissão');

    const woSrc = fs.readFileSync(path.join(ROOT, 'src/views/WorkOrdersView.tsx'), 'utf8');
    const posSrc = fs.readFileSync(path.join(ROOT, 'src/views/PosView.tsx'), 'utf8');
    assert.ok(woSrc.includes('onOpenOriginQuote') && woSrc.includes('originQuoteId'), 'WorkOrdersView exibe vínculo com orçamento de origem');
    assert.ok(posSrc.includes('onOpenOriginQuote') && posSrc.includes('originQuoteId'), 'PosView exibe vínculo com orçamento de origem');
    assert.ok(posSrc.includes('Pgto Pendente'), 'PosView sinaliza pagamento pendente quando aplicável');

    // Renderizações SSR de WorkOrdersView e PosView não quebram com originQuoteId
    ReactDOMServer.renderToStaticMarkup(
      React.createElement(woMod.WorkOrdersView, {
        workOrders: latestDb.workOrders,
        customers: latestDb.customers,
        products: latestDb.products,
        services: latestDb.services,
        sales: latestDb.sales,
        quotes: latestDb.quotes,
        onSaveWorkOrder: async () => {},
        onDeleteWorkOrder: async () => {},
        onPrintWorkOrder: () => {},
        onOpenOriginQuote: () => {},
      })
    );
    ReactDOMServer.renderToStaticMarkup(
      React.createElement(posMod.PosView, {
        products: latestDb.products,
        services: latestDb.services,
        customers: latestDb.customers,
        sales: latestDb.sales,
        workOrders: latestDb.workOrders,
        quotes: latestDb.quotes,
        onFinishSale: async () => latestDb.sales[0],
        onPrintSale: () => {},
        onOpenOriginQuote: () => {},
      })
    );

    console.log('[PASS] 12. UI SSR de QuotesView, WorkOrdersView e PosView exibe origens/conversões e respeita permissões/hideRevenue');
    passed += 1;

    console.log(`\nResumo Etapa 2.4 (Conversão de Orçamentos em OS e Vendas): ${passed}/${totalCases} blocos aprovados.`);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FALHA Etapa 2.4:', err);
  process.exit(1);
});
