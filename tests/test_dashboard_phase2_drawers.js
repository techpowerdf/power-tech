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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-dash-phase2-'));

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
process.env.JWT_SECRET = 'isolated_dash_phase2_secret_12345';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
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
        res.on('data', (c) => {
          raw += c;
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

function createStatefulReactHarness() {
  const scopes = new Map();
  const pendingEffects = [];
  let activeScopeKey = 'root';

  const getScope = (key) => {
    if (!scopes.has(key)) {
      scopes.set(key, { stateSlots: [], refSlots: [], effectDeps: [], stateIdx: 0, refIdx: 0, effectIdx: 0 });
    }
    return scopes.get(key);
  };

  const harness = {
    reset() {
      scopes.clear();
      pendingEffects.length = 0;
    },
    beginRender() {
      for (const s of scopes.values()) {
        s.stateIdx = 0;
        s.refIdx = 0;
        s.effectIdx = 0;
      }
      pendingEffects.length = 0;
    },
    expand(node, pathPrefix = 'root') {
      if (!node || typeof node !== 'object') return node;
      if (Array.isArray(node)) {
        return node.map((child, idx) => harness.expand(child, `${pathPrefix}.${idx}`));
      }
      if (typeof node.type === 'function') {
        const compName = node.type.displayName || node.type.name || 'fn';
        const scopeKey = `${pathPrefix}:${compName}`;
        const prevKey = activeScopeKey;
        activeScopeKey = scopeKey;
        const s = getScope(scopeKey);
        s.stateIdx = 0;
        s.refIdx = 0;
        s.effectIdx = 0;
        const rendered = node.type(node.props || {});
        activeScopeKey = prevKey;
        return harness.expand(rendered, scopeKey);
      }
      if (node.props && node.props.children !== undefined) {
        return {
          ...node,
          props: {
            ...node.props,
            children: harness.expand(node.props.children, `${pathPrefix}.${String(node.type || 'el')}`),
          },
        };
      }
      return node;
    },
    async flushEffects() {
      const queue = pendingEffects.splice(0, pendingEffects.length);
      for (const fn of queue) {
        await fn();
      }
    },
    createReactMock() {
      const apiObj = {
        ...React,
        useState: (initial) => {
          const s = getScope(activeScopeKey);
          const i = s.stateIdx++;
          if (!(i in s.stateSlots)) {
            s.stateSlots[i] = typeof initial === 'function' ? initial() : initial;
          }
          const setter = (valOrFn) => {
            s.stateSlots[i] = typeof valOrFn === 'function' ? valOrFn(s.stateSlots[i]) : valOrFn;
          };
          return [s.stateSlots[i], setter];
        },
        useEffect: (fn, deps) => {
          const s = getScope(activeScopeKey);
          const i = s.effectIdx++;
          const prevDeps = s.effectDeps[i];
          const changed =
            !prevDeps ||
            !deps ||
            deps.length !== prevDeps.length ||
            deps.some((d, idx) => !Object.is(d, prevDeps[idx]));
          if (changed) {
            s.effectDeps[i] = deps;
            pendingEffects.push(() => {
              fn();
            });
          }
        },
        useRef: (initial) => {
          const s = getScope(activeScopeKey);
          const i = s.refIdx++;
          if (!(i in s.refSlots)) s.refSlots[i] = { current: initial };
          return s.refSlots[i];
        },
        useMemo: (fn) => fn(),
        useCallback: (fn) => fn,
      };
      return { ...apiObj, default: apiObj };
    },
  };
  return harness;
}

function findElements(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props && node.props.children) {
    findElements(node.props.children, predicate, out);
  }
  return out;
}

function extractText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node.props && node.props.children) return extractText(node.props.children);
  return '';
}

