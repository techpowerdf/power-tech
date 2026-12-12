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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-p15-finish-'));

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
process.env.JWT_SECRET = 'isolated_p15_finish_secret_11223344';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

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

async function bundleCjs(entryRelPath, externals = []) {
  const safeName = entryRelPath.replace(/[^a-zA-Z0-9_-]/g, '_');
  const outDir = path.join(tempDir, 'bundle_' + safeName);
  const bundle = await rolldown({
    input: path.join(ROOT, entryRelPath),
    external: (id) => externals.some((ext) => id === ext || id.startsWith(ext + '/')),
  });
  await bundle.write({ dir: outDir, format: 'cjs' });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const code = fs.readFileSync(filePath, 'utf8');
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (
      id === 'jspdf' ||
      id === 'jspdf-autotable' ||
      id === 'html2canvas' ||
      id === 'html2pdf.js'
    ) {
      return { jsPDF: function () {}, default: function () {} };
    }
    return rootRequire(id);
  };
  const winStub = {
    location: { origin: 'http://127.0.0.1' },
    addEventListener: () => {},
    removeEventListener: () => {},
    print: () => {},
    confirm: () => true,
    alert: () => {},
    atob,
    btoa,
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: customRequire,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: winStub,
    self: winStub,
    atob,
    btoa,
    document: { addEventListener: () => {}, removeEventListener: () => {} },
    navigator: { clipboard: { writeText: async () => {} } },
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    __filename: filePath,
    __dirname: outDir,
    console,
    process,
    Buffer,
    setTimeout,
    clearTimeout,
  });
  return mod.exports;
}

