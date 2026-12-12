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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-dash-phase1-'));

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
process.env.JWT_SECRET = 'isolated_dash_phase1_secret_12345';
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

async function loadBundledComponent(entryRelPath) {
  const outDir = path.join(tempDir, 'bundle_' + entryRelPath.replace(/[^a-zA-Z0-9_-]/g, '_'));
  const bundle = await rolldown({
    input: path.join(ROOT, entryRelPath),
    external: (id) => id === 'react' || id.startsWith('react/') || id === 'lucide-react' || id.startsWith('lucide-react/'),
  });
  await bundle.write({ dir: outDir, format: 'cjs' });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const code = fs.readFileSync(filePath, 'utf8');

  const statelessReact = {
    ...React,
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  };
  const reactStub = { ...statelessReact, default: statelessReact };

  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: (id) => (id === 'react' ? reactStub : rootRequire(id)),
    window: { location: { origin: 'http://127.0.0.1' }, atob, btoa },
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

async function main() {
  const passwordHash = authService.hashPassword('senha1234');
  const todayIso = new Date().toISOString();
  const initialDb = {
    storeSettings: {
      storeName: 'Power Tech Phase 1',
      adminPasswordHash: passwordHash,
    },
    backupSettings: {
      autoDailyBackup: true,
      backupTime: '18:00',
      backupDirectory: tempDir,
      lastBackupStatus: 'erro',
      retainDays: 30,
    },
    users: [
      { id: 'u-admin', username: 'admin', name: 'Admin', role: 'admin', active: true, passwordHash },
      {
        id: 'u-no-reports',
        username: 'sem_relatorios',
        name: 'Sem Relatorios',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: { dashboard: true, workOrders: true, pos: true, quotes: true, inventory: true, expenses: false, reports: false, backup: true },
      },
      {
        id: 'u-no-inventory',
        username: 'sem_estoque',
        name: 'Sem Estoque',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: { dashboard: true, workOrders: true, pos: true, quotes: true, inventory: false, expenses: false, reports: true, backup: false },
      },
      {
        id: 'u-no-pdv',
        username: 'sem_pdv',
        name: 'Sem PDV',
        role: 'tecnico',
        active: true,
        passwordHash,
        permissions: { dashboard: true, workOrders: true, pos: false, quotes: true, inventory: true, expenses: false, reports: false, backup: false },
      },
      {
        id: 'u-no-os',
        username: 'sem_os',
        name: 'Sem OS',
        role: 'caixa',
        active: true,
        passwordHash,
        permissions: { dashboard: true, workOrders: false, pos: true, quotes: false, inventory: false, expenses: false, reports: false, backup: false },
      },
      {
        id: 'u-contracts-realized',
        username: 'contratos_realizado',
        name: 'Somente Realizado Contratos',
        role: 'gerente',
        active: true,
        passwordHash,
        permissions: { dashboard: true, workOrders: true, pos: true, quotes: true, inventory: true, expenses: false, reports: true, backup: true },
      },
    ],
    customers: [{ id: 'c1', name: 'CLIENTE TESTE', document: '12345678909' }],
    products: [
      { id: 'p1', code: 'P1', name: 'FONTE ATX 500W', category: 'pecas', brand: 'CORSAIR', costPrice: 123.45, sellingPrice: 299.9, stock: 1, minStock: 3, isActive: true },
    ],
    services: [],
    workOrders: [
      { id: 'wo-open', number: 101, customerId: 'c1', customerName: 'CLIENTE TESTE', status: 'analise', total: 100, entryDate: todayIso, items: [] },
      { id: 'wo-ready', number: 102, customerId: 'c1', customerName: 'CLIENTE TESTE', status: 'concluida', total: 200, entryDate: todayIso, items: [] },
      { id: 'wo-delivered', number: 103, customerId: 'c1', customerName: 'CLIENTE TESTE', status: 'entregue', total: 350, entryDate: todayIso, deliveredDate: todayIso, items: [] },
    ],
    sales: [
      {
        id: 's1',
        number: 501,
        customerId: 'c1',
        customerName: 'CLIENTE TESTE',
        items: [{ id: 'si1', productId: 'p1', productName: 'FONTE ATX 500W', quantity: 1, unitPrice: 250, costPrice: 123.45, total: 250 }],
        subtotal: 250,
        discount: 0,
        total: 250,
        paymentMethod: 'pix',
        status: 'concluida',
        createdAt: todayIso,
      },
    ],
    receivables: [
      {
        id: 'rcv-paid',
        code: 'REC-0',
        companyId: 'emp-1',
        companyNameSnapshot: 'EMPRESA CONTRATO',
        contractId: 'ctr-1',
        contractCode: 'CTR-1',
        contractTitle: 'SUPORTE TI',
        referenceMonth: todayIso.slice(0, 7),
        dueDate: todayIso.slice(0, 10),
        originalAmount: 1200,
        status: 'pago',
        financialEvents: [
          { id: 'evt-1', type: 'recebimento', amount: 1200, effectiveDate: todayIso.slice(0, 10), paymentMethod: 'pix', actor: 'admin', timestamp: todayIso },
        ],
      },
      {
        id: 'rcv-1',
        code: 'REC-1',
        companyId: 'emp-1',
        companyNameSnapshot: 'EMPRESA CONTRATO',
        contractId: 'ctr-1',
        contractCode: 'CTR-1',
        contractTitle: 'SUPORTE TI',
        referenceMonth: todayIso.slice(0, 7),
        dueDate: '2020-01-10',
        originalAmount: 900,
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
      const res = await apiRequest(port, 'POST', '/api/auth/login', { body: { username, password: 'senha1234' } });
      assert.strictEqual(res.status, 200);
      return res.json.token;
    };

    const { DashboardView } = await loadBundledComponent('src/views/DashboardView.tsx');

    const normalizeMarkup = (nodeOrTree) =>
      ReactDOMServer.renderToStaticMarkup(nodeOrTree)
        .replace(/<!--\s*-->/g, '')
        .replace(/&#xA0;|&nbsp;|\u00A0/g, ' ');

    const renderDash = (props) =>
      normalizeMarkup(React.createElement(DashboardView, props));

    const getDashForUser = async (username) => {
      const token = await login(username);
      const res = await apiRequest(port, 'GET', '/api/dashboard', { token });
      assert.strictEqual(res.status, 200);
      return res.json;
    };

    // 1. Admin — layout enxuto, 4 cartões, sem listas permanentes e sem botões duplicados
    const adminDash = await getDashForUser('admin');
    assert.strictEqual(adminDash.metrics.todaySalesTotal, 250);
    assert.strictEqual(adminDash.metrics.monthRevenueTotal, 600); // 250 venda + 350 OS entregue (sem contratos!)
    assert.strictEqual(adminDash.metrics.contractsRealizedMonthTotal, 1200);

    const adminTree = DashboardView({
      metrics: adminDash.metrics,
      lowStockProducts: adminDash.lowStockProducts,
      backupSettings: adminDash.backupStatus,
      onNavigate: () => {},
      onNewOS: () => {},
      onNewSale: () => {},
      onNewQuote: () => {},
      onNewExpense: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewQuotes: true,
      canViewInventory: true,
      canViewBackup: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: false,
    });
    const adminHtml = normalizeMarkup(adminTree);

    // Remoções obrigatórias da Fase 1
    assert.strictEqual(adminHtml.includes('Ordens de Serviço Recentes'), false, 'Lista permanente de OS Recentes removida na Fase 1');
    assert.strictEqual(adminHtml.includes('Últimas Vendas no Caixa'), false, 'Lista permanente de Últimas Vendas removida na Fase 1');
    assert.strictEqual(adminHtml.includes('Backup Seguro'), false, 'Botão Backup Seguro removido do Dashboard');
    assert.strictEqual(adminHtml.includes('Ocultar Faturamento'), false, 'Botão Ocultar Faturamento removido do Dashboard');

    // Ações rápidas presentes
    assert.ok(adminHtml.includes('Nova OS'));
    assert.ok(adminHtml.includes('Venda Balcão'));
    assert.ok(adminHtml.includes('Novo Orçamento'));
    assert.ok(adminHtml.includes('Inserir Gasto'));

    // 4 cartões compactos corretos
    const kpiCards = findElements(adminTree, (n) => n.type === 'h3' && n.props && String(n.props.className || '').includes('tracking-tight'));
    assert.strictEqual(kpiCards.length, 4, 'Exatamente 4 cartões principais exibidos para Admin');
    assert.ok(adminHtml.includes('Operação OS'));
    assert.ok(adminHtml.includes('Vendas Hoje'));
    assert.ok(adminHtml.includes('R$ 250,00'));
    assert.ok(adminHtml.includes('Faturamento Mensal'));
    assert.ok(adminHtml.includes('R$ 600,00'), 'Faturamento Mensal soma apenas Vendas + OS sem misturar contratos');
    assert.ok(adminHtml.includes('Contratos e Recebíveis'));
    assert.ok(adminHtml.includes('R$ 1.200,00') || adminHtml.includes('1200'));

    // Pendências esperadas
    assert.ok(adminHtml.includes('1 OS pronta para retirada'));
    assert.ok(adminHtml.includes('1 produto com estoque baixo'));
    assert.ok(adminHtml.includes('1 cobrança vencida'));
    assert.ok(adminHtml.includes('Backup diário pendente'));
    assert.strictEqual(adminHtml.includes('123.45'), false, 'Nunca expõe costPrice no Dashboard');

    // 2. Admin com hideRevenue = true
    const adminHideHtml = renderDash({
      metrics: adminDash.metrics,
      lowStockProducts: adminDash.lowStockProducts,
      backupSettings: adminDash.backupStatus,
      onNavigate: () => {},
      onNewOS: () => {},
      onNewSale: () => {},
      onNewQuote: () => {},
      onNewExpense: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewQuotes: true,
      canViewInventory: true,
      canViewBackup: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: true,
    });
    assert.strictEqual(adminHideHtml.includes('R$ ••••'), true);
    assert.strictEqual(adminHideHtml.includes('250,00') || adminHideHtml.includes('250.00'), false);
    assert.strictEqual(adminHideHtml.includes('600,00') || adminHideHtml.includes('600.00'), false);
    assert.strictEqual(adminHideHtml.includes('1.200,00'), false);
    assert.strictEqual(adminHideHtml.includes('900,00'), false);

    // 3. Usuário sem permissão de relatórios
    const noReportsDash = await getDashForUser('sem_relatorios');
    assert.strictEqual(noReportsDash.metrics.todaySalesTotal, null);
    assert.strictEqual(noReportsDash.metrics.monthRevenueTotal, null);
    const noReportsHtml = renderDash({
      metrics: noReportsDash.metrics,
      lowStockProducts: noReportsDash.lowStockProducts,
      backupSettings: noReportsDash.backupStatus,
      onNavigate: () => {},
      onNewOS: () => {},
      onNewSale: () => {},
      onNewQuote: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewQuotes: true,
      canViewInventory: true,
      canViewBackup: true,
      canViewExpenses: false,
      canViewReports: false,
      hideRevenue: false,
    });
    assert.strictEqual(noReportsHtml.includes('Restrito'), true);
    assert.strictEqual(noReportsHtml.includes('Relatório Geral'), false);
    assert.strictEqual(noReportsHtml.includes('Inserir Gasto'), false);
    assert.strictEqual(noReportsHtml.includes('Contratos e Recebíveis'), false);
    assert.strictEqual(noReportsHtml.includes('cobrança vencida'), false);
    assert.strictEqual(noReportsHtml.includes('250,00') || noReportsHtml.includes('250.00'), false);
    assert.strictEqual(noReportsHtml.includes('600,00') || noReportsHtml.includes('600.00'), false);
    assert.strictEqual(noReportsHtml.includes('1 venda realizada'), true);

    // 4. Usuário sem permissão de estoque e backup
    const noInvDash = await getDashForUser('sem_estoque');
    const noInvHtml = renderDash({
      metrics: noInvDash.metrics,
      lowStockProducts: noInvDash.lowStockProducts,
      backupSettings: noInvDash.backupStatus,
      onNavigate: () => {},
      onNewOS: () => {},
      onNewSale: () => {},
      onNewQuote: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewQuotes: true,
      canViewInventory: false,
      canViewBackup: false,
      canViewExpenses: false,
      canViewReports: true,
      hideRevenue: false,
    });
    assert.strictEqual(noInvHtml.includes('produto com estoque baixo'), false, 'Sem inventory oculta alerta de estoque baixo');
    assert.strictEqual(noInvHtml.includes('Ver Estoque'), false);
    assert.strictEqual(noInvHtml.includes('Backup diário pendente'), false, 'Sem backup oculta alerta de backup');

    // 5. Usuário sem permissão de PDV
    const noPdvDash = await getDashForUser('sem_pdv');
    const navCallsNoPdv = [];
    const noPdvTree = DashboardView({
      metrics: noPdvDash.metrics,
      lowStockProducts: noPdvDash.lowStockProducts,
      backupSettings: noPdvDash.backupStatus,
      onNavigate: (tab) => navCallsNoPdv.push(tab),
      onNewOS: () => navCallsNoPdv.push('new_os'),
      onNewQuote: () => navCallsNoPdv.push('orcamentos'),
      canViewWorkOrders: true,
      canViewPos: false,
      canViewQuotes: true,
      canViewInventory: true,
      canViewBackup: false,
      canViewExpenses: false,
      canViewReports: false,
      hideRevenue: false,
    });
    const noPdvHtml = normalizeMarkup(noPdvTree);
    assert.strictEqual(noPdvHtml.includes('Venda Balcão'), false, 'Sem PDV oculta botão Venda Balcão');
    assert.strictEqual(noPdvHtml.includes('Vendas Hoje'), false, 'Sem PDV e sem reports oculta Vendas Hoje');
    const btnsNoPdv = findElements(noPdvTree, (n) => n.type === 'button');
    for (const b of btnsNoPdv) {
      if (b.props?.onClick) b.props.onClick();
    }
    assert.strictEqual(navCallsNoPdv.includes('pdv'), false, 'Sem PDV nunca dispara navegação para pdv');

    // 6. Usuário sem permissão de OS
    const noOsDash = await getDashForUser('sem_os');
    const navCallsNoOs = [];
    const noOsTree = DashboardView({
      metrics: noOsDash.metrics,
      lowStockProducts: noOsDash.lowStockProducts,
      backupSettings: noOsDash.backupStatus,
      onNavigate: (tab) => navCallsNoOs.push(tab),
      onNewSale: () => navCallsNoOs.push('pdv'),
      canViewWorkOrders: false,
      canViewPos: true,
      canViewQuotes: false,
      canViewInventory: false,
      canViewBackup: false,
      canViewExpenses: false,
      canViewReports: false,
      hideRevenue: false,
    });
    const noOsHtml = normalizeMarkup(noOsTree);
    assert.strictEqual(noOsHtml.includes('Nova OS'), false, 'Sem OS oculta botão Nova OS');
    assert.strictEqual(noOsHtml.includes('Operação OS'), false, 'Sem OS oculta cartão Operação OS');
    assert.strictEqual(noOsHtml.includes('OS pronta para retirada'), false, 'Sem OS oculta pendência de OS');
    assert.strictEqual(noOsHtml.includes('Tudo em dia no momento'), true, 'Sem pendências autorizadas exibe mensagem discreta');
    const btnsNoOs = findElements(noOsTree, (n) => n.type === 'button');
    for (const b of btnsNoOs) {
      if (b.props?.onClick) b.props.onClick();
    }
    assert.strictEqual(navCallsNoOs.includes('os'), false, 'Sem OS nunca dispara navegação para os');

    // 7. Acesso limitado a contratos (somente realized sem receivablesStatus)
    const ctrRealizedDash = await getDashForUser('contratos_realizado');
    assert.strictEqual(ctrRealizedDash.metrics.contractsAccess.canViewRealized, true);
    assert.strictEqual(ctrRealizedDash.metrics.contractsAccess.canViewReceivablesStatus, false);
    const ctrRealizedHtml = renderDash({
      metrics: ctrRealizedDash.metrics,
      lowStockProducts: [],
      backupSettings: { ...initialDb.backupSettings, lastBackupStatus: 'sucesso' },
      onNavigate: () => {},
      canViewWorkOrders: true,
      canViewPos: true,
      canViewQuotes: true,
      canViewInventory: true,
      canViewBackup: true,
      canViewExpenses: false,
      canViewReports: true,
      hideRevenue: false,
    });
    assert.ok(ctrRealizedHtml.includes('Contratos e Recebíveis'));
    assert.ok(ctrRealizedHtml.includes('1.200,00'));
    assert.strictEqual(ctrRealizedHtml.includes('cobrança vencida'), false, 'Sem canViewReceivablesStatus não vaza cobranças vencidas');
    assert.strictEqual(ctrRealizedHtml.includes('Em aberto:'), false);

    // 8. Dados nulos/ausentes e navegação funcional dos botões rápidos
    const clicked = [];
    const navTree = DashboardView({
      metrics: {
        todaySalesCount: 0,
        todaySalesTotal: null,
        monthRevenueTotal: undefined,
        openOSCount: 0,
        readyOSCount: 0,
        deliveredMonthOSCount: 0,
        lowStockCount: 0,
        contractsAccess: { canViewRealized: true, canViewReceivablesStatus: false },
        contractsRealizedMonthTotal: null,
      },
      lowStockProducts: [],
      backupSettings: { autoDailyBackup: true, backupTime: '18:00', backupDirectory: tempDir, lastBackupStatus: 'sucesso', retainDays: 30 },
      onNavigate: (tab) => clicked.push(`nav:${tab}`),
      onNewOS: () => clicked.push('action:new_os'),
      onNewSale: () => clicked.push('action:new_sale'),
      onNewQuote: () => clicked.push('action:new_quote'),
      onNewExpense: () => clicked.push('action:new_expense'),
      canViewWorkOrders: true,
      canViewPos: true,
      canViewQuotes: true,
      canViewInventory: true,
      canViewBackup: true,
      canViewExpenses: true,
      canViewReports: true,
      hideRevenue: false,
    });
    const navHtml = normalizeMarkup(navTree);
    assert.ok(navHtml.includes('Restrito'), 'Nulos/ausentes renderizam Restrito sem quebra');
    assert.ok(navHtml.includes('Tudo em dia no momento'));

    for (const label of ['Nova OS', 'Venda Balcão', 'Novo Orçamento', 'Inserir Gasto']) {
      const btn = findElements(navTree, (n) => n.type === 'button' && extractText(n).includes(label))[0];
      assert.ok(btn, `Botão ${label} deve existir`);
      btn.props.onClick();
    }
    assert.deepStrictEqual(clicked, ['action:new_os', 'action:new_sale', 'action:new_quote', 'action:new_expense']);

    console.log('ALL DASHBOARD PHASE 1 MODERNIZATION TESTS PASSED (8/8 suites verified)');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('DASHBOARD PHASE 1 TEST FAILED:', err);
  process.exit(1);
});