function renderToNormalizedHtml(element) {
  return ReactDOMServer.renderToStaticMarkup(element)
    .replace(/<!--\s*-->/g, '')
    .replace(/&#xA0;|&nbsp;|\u00A0/g, ' ');
}

async function loadBundledModule(entryRelPath, reactMock) {
  const safeName = entryRelPath.replace(/[^a-zA-Z0-9_-]/g, '_') + '_' + Math.random().toString(36).slice(2, 7);
  const outDir = path.join(tempDir, 'bundle_' + safeName);
  const bundle = await rolldown({
    input: path.join(ROOT, entryRelPath),
    external: (id) =>
      id === 'react' || id.startsWith('react/') || id === 'lucide-react' || id.startsWith('lucide-react/'),
  });
  await bundle.write({ dir: outDir, format: 'cjs' });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const code = fs.readFileSync(filePath, 'utf8');

  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: (id) => (id === 'react' ? reactMock || React : rootRequire(id)),
    window: { location: { origin: 'http://127.0.0.1' }, addEventListener: () => {}, removeEventListener: () => {}, atob, btoa },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    atob,
    btoa,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    __filename: filePath,
    __dirname: outDir,
    console,
    process,
    Buffer,
  });
  return mod.exports;
}

async function main() {
  // 1. Testes unitários dos helpers puros
  const helpersMod = await loadBundledModule('src/components/dashboard/dashboardDrawerHelpers.ts');
  const todayIso = new Date().toISOString();
  const sampleWorkOrders = [
    { id: 'wo-open', number: 101, status: 'aberta', customerName: 'ANA ABERTA', brand: 'DELL', model: 'XPS', reportedIssue: 'NAO LIGA', total: 100, costPrice: 55.55, entryDate: todayIso },
    { id: 'wo-prog', number: 102, status: 'manutencao', customerName: 'BRUNO BANCADA', brand: 'HP', model: 'G8', reportedIssue: 'PLACA', total: 220, costPrice: 99.99, entryDate: todayIso },
    { id: 'wo-ready', number: 103, status: 'concluida', customerName: 'CARLA PRONTA', brand: 'LENOVO', model: 'T14', reportedIssue: 'SSD', total: 310, costPrice: 111.11, entryDate: todayIso },
    { id: 'wo-deliv', number: 104, status: 'entregue', customerName: 'DIEGO ENTREGUE', brand: 'ACER', model: 'NITRO', reportedIssue: 'TELA', total: 400, costPrice: 200, entryDate: todayIso, deliveredDate: todayIso },
  ];
  const woRes = helpersMod.filterDashboardWorkOrders(sampleWorkOrders, { filter: 'ativas' });
  assert.strictEqual(woRes.openCount, 1);
  assert.strictEqual(woRes.inProgressCount, 1);
  assert.strictEqual(woRes.readyCount, 1);
  assert.strictEqual(woRes.items.length, 3);
  assert.strictEqual('costPrice' in woRes.items[0], false, 'Resumo OS remove costPrice');

  const woReadyOnly = helpersMod.filterDashboardWorkOrders(sampleWorkOrders, { filter: 'concluida', search: 'CARLA' });
  assert.strictEqual(woReadyOnly.items.length, 1);
  assert.strictEqual(woReadyOnly.items[0].id, 'wo-ready');

  const sampleSales = [
    { id: 's-1', number: 501, customerName: 'BALCAO 1', paymentMethod: 'pix', items: [{ id: 'i1' }], total: 250, costPrice: 120, status: 'concluida', createdAt: todayIso },
    { id: 's-canc', number: 502, customerName: 'CANCELADA', paymentMethod: 'pix', items: [], total: 999, status: 'cancelada', createdAt: todayIso },
  ];
  const todaySales = helpersMod.getTodaySalesForDrawer(sampleSales);
  assert.strictEqual(todaySales.length, 1);
  assert.strictEqual(todaySales[0].total, 250);
  assert.strictEqual('costPrice' in todaySales[0], false, 'Resumo de venda remove costPrice');

  const monthly = helpersMod.computeMonthlyRevenueBreakdown(sampleSales, sampleWorkOrders);
  assert.strictEqual(monthly.salesTotal, 250);
  assert.strictEqual(monthly.workOrdersTotal, 400);
  assert.strictEqual(monthly.combinedTotal, 650);

  const lowStockRes = helpersMod.filterLowStockForDrawer(
    [
      { id: 'p-zero', code: 'Z1', name: 'PASTA TERMICA', brand: 'ARCTIC', stock: 0, minStock: 3, costPrice: 12, sellingPrice: 45, isActive: true, category: 'pecas' },
      { id: 'p-crit', code: 'C1', name: 'SSD 480GB', brand: 'WD', stock: 2, minStock: 5, costPrice: 95, sellingPrice: 249, isActive: true, category: 'pecas' },
      { id: 'p-ok', code: 'OK1', name: 'CABO USB', brand: 'BASEUS', stock: 10, minStock: 2, isActive: true, category: 'cabos' },
    ],
    [],
    { onlyZero: false }
  );
  assert.strictEqual(lowStockRes.totalCount, 2);
  assert.strictEqual(lowStockRes.zeroCount, 1);
  assert.strictEqual(lowStockRes.criticalCount, 1);
  assert.strictEqual(lowStockRes.items[0].id, 'p-zero', 'Zerados aparecem antes dos críticos');
  assert.strictEqual('costPrice' in lowStockRes.items[0], false);
  assert.strictEqual('sellingPrice' in lowStockRes.items[0], false);

  // 2. Testes integrados com servidor Express isolado + DashboardView com estado React
  const passwordHash = authService.hashPassword('senha1234');
  const initialDb = {
    storeSettings: { storeName: 'Power Tech Phase 2', adminPasswordHash: passwordHash },
    backupSettings: { autoDailyBackup: true, backupTime: '18:00', backupDirectory: tempDir, lastBackupStatus: 'erro', retainDays: 30 },
    users: [
      { id: 'u-admin', username: 'admin', name: 'Admin', role: 'admin', active: true, passwordHash },
      {
        id: 'u-rep',
        username: 'reports_only_contracts',
        name: 'Reports Only',
        role: 'gerente',
        active: true,
        passwordHash,
        permissions: { dashboard: true, workOrders: true, pos: false, quotes: true, inventory: false, expenses: false, reports: true, backup: false },
      },
      {
        id: 'u-op',
        username: 'op_pdv',
        name: 'Operador PDV',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: { dashboard: true, workOrders: true, pos: true, quotes: true, inventory: true, expenses: false, reports: false, backup: false },
      },
    ],
    customers: [{ id: 'c1', name: 'CLIENTE TESTE', document: '12345678909' }],
    products: [
      { id: 'p-zero', code: 'Z1', name: 'PASTA TERMICA', brand: 'ARCTIC', stock: 0, minStock: 3, costPrice: 12.34, sellingPrice: 45.67, isActive: true, category: 'pecas', unit: 'UN' },
      { id: 'p-crit', code: 'C1', name: 'SSD 480GB', brand: 'WD', stock: 2, minStock: 5, costPrice: 95.5, sellingPrice: 249.9, isActive: true, category: 'pecas', unit: 'UN' },
    ],
    services: [],
    workOrders: sampleWorkOrders,
    sales: sampleSales,
    companies: [{ id: 'emp-1', name: 'EMPRESA CONTRATO LTDA', active: true }],
    companyContracts: [{ id: 'ctr-1', companyId: 'emp-1', code: 'CTR-1', title: 'SUPORTE TI', status: 'ativo' }],
    receivables: [
      {
        id: 'rcv-paid',
        code: 'REC-0',
        companyId: 'emp-1',
        companyNameSnapshot: 'EMPRESA CONTRATO LTDA',
        contractId: 'ctr-1',
        contractCodeSnapshot: 'CTR-1',
        contractTitleSnapshot: 'SUPORTE TI',
        referenceMonth: todayIso.slice(0, 7),
        dueDate: todayIso.slice(0, 10),
        originalAmount: 1500,
        status: 'pago',
        financialEvents: [
          { id: 'evt-1', type: 'recebimento', amount: 1500, effectiveDate: todayIso.slice(0, 10), paymentMethod: 'pix', actor: 'admin', timestamp: todayIso },
        ],
      },
      {
        id: 'rcv-overdue',
        code: 'REC-VENC',
        companyId: 'emp-1',
        companyNameSnapshot: 'EMPRESA CONTRATO LTDA',
        contractId: 'ctr-1',
        contractCodeSnapshot: 'CTR-1',
        contractTitleSnapshot: 'SUPORTE TI',
        referenceMonth: todayIso.slice(0, 7),
        dueDate: '2020-01-10',
        originalAmount: 850,
        status: 'em_aberto',
        financialEvents: [],
      },
    ],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialDb, null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();
  const { server, port } = await startEphemeralServer(app);

  try {
    const login = async (username) => {
      const r = await apiRequest(port, 'POST', '/api/auth/login', { body: { username, password: 'senha1234' } });
      assert.strictEqual(r.status, 200);
      return r.json.token;
    };

    const adminToken = await login('admin');
    const repToken = await login('reports_only_contracts');
    const opToken = await login('op_pdv');

    const adminDash = (await apiRequest(port, 'GET', '/api/dashboard', { token: adminToken })).json;
    const adminRecs = (await apiRequest(port, 'GET', '/api/receivables', { token: adminToken })).json;
    const repDash = (await apiRequest(port, 'GET', '/api/dashboard', { token: repToken })).json;
    const opDash = (await apiRequest(port, 'GET', '/api/dashboard', { token: opToken })).json;

    const harness = createStatefulReactHarness();
    const { DashboardView } = await loadBundledModule('src/views/DashboardView.tsx', harness.createReactMock());

    const navEvents = [];
    let fetchReceivablesCalls = 0;

    const renderInteractiveDash = async (overrides = {}) => {
      harness.beginRender();
      const element = React.createElement(DashboardView, {
        metrics: adminDash.metrics,
        workOrders: sampleWorkOrders,
        recentWorkOrders: adminDash.recentWorkOrders,
        sales: sampleSales,
        recentSales: adminDash.recentSales,
        products: initialDb.products,
        lowStockProducts: adminDash.lowStockProducts,
        contractEvents: [
          {
            eventId: 'ev1',
            paymentId: 'pay1',
            receivableId: 'rcv-paid',
            receivableCode: 'REC-0',
            companyId: 'emp-1',
            companyName: 'EMPRESA CONTRATO LTDA',
            companyNameSnapshot: 'EMPRESA CONTRATO LTDA',
            contractId: 'ctr-1',
            contractCode: 'CTR-1',
            contractTitle: 'SUPORTE TI',
            referenceMonth: todayIso.slice(0, 7),
            receivableStatus: 'pago',
            effectiveDate: todayIso.slice(0, 10),
            eventType: 'recebimento',
            amount: 1500,
            paymentMethod: 'pix',
            actor: 'admin',
            timestamp: todayIso,
          },
        ],
        onFetchReceivables: async () => {
          fetchReceivablesCalls += 1;
          return adminRecs;
        },
        backupSettings: adminDash.backupStatus,
        onNavigate: (tab, opts) => navEvents.push({ tab, opts }),
        onNewOS: () => navEvents.push({ tab: 'new_os' }),
        onNewSale: () => navEvents.push({ tab: 'pdv' }),
        onNewQuote: () => navEvents.push({ tab: 'orcamentos' }),
        onNewExpense: () => navEvents.push({ tab: 'despesas' }),
        canViewWorkOrders: true,
        canViewPos: true,
        canViewQuotes: true,
        canViewInventory: true,
        canViewBackup: true,
        canViewExpenses: true,
        canViewReports: true,
        hideRevenue: false,
        ...overrides,
      });
      harness.beginRender();
      let expanded = harness.expand(element);
      await harness.flushEffects();
      harness.beginRender();
      expanded = harness.expand(element);
      return { tree: expanded, html: expanded ? renderToNormalizedHtml(expanded) : '' };
    };

    // A) Clicar no card Operação OS abre Drawer A com contadores, busca/filtro e navegação específica
    harness.reset();
    let view = await renderInteractiveDash();
    const osCardBtn = findElements(view.tree, (n) => n.type === 'button' && extractText(n).includes('Operação OS'))[0];
    assert.ok(osCardBtn, 'Card Operação OS deve ser clicável');
    osCardBtn.props.onClick();

    view = await renderInteractiveDash();
    let drawerEl = findElements(view.tree, (n) => n.props?.role === 'dialog')[0];
    assert.ok(drawerEl, 'Drawer de OS deve abrir após clique no card');
    let drawerHtml = renderToNormalizedHtml(drawerEl);
    assert.ok(drawerHtml.includes('Abertas') && drawerHtml.includes('Em andamento') && drawerHtml.includes('Prontas'));
    assert.ok(drawerHtml.includes('OS #101') && drawerHtml.includes('OS #102') && drawerHtml.includes('OS #103'));
    assert.ok(drawerHtml.includes('3 registros exibidos'), 'Plural correto quando há mais de 1 OS');
    assert.strictEqual(drawerHtml.includes('111.11') || drawerHtml.includes('111,11'), false, 'Drawer OS não expõe costPrice');

    // Testa filtro "Prontas" dentro do Drawer
    const readyFilterBtn = findElements(drawerEl, (n) => n.type === 'button' && extractText(n) === 'Prontas')[0];
    readyFilterBtn.props.onClick();
    view = await renderInteractiveDash();
    drawerEl = findElements(view.tree, (n) => n.props?.role === 'dialog')[0];
    drawerHtml = renderToNormalizedHtml(drawerEl);
    assert.ok(drawerHtml.includes('OS #103'));
    assert.ok(drawerHtml.includes('1 registro exibido'), 'Singular correto quando há exatamente 1 OS');
    assert.strictEqual(drawerHtml.includes('1 registro exibidos'), false);
    assert.strictEqual(drawerHtml.includes('OS #101'), false);

    // Testa clicar em "Ver OS" (acessa OS específica)
    const verOsBtn = findElements(drawerEl, (n) => n.type === 'button' && extractText(n).includes('Ver OS'))[0];
    navEvents.length = 0;
    verOsBtn.props.onClick();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(navEvents[0])), {
      tab: 'os',
      opts: { workOrderId: 'wo-ready', workOrderStatusFilter: 'concluida' },
    });

    // B) Clicar em Vendas Hoje abre Drawer B e navega para histórico do PDV
    view = await renderInteractiveDash();
    const salesCardBtn = findElements(view.tree, (n) => n.type === 'button' && extractText(n).includes('Vendas Hoje'))[0];
    salesCardBtn.props.onClick();
    view = await renderInteractiveDash();
    drawerEl = findElements(view.tree, (n) => n.props?.role === 'dialog')[0];
    drawerHtml = renderToNormalizedHtml(drawerEl);
    assert.ok(drawerHtml.includes('Vendas de Hoje'));
    assert.ok(drawerHtml.includes('Venda #501'));
    assert.ok(drawerHtml.includes('R$ 250,00'));
    assert.strictEqual(drawerHtml.includes('120.00') || drawerHtml.includes('120,00'), false);
    const pdvHistBtn = findElements(drawerEl, (n) => n.type === 'button' && extractText(n).includes('Histórico do PDV'))[0];
    navEvents.length = 0;
    pdvHistBtn.props.onClick();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(navEvents[0])), { tab: 'pdv', opts: { pdvTab: 'historico' } });

    // C) Clicar em Faturamento Mensal abre Drawer C separando Vendas e OS (sem contratos!)
    view = await renderInteractiveDash();
    const monthCardBtn = findElements(view.tree, (n) => n.type === 'button' && extractText(n).includes('Faturamento Mensal'))[0];
    monthCardBtn.props.onClick();
    view = await renderInteractiveDash();
    drawerEl = findElements(view.tree, (n) => n.props?.role === 'dialog')[0];
    drawerHtml = renderToNormalizedHtml(drawerEl);
    assert.ok(drawerHtml.includes('Vendas no Mês (PDV)'));
    assert.ok(drawerHtml.includes('OS Entregues no Mês'));
    assert.ok(drawerHtml.includes('R$ 250,00'));
    assert.ok(drawerHtml.includes('R$ 400,00'));
    assert.ok(drawerHtml.includes('R$ 650,00'));
    assert.strictEqual(drawerHtml.includes('1.500,00'), false, 'Faturamento mensal não mistura receita de contratos');
    assert.strictEqual(drawerHtml.includes('200.00') || drawerHtml.includes('200,00'), false, 'Faturamento mensal não expõe costPrice');

    // D) Clicar no alerta de Estoque Baixo abre Drawer D com zerados e críticos sem valores financeiros
    view = await renderInteractiveDash();
    const stockAlertBtn = findElements(view.tree, (n) => n.type === 'button' && extractText(n).includes('produtos com estoque baixo'))[0];
    stockAlertBtn.props.onClick();
    view = await renderInteractiveDash();
    drawerEl = findElements(view.tree, (n) => n.props?.role === 'dialog')[0];
    drawerHtml = renderToNormalizedHtml(drawerEl);
    assert.ok(drawerHtml.includes('PASTA TERMICA'));
    assert.ok(drawerHtml.includes('SSD 480GB'));
    assert.strictEqual(drawerHtml.includes('12.34'), false, 'Drawer Estoque não expõe costPrice');
    assert.strictEqual(drawerHtml.includes('45.67'), false, 'Drawer Estoque não expõe sellingPrice');
    assert.strictEqual(drawerHtml.includes('95.5'), false);

    // E) Clicar no alerta de Cobranças Vencidas abre Drawer E pré-filtrado em Vencidas + fetch real
    view = await renderInteractiveDash();
    const overdueAlertBtn = findElements(view.tree, (n) => n.type === 'button' && extractText(n).includes('cobrança vencida'))[0];
    fetchReceivablesCalls = 0;
    overdueAlertBtn.props.onClick();
    view = await renderInteractiveDash();
    drawerEl = findElements(view.tree, (n) => n.props?.role === 'dialog')[0];
    assert.ok(drawerEl, 'Drawer de Contratos e Recebíveis abre ao clicar no alerta');
    drawerHtml = renderToNormalizedHtml(drawerEl);
    assert.strictEqual(fetchReceivablesCalls >= 1, true, 'Drawer de contratos busca /api/receivables sob demanda');
    assert.ok(drawerHtml.includes('REC-VENC'), 'Alerta de vencidas abre pré-filtrado em REC-VENC');
    assert.strictEqual(drawerHtml.includes('REC-0'), false, 'Filtro vencidas omite título pago');
    // Fechar drawer pelo botão Fechar painel
    const closeBtn = findElements(drawerEl, (n) => n.type === 'button' && n.props?.['aria-label'] === 'Fechar painel')[0];
    assert.ok(closeBtn);
    closeBtn.props.onClick();
    view = await renderInteractiveDash();
    assert.strictEqual(findElements(view.tree, (n) => n.props?.role === 'dialog').length, 0, 'Botão Fechar painel fecha o Drawer');

    // Testa DashboardDetailDrawer diretamente (async receivables loading, error + retry, empty, hideRevenue=true, permissões bloqueadas)
    const detailHarness = createStatefulReactHarness();
    const { DashboardDetailDrawer } = await loadBundledModule(
      'src/components/dashboard/DashboardDetailDrawer.tsx',
      detailHarness.createReactMock()
    );

    const renderDetail = async (props) => {
      detailHarness.beginRender();
      let tree = detailHarness.expand(React.createElement(DashboardDetailDrawer, props));
      await detailHarness.flushEffects();
      detailHarness.beginRender();
      tree = detailHarness.expand(React.createElement(DashboardDetailDrawer, props));
      return { tree, html: tree ? renderToNormalizedHtml(tree) : '' };
    };

    // Erro + Retry -> Sucesso no Drawer de Contratos
    let attempt = 0;
    detailHarness.reset();
    let det = await renderDetail({
      activeDrawer: { kind: 'contracts_receivables', contractsFilter: 'vencidas' },
      onClose: () => {},
      metrics: adminDash.metrics,
      onFetchReceivables: async () => {
        attempt += 1;
        if (attempt === 1) throw new Error('Falha simulada rede');
        return adminRecs;
      },
      onNavigate: (tab, opts) => navEvents.push({ tab, opts }),
      canViewWorkOrders: true,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: false,
    });
    assert.ok(det.html.includes('Falha simulada rede'), 'Drawer exibe estado de erro quando fetch falha');
    const retryBtn = findElements(det.tree, (n) => n.type === 'button' && extractText(n).includes('Tentar novamente'))[0];
    assert.ok(retryBtn);
    retryBtn.props.onClick();
    det = await renderDetail({
      activeDrawer: { kind: 'contracts_receivables', contractsFilter: 'vencidas' },
      onClose: () => {},
      metrics: adminDash.metrics,
      onFetchReceivables: async () => adminRecs,
      onNavigate: (tab, opts) => navEvents.push({ tab, opts }),
      canViewWorkOrders: true,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: false,
    });
    assert.ok(det.html.includes('REC-VENC'), 'Após retry, exibe cobrança vencida real');
    assert.strictEqual(det.html.includes('REC-0'), false, 'Filtro Vencidas oculta cobrança já paga');
    assert.ok(det.html.includes('850,00'));
    assert.ok(det.html.includes('1.500,00'));

    // hideRevenue=true no Drawer de Contratos, Faturamento, Vendas e OS
    det = await renderDetail({
      activeDrawer: { kind: 'contracts_receivables', contractsFilter: 'vencidas' },
      onClose: () => {},
      metrics: adminDash.metrics,
      onFetchReceivables: async () => adminRecs,
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: true,
    });
    assert.strictEqual(det.html.includes('R$ ••••'), true);
    assert.strictEqual(det.html.includes('850,00'), false);
    assert.strictEqual(det.html.includes('1.500,00'), false);

    // hideRevenue=true no Drawer de Faturamento Mensal, Vendas Hoje e OS
    detailHarness.reset();
    det = await renderDetail({
      activeDrawer: { kind: 'monthly_revenue' },
      onClose: () => {},
      metrics: adminDash.metrics,
      sales: sampleSales,
      workOrders: sampleWorkOrders,
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: true,
    });
    assert.strictEqual(det.html.includes('R$ ••••'), true);
    assert.strictEqual(det.html.includes('650,00') || det.html.includes('650.00'), false);
    assert.strictEqual(det.html.includes('400,00') || det.html.includes('400.00'), false);
    assert.strictEqual(det.html.includes('250,00') || det.html.includes('250.00'), false);

    detailHarness.reset();
    det = await renderDetail({
      activeDrawer: { kind: 'today_sales' },
      onClose: () => {},
      metrics: adminDash.metrics,
      sales: sampleSales,
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: true,
    });
    assert.strictEqual(det.html.includes('R$ ••••'), true);
    assert.strictEqual(det.html.includes('250,00') || det.html.includes('250.00'), false);

    detailHarness.reset();
    det = await renderDetail({
      activeDrawer: { kind: 'work_orders', workOrderFilter: 'ativas' },
      onClose: () => {},
      metrics: adminDash.metrics,
      workOrders: sampleWorkOrders,
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: true,
    });
    assert.strictEqual(det.html.includes('R$ ••••'), true);
    assert.strictEqual(det.html.includes('310,00') || det.html.includes('310.00'), false);
    assert.strictEqual(det.html.includes('220,00') || det.html.includes('220.00'), false);

    // Drawer de OS com zero itens exibe 'Nenhum registro exibido'
    detailHarness.reset();
    det = await renderDetail({
      activeDrawer: { kind: 'work_orders', workOrderFilter: 'ativas' },
      onClose: () => {},
      metrics: { ...adminDash.metrics, openOSCount: 0, readyOSCount: 0 },
      workOrders: [],
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: false,
    });
    assert.ok(det.html.includes('Nenhum registro exibido'), 'Drawer OS vazio exibe texto coerente sem plural incorreto');

    // Drawer sem registros (estado vazio)
    detailHarness.reset();
    det = await renderDetail({
      activeDrawer: { kind: 'today_sales' },
      onClose: () => {},
      metrics: { ...adminDash.metrics, todaySalesCount: 0, todaySalesTotal: 0 },
      sales: [],
      recentSales: [],
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: false,
    });
    assert.ok(det.html.includes('Nenhuma venda registrada hoje'), 'Drawer vazio exibe EmptyState');

    // Bloqueios estritos de permissão dentro do Drawer (defense-in-depth mesmo se invocado diretamente)
    det = await renderDetail({
      activeDrawer: { kind: 'monthly_revenue' },
      onClose: () => {},
      metrics: opDash.metrics,
      sales: sampleSales,
      workOrders: sampleWorkOrders,
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: false,
      canViewReports: false,
      hideRevenue: false,
    });
    assert.strictEqual(det.tree, null, 'Drawer Faturamento Mensal bloqueado na origem para !reports');

    det = await renderDetail({
      activeDrawer: { kind: 'low_stock' },
      onClose: () => {},
      metrics: repDash.metrics,
      products: initialDb.products,
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: false,
      canViewInventory: false,
      canViewExpenses: false,
      canViewReports: true,
      hideRevenue: false,
    });
    assert.strictEqual(det.tree, null, 'Drawer Estoque Baixo bloqueado na origem para !inventory');

    det = await renderDetail({
      activeDrawer: { kind: 'work_orders' },
      onClose: () => {},
      metrics: adminDash.metrics,
      workOrders: sampleWorkOrders,
      onNavigate: () => {},
      canViewWorkOrders: false,
      canViewPos: true,
      canViewInventory: true,
      canViewExpenses: false,
      canViewReports: false,
      hideRevenue: false,
    });
    assert.strictEqual(det.tree, null, 'Drawer OS bloqueado na origem para !workOrders');

    // Perfil com apenas realized em contratos (reports=true, expenses=false): NÃO chama onFetchReceivables
    let forbiddenFetchCalled = false;
    detailHarness.reset();
    det = await renderDetail({
      activeDrawer: { kind: 'contracts_receivables' },
      onClose: () => {},
      metrics: repDash.metrics,
      contractEvents: [
        {
          eventId: 'ev1',
          paymentId: 'pay1',
          receivableId: 'rcv-paid',
          receivableCode: 'REC-0',
          companyId: 'emp-1',
          companyName: 'EMPRESA CONTRATO LTDA',
          companyNameSnapshot: 'EMPRESA CONTRATO LTDA',
          contractId: 'ctr-1',
          contractCode: 'CTR-1',
          contractTitle: 'SUPORTE TI',
          referenceMonth: todayIso.slice(0, 7),
          receivableStatus: 'pago',
          effectiveDate: todayIso.slice(0, 10),
          eventType: 'recebimento',
          amount: 1500,
          paymentMethod: 'pix',
          actor: 'admin',
          timestamp: todayIso,
        },
      ],
      onFetchReceivables: async () => {
        forbiddenFetchCalled = true;
        return [];
      },
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: false,
      canViewInventory: false,
      canViewExpenses: false,
      canViewReports: true,
      hideRevenue: false,
    });
    assert.strictEqual(forbiddenFetchCalled, false, 'Sem expenses não dispara fetch para /api/receivables');
    assert.ok(det.html.includes('Pagamentos Confirmados no Mês'));
    assert.strictEqual(det.html.includes('Em Aberto'), false);
    assert.strictEqual(det.html.includes('Contas a Receber'), false);

    console.log('ALL DASHBOARD PHASE 2 DRAWER TESTS PASSED (14/14 scenarios verified)');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('DASHBOARD PHASE 2 TEST FAILED:', err);
  process.exit(1);
});