async function main() {
  const passwordHash = authService.hashPassword('senha1234');
  const todayIso = new Date().toISOString();

  const initialDb = {
    storeSettings: {
      storeName: 'Power Tech Teste P1.5',
      tradeName: 'Power Tech',
      adminPasswordHash: passwordHash,
      nextWorkOrderNumber: 3000,
      nextSaleNumber: 4000,
    },
    fiscalConfig: {
      apiProvider: 'simulador',
      environment: 'homologacao',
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
          customers: true,
          inventory: true,
          pos: true,
          quotes: true,
          services: true,
          expenses: true,
          reports: true,
          fiscal: true,
        },
      },
      {
        id: 'u-reports-fiscal',
        username: 'analista_fiscal',
        name: 'Analista com Reports e Fiscal',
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
          fiscal: true,
        },
      },
      {
        id: 'u-no-reports-no-fiscal',
        username: 'balcao_restrito',
        name: 'Operador Sem Reports Sem Fiscal',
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
          reports: false,
          fiscal: false,
        },
      },
      {
        id: 'u-exp-no-rep',
        username: 'financeiro_exp',
        name: 'Financeiro Despesas Sem Reports',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          expenses: true,
          reports: false,
          fiscal: false,
        },
      },
    ],
    sellers: [],
    customers: [{ id: 'cust-1', name: 'CLIENTE P15', document: '12345678900', phone: '61999990001' }],
    products: [
      {
        id: 'prod-1',
        code: 'PRD-1',
        name: 'FONTE 500W',
        category: 'pecas',
        brand: 'CORSAIR',
        costPrice: 110.0,
        sellingPrice: 220.0,
        stock: 5,
        minStock: 1,
        unit: 'UN',
        isActive: true,
      },
    ],
    services: [
      {
        id: 'srv-1',
        code: 'SRV-01',
        name: 'DIAGNOSTICO HARDWARE',
        category: 'hardware',
        costPrice: 28.5,
        price: 90.0,
        estimatedHours: 1,
        defaultWarrantyDays: 90,
      },
    ],
    workOrders: [
      {
        id: 'os-1',
        number: 3001,
        customerId: 'cust-1',
        customerName: 'CLIENTE P15',
        status: 'aberta',
        items: [],
        partsTotal: 0,
        servicesTotal: 0,
        discount: 0,
        total: 150.0,
        entryDate: todayIso,
        createdAt: todayIso,
      },
    ],
    quotes: [
      {
        id: 'orc-1',
        number: 501,
        customerId: 'cust-1',
        customerName: 'CLIENTE P15',
        equipmentDesc: 'DESKTOP',
        items: [],
        subtotal: 220,
        discount: 0,
        total: 220,
        status: 'pendente',
        createdAt: todayIso,
      },
    ],
    sales: [
      {
        id: 'sale-1',
        number: 4001,
        customerId: 'cust-1',
        customerName: 'CLIENTE P15',
        items: [
          {
            id: 'it-1',
            productId: 'prod-1',
            productName: 'FONTE 500W',
            code: 'PRD-1',
            quantity: 1,
            unitPrice: 220.0,
            costPrice: 110.0,
            total: 220.0,
          },
        ],
        subtotal: 220.0,
        discount: 0,
        total: 220.0,
        paymentMethod: 'pix',
        status: 'concluida',
        createdAt: todayIso,
      },
    ],
    receivables: [
      {
        id: 'rec-1',
        companyId: 'comp-1',
        amount: 500,
        paidAmount: 500,
        status: 'pago',
        dueDate: todayIso.slice(0, 10),
        payments: [{ id: 'pay-1', amount: 500, effectiveDate: todayIso.slice(0, 10) }],
      },
    ],
    stockMovements: [],
    stockOperations: [],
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
    const reportsToken = await login('analista_fiscal');
    const restrictedToken = await login('balcao_restrito');
    const expOnlyToken = await login('financeiro_exp');

    const externals = [
      'react',
      'react/jsx-runtime',
      'react-dom',
      'react-dom/server',
      'jspdf',
      'jspdf-autotable',
      'html2canvas',
      'html2pdf.js',
    ];
    const dashMod = await bundleCjs('src/views/DashboardView.tsx', externals);
    const woMod = await bundleCjs('src/views/WorkOrdersView.tsx', externals);
    const quotesMod = await bundleCjs('src/views/QuotesView.tsx', externals);
    const servicesMod = await bundleCjs('src/views/ServicesView.tsx', externals);
    const apiMod = await bundleCjs('src/services/api.ts', externals);

    // 1. Objetivo A — Dashboard backend & frontend (admin, reports=true, reports=false, expOnly)
    const dashAdminRes = await apiRequest(port, 'GET', '/api/dashboard', { token: adminToken });
    assert.strictEqual(dashAdminRes.status, 200);
    assert.strictEqual(dashAdminRes.json.metrics.todaySalesTotal, 220);
    assert.strictEqual(dashAdminRes.json.metrics.monthRevenueTotal, 220);
    assert.strictEqual(dashAdminRes.json.metrics.openOSCount, 1);

    const dashRepRes = await apiRequest(port, 'GET', '/api/dashboard', { token: reportsToken });
    assert.strictEqual(dashRepRes.status, 200);
    assert.strictEqual(dashRepRes.json.metrics.todaySalesTotal, 220);
    assert.strictEqual(dashRepRes.json.metrics.monthRevenueTotal, 220);
    assert.strictEqual(dashRepRes.json.metrics.contractsAccess.canViewRealized, true);
    assert.strictEqual(dashRepRes.json.metrics.contractsAccess.canViewReceivablesStatus, false);

    const dashRestrictedRes = await apiRequest(port, 'GET', '/api/dashboard', { token: restrictedToken });
    assert.strictEqual(dashRestrictedRes.status, 200);
    assert.strictEqual(dashRestrictedRes.json.metrics.todaySalesTotal, null, 'todaySalesTotal bloqueado para !reports');
    assert.strictEqual(dashRestrictedRes.json.metrics.monthRevenueTotal, null, 'monthRevenueTotal bloqueado para !reports');
    assert.strictEqual(dashRestrictedRes.json.metrics.todaySalesCount, 1, 'todaySalesCount operacional preservado');
    assert.strictEqual(dashRestrictedRes.json.metrics.openOSCount, 1, 'openOSCount operacional preservado');

    const dashExpOnlyRes = await apiRequest(port, 'GET', '/api/dashboard', { token: expOnlyToken });
    assert.strictEqual(dashExpOnlyRes.status, 200);
    assert.strictEqual(dashExpOnlyRes.json.metrics.todaySalesTotal, null, 'expenses=true sem reports não vê todaySalesTotal');
    assert.strictEqual(dashExpOnlyRes.json.metrics.monthRevenueTotal, null, 'expenses=true sem reports não vê monthRevenueTotal');
    assert.strictEqual(dashExpOnlyRes.json.metrics.contractsAccess.canViewReceivablesStatus, true, 'contratos autorizados preservados para expenses');

    // Render SSR de DashboardView (admin, !reports com nulls, e métricas ausentes undefined)
    const dashHtmlAdmin = ReactDOMServer.renderToStaticMarkup(
      React.createElement(dashMod.DashboardView, {
        metrics: dashAdminRes.json.metrics,
        recentWorkOrders: dashAdminRes.json.recentWorkOrders,
        recentSales: dashAdminRes.json.recentSales,
        lowStockProducts: dashAdminRes.json.lowStockProducts,
        onNavigate: () => {},
        onNewOS: () => {},
        onNewSale: () => {},
        onNewQuote: () => {},
        onQuickBackup: () => {},
        onPrintOS: () => {},
        onPrintSale: () => {},
        canViewReports: true,
        hideRevenue: false,
      })
    );
    const dashHtmlAdminNorm = dashHtmlAdmin.replace(/&#xA0;|&nbsp;|\u00A0/g, ' ');
    assert.ok(dashHtmlAdminNorm.includes('R$ 220,00'), 'Dashboard admin exibe R$ 220,00 no padrão brasileiro');
    assert.ok(dashHtmlAdminNorm.includes('Relatório Geral'), 'Dashboard admin exibe botão Relatório Geral');

    const dashHtmlRestricted = ReactDOMServer.renderToStaticMarkup(
      React.createElement(dashMod.DashboardView, {
        metrics: dashRestrictedRes.json.metrics,
        recentWorkOrders: dashRestrictedRes.json.recentWorkOrders,
        recentSales: dashRestrictedRes.json.recentSales,
        lowStockProducts: dashRestrictedRes.json.lowStockProducts,
        onNavigate: () => {},
        onNewOS: () => {},
        onNewSale: () => {},
        onNewQuote: () => {},
        onQuickBackup: () => {},
        onPrintOS: () => {},
        onPrintSale: () => {},
        canViewReports: false,
        hideRevenue: false,
      })
    );
    const dashHtmlRestrictedNorm = dashHtmlRestricted.replace(/&#xA0;|&nbsp;|\u00A0/g, ' ');
    assert.ok(!dashHtmlRestrictedNorm.includes('>R$ 220,00</h3>'), 'Dashboard !reports não exibe R$ 220,00 nos cards financeiros KPI');
    assert.ok(!dashHtmlRestrictedNorm.includes('Relatório Geral'), 'Dashboard !reports oculta Relatório Geral');
    assert.ok(dashHtmlRestrictedNorm.includes('Restrito'), 'Dashboard !reports exibe marcador Restrito');
    assert.ok(dashHtmlRestrictedNorm.includes('1 venda realizada'), 'Dashboard !reports preserva indicador operacional');

    const dashHtmlMissing = ReactDOMServer.renderToStaticMarkup(
      React.createElement(dashMod.DashboardView, {
        metrics: {
          ...dashRestrictedRes.json.metrics,
          todaySalesTotal: undefined,
          monthRevenueTotal: undefined,
        },
        recentWorkOrders: [],
        recentSales: [],
        lowStockProducts: [],
        onNavigate: () => {},
        onNewOS: () => {},
        onNewSale: () => {},
        onNewQuote: () => {},
        onQuickBackup: () => {},
        onPrintOS: () => {},
        onPrintSale: () => {},
        canViewReports: false,
      })
    );
    assert.ok(dashHtmlMissing.includes('Restrito'), 'Dashboard tolera campos undefined sem quebrar');
    console.log('[PASS] Objetivo A: Dashboard protegido no backend e adaptado em DashboardView (admin, reports, !reports, expenses)');

    // 2. Objetivo B — WorkOrdersView, QuotesView e ServicesView (consistência visual e repasse no App.tsx)
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    const woSrc = fs.readFileSync(path.join(ROOT, 'src/views/WorkOrdersView.tsx'), 'utf8');
    const addItemsSrc = fs.readFileSync(path.join(ROOT, 'src/components/AddItemsToOSModal.tsx'), 'utf8');
    const quotesSrc = fs.readFileSync(path.join(ROOT, 'src/views/QuotesView.tsx'), 'utf8');
    const servicesSrc = fs.readFileSync(path.join(ROOT, 'src/views/ServicesView.tsx'), 'utf8');

    assert.ok(appSrc.includes('canViewReports={canAccessReportsForUser(currentUser)}'), 'App.tsx passa canViewReports');

    const woHtmlAdmin = ReactDOMServer.renderToStaticMarkup(
      React.createElement(woMod.WorkOrdersView, {
        workOrders: initialDb.workOrders,
        customers: initialDb.customers,
        products: initialDb.products,
        services: initialDb.services,
        canViewReports: true,
        onSaveWorkOrder: async () => {},
        onDeleteWorkOrder: async () => {},
        onPrintWorkOrder: () => {},
      })
    );
    const woHtmlRestricted = ReactDOMServer.renderToStaticMarkup(
      React.createElement(woMod.WorkOrdersView, {
        workOrders: initialDb.workOrders,
        customers: initialDb.customers,
        products: initialDb.products,
        services: initialDb.services,
        canViewReports: false,
        onSaveWorkOrder: async () => {},
        onDeleteWorkOrder: async () => {},
        onPrintWorkOrder: () => {},
      })
    );
    assert.ok(woHtmlAdmin.includes('Relatório Faturamento'), 'OS admin exibe aba Relatório Faturamento');
    assert.ok(!woHtmlRestricted.includes('Relatório Faturamento'), 'OS !reports oculta aba Relatório Faturamento');
    assert.ok(woSrc.includes('{!hideRevenue && canViewReports && (') && woSrc.includes('canViewReports && activeMainTab === \'relatorio\''), 'OS oculta Preço Custo, Custo do item e Relatório');
    assert.ok(woSrc.includes('...(canViewReports && !hideRevenue'), 'OS omite costPrice para !canViewReports');
    assert.ok(addItemsSrc.includes('!hideRevenue && canViewReports') && addItemsSrc.includes('canViewReports = true'), 'AddItemsToOSModal protege campos de custo');

    assert.ok(quotesSrc.includes('!hideRevenue && canViewReports') && quotesSrc.includes('...(canViewReports && !hideRevenue'), 'QuotesView oculta Preço Custo e omite costPrice para !canViewReports');
    ReactDOMServer.renderToStaticMarkup(
      React.createElement(quotesMod.QuotesView, {
        quotes: initialDb.quotes,
        customers: initialDb.customers,
        products: initialDb.products,
        services: initialDb.services,
        canViewReports: false,
        onCreateQuote: async () => {},
        onUpdateQuote: async () => {},
        onConvertToOS: async () => {},
        onPrintQuote: () => {},
      })
    );

    const srvHtmlAdmin = ReactDOMServer.renderToStaticMarkup(
      React.createElement(servicesMod.ServicesView, {
        services: initialDb.services,
        canViewReports: true,
        hideRevenue: false,
        onSaveService: async () => {},
        onDeleteService: async () => {},
      })
    );
    const srvHtmlRestricted = ReactDOMServer.renderToStaticMarkup(
      React.createElement(servicesMod.ServicesView, {
        services: initialDb.services,
        canViewReports: false,
        hideRevenue: false,
        onSaveService: async () => {},
        onDeleteService: async () => {},
      })
    );
    assert.ok(srvHtmlAdmin.includes('Preço de Custo') && srvHtmlAdmin.includes('28.50'), 'Serviços admin exibe Preço de Custo');
    assert.ok(!srvHtmlRestricted.includes('Preço de Custo') && !srvHtmlRestricted.includes('28.50'), 'Serviços !reports oculta coluna Preço de Custo');
    assert.ok(servicesSrc.includes('canManageCost') && servicesSrc.includes('{canViewReports && !hideRevenue && ('), 'Serviços oculta custo no modal e omite ao salvar');
    console.log('[PASS] Objetivo B: WorkOrdersView, AddItemsToOSModal, QuotesView e ServicesView ocultam custos para !reports');

    // 3. Objetivo C — Permissão fiscal em POST /api/fiscal/emit e PUT /api/fiscal/config (simulação isolada, zero transmissão real)
    const invBefore = dbModule.getDatabase().fiscalInvoices.length;
    const emitForbidden = await apiRequest(port, 'POST', '/api/fiscal/emit', {
      token: restrictedToken,
      body: {
        type: 'nfe',
        referenceType: 'venda',
        referenceId: 'sale-1',
        recipient: { name: 'CLIENTE P15', document: '12345678900' },
        items: initialDb.sales[0].items,
        total: 220,
      },
    });
    assert.strictEqual(emitForbidden.status, 403, 'POST /api/fiscal/emit sem fiscal deve retornar 403');
    assert.strictEqual(emitForbidden.json.code, 'FORBIDDEN_FISCAL_PERMISSION');
    assert.strictEqual(dbModule.getDatabase().fiscalInvoices.length, invBefore, 'Bloqueio fiscal não gera nota');

    const cfgForbidden = await apiRequest(port, 'PUT', '/api/fiscal/config', {
      token: restrictedToken,
      body: { apiProvider: 'simulador' },
    });
    assert.strictEqual(cfgForbidden.status, 403, 'PUT /api/fiscal/config sem fiscal deve retornar 403');
    assert.strictEqual(cfgForbidden.json.code, 'FORBIDDEN_FISCAL_PERMISSION');

    // P1.6: GET de leitura fiscal exige permissão fiscal (403 quando fiscal === false)
    const invForbidden = await apiRequest(port, 'GET', '/api/fiscal/invoices', { token: restrictedToken });
    assert.strictEqual(invForbidden.status, 403, 'GET /api/fiscal/invoices sem fiscal deve retornar 403');
    assert.strictEqual(invForbidden.json.code, 'FORBIDDEN_FISCAL_PERMISSION');

    const getCfgForbidden = await apiRequest(port, 'GET', '/api/fiscal/config', { token: restrictedToken });
    assert.strictEqual(getCfgForbidden.status, 403, 'GET /api/fiscal/config sem fiscal deve retornar 403');
    assert.strictEqual(getCfgForbidden.json.code, 'FORBIDDEN_FISCAL_PERMISSION');

    // Usuário autorizado (fiscal: true) e Admin conseguem operar normalmente (em modo simulador local isolado)
    const cfgAuthorized = await apiRequest(port, 'PUT', '/api/fiscal/config', {
      token: reportsToken,
      body: { apiProvider: 'simulador', environment: 'homologacao' },
    });
    assert.strictEqual(cfgAuthorized.status, 200);

    const emitAuthorized = await apiRequest(port, 'POST', '/api/fiscal/emit', {
      token: reportsToken,
      body: {
        type: 'nfe',
        referenceType: 'venda',
        referenceId: 'sale-1',
        recipient: { name: 'CLIENTE P15', document: '12345678900' },
        items: initialDb.sales[0].items,
        total: 220,
      },
    });
    assert.strictEqual(emitAuthorized.status, 200, 'Usuário com fiscal:true emite no simulador isolado');
    assert.strictEqual(emitAuthorized.json.success, true);

    const emitAdmin = await apiRequest(port, 'POST', '/api/fiscal/emit', {
      token: adminToken,
      body: {
        type: 'nfe',
        referenceType: 'venda',
        referenceId: 'sale-1',
        recipient: { name: 'CLIENTE P15', document: '12345678900' },
        items: initialDb.sales[0].items,
        total: 220,
      },
    });
    assert.strictEqual(emitAdmin.status, 200, 'Admin emite normalmente');
    assert.strictEqual(
      apiMod.formatStockApiError({ code: 'FORBIDDEN_FISCAL_PERMISSION' }),
      'Você não possui permissão para emitir notas fiscais ou alterar configurações fiscais.'
    );
    console.log('[PASS] Objetivo C: Permissão permissions.fiscal aplicada em POST /api/fiscal/emit e PUT /api/fiscal/config');

    console.log('ALL P1.5 SECURITY & UI CONSISTENCY TESTS PASSED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('P1.5 TEST FAILED:', err);
  process.exit(1);
});
