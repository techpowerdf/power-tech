const assert = require('assert');
const crypto = require('crypto');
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa3-reconcile-'));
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
process.env.JWT_SECRET = 'isolated_etapa3_reconciliation_secret_0123456789abcdef0123456789';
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
        from() {
          return this;
        },
        set() {
          return this;
        },
        async outputPdf() {
          return new Blob(['%PDF'], { type: 'application/pdf' });
        },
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
      createElement: () => ({ click() {}, style: {} }),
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

function seedIsolatedDatabase() {
  const feeConfig = feeService.validateAndNormalizeInfinitePayFees({
    modalities: {
      dinheiro: { enabled: true, ratePercent: 0 },
      pix: { enabled: true, ratePercent: 0 },
      debito: { enabled: true, ratePercent: 1.5 },
      credito_avista: { enabled: true, ratePercent: 3.5 },
    },
    creditInstallments: {
      '2': { enabled: true, ratePercent: 4.5 },
      '3': { enabled: true, ratePercent: 5.0 },
      '6': { enabled: true, ratePercent: 7.0 },
      '10': { enabled: true, ratePercent: 10.5 },
    },
  });

  const adminUser = {
    id: 'user-admin',
    name: 'Admin Financeiro',
    username: 'adminfin',
    role: 'admin',
    permissions: {
      pos: true,
      expenses: true,
      reports: true,
      settings: true,
      hideRevenue: false,
    },
    passwordHash: authService.hashPassword('Admin@12345'),
    active: true,
  };
  const expensesUser = {
    id: 'user-expenses',
    name: 'Operador Financeiro',
    username: 'opfin',
    role: 'operator',
    permissions: {
      pos: false,
      expenses: true,
      reports: false,
      settings: false,
      hideRevenue: false,
    },
    passwordHash: authService.hashPassword('Exp@12345'),
    active: true,
  };
  const reportsOnlyUser = {
    id: 'user-reports',
    name: 'Leitor Relatorios',
    username: 'leitorrep',
    role: 'operator',
    permissions: {
      pos: false,
      expenses: false,
      reports: true,
      settings: false,
      hideRevenue: false,
    },
    passwordHash: authService.hashPassword('Rep@12345'),
    active: true,
  };
  const restrictedUser = {
    id: 'user-none',
    name: 'Sem Acesso Financeiro',
    username: 'semfin',
    role: 'operator',
    permissions: {
      pos: true,
      expenses: false,
      reports: false,
      settings: false,
      hideRevenue: false,
    },
    passwordHash: authService.hashPassword('None@12345'),
    active: true,
  };

  // Seed synthetic PDV sales to test auto-reconciliation, ambiguous refusal, divergent fee, manual & DRE integrity
  const rawSyntheticSales = [
    {
      id: 'sale-nsu-1001',
      number: 1001,
      customerName: 'CLIENTE SINTETICO A',
      items: [{ productId: 'p1', productName: 'Item A', quantity: 1, unitPrice: 100, costPrice: 60, total: 100 }],
      subtotal: 100,
      discount: 0,
      total: 100.0,
      paymentMethod: 'debito',
      installments: 1,
      nsu: 'NSU-EXACT-1001',
      createdAt: '2026-06-01T14:00:00.000Z',
      status: 'concluida',
    },
    {
      id: 'sale-match-1002',
      number: 1002,
      customerName: 'CLIENTE SINTETICO B',
      items: [{ productId: 'p2', productName: 'Item B', quantity: 1, unitPrice: 600, costPrice: 300, total: 600 }],
      subtotal: 600,
      discount: 0,
      total: 600.0,
      paymentMethod: 'credito',
      installments: 6,
      createdAt: '2026-06-02T15:00:00.000Z',
      status: 'concluida',
    },
    {
      id: 'sale-divergent-1003',
      number: 1003,
      customerName: 'CLIENTE SINTETICO C',
      items: [{ productId: 'p3', productName: 'Item C', quantity: 1, unitPrice: 200, costPrice: 100, total: 200 }],
      subtotal: 200,
      discount: 0,
      total: 200.0,
      paymentMethod: 'credito',
      installments: 2,
      createdAt: '2026-06-03T16:00:00.000Z',
      status: 'concluida',
    },
    // Ambiguous pair: two identical credit 1x sales of R$ 250.00 on same day without NSU
    {
      id: 'sale-ambig-1004',
      number: 1004,
      customerName: 'CLIENTE SINTETICO D1',
      items: [{ productId: 'p4', productName: 'Item D1', quantity: 1, unitPrice: 250, costPrice: 120, total: 250 }],
      subtotal: 250,
      discount: 0,
      total: 250.0,
      paymentMethod: 'credito',
      installments: 1,
      createdAt: '2026-06-04T12:00:00.000Z',
      status: 'concluida',
    },
    {
      id: 'sale-ambig-1005',
      number: 1005,
      customerName: 'CLIENTE SINTETICO D2',
      items: [{ productId: 'p5', productName: 'Item D2', quantity: 1, unitPrice: 250, costPrice: 120, total: 250 }],
      subtotal: 250,
      discount: 0,
      total: 250.0,
      paymentMethod: 'credito',
      installments: 1,
      createdAt: '2026-06-04T13:00:00.000Z',
      status: 'concluida',
    },
    // Method mismatch test: PDV is PIX R$ 333.33, CSV will be DEBIT R$ 333.33 -> must NOT auto-match
    {
      id: 'sale-method-1006',
      number: 1006,
      customerName: 'CLIENTE SINTETICO E',
      items: [{ productId: 'p6', productName: 'Item E', quantity: 1, unitPrice: 333.33, costPrice: 150, total: 333.33 }],
      subtotal: 333.33,
      discount: 0,
      total: 333.33,
      paymentMethod: 'pix',
      installments: 1,
      createdAt: '2026-06-05T15:00:00.000Z',
      status: 'concluida',
    },
    // Split payment sale (NSU on split)
    {
      id: 'sale-split-1007',
      number: 1007,
      customerName: 'CLIENTE SINTETICO SPLIT',
      items: [{ productId: 'p7', productName: 'Item F', quantity: 1, unitPrice: 400, costPrice: 200, total: 400 }],
      subtotal: 400,
      discount: 0,
      total: 400.0,
      paymentMethod: 'misto',
      installments: 1,
      paymentSplits: [
        { method: 'pix', amount: 150.0, installments: 1 },
        { method: 'credito', amount: 250.0, installments: 3, nsu: 'NSU-SPLIT-1007' },
      ],
      createdAt: '2026-06-06T16:00:00.000Z',
      status: 'concluida',
    },
  ];
  const syntheticSales = rawSyntheticSales.map((s) => ({
    ...s,
    paymentFeeSummary: feeService.calculateSaleInfinitePayFeeSummary(feeConfig, s, { now: s.createdAt }),
  }));

  const seed = {
    version: 1,
    nextSaleNumber: 1008,
    users: [adminUser, expensesUser, reportsOnlyUser, restrictedUser],
    products: [],
    services: [],
    sales: syntheticSales,
    workOrders: [],
    quotes: [],
    customers: [],
    expenses: [
      {
        id: 'exp-seed-1',
        description: 'ALUGUEL SINTETICO',
        category: 'Fixo',
        amount: 500.0,
        date: '2026-06-01',
        status: 'pago',
      },
    ],
    infinitePayImports: [],
    infinitePayTransactions: [],
    settings: {
      companyName: 'Power Tech Homolog Teste',
      infinitePayFees: feeConfig,
    },
  };

  dbModule.ensureDatabaseLoaded();
  return { seed, users: { adminUser, expensesUser, reportsOnlyUser, restrictedUser }, syntheticSales };
}

