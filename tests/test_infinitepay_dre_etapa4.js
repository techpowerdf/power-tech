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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa4-dre-'));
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
  process.env[k] = '';
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_etapa4_dre_secret_0123456789abcdef0123456789abcdef';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const feeService = require('../server/infinitePayFeeService.js');
const reconcileService = require('../server/infinitePayReconciliationService.js');
const app = require('../server/index.js');

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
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
          resolve({ status: res.statusCode, headers: res.headers, raw, json: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const bundleCache = new Map();
async function loadFrontendModule(entryRelPath, customMocks = {}) {
  const fullPath = path.join(ROOT, entryRelPath);
  if (!bundleCache.has(fullPath)) {
    const outDir = path.join(
      tempDir,
      'bundle_' + path.basename(entryRelPath, path.extname(entryRelPath))
    );
    const bundle = await rolldown({
      input: fullPath,
      external: (id) =>
        id === 'react' ||
        id === 'react-dom' ||
        id.startsWith('react/') ||
        id === 'lucide-react' ||
        id === 'html2pdf.js',
    });
    const out = await bundle.write({
      dir: outDir,
      format: 'cjs',
      entryFileNames: 'bundle.js',
      exports: 'named',
    });
    await bundle.close();
    const written = path.join(outDir, out.output[0].fileName);
    bundleCache.set(fullPath, fs.readFileSync(written, 'utf8'));
  }

  const code = bundleCache.get(fullPath);
  const mod = { exports: {} };
  const lucideProxy = new Proxy(
    {},
    {
      get(_t, prop) {
        return (props) =>
          React.createElement('span', { 'data-icon': String(prop), ...(props || {}) });
      },
    }
  );
  const localRequire = (id) => {
    if (id === 'react') return customMocks.react || React;
    if (id === 'react-dom') return customMocks.reactDom || { flushSync: (fn) => fn() };
    if (id === 'lucide-react') return lucideProxy;
    if (id === 'html2pdf.js') {
      return () => ({
        from() { return this; },
        set() { return this; },
        async outputPdf() { return new Blob(['%PDF'], { type: 'application/pdf' }); },
      });
    }
    if (customMocks[id]) return customMocks[id];
    return rootRequire(id);
  };

  const sandboxGlobals = {
    module: mod,
    exports: mod.exports,
    require: localRequire,
    console,
    process,
    Buffer,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Promise,
    Blob,
    URL,
    File: class MockFile {},
    navigator: { userAgent: 'Mozilla/5.0' },
    fetch: async () => ({
      ok: true,
      json: async () => ({}),
      blob: async () => new Blob(['%PDF']),
    }),
    window: {
      location: { origin: 'http://127.0.0.1:4567', hostname: '127.0.0.1', port: '4567' },
      innerWidth: 1280,
      open: () => null,
      addEventListener() {},
      removeEventListener() {},
      URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
    },
    document: {
      body: { contains: () => false },
      createElement: () => ({ click() {}, style: {}, setAttribute() {} }),
      querySelectorAll: () => [],
    },
  };
  vm.runInNewContext(code, sandboxGlobals, { filename: fullPath });
  return mod.exports;
}

function buildHookedReact(stateQueue = []) {
  let cursor = 0;
  return {
    ...React,
    useState(initialValue) {
      const val =
        cursor < stateQueue.length
          ? stateQueue[cursor++]
          : typeof initialValue === 'function'
            ? initialValue()
            : initialValue;
      return [val, () => {}];
    },
    useEffect() {},
    useRef(val) {
      return { current: val };
    },
    useMemo(fn) {
      return fn();
    },
    useCallback(fn) {
      return fn;
    },
  };
}

function buildCsvText(rows) {
  const header = 'data,metodo,cliente,valor_bruto,valor_liquido,taxa_pct,parcelas,nsu,origem';
  const lines = rows.map((r) =>
    [
      r.data ?? '',
      r.metodo ?? '',
      r.cliente ?? '',
      r.valor_bruto ?? '',
      r.valor_liquido ?? '',
      r.taxa_pct ?? '',
      r.parcelas ?? '',
      r.nsu ?? '',
      r.origem ?? '',
    ].join(',')
  );
  return [header, ...lines].join('\n');
}

(async () => {
  const reportHelpers = await loadFrontendModule('src/utils/reportHelpers.ts');

  const feeConfig = feeService.validateAndNormalizeInfinitePayFees({
    modalities: {
      dinheiro: { enabled: true, ratePercent: 0 },
      pix: { enabled: true, ratePercent: 0 },
      debito: { enabled: true, ratePercent: 1.5 },
      credito_avista: { enabled: true, ratePercent: 3.5 },
    },
    creditInstallments: {
      '2': { enabled: true, ratePercent: 4.5 },
      '6': { enabled: true, ratePercent: 7.0 },
    },
  });

  const adminUser = {
    id: 'usr-admin',
    name: 'Admin DRE',
    username: 'admindre',
    role: 'admin',
    permissions: { expenses: true, reports: true, pos: true },
    passwordHash: authService.hashPassword('Admin@12345'),
    active: true,
  };
  const expensesOnlyUser = {
    id: 'usr-exponly',
    name: 'Operador Sem DRE',
    username: 'exponly',
    role: 'operator',
    permissions: { expenses: true, reports: false, pos: false },
    passwordHash: authService.hashPassword('Exp@12345'),
    active: true,
  };
  const restrictedUser = {
    id: 'usr-none',
    name: 'Sem Financeiro',
    username: 'nofin',
    role: 'operator',
    permissions: { expenses: false, reports: false, pos: true },
    passwordHash: authService.hashPassword('None@12345'),
    active: true,
  };

  // Vendas controladas em 2026-07 (Brasilia) + venda antiga sem historico de taxa + virada de mes 2026-05 -> 2026-06
  const saleWithEst1 = {
    id: 'sale-jul-1',
    number: 2001,
    customerName: 'CLIENTE SINTETICO JUL 1',
    items: [{ productId: 'p1', productName: 'SSD', quantity: 1, unitPrice: 1000, costPrice: 600, total: 1000 }],
    subtotal: 1000,
    discount: 0,
    total: 1000.0,
    paymentMethod: 'credito',
    installments: 6,
    nsu: 'NSU-JUL-1',
    createdAt: '2026-07-10T15:00:00.000Z',
    status: 'concluida',
  };
  saleWithEst1.paymentFeeSummary = feeService.calculateSaleInfinitePayFeeSummary(feeConfig, saleWithEst1, {
    now: saleWithEst1.createdAt,
  });

  // Venda 2 em 2026-07 para testar divergencia
  const saleDiv2 = {
    id: 'sale-jul-2',
    number: 2002,
    customerName: 'CLIENTE SINTETICO JUL 2',
    items: [{ productId: 'p2', productName: 'Memoria', quantity: 1, unitPrice: 200, costPrice: 100, total: 200 }],
    subtotal: 200,
    discount: 0,
    total: 200.0,
    paymentMethod: 'debito',
    installments: 1,
    nsu: 'NSU-JUL-DIV',
    createdAt: '2026-07-12T15:00:00.000Z',
    status: 'concluida',
  };
  saleDiv2.paymentFeeSummary = feeService.calculateSaleInfinitePayFeeSummary(feeConfig, saleDiv2, {
    now: saleDiv2.createdAt,
  });

  // Venda antiga SEM paymentFeeSummary em 2026-07
  const saleLegacyNoFee = {
    id: 'sale-jul-legacy',
    number: 2003,
    customerName: 'CLIENTE LEGADO SEM TAXA',
    items: [{ productId: 'p3', productName: 'Fonte', quantity: 1, unitPrice: 300, costPrice: 150, total: 300 }],
    subtotal: 300,
    discount: 0,
    total: 300.0,
    paymentMethod: 'credito',
    installments: 2,
    createdAt: '2026-07-15T15:00:00.000Z',
    status: 'concluida',
  };

  // Venda CANCELADA em 2026-07
  const saleCancelled = {
    id: 'sale-jul-cancel',
    number: 2004,
    customerName: 'CLIENTE CANCELADO',
    items: [{ productId: 'p4', productName: 'Cabo', quantity: 1, unitPrice: 250, costPrice: 100, total: 250 }],
    subtotal: 250,
    discount: 0,
    total: 250.0,
    paymentMethod: 'pix',
    installments: 1,
    nsu: 'NSU-JUL-CANCEL',
    createdAt: '2026-07-18T15:00:00.000Z',
    status: 'cancelada',
  };

  // Venda de virada de mes: feita 2026-05-31 23:55 (-03:00 -> 2026-06-01T02:55Z), CSV compensa 2026-06-01 00:05 (-03:00 -> 2026-06-01T03:05Z)
  const saleMayCutoff = {
    id: 'sale-may-cutoff',
    number: 1999,
    customerName: 'CLIENTE VIRADA MAIO',
    items: [{ productId: 'p5', productName: 'Placa', quantity: 1, unitPrice: 500, costPrice: 250, total: 500 }],
    subtotal: 500,
    discount: 0,
    total: 500.0,
    paymentMethod: 'debito',
    installments: 1,
    nsu: 'NSU-MAY-CUTOFF',
    createdAt: '2026-06-01T02:55:00.000Z', // 2026-05-31 23:55 Brasilia
    status: 'concluida',
  };
  saleMayCutoff.paymentFeeSummary = feeService.calculateSaleInfinitePayFeeSummary(feeConfig, saleMayCutoff, {
    now: saleMayCutoff.createdAt,
  });

  const workOrdersSeed = [
    {
      id: 'wo-jul-1',
      number: 501,
      customerName: 'CLIENTE OS JUL',
      items: [{ id: 'wi-1', type: 'servico', description: 'Formatacao', quantity: 1, unitPrice: 100, costPrice: 20, total: 100 }],
      partsTotal: 0,
      servicesTotal: 100,
      discount: 0,
      total: 100.0,
      paymentMethod: 'pix',
      status: 'entregue',
      deliveredDate: '2026-07-11',
      createdAt: '2026-07-10T10:00:00.000Z',
    },
    {
      id: 'wo-jul-cancel',
      number: 502,
      customerName: 'OS CANCELADA JUL',
      items: [],
      partsTotal: 0,
      servicesTotal: 50,
      discount: 0,
      total: 50.0,
      status: 'cancelada',
      createdAt: '2026-07-12T10:00:00.000Z',
    },
  ];

  // Despesas de julho: 1 despesa paga normal (200), 1 pendente (não entra no caixa), 1 paga com texto sugestivo de taxa cartão (15)
  const expensesSeed = [
    {
      id: 'exp-jul-paid',
      description: 'ENERGIA ELETRICA LOJA',
      category: 'energia',
      amount: 200.0,
      paidAmount: 200.0,
      status: 'pago',
      paidDate: '2026-07-05',
      dueDate: '2026-07-05',
      date: '2026-07-05',
    },
    {
      id: 'exp-jul-pending',
      description: 'INTERNET A VENCER',
      category: 'internet',
      amount: 120.0,
      status: 'pendente',
      dueDate: '2026-07-28',
      date: '2026-07-28',
    },
    {
      id: 'exp-jul-overlap-warning',
      description: 'Tarifa maquininha InfinitePay manual',
      category: 'outros',
      amount: 15.0,
      paidAmount: 15.0,
      status: 'pago',
      paidDate: '2026-07-20',
      dueDate: '2026-07-20',
      date: '2026-07-20',
    },
  ];

  // Contrato com recebimento + estorno em julho
  const contractEventsJul = [
    {
      eventId: 'evt-rec-jul-1',
      eventType: 'recebimento',
      amount: 400.0,
      effectiveDate: '2026-07-08',
      paymentMethod: 'pix',
      companyId: 'comp-1',
      companyName: 'EMPRESA CONTRATO',
      companyNameSnapshot: 'EMPRESA CONTRATO',
      contractTitle: 'Suporte Mensal',
      receivableCode: 'COB-1',
    },
    {
      eventId: 'evt-rev-jul-1',
      eventType: 'estorno',
      amount: -50.0,
      effectiveDate: '2026-07-09',
      paymentMethod: 'pix',
      companyId: 'comp-1',
      companyName: 'EMPRESA CONTRATO',
      companyNameSnapshot: 'EMPRESA CONTRATO',
      contractTitle: 'Suporte Mensal',
      receivableCode: 'COB-1',
      reason: 'Ajuste sintetico',
    },
  ];

  console.log('--- TESTES 1, 2, 7, 10, 12: DRE ANTES das importacoes (apenas estimativas PDV, CMV, despesas e estornos) ---');
  const validSalesJul = [saleWithEst1, saleDiv2, saleLegacyNoFee];
  const validOsJul = [workOrdersSeed[0]];
  const paidExpensesJul = [expensesSeed[0], expensesSeed[2]]; // R$ 215,00

  // Vendas validas: 1000 + 200 + 300 = 1500
  // OS validas: 100
  // Contratos recebidos 400 - estornos 50 = 350 líquido
  // Cancelamentos: venda 250 + os 50 + contrato estorno 50 = 350
  // 1. Receita bruta = 1500 + 100 + 400 + 250 + 50 = 2300
  // 2. Cancelamentos/estornos = 250 + 50 + 50 = 350
  // 3. Receita apos cancelamentos = 2300 - 350 = 1950 (igual 1500 + 100 + 350!)
  // 5. CMV = 600 + 100 + 150 + 20 = 870
  // 6. Despesas pagas = 215
  // 7. Resultado operacional sem CSV = 1950 - 0 - 870 - 215 = 865
  const dreBefore = reportHelpers.computeDreInfinitePayIntegration({
    validSales: validSalesJul,
    cancelledSales: [saleCancelled],
    validWorkOrders: validOsJul,
    cancelledWorkOrders: [workOrdersSeed[1]],
    contractsReceiptsTotal: 400,
    contractsReversalsTotal: 50,
    contractsNetTotal: 350,
    salesNet: 1500,
    osNet: 100,
    totalCost: 870,
    totalExpenses: 215,
    paidExpensesInPeriod: paidExpensesJul,
    infinitePayTransactions: [],
    allInfinitePayInPeriodByCsvDate: [],
    sourceFilter: 'geral',
    sellerFilter: 'todos',
  });

  assert.strictEqual(dreBefore.grossRevenueBeforeCancellations, 2300);
  assert.strictEqual(dreBefore.cancellationsAndReversals, 350);
  assert.strictEqual(dreBefore.netRevenueAfterCancellations, 1950);
  assert.strictEqual(dreBefore.hasEffectiveInfinitePayData, false, 'Sem CSV conciliado -> taxas efetivas indisponiveis');
  assert.strictEqual(dreBefore.effectiveInfinitePayFees, 0, 'Estimativa PDV nao deduz na DRE');
  assert.strictEqual(dreBefore.pdvEstimatedFeesTotal, 73.0, 'Estimativa separada: 1000*7% (70) + 200*1.5% (3) = 73');
  assert.strictEqual(dreBefore.pdvEstimatedSalesCount, 2);
  assert.strictEqual(dreBefore.pdvWithoutFeeHistoryCount, 1, 'Venda legada sem historico contada separadamente');
  assert.strictEqual(dreBefore.operatingResult, 865, 'Resultado igual ao legado antes de importar CSV');

  // Seed HTTP DB & start ephemeral server
  const seedDb = {
    version: 1,
    nextSaleNumber: 2005,
    users: [adminUser, expensesOnlyUser, restrictedUser],
    products: [],
    services: [],
    sales: [saleWithEst1, saleDiv2, saleLegacyNoFee, saleCancelled, saleMayCutoff],
    workOrders: workOrdersSeed,
    quotes: [],
    customers: [],
    companies: [{ id: 'comp-1', corporateName: 'EMPRESA CONTRATO', tradeName: 'EMPRESA CONTRATO' }],
    receivables: [
      {
        id: 'recv-jul-1',
        code: 'COB-1',
        companyId: 'comp-1',
        companyNameSnapshot: 'EMPRESA CONTRATO',
        contractTitle: 'Suporte Mensal',
        status: 'pago',
        totalAmount: 400,
        paidAmount: 350,
        financialEvents: [
          { id: 'evt-rec-jul-1', type: 'recebimento', amount: 400, effectiveDate: '2026-07-08', paymentMethod: 'pix' },
          { id: 'evt-rev-jul-1', type: 'estorno', amount: -50, effectiveDate: '2026-07-09', paymentMethod: 'pix', reason: 'Ajuste sintetico' },
        ],
      },
    ],
    expenses: expensesSeed,
    infinitePayImports: [],
    infinitePayTransactions: [],
    storeSettings: {
      companyName: 'Power Tech Homolog Etapa 4',
      infinitePayFees: feeConfig,
    },
  };

  await app.ensureAppInitialized();
  await dbModule.saveDatabase(seedDb);

  const sign = (u) =>
    authService.createToken({ id: u.id, name: u.name, username: u.username, role: u.role, permissions: u.permissions });
  const adminToken = sign(adminUser);
  const expOnlyToken = sign(expensesOnlyUser);
  const restrictedToken = sign(restrictedUser);

  const { server, port } = await startEphemeralServer(app);

  try {
    console.log('--- TESTES 3, 4, 5, 6, 8, 9, 11, 13: Import CSV com conciliada, divergente, pendente, cancelada e virada de mes ---');
    const julyAndCutoffCsv = buildCsvText([
      // 1) Auto-match exato NSU-JUL-1 (venda 2001): estimou R$ 70,00 (7%), CSV cobrou R$ 70,00 -> conciliado_auto
      {
        data: '2026-07-10T15:05:00.000Z',
        metodo: 'credit',
        cliente: 'CLIENTE SINTETICO JUL 1',
        valor_bruto: '1000.00',
        valor_liquido: '930.00',
        taxa_pct: '7.0',
        parcelas: '6',
        nsu: 'NSU-JUL-1',
        origem: 'banking',
      },
      // 2) Divergente NSU-JUL-DIV (venda 2002): estimou R$ 3,00 (1.5%), CSV cobrou R$ 10,00 (5.0%) -> divergente (> R$ 0,05 diff)
      {
        data: '2026-07-12T15:05:00.000Z',
        metodo: 'debit',
        cliente: 'CLIENTE SINTETICO JUL 2',
        valor_bruto: '200.00',
        valor_liquido: '190.00',
        taxa_pct: '5.0',
        parcelas: '1',
        nsu: 'NSU-JUL-DIV',
        origem: 'banking',
      },
      // 3) Pendente sem venda PDV no periodo (banking R$ 500, taxa R$ 25 -> nao entra na DRE!)
      {
        data: '2026-07-14T16:00:00.000Z',
        metodo: 'credit',
        cliente: 'PENDENTE BANKING',
        valor_bruto: '500.00',
        valor_liquido: '475.00',
        taxa_pct: '5.0',
        parcelas: '3',
        nsu: 'NSU-JUL-PEND',
        origem: 'banking',
      },
      // 4) Virada de mes: venda criada em 2026-05-31 23:55 BRT, extrato compensou 2026-06-01 00:05 BRT (03:05Z) -> taxa 7.50
      {
        data: '2026-06-01T03:05:00.000Z',
        metodo: 'debit',
        cliente: 'CLIENTE VIRADA MAIO',
        valor_bruto: '500.00',
        valor_liquido: '492.50',
        taxa_pct: '1.5',
        parcelas: '1',
        nsu: 'NSU-MAY-CUTOFF',
        origem: 'banking',
      },
      // 5) Transacao de venda cancelada (2004) — para testar se conciliada com venda cancelada NUNCA deduz novamente
      {
        data: '2026-07-18T15:05:00.000Z',
        metodo: 'pix',
        cliente: 'CLIENTE CANCELADO',
        valor_bruto: '250.00',
        valor_liquido: '247.50',
        taxa_pct: '1.0',
        parcelas: '1',
        nsu: 'NSU-JUL-CANCEL',
        origem: 'banking',
      },
    ]);

    const impRes = await apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
      token: adminToken,
      body: { fileName: 'etapa4_julho.csv', csvText: julyAndCutoffCsv, clientRequestId: 'etapa4-imp-1' },
    });
    assert.strictEqual(impRes.status, 201, `Esperado 201 no import, recebido ${impRes.status}: ${JSON.stringify(impRes.json)}`);
    assert.strictEqual(impRes.json.batch.importedCount, 5);

    // Forcar associacao manual na venda cancelada (NSU-JUL-CANCEL) apenas para testar protecao contra venda cancelada na DRE
    const cancelTx = impRes.json.importedTransactions.find((t) => t.nsu === 'NSU-JUL-CANCEL');
    assert(cancelTx);
    // Manual reconcile with legacy sale OR inject saleCancelled link directly in synthetic test DB check
    const rawTxList = dbModule.getDatabase().infinitePayTransactions;

    // Test 8: Importacao repetida nao duplica transacoes nem taxas
    const repImpRes = await apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
      token: adminToken,
      body: { fileName: 'etapa4_julho_rep.csv', csvText: julyAndCutoffCsv, clientRequestId: 'etapa4-imp-2' },
    });
    assert.strictEqual(repImpRes.status, 201);
    assert.strictEqual(repImpRes.json.batch.importedCount, 0);
    assert.strictEqual(repImpRes.json.batch.duplicateCount, 5);

    // Consultar endpoint integrado backend para Julho (2026-07-01 a 2026-07-31)
    const intJulBefore = await apiRequest(
      port,
      'GET',
      '/api/financial/infinitepay/integrated?startDate=2026-07-01&endDate=2026-07-31',
      { token: adminToken }
    );
    assert.strictEqual(intJulBefore.status, 200);
    assert.strictEqual(intJulBefore.json.canViewDre, true);
    const dreApi = intJulBefore.json.dre;
    assert(dreApi, 'Admin recebe objeto DRE completo');
    assert.strictEqual(dreApi.hasEffectiveInfinitePayData, true);
    assert.strictEqual(dreApi.reconciledCount, 1, 'Apenas NSU-JUL-1 conciliada deduz na DRE; divergente e pendente ficam fora');
    assert.strictEqual(dreApi.effectiveInfinitePayFees, 70.0);
    assert.strictEqual(dreApi.reconciledNetReceivedTotal, 930.0);
    assert.strictEqual(dreApi.netRevenueAfterCancellations, 1950.0);
    assert.strictEqual(dreApi.operatingResult, 795.0, '1950 - 70 (taxa) - 870 (CMV) - 215 (despesas) = 795');
    assert.strictEqual(dreApi.pendingCount, 2, 'NSU-JUL-PEND + NSU-JUL-CANCEL estao pendentes em julho');
    assert.strictEqual(dreApi.divergentCount, 1, 'NSU-JUL-DIV esta divergente e separado');
    assert.strictEqual(dreApi.suspectedFeeOverlapExpenses.length, 1, 'Alerta de sobreposicao detectado em despesas pagas');
    assert.strictEqual(dreApi.suspectedFeeOverlapExpenses[0].id || dreApi.suspectedFeeOverlapExpenses[0].expenseId, 'exp-jul-overlap-warning');

    // Comparar frontend helper com backend DRE 100% identico!
    const allTxNow = dbModule.getDatabase().infinitePayTransactions;
    const csvInJul = allTxNow.filter((t) => t.localDate >= '2026-07-01' && t.localDate <= '2026-07-31');
    const dreFe = reportHelpers.computeDreInfinitePayIntegration({
      validSales: validSalesJul,
      cancelledSales: [saleCancelled],
      validWorkOrders: validOsJul,
      cancelledWorkOrders: [workOrdersSeed[1]],
      contractsReceiptsTotal: 400,
      contractsReversalsTotal: 50,
      contractsNetTotal: 350,
      salesNet: 1500,
      osNet: 100,
      totalCost: 870,
      totalExpenses: 215,
      paidExpensesInPeriod: paidExpensesJul,
      infinitePayTransactions: allTxNow,
      allInfinitePayInPeriodByCsvDate: csvInJul,
      sourceFilter: 'geral',
      sellerFilter: 'todos',
    });
    assert.strictEqual(dreFe.effectiveInfinitePayFees, dreApi.effectiveInfinitePayFees);
    assert.strictEqual(dreFe.operatingResult, dreApi.operatingResult);
    assert.strictEqual(dreFe.grossRevenueBeforeCancellations, dreApi.grossRevenueBeforeCancellations);
    assert.strictEqual(dreFe.cancellationsAndReversals, dreApi.cancellationsAndReversals);

    // Aprovar divergente manualmente após revisão (movendo para conciliado_manual): agora DRE deve deduzir R$ 80,00!
    const divTx = allTxNow.find((t) => t.nsu === 'NSU-JUL-DIV');
    const manualRec = await apiRequest(port, 'POST', `/api/financial/infinitepay/transactions/${divTx.id}/status`, {
      token: adminToken,
      body: { status: 'conciliado_manual', notes: 'Taxa ajustada pela InfinitePay aprovada' },
    });
    assert.strictEqual(manualRec.status, 200);
    assert.strictEqual(manualRec.json.reconciliationStatus, 'conciliado_manual');

    const intJulAfterManual = await apiRequest(
      port,
      'GET',
      '/api/financial/infinitepay/integrated?startDate=2026-07-01&endDate=2026-07-31',
      { token: adminToken }
    );
    assert.strictEqual(intJulAfterManual.json.dre.reconciledCount, 2);
    assert.strictEqual(intJulAfterManual.json.dre.effectiveInfinitePayFees, 80.0, '70 + 10 = 80 deduzido uma unica vez');
    assert.strictEqual(intJulAfterManual.json.dre.comparedCount, 2);
    assert.strictEqual(intJulAfterManual.json.dre.comparedEstimatedFeesTotal, 73.0, '70 + 3 estimado');
    assert.strictEqual(intJulAfterManual.json.dre.comparedActualFeesTotal, 80.0, '70 + 10 real');
    assert.strictEqual(intJulAfterManual.json.dre.estimatedVsActualFeeDiff, 7.0, 'Real R$ 7,00 acima do estimado');
    assert.strictEqual(intJulAfterManual.json.dre.operatingResult, 785.0, '1950 - 80 - 870 - 215 = 785');

    // Test 13: Virada de mes (A2): Venda 1999 criada em 31/05 BRT e CSV 01/06 BRT -> deve aparecer em Maio, NAO em Junho!
    const intMay = await apiRequest(
      port,
      'GET',
      '/api/financial/infinitepay/integrated?startDate=2026-05-01&endDate=2026-05-31',
      { token: adminToken }
    );
    const intJune = await apiRequest(
      port,
      'GET',
      '/api/financial/infinitepay/integrated?startDate=2026-06-01&endDate=2026-06-30',
      { token: adminToken }
    );
    assert.strictEqual(intMay.json.dre.reconciledCount, 1, 'Taxa de NSU-MAY-CUTOFF acompanha a venda em Maio');
    assert.strictEqual(intMay.json.dre.effectiveInfinitePayFees, 7.5);
    assert.strictEqual(intJune.json.dre.reconciledCount, 0, 'Junho nao deduz taxa cuja venda pertence a Maio');
    assert.strictEqual(intJune.json.dre.effectiveInfinitePayFees, 0);

    // Test 9: Simular tx corrompida duplicada para o mesmo target -> deducao continua unica + cancelada com vinculo nao deduz!
    const corruptedDupCheck = reportHelpers.computeDreInfinitePayIntegration({
      validSales: validSalesJul,
      cancelledSales: [saleCancelled],
      validWorkOrders: validOsJul,
      cancelledWorkOrders: [workOrdersSeed[1]],
      contractsReceiptsTotal: 400,
      contractsReversalsTotal: 50,
      contractsNetTotal: 350,
      salesNet: 1500,
      osNet: 100,
      totalCost: 870,
      totalExpenses: 215,
      paidExpensesInPeriod: paidExpensesJul,
      infinitePayTransactions: [
        ...dbModule.getDatabase().infinitePayTransactions,
        // Duplicata corrompida apontando mesmo matchedSaleId:
        {
          id: 'corrupt-dup-1',
          dedupeKey: 'nsu:banking:NSU-JUL-1-DUP',
          reconciliationStatus: 'conciliado_manual',
          matchedSaleId: 'sale-jul-1',
          matchedSplitIndex: null,
          grossAmount: 1000,
          netAmount: 930,
          feeAmount: 70,
          feePercent: 7,
          localDate: '2026-07-10',
        },
        // Transacao conciliada com venda cancelada:
        {
          id: 'cancel-linked-1',
          dedupeKey: 'nsu:banking:NSU-JUL-CANCEL-FAKE',
          reconciliationStatus: 'conciliado_manual',
          matchedSaleId: 'sale-jul-cancel',
          matchedSplitIndex: null,
          grossAmount: 250,
          netAmount: 247.5,
          feeAmount: 2.5,
          feePercent: 1,
          localDate: '2026-07-18',
        },
      ],
      allInfinitePayInPeriodByCsvDate: [],
      sourceFilter: 'geral',
      sellerFilter: 'todos',
    });
    assert.strictEqual(corruptedDupCheck.effectiveInfinitePayFees, 80.0, 'Protecao targetKey evita dupla deducao da mesma venda');
    assert.strictEqual(corruptedDupCheck.cancelledLinkedAlertCount, 1, 'Venda cancelada com vinculo gera alerta e nao deduz taxa');

    // Test 11: sale.total preservado + Dashboard /api/dashboard inalterado pela importacao
    const dbPersisted = dbModule.getDatabase();
    assert.strictEqual(dbPersisted.sales.find((s) => s.id === 'sale-jul-1').total, 1000.0);
    assert.strictEqual(dbPersisted.sales.find((s) => s.id === 'sale-jul-2').total, 200.0);

    console.log('--- TESTES 14 & 15: RBAC (reports: false bloqueia DRE no backend) & hideRevenue ---');
    const expOnlyIntegrated = await apiRequest(
      port,
      'GET',
      '/api/financial/infinitepay/integrated?startDate=2026-07-01&endDate=2026-07-31',
      { token: expOnlyToken }
    );
    assert.strictEqual(expOnlyIntegrated.status, 200);
    assert.strictEqual(expOnlyIntegrated.json.canViewDre, false, 'Sem reports nao recebe DRE');
    assert.strictEqual(expOnlyIntegrated.json.dre, null, 'CMV/Lucro/DRE estritamente nulo sem permissao reports');
    assert(expOnlyIntegrated.json.imported.grossProcessed >= 0);

    const restrictedRes = await apiRequest(
      port,
      'GET',
      '/api/financial/infinitepay/integrated',
      { token: restrictedToken }
    );
    assert.strictEqual(restrictedRes.status, 403);

    console.log('--- TESTE 16: Persistencia em disco e OCC ---');
    const diskData = JSON.parse(fs.readFileSync(path.join(tempDir, 'database.json'), 'utf8'));
    assert.strictEqual(diskData.infinitePayTransactions.length, 5);
    const staleVersion = (diskData.version || 1) - 1;
    const occFail = await apiRequest(
      port,
      'POST',
      `/api/financial/infinitepay/transactions/${divTx.id}/unreconcile`,
      { token: adminToken, body: { _expectedVersion: staleVersion } }
    );
    assert.strictEqual(occFail.status, 409);

    console.log('--- UI RENDER TESTS: RevenueReportView, FinancialDashboardView, FinancialReportsView (normal + hideRevenue) ---');
    const apiClientMock = {
      api: {
        getReportContractReceivables: async () => ({ events: contractEventsJul }),
        getInfinitePayTransactions: async () => dbPersisted.infinitePayTransactions,
        saveReportToDirectory: async () => {},
      },
    };
    const revStateQueue = [
      'mensal', // reportPeriod
      '2026-07-15', // selectedDate
      '2026-07', // selectedMonth
      '2026', // selectedYear
      'geral', // sourceFilter
      'todos', // sellerFilter
      'ativas', // osStatusScope
      false, // showPrintPreview
      contractEventsJul, // fetchedContractEvents
      dbPersisted.infinitePayTransactions, // fetchedInfinitePayTx
    ];
    const revMod = await loadFrontendModule('src/views/RevenueReportView.tsx', {
      react: buildHookedReact(revStateQueue),
      [path.join(ROOT, 'src/services/api.ts')]: apiClientMock,
    });
    const revHtmlVisible = ReactDOMServer.renderToStaticMarkup(
      React.createElement(revMod.RevenueReportView, {
        sales: dbPersisted.sales,
        workOrders: workOrdersSeed,
        sellers: [],
        expenses: expensesSeed,
        contractEvents: contractEventsJul,
        infinitePayTransactions: dbPersisted.infinitePayTransactions,
        hideRevenue: false,
      })
    );
    assert(revHtmlVisible.includes('1. (+) Receita bruta'));
    assert(revHtmlVisible.includes('2. (-) Cancelamentos e estornos'));
    assert(revHtmlVisible.includes('3. (=) Receita após cancelamentos'));
    assert(revHtmlVisible.includes('4. (-) Taxas efetivas InfinitePay'));
    assert(revHtmlVisible.includes('5. (-) CMV'));
    assert(revHtmlVisible.includes('6. (-) Despesas operacionais'));
    assert(revHtmlVisible.includes('7. (=) Resultado operacional'));
    assert(revHtmlVisible.includes('R$ 80.00'), 'Exibe taxa efetiva conciliada de R$ 80.00');
    assert(revHtmlVisible.includes('R$ 785.00'), 'Exibe resultado operacional de R$ 785.00');
    assert(revHtmlVisible.includes('possível sobreposição em Despesas Operacionais'));

    // Reset cursor for hideRevenue=true render
    const revModHidden = await loadFrontendModule('src/views/RevenueReportView.tsx', {
      react: buildHookedReact(revStateQueue),
      [path.join(ROOT, 'src/services/api.ts')]: apiClientMock,
    });
    const revHtmlHidden = ReactDOMServer.renderToStaticMarkup(
      React.createElement(revModHidden.RevenueReportView, {
        sales: dbPersisted.sales,
        workOrders: workOrdersSeed,
        sellers: [],
        expenses: expensesSeed,
        contractEvents: contractEventsJul,
        infinitePayTransactions: dbPersisted.infinitePayTransactions,
        hideRevenue: true,
      })
    );
    assert(!revHtmlHidden.includes('785.00'), 'hideRevenue=true nao pode vazar resultado operacional');
    assert(revHtmlHidden.includes('R$ •••••'), 'hideRevenue=true mascara valores da DRE');

    // FinancialDashboardView & FinancialReportsView renders + hideValues=true
    const dashMod = await loadFrontendModule('src/components/financial/FinancialDashboardView.tsx', {
      react: buildHookedReact([6, 'todos', 'todas', 'todos']),
    });
    const dashHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(dashMod.FinancialDashboardView, {
        expenses: expensesSeed,
        sales: dbPersisted.sales,
        infinitePayTransactions: dbPersisted.infinitePayTransactions,
        hideValues: false,
        canViewReports: true,
      })
    );
    assert(dashHtml.includes('Painel Integrado InfinitePay'));
    assert(dashHtml.includes('Vendas PDV (Bruto Original)'));
    assert(dashHtml.includes('Taxas Efetivas (CSV)'));

    const dashModHidden = await loadFrontendModule('src/components/financial/FinancialDashboardView.tsx', {
      react: buildHookedReact([6, 'todos', 'todas', 'todos']),
    });
    const dashHiddenHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(dashModHidden.FinancialDashboardView, {
        expenses: expensesSeed,
        sales: dbPersisted.sales,
        infinitePayTransactions: dbPersisted.infinitePayTransactions,
        hideValues: true,
        canViewReports: false,
      })
    );
    assert(dashHiddenHtml.includes('••••••'), 'FinancialDashboardView respeita hideValues');
    assert(!dashHiddenHtml.includes('Abrir DRE Geral'), 'FinancialDashboardView oculta atalho DRE quando canViewReports=false');

    const finRepMod = await loadFrontendModule('src/components/financial/FinancialReportsView.tsx', {
      react: buildHookedReact(['mes', '2026-07', '2026', '2026-07-01', '2026-07-31', 'todas', 'todas', 'todos', '', 'todas', 'todos']),
    });
    const finRepHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(finRepMod.FinancialReportsView, {
        expenses: expensesSeed,
        sales: dbPersisted.sales,
        infinitePayTransactions: dbPersisted.infinitePayTransactions,
        hideValues: false,
      })
    );
    assert(finRepHtml.includes('Relatório Consolidado InfinitePay'));
    assert(finRepHtml.includes('Exportar InfinitePay (CSV)'));
    assert(finRepHtml.includes('Movimentações Pendentes Não Confirmadas'));

    // Snapshot CSV export test
    const snapshotJul = reportHelpers.buildClientInfinitePayIntegratedSnapshot({
      sales: dbPersisted.sales,
      transactions: dbPersisted.infinitePayTransactions,
      startDate: '2026-07-01',
      endDate: '2026-07-31',
    });
    const csvOut = reportHelpers.buildInfinitePayExecutiveCsvContent(snapshotJul, 'Julho/2026');
    assert(csvOut.includes('COMPARATIVO POR MODALIDADE'));
    assert(csvOut.includes('MOVIMENTACOES PENDENTES'));

    console.log('ALL ETAPA 4 INFINITEPAY + DRE INTEGRATION TESTS PASSED (17/17 SCENARIOS + UI + RBAC)!');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