(async () => {
  const { seed, users, syntheticSales } = seedIsolatedDatabase();
  const dbPath = path.join(tempDir, 'database.json');
  fs.writeFileSync(dbPath, JSON.stringify(seed, null, 2));
  // Reset singleton db cache if loaded with defaults
  if (typeof dbModule.reloadLocalDatabase === 'function') {
    dbModule.reloadLocalDatabase();
  } else {
    // Save via saveDatabase so dbModule in-memory object matches seed
    await dbModule.saveDatabase(seed);
  }

  const signUser = (u) =>
    authService.createToken({
      id: u.id,
      name: u.name,
      username: u.username,
      role: u.role,
      permissions: u.permissions,
    });
  const adminToken = signUser(users.adminUser);
  const expensesToken = signUser(users.expensesUser);
  const reportsToken = signUser(users.reportsOnlyUser);
  const restrictedToken = signUser(users.restrictedUser);

  const { server, port } = await startEphemeralServer(app);

  try {
    console.log('--- TESTES 1 & 2: Leitura do CSV real (se disponivel) + referencia e previas sem mutacao ---');
    const desktopCsvPath = path.join(os.homedir(), 'Desktop', 'relatorio_vendas.csv');
    if (fs.existsSync(desktopCsvPath)) {
      const realCsvText = fs.readFileSync(desktopCsvPath, 'utf8');
      const realPreview = await apiRequest(port, 'POST', '/api/financial/infinitepay/preview', {
        token: adminToken,
        body: { fileName: 'relatorio_vendas.csv', csvText: realCsvText },
      });
      assert.strictEqual(realPreview.status, 200);
      assert.strictEqual(realPreview.json.totalDataRows, 246, 'CSV real deve possuir 246 linhas de dados');
      assert.strictEqual(realPreview.json.validCount, 246, 'CSV real deve possuir 246 linhas validas na previa');
      assert.strictEqual(realPreview.json.duplicateCount, 0);
      assert.strictEqual(realPreview.json.invalidCount, 0);
      assert.strictEqual(realPreview.json.byOrigin.banking.count, 245, '245 registros banking');
      assert.strictEqual(realPreview.json.byOrigin.pdv.count, 1, '1 registro pdv');
      assert.strictEqual(realPreview.json.summary.grossTotal, 93689.27, 'Bruto de referencia exato R$ 93.689,27');
      assert.strictEqual(realPreview.json.summary.netTotal, 90664.82, 'Liquido de referencia exato R$ 90.664,82');
      assert.strictEqual(realPreview.json.summary.feeTotal, 3024.45, 'Diferenca de referencia exata R$ 3.024,45');
      assert(realPreview.json.summary.weightedEffectiveFeePercent > 3.2 && realPreview.json.summary.weightedEffectiveFeePercent < 3.3);
      assert.strictEqual(dbModule.getDatabase().infinitePayTransactions.length, 0, 'Preview nao pode persistir no banco');
      console.log('OK: CSV real validado via preview com totais exatos e 0 mutacoes.');
    }

    console.log('--- TESTES 7, 8, 9, 10: Validacao cabecalho, extensao, datas/valores invalidos e falha parcial ---');
    const badExt = await apiRequest(port, 'POST', '/api/financial/infinitepay/preview', {
      token: adminToken,
      body: { fileName: 'relatorio.xlsx', csvText: buildCsvText([]) },
    });
    assert.strictEqual(badExt.status, 400);
    assert.strictEqual(badExt.json.code, 'INVALID_CSV_EXTENSION');

    const badHeaders = await apiRequest(port, 'POST', '/api/financial/infinitepay/preview', {
      token: adminToken,
      body: { fileName: 'broken.csv', csvText: 'data,metodo,cliente\n2026-06-01T10:00:00Z,pix,X' },
    });
    assert.strictEqual(badHeaders.status, 400);
    assert.strictEqual(badHeaders.json.code, 'INVALID_CSV_HEADER');

    const partialInvalidCsv = buildCsvText([
      // Valid 1 (debit NSU auto-match sale 1001)
      {
        data: '2026-06-01T14:05:00.000Z',
        metodo: 'debit',
        cliente: 'SYNTH CLIENT 1',
        valor_bruto: '100.00',
        valor_liquido: '98.50',
        taxa_pct: '1.5',
        parcelas: '1',
        nsu: 'NSU-EXACT-1001',
        origem: 'banking',
      },
      // Invalid data
      {
        data: 'not-a-date',
        metodo: 'pix',
        cliente: 'BAD DATE',
        valor_bruto: '50.00',
        valor_liquido: '50.00',
        taxa_pct: '0',
        parcelas: '1',
        nsu: 'NSU-BAD-1',
        origem: 'banking',
      },
      // Invalid negative / net > gross
      {
        data: '2026-06-01T14:10:00.000Z',
        metodo: 'credit',
        cliente: 'NET GT GROSS',
        valor_bruto: '50.00',
        valor_liquido: '60.00',
        taxa_pct: '1.0',
        parcelas: '1',
        nsu: 'NSU-BAD-2',
        origem: 'banking',
      },
      // Invalid taxa > 100%
      {
        data: '2026-06-01T14:11:00.000Z',
        metodo: 'credit',
        cliente: 'TAXA > 100',
        valor_bruto: '100.00',
        valor_liquido: '0.00',
        taxa_pct: '120',
        parcelas: '2',
        nsu: 'NSU-BAD-3',
        origem: 'banking',
      },
      // Invalid method
      {
        data: '2026-06-01T14:12:00.000Z',
        metodo: 'boleto',
        cliente: 'BAD METHOD',
        valor_bruto: '100.00',
        valor_liquido: '98.00',
        taxa_pct: '2.0',
        parcelas: '1',
        nsu: 'NSU-BAD-4',
        origem: 'banking',
      },
    ]);

    const partialPreview = await apiRequest(port, 'POST', '/api/financial/infinitepay/preview', {
      token: adminToken,
      body: { fileName: 'parcial.csv', csvText: partialInvalidCsv },
    });
    assert.strictEqual(partialPreview.status, 200);
    assert.strictEqual(partialPreview.json.validCount, 1);
    assert.strictEqual(partialPreview.json.invalidCount, 4);
    assert.strictEqual(partialPreview.json.duplicateCount, 0);

    console.log('--- TESTES 3, 4, 5, 6, 11, 12, 13, 14, 15, 16, 17: Import, dupes, sem NSU, pdv/banking, conciliacao, auditoria & DRE ---');
    const mixedBatchCsv = buildCsvText([
      // 1) NSU exact auto match sale 1001
      {
        data: '2026-06-01T14:05:00.000Z',
        metodo: 'debit',
        cliente: 'SYNTH CLIENT 1',
        valor_bruto: '100.00',
        valor_liquido: '98.50',
        taxa_pct: '1.5',
        parcelas: '1',
        nsu: 'NSU-EXACT-1001',
        origem: 'banking',
      },
      // 2) Safe heuristic unique match with sale 1002 (600 credit 6x within 24h)
      {
        data: '2026-06-02T15:02:00.000Z',
        metodo: 'credit',
        cliente: 'SYNTH CLIENT 2',
        valor_bruto: '600.00',
        valor_liquido: '558.00',
        taxa_pct: '7.0',
        parcelas: '6',
        nsu: 'NSU-HEUR-1002',
        origem: 'banking',
      },
      // 3) Fee divergent auto match with sale 1003 (200 credit 2x: expected 9.00 fee -> CSV charged 15.00 fee)
      {
        data: '2026-06-03T16:02:00.000Z',
        metodo: 'credit',
        cliente: 'SYNTH CLIENT 3',
        valor_bruto: '200.00',
        valor_liquido: '185.00',
        taxa_pct: '7.5',
        parcelas: '2',
        nsu: 'NSU-DIV-1003',
        origem: 'banking',
      },
      // 4) Ambiguous match (matches both 1004 & 1005) -> MUST STAY 'pendente'
      {
        data: '2026-06-04T12:30:00.000Z',
        metodo: 'credit',
        cliente: 'SYNTH AMBIG',
        valor_bruto: '250.00',
        valor_liquido: '241.25',
        taxa_pct: '3.5',
        parcelas: '1',
        nsu: 'NSU-AMBIG-1',
        origem: 'banking',
      },
      // 5) Method mismatch with sale 1006 (sale=pix, csv=debit) -> MUST STAY 'pendente'
      {
        data: '2026-06-05T15:10:00.000Z',
        metodo: 'debit',
        cliente: 'SYNTH MISMATCH',
        valor_bruto: '333.33',
        valor_liquido: '328.33',
        taxa_pct: '1.5',
        parcelas: '1',
        nsu: 'NSU-MISMATCH-1',
        origem: 'banking',
      },
      // 6) Split sale NSU match with sale 1007 split[1]
      {
        data: '2026-06-06T16:05:00.000Z',
        metodo: 'credit',
        cliente: 'SYNTH SPLIT',
        valor_bruto: '250.00',
        valor_liquido: '237.50',
        taxa_pct: '5.0',
        parcelas: '3',
        nsu: 'NSU-SPLIT-1007',
        origem: 'banking',
      },
      // 7) PIX without sale match
      {
        data: '2026-06-07T10:00:00.000Z',
        metodo: 'pix',
        cliente: 'SYNTH PIX',
        valor_bruto: '80.00',
        valor_liquido: '80.00',
        taxa_pct: '0.0',
        parcelas: '1',
        nsu: 'NSU-PIX-80',
        origem: 'banking',
      },
      // 8) Money + PDV origin + EMPTY NSU
      {
        data: '2026-06-08T11:00:00.000Z',
        metodo: 'money',
        cliente: 'BALCAO DINHEIRO',
        valor_bruto: '150.00',
        valor_liquido: '150.00',
        taxa_pct: '0.0',
        parcelas: '1',
        nsu: '',
        origem: 'pdv',
      },
      // 9) Intra-file DUPLICATE of row 1 (same NSU + origin)
      {
        data: '2026-06-01T14:05:00.000Z',
        metodo: 'debit',
        cliente: 'SYNTH CLIENT 1',
        valor_bruto: '100.00',
        valor_liquido: '98.50',
        taxa_pct: '1.5',
        parcelas: '1',
        nsu: 'NSU-EXACT-1001',
        origem: 'banking',
      },
      // 10) Intra-file DUPLICATE of empty-NSU row 8 (even with slight whitespace/case diff on cliente!)
      {
        data: '2026-06-08T11:00:00.000Z',
        metodo: 'money',
        cliente: 'balcao dinheiro',
        valor_bruto: '150.00',
        valor_liquido: '150.00',
        taxa_pct: '0.0',
        parcelas: '1',
        nsu: '',
        origem: 'pdv',
      },
      // 11) Partial invalid row inside mixed batch
      {
        data: '2026-06-08T11:05:00.000Z',
        metodo: 'credit',
        cliente: 'INVALID PARCELAS',
        valor_bruto: '100.00',
        valor_liquido: '95.00',
        taxa_pct: '5.0',
        parcelas: '0',
        nsu: 'NSU-BAD-PARC',
        origem: 'banking',
      },
    ]);

    const dashboardBefore = await apiRequest(port, 'GET', '/api/dashboard', { token: adminToken });
    const dreBefore = await apiRequest(port, 'GET', '/api/reports/contract-receivables', { token: adminToken });
    const salesCountBefore = dbModule.getDatabase().sales.length;

    const reqId1 = 'import-req-batch-1';
    const importRes1 = await apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
      token: adminToken,
      body: { fileName: 'lote_misto.csv', csvText: mixedBatchCsv, clientRequestId: reqId1 },
    });
    assert.strictEqual(importRes1.status, 201);
    assert.strictEqual(importRes1.json.idempotentReplay, false);
    assert.strictEqual(importRes1.json.batch.importedCount, 8, '8 linhas validas unicas importadas');
    assert.strictEqual(importRes1.json.batch.duplicateCount, 2, '2 duplicadas intra-arquivo detectadas');
    assert.strictEqual(importRes1.json.batch.invalidCount, 1, '1 linha invalida ignorada sem abortar');

    // Idempotent replay with same clientRequestId
    const replayRes = await apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
      token: adminToken,
      body: { fileName: 'lote_misto.csv', csvText: mixedBatchCsv, clientRequestId: reqId1 },
    });
    assert.strictEqual(replayRes.status, 200);
    assert.strictEqual(replayRes.json.idempotentReplay, true);
    assert.strictEqual(replayRes.json.batch.id, importRes1.json.batch.id);

    // Idempotency conflict with same key & different payload
    const conflictIdem = await apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
      token: adminToken,
      body: { fileName: 'outro.csv', csvText: partialInvalidCsv, clientRequestId: reqId1 },
    });
    assert.strictEqual(conflictIdem.status, 409);
    assert.strictEqual(conflictIdem.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

    // Test 3: Re-import exact same CSV with NEW clientRequestId -> 0 imported, 10 duplicates ( cross + intra )
    const reimportRes = await apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
      token: adminToken,
      body: { fileName: 'lote_misto_repetido.csv', csvText: mixedBatchCsv, clientRequestId: 'import-req-batch-2' },
    });
    assert.strictEqual(reimportRes.status, 201);
    assert.strictEqual(reimportRes.json.batch.importedCount, 0);
    assert.strictEqual(reimportRes.json.batch.duplicateCount, 10);
    assert.strictEqual(reimportRes.json.batch.invalidCount, 1);

    // Verify DB & auto-reconciliation results
    const allTxRes = await apiRequest(port, 'GET', '/api/financial/infinitepay/transactions', { token: adminToken });
    assert.strictEqual(allTxRes.status, 200);
    assert.strictEqual(allTxRes.json.length, 8);

    const byNsu = (nsu) => allTxRes.json.find((t) => t.nsu === nsu);
    const tx1 = byNsu('NSU-EXACT-1001');
    const tx2 = byNsu('NSU-HEUR-1002');
    const tx3 = byNsu('NSU-DIV-1003');
    const txAmbig = byNsu('NSU-AMBIG-1');
    const txMismatch = byNsu('NSU-MISMATCH-1');
    const txSplit = byNsu('NSU-SPLIT-1007');
    const txPix = byNsu('NSU-PIX-80');
    const txNoNsu = allTxRes.json.find((t) => !t.nsu && t.origem === 'pdv');

    assert.strictEqual(tx1.reconciliationStatus, 'conciliado_auto');
    assert.strictEqual(tx1.matchedSaleId, 'sale-nsu-1001');
    assert.strictEqual(tx1.matchedSaleComparison.feeAmountDiff, 0);

    assert.strictEqual(tx2.reconciliationStatus, 'conciliado_auto');
    assert.strictEqual(tx2.matchedSaleId, 'sale-match-1002');

    assert.strictEqual(tx3.reconciliationStatus, 'divergente', 'Divergencia de taxa > R$ 0,05 deve marcar divergente');
    assert.strictEqual(tx3.matchedSaleId, 'sale-divergent-1003');
    assert.strictEqual(tx3.matchedSaleComparison.estimatedFeeAmount, 9.0);
    assert.strictEqual(tx3.matchedSaleComparison.actualFeeAmount, 15.0);
    assert.strictEqual(tx3.matchedSaleComparison.feeAmountDiff, 6.0);
    assert.strictEqual(tx3.matchedSaleComparison.feePercentDiff, 3.0);

    assert.strictEqual(txAmbig.reconciliationStatus, 'pendente', 'Multiplas vendas candidatas devem exigir acao manual');
    assert.strictEqual(txMismatch.reconciliationStatus, 'pendente', 'Modalidade diferente nao pode auto-conciliar por valor igual');
    assert.strictEqual(txSplit.reconciliationStatus, 'conciliado_auto', 'Split com NSU deve auto-conciliar');
    assert.strictEqual(txSplit.matchedSaleId, 'sale-split-1007');
    assert.strictEqual(txSplit.matchedSplitIndex, 1);

    assert.strictEqual(txPix.reconciliationStatus, 'pendente');
    assert(txNoNsu && txNoNsu.dedupeKey.startsWith('fp:') && txNoNsu.fingerprint.length === 32, 'Sem NSU gera fingerprint SHA-256 deterministico');
    assert.strictEqual(txNoNsu.origem, 'pdv');

    // Verify zero side effects on Sales or DRE/Dashboard
    const dbAfterImport = dbModule.getDatabase();
    assert.strictEqual(dbAfterImport.sales.length, salesCountBefore, 'Importacao NAO pode criar nem apagar vendas');
    for (let i = 0; i < syntheticSales.length; i++) {
      assert.strictEqual(dbAfterImport.sales[i].total, syntheticSales[i].total, 'sale.total preservado');
      assert.strictEqual(dbAfterImport.sales[i].paymentMethod, syntheticSales[i].paymentMethod, 'sale.paymentMethod preservado');
    }
    const dashboardAfter = await apiRequest(port, 'GET', '/api/dashboard', { token: adminToken });
    const dreAfter = await apiRequest(port, 'GET', '/api/reports/contract-receivables', { token: adminToken });
    assert.deepStrictEqual(dashboardAfter.json.metrics, dashboardBefore.json.metrics, 'Indicadores DRE/Dashboard nao podem ser alterados');
    assert.deepStrictEqual(dreAfter.json.summary, dreBefore.json.summary, 'Relatorios contratuais/DRE intactos');

    // Test 12: Filters + Summary consolidated checks (banking vs pdv separated, byMethod, weighted effective rate)
    const summaryRes = await apiRequest(port, 'GET', '/api/financial/infinitepay/summary', { token: adminToken });
    assert.strictEqual(summaryRes.status, 200);
    // Sum of 8 unique valid rows:
    // gross: 100 + 600 + 200 + 250 + 333.33 + 250 + 80 + 150 = 1963.33
    // net:   98.50 + 558 + 185 + 241.25 + 328.33 + 237.50 + 80 + 150 = 1878.58
    // fee:   1.50 + 42.00 + 15.00 + 8.75 + 5.00 + 12.50 + 0 + 0 = 84.75
    assert.strictEqual(summaryRes.json.overall.count, 8);
    assert.strictEqual(summaryRes.json.overall.grossTotal, 1963.33);
    assert.strictEqual(summaryRes.json.overall.netTotal, 1878.58);
    assert.strictEqual(summaryRes.json.overall.feeTotal, 84.75);
    assert.strictEqual(summaryRes.json.byOrigin.banking.count, 7);
    assert.strictEqual(summaryRes.json.byOrigin.banking.grossTotal, 1813.33);
    assert.strictEqual(summaryRes.json.byOrigin.pdv.count, 1);
    assert.strictEqual(summaryRes.json.byOrigin.pdv.grossTotal, 150.0);
    assert.strictEqual(Object.keys(summaryRes.json.byMethod).length, 4, 'Agrupamento por 4 modalidades (credit, debit, money, pix)');
    assert(summaryRes.json.byPeriod.length >= 1, 'Agrupamento por periodo mensal presente');

    const filter6x = await apiRequest(port, 'GET', '/api/financial/infinitepay/transactions?method=credit&installments=6', {
      token: adminToken,
    });
    assert.strictEqual(filter6x.json.length, 1);
    assert.strictEqual(filter6x.json[0].nsu, 'NSU-HEUR-1002');

    // Test 15, 16: Manual reconcile, status change (ignorado), undo (unreconcile), audit trail
    const manualRecRes = await apiRequest(
      port,
      'POST',
      `/api/financial/infinitepay/transactions/${txAmbig.id}/reconcile`,
      {
        token: expensesToken,
        body: { saleId: 'sale-ambig-1004', notes: 'Conferido no comprovante D1' },
      }
    );
    assert.strictEqual(manualRecRes.status, 200);
    assert.strictEqual(manualRecRes.json.reconciliationStatus, 'conciliado_manual');
    assert.strictEqual(manualRecRes.json.matchedSaleId, 'sale-ambig-1004');
    assert(manualRecRes.json.auditTrail.some((a) => a.action === 'manual_reconcile' && a.userId === 'user-expenses'));

    const unrecRes = await apiRequest(
      port,
      'POST',
      `/api/financial/infinitepay/transactions/${txAmbig.id}/unreconcile`,
      {
        token: adminToken,
        body: { notes: 'Desfazer para revalidar' },
      }
    );
    assert.strictEqual(unrecRes.status, 200);
    assert.strictEqual(unrecRes.json.reconciliationStatus, 'pendente');
    assert.strictEqual(unrecRes.json.matchedSaleId, null);
    assert(unrecRes.json.auditTrail.some((a) => a.action === 'unreconcile'));

    const ignoreRes = await apiRequest(
      port,
      'POST',
      `/api/financial/infinitepay/transactions/${txPix.id}/status`,
      {
        token: expensesToken,
        body: { status: 'ignorado', notes: 'Transferencia entre contas' },
      }
    );
    assert.strictEqual(ignoreRes.status, 200);
    assert.strictEqual(ignoreRes.json.reconciliationStatus, 'ignorado');

    console.log('--- TESTE 18: Controle de permissoes (RBAC) ---');
    // reportsOnly user can READ, but CANNOT write
    const repRead = await apiRequest(port, 'GET', '/api/financial/infinitepay/summary', { token: reportsToken });
    assert.strictEqual(repRead.status, 200);
    const repWritePreview = await apiRequest(port, 'POST', '/api/financial/infinitepay/preview', {
      token: reportsToken,
      body: { fileName: 'x.csv', csvText: partialInvalidCsv },
    });
    assert.strictEqual(repWritePreview.status, 403);
    assert.strictEqual(repWritePreview.json.code, 'FORBIDDEN_EXPENSES_PERMISSION');
    const repWriteImport = await apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
      token: reportsToken,
      body: { fileName: 'x.csv', csvText: partialInvalidCsv },
    });
    assert.strictEqual(repWriteImport.status, 403);
    const repWriteReconcile = await apiRequest(
      port,
      'POST',
      `/api/financial/infinitepay/transactions/${txAmbig.id}/reconcile`,
      { token: reportsToken, body: { saleId: 'sale-ambig-1004' } }
    );
    assert.strictEqual(repWriteReconcile.status, 403);

    // User without reports OR expenses cannot even READ
    const noAccessRead = await apiRequest(port, 'GET', '/api/financial/infinitepay/transactions', {
      token: restrictedToken,
    });
    assert.strictEqual(noAccessRead.status, 403);

    // No auth -> 401
    const unauth = await apiRequest(port, 'GET', '/api/financial/infinitepay/transactions');
    assert.strictEqual(unauth.status, 401);

    console.log('--- TESTE 20: Concorrencia e OCC ---');
    const concurrentCsvA = buildCsvText([
      {
        data: '2026-06-10T10:00:00.000Z',
        metodo: 'pix',
        cliente: 'CONC A',
        valor_bruto: '40.00',
        valor_liquido: '40.00',
        taxa_pct: '0',
        parcelas: '1',
        nsu: 'NSU-CONC-1',
        origem: 'banking',
      },
    ]);
    const concurrentCsvB = buildCsvText([
      {
        data: '2026-06-10T10:01:00.000Z',
        metodo: 'pix',
        cliente: 'CONC B',
        valor_bruto: '45.00',
        valor_liquido: '45.00',
        taxa_pct: '0',
        parcelas: '1',
        nsu: 'NSU-CONC-2',
        origem: 'banking',
      },
    ]);
    const [concResA, concResB] = await Promise.all([
      apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
        token: adminToken,
        body: { fileName: 'concA.csv', csvText: concurrentCsvA, clientRequestId: 'conc-req-a' },
      }),
      apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
        token: adminToken,
        body: { fileName: 'concB.csv', csvText: concurrentCsvB, clientRequestId: 'conc-req-b' },
      }),
    ]);
    assert.strictEqual(concResA.status, 201);
    assert.strictEqual(concResB.status, 201);

    // Explicit stale OCC version must reject 409
    const staleVersion = (dbModule.getDatabase().version || 1) - 1;
    const occRes = await apiRequest(port, 'POST', '/api/financial/infinitepay/import', {
      token: adminToken,
      body: {
        fileName: 'stale.csv',
        csvText: buildCsvText([
          {
            data: '2026-06-11T10:00:00.000Z',
            metodo: 'pix',
            cliente: 'STALE',
            valor_bruto: '10.00',
            valor_liquido: '10.00',
            taxa_pct: '0',
            parcelas: '1',
            nsu: 'NSU-STALE-1',
            origem: 'banking',
          },
        ]),
        clientRequestId: 'occ-stale-req',
        _expectedVersion: staleVersion,
      },
    });
    assert.strictEqual(occRes.status, 409);

    console.log('--- TESTE 19: Persistencia no disco apos recarregamento ---');
    const savedOnDisk = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    assert.strictEqual(savedOnDisk.infinitePayTransactions.length, 10);
    assert.strictEqual(savedOnDisk.infinitePayImports.length, 4);
    assert(savedOnDisk.infinitePayTransactions.every((t) => !t.matchedSaleId || savedOnDisk.sales.some((s) => s.id === t.matchedSaleId)));

    console.log('--- UI RENDER TEST: FinancialHeader + InfinitePayReconciliationView ---');
    const headerMod = await loadFrontendModule('src/components/financial/FinancialHeader.tsx');
    const headerHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(headerMod.FinancialHeader, {
        currentTab: 'conciliacao_infinitepay',
        onTabChange: () => {},
        hideValues: false,
        canViewReports: true,
        canManageExpenses: true,
        searchQuery: '',
        onSearchChange: () => {},
        periodMode: 'month',
        onPeriodModeChange: () => {},
        onOpenNewExpense: () => {},
      })
    );
    assert(headerHtml.includes('Conciliação InfinitePay'), 'Header deve exibir aba Conciliação InfinitePay');

    const mockedReactNormal = buildHookedReact([
      [], // transactions
      [], // imports
      null, // summary
      [], // candidateSales
      false, // isLoading
      null, // errorMsg
      null, // successMsg
      null, // selectedCsvPayload
      null, // previewData
      false, // isPreviewLoading
      false, // isImporting
      'valid', // previewDetailTab
      '', // searchFilter
      '', // startDateFilter
      '', // endDateFilter
      'todas', // methodFilter
      'todas', // originFilter
      'todas', // installmentsFilter
      'todos', // statusFilter
      'movimentacoes', // subView
      null, // manualTargetTx
      '', // manualSaleSearch
      false, // manualMarkDivergent
      '', // manualNotes
      false, // isMutatingTx
    ]);
    const recViewMod = await loadFrontendModule('src/components/financial/InfinitePayReconciliationView.tsx', {
      react: mockedReactNormal,
    });
    const recHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(recViewMod.InfinitePayReconciliationView, {
        currentUser: users.adminUser,
        hideValues: false,
      })
    );
    assert(recHtml.includes('Conciliação InfinitePay isolada da DRE:'), 'Aviso de isolamento contabil renderizado');
    assert(recHtml.includes('Importar Relatório CSV InfinitePay'), 'Titulo de importacao CSV renderizado');
    assert(recHtml.includes('Selecionar Arquivo CSV'), 'Botao de selecao CSV renderizado');
    assert(recHtml.includes('Todas Parcelas'), 'Filtro de parcelas renderizado');
    assert(recHtml.includes('Movimentações'), 'Aba movimentacoes renderizada');
    assert(recHtml.includes('Consolidado &amp; Modalidades') || recHtml.includes('Consolidado & Modalidades'));

    // Render with seeded summary + reports-only user + hideValues: true
    const mockedReactHidden = buildHookedReact([
      allTxRes.json, // transactions
      [], // imports
      summaryRes.json, // summary
      [], // candidateSales
      false, // isLoading
      null, // errorMsg
      null, // successMsg
      null, // selectedCsvPayload
      null, // previewData
      false, // isPreviewLoading
      false, // isImporting
      'valid', // previewDetailTab
      '', // searchFilter
      '', // startDateFilter
      '', // endDateFilter
      'todas', // methodFilter
      'todas', // originFilter
      'todas', // installmentsFilter
      'todos', // statusFilter
      'movimentacoes', // subView
      null, // manualTargetTx
      '', // manualSaleSearch
      false, // manualMarkDivergent
      '', // manualNotes
      false, // isMutatingTx
    ]);
    const recViewHiddenMod = await loadFrontendModule('src/components/financial/InfinitePayReconciliationView.tsx', {
      react: mockedReactHidden,
    });
    const recHiddenHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(recViewHiddenMod.InfinitePayReconciliationView, {
        currentUser: users.reportsOnlyUser,
        hideValues: true,
      })
    );
    assert(recHiddenHtml.includes('Modo somente visualização'), 'Usuario apenas reports ve badge somente leitura');
    assert(!recHiddenHtml.includes('Selecionar Arquivo CSV'), 'Usuario sem expenses nao ve botao de importacao CSV');
    assert(recHiddenHtml.includes('R$ ••••'), 'Valores mascarados quando hideValues=true');

    console.log('ALL ETAPA 3 INFINITEPAY RECONCILIATION CHECKS PASSED!');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
