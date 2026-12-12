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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-hiderev-op-vs-global-'));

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
process.env.JWT_SECRET = 'isolated_hiderev_op_vs_global_secret_12345';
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

const bundledCache = new Map();
async function bundleModule(entryRelPath) {
  if (bundledCache.has(entryRelPath)) return bundledCache.get(entryRelPath);
  const safeName = entryRelPath.replace(/[^a-zA-Z0-9_-]/g, '_');
  const outDir = path.join(tempDir, 'bundle_' + safeName);
  const bundle = await rolldown({
    input: path.join(ROOT, entryRelPath),
    external: (id) =>
      id === 'react' ||
      id.startsWith('react/') ||
      id === 'lucide-react' ||
      id.startsWith('lucide-react/') ||
      id === 'jspdf' ||
      id === 'jspdf-autotable' ||
      id === 'html2canvas' ||
      id === 'html2pdf.js',
  });
  await bundle.write({ dir: outDir, format: 'cjs' });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const code = fs.readFileSync(filePath, 'utf8');
  bundledCache.set(entryRelPath, { code, filePath, outDir });
  return { code, filePath, outDir };
}

async function loadBundledComponent(entryRelPath, reactMock) {
  const { code, filePath, outDir } = await bundleModule(entryRelPath);
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === 'react') return reactMock || React;
    if (id === 'jspdf' || id === 'jspdf-autotable' || id === 'html2canvas' || id === 'html2pdf.js') {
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

function makeHookedReact(customUseStateFn) {
  let idx = 0;
  const patchedUseState = (initial) => {
    idx++;
    const override = customUseStateFn(idx, initial);
    if (override !== undefined) return [override, () => {}];
    return React.useState(initial);
  };
  const base = {
    ...React,
    useState: patchedUseState,
    useEffect: () => {},
    useRef: React.useRef,
    useMemo: React.useMemo,
    useCallback: React.useCallback,
  };
  return { ...base, default: base };
}

async function main() {
  const todayIso = new Date().toISOString();
  const sampleProducts = [
    {
      id: 'prod-1',
      code: 'NVME-1TB',
      name: 'SSD NVME 1TB WD',
      category: 'pecas',
      brand: 'WD',
      costPrice: 177.77,
      sellingPrice: 430.0,
      stock: 8,
      minStock: 1,
      unit: 'UN',
      warrantyDays: 365,
      isActive: true,
    },
  ];
  const sampleServices = [
    {
      id: 'srv-1',
      code: 'SRV-INST',
      name: 'INSTALACAO SISTEMA OPERACIONAL',
      category: 'software',
      costPrice: 33.33,
      price: 150.0,
      estimatedHours: 1,
      defaultWarrantyDays: 90,
    },
  ];
  const sampleSellers = [{ id: 'sel-1', name: 'CARLOS VENDEDOR', commissionRate: 12.5, active: true }];
  const sampleCustomers = [{ id: 'cust-1', name: 'JOAO CLIENTE', document: '12345678909', city: 'Brasilia', state: 'DF' }];
  const sampleWorkOrder = {
    id: 'os-1',
    number: 8001,
    customerId: 'cust-1',
    customerName: 'JOAO CLIENTE',
    equipmentType: 'notebook',
    brand: 'DELL',
    model: 'INSPIRON 15',
    reportedIssue: 'LENTIDAO NO SISTEMA',
    status: 'concluida',
    sellerId: 'sel-1',
    sellerName: 'CARLOS VENDEDOR',
    technicianName: 'CARLOS VENDEDOR',
    items: [
      {
        id: 'osi-1',
        type: 'peca',
        description: 'SSD NVME 1TB WD',
        quantity: 1,
        unitPrice: 430.0,
        costPrice: 177.77,
        total: 430.0,
        productId: 'prod-1',
      },
      {
        id: 'osi-2',
        type: 'servico',
        description: 'INSTALACAO SISTEMA OPERACIONAL',
        quantity: 1,
        unitPrice: 150.0,
        costPrice: 33.33,
        total: 150.0,
        serviceId: 'srv-1',
      },
    ],
    partsTotal: 430.0,
    servicesTotal: 150.0,
    discount: 20.0,
    total: 560.0,
    entryDate: todayIso,
    createdAt: todayIso,
  };
  const sampleSale = {
    id: 'sale-1',
    number: 9001,
    customerId: 'cust-1',
    customerName: 'JOAO CLIENTE',
    sellerId: 'sel-1',
    sellerName: 'CARLOS VENDEDOR',
    items: [
      {
        id: 'si-1',
        productId: 'prod-1',
        productName: 'SSD NVME 1TB WD',
        code: 'NVME-1TB',
        quantity: 1,
        unitPrice: 430.0,
        costPrice: 177.77,
        total: 430.0,
      },
    ],
    subtotal: 430.0,
    discount: 10.0,
    total: 420.0,
    paymentMethod: 'pix',
    status: 'concluida',
    createdAt: todayIso,
  };

  async function renderWorkOrders({ mainTab = 'ordens', isModalOpen = false, editingOS = null, viewingOS = null, items = [], discount = 0, itemPickerType = 'servico', hideRevenue = true, canViewReports = true }) {
    let arrayCount = 0;
    let zeroCount = 0;
    const reactMock = makeHookedReact((idx, initial) => {
      if (idx === 3) return isModalOpen;
      if (idx === 4) return editingOS;
      if (idx === 5) return viewingOS;
      if (Array.isArray(initial)) {
        arrayCount++;
        if (arrayCount === 2 && isModalOpen) return items;
      }
      if (initial === 0) {
        zeroCount++;
        if (zeroCount === 1 && isModalOpen) return discount;
      }
      if (initial === 'servico' && itemPickerType) return itemPickerType;
      if (initial === 'ordens' && mainTab) return mainTab;
      return undefined;
    });
    const { WorkOrdersView } = await loadBundledComponent('src/views/WorkOrdersView.tsx', reactMock);
    return ReactDOMServer.renderToStaticMarkup(
      React.createElement(WorkOrdersView, {
        workOrders: [sampleWorkOrder],
        products: sampleProducts,
        services: sampleServices,
        customers: sampleCustomers,
        sellers: sampleSellers,
        canDelete: true,
        canManageInventory: true,
        canViewReports,
        onSaveWorkOrder: async () => sampleWorkOrder,
        onDeleteWorkOrder: async () => {},
        onRefreshData: async () => {},
        onPrintWorkOrder: () => {},
        hideRevenue,
        onToggleHideRevenue: () => {},
      })
    ).replace(/<!--\s*-->/g, '');
  }

  async function renderPos({ activeTab = 'pdv', cartItems = [], discount = 0, isCustomModal = false, isCheckout = false, paymentMethod = 'dinheiro', receivedAmount = 420, hideRevenue = true, canViewReports = true }) {
    let arrayCount = 0;
    let zeroCount = 0;
    let falseCount = 0;
    const reactMock = makeHookedReact((_idx, initial) => {
      if (initial === 'pdv') return activeTab;
      if (Array.isArray(initial)) {
        arrayCount++;
        if (arrayCount === 1) return cartItems;
      }
      if (initial === 0) {
        zeroCount++;
        if (zeroCount === 1) return discount;
        if (zeroCount === 2) return receivedAmount;
      }
      if (initial === 'dinheiro') return paymentMethod;
      if (initial === false) {
        falseCount++;
        if (falseCount === 5) return isCustomModal;
        if (falseCount === 9) return isCheckout;
      }
      return undefined;
    });
    const { PosView } = await loadBundledComponent('src/views/PosView.tsx', reactMock);
    return ReactDOMServer.renderToStaticMarkup(
      React.createElement(PosView, {
        products: sampleProducts,
        services: sampleServices,
        customers: sampleCustomers,
        sellers: sampleSellers,
        sales: [sampleSale],
        canViewReports,
        canManageInventory: true,
        onFinishSale: async () => sampleSale,
        onCancelSale: async () => {},
        onDeleteSale: async () => {},
        onPrintSale: () => {},
        hideRevenue,
        onToggleHideRevenue: () => {},
      })
    ).replace(/<!--\s*-->/g, '');
  }

  // 1. OS com hideRevenue = true: valores individuais de OS visíveis e editáveis; consolidados ocultos; custos protegidos
  const osListHide = await renderWorkOrders({ mainTab: 'ordens', hideRevenue: true, canViewReports: true });
  assert.strictEqual(osListHide.includes('R$ 560.00'), true, 'Listagem OS exibe total individual da OS com hideRevenue=true');

  const osDiarioHide = await renderWorkOrders({ mainTab: 'historico', hideRevenue: true, canViewReports: true });
  assert.strictEqual(osDiarioHide.includes('R$ •••••'), true, 'Cards consolidados da aba Diário de OS continuam ocultos com hideRevenue=true');
  assert.strictEqual(osDiarioHide.includes('R$ 150.00'), true, 'Linha individual da tabela diária de OS exibe servicesTotal');
  assert.strictEqual(osDiarioHide.includes('R$ 430.00'), true, 'Linha individual da tabela diária de OS exibe partsTotal');
  assert.strictEqual(osDiarioHide.includes('R$ 560.00'), true, 'Linha individual da tabela diária de OS exibe total da OS');

  const osModalHide = await renderWorkOrders({
    mainTab: 'ordens',
    isModalOpen: true,
    editingOS: sampleWorkOrder,
    items: sampleWorkOrder.items,
    discount: 20,
    hideRevenue: true,
    canViewReports: true,
  });
  assert.strictEqual(osModalHide.includes('Padrão: R$ 150.00'), true, 'Seletor de serviço na OS exibe preço com hideRevenue=true');
  assert.strictEqual(osModalHide.includes('R$ 430.00'), true, 'Seletor/subtotal de peça na OS exibe preço com hideRevenue=true');
  assert.strictEqual(osModalHide.includes('placeholder="0,00"'), true, 'Campo editável Valor Unitário renderizado na OS com hideRevenue=true');
  assert.strictEqual(osModalHide.includes('value="430"'), true, 'Input editável Unit do item da OS renderizado com hideRevenue=true');
  assert.strictEqual(osModalHide.includes('value="20"'), true, 'Input editável Desconto da OS renderizado com hideRevenue=true');
  assert.strictEqual(osModalHide.includes('560.00'), true, 'Total da OS no formulário visível com hideRevenue=true');
  assert.strictEqual(osModalHide.includes('177.77'), false, 'Custo da peça não vaza no formulário OS com hideRevenue=true');
  assert.strictEqual(osModalHide.includes('Custo:'), false, 'Input de Custo oculto com hideRevenue=true');

  const osModalPecaHide = await renderWorkOrders({
    mainTab: 'ordens',
    isModalOpen: true,
    editingOS: sampleWorkOrder,
    items: sampleWorkOrder.items,
    discount: 20,
    itemPickerType: 'peca',
    hideRevenue: true,
    canViewReports: true,
  });
  assert.strictEqual(osModalPecaHide.includes('R$ 430.00'), true, 'Seletor de peça na OS exibe preço com hideRevenue=true');

  const osViewHide = await renderWorkOrders({ mainTab: 'ordens', viewingOS: sampleWorkOrder, hideRevenue: true, canViewReports: true });
  assert.strictEqual(osViewHide.includes('R$ 430.00'), true, 'Detalhes da OS exibe peças e item unitário/total com hideRevenue=true');
  assert.strictEqual(osViewHide.includes('R$ 150.00'), true, 'Detalhes da OS exibe mão de obra com hideRevenue=true');
  assert.strictEqual(osViewHide.includes('R$ 20.00'), true, 'Detalhes da OS exibe desconto com hideRevenue=true');
  assert.strictEqual(osViewHide.includes('R$ 560.00'), true, 'Detalhes da OS exibe total geral da OS com hideRevenue=true');

  // 2 & 3. PDV com hideRevenue = true: catálogo, carrinho, checkout e histórico individual visíveis; consolidados ocultos
  const pdvCartHide = await renderPos({
    activeTab: 'pdv',
    cartItems: sampleSale.items,
    discount: 10,
    hideRevenue: true,
    canViewReports: true,
  });
  assert.strictEqual(pdvCartHide.includes('R$ 430.00'), true, 'PDV catálogo e carrinho exibem preços individuais com hideRevenue=true');
  assert.strictEqual(pdvCartHide.includes('value="430"'), true, 'Input editável Unit no carrinho PDV renderizado com hideRevenue=true');
  assert.strictEqual(pdvCartHide.includes('177.77'), false, 'Custo da peça não aparece no PDV');

  const pdvCheckoutCashHide = await renderPos({
    activeTab: 'pdv',
    cartItems: sampleSale.items,
    discount: 10,
    isCheckout: true,
    paymentMethod: 'dinheiro',
    receivedAmount: 450,
    hideRevenue: true,
    canViewReports: true,
  });
  assert.strictEqual(pdvCheckoutCashHide.includes('R$ 420.00'), true, 'Checkout PDV exibe Total a Receber com hideRevenue=true');
  assert.strictEqual(pdvCheckoutCashHide.includes('R$ 10.00'), true, 'Checkout PDV exibe Desconto com hideRevenue=true');
  assert.strictEqual(pdvCheckoutCashHide.includes('value="450"'), true, 'Checkout PDV mantém Valor Recebido editável com hideRevenue=true');
  assert.strictEqual(pdvCheckoutCashHide.includes('R$ 30.00'), true, 'Checkout PDV exibe Troco a Devolver com hideRevenue=true');

  const pdvCheckoutCreditHide = await renderPos({
    activeTab: 'pdv',
    cartItems: sampleSale.items,
    discount: 10,
    isCheckout: true,
    paymentMethod: 'credito',
    hideRevenue: true,
    canViewReports: true,
  });
  assert.strictEqual(pdvCheckoutCreditHide.includes('2x de R$ 210.00'), true, 'Checkout PDV exibe parcelas e valor por parcela com hideRevenue=true');

  const pdvHistHide = await renderPos({ activeTab: 'historico', hideRevenue: true, canViewReports: true });
  assert.strictEqual(pdvHistHide.includes('R$ •••••'), true, 'Cards Faturamento do Dia e Ticket Médio no Histórico PDV continuam ocultos');
  assert.strictEqual(pdvHistHide.includes('R$ 420.00'), true, 'Linha individual da venda no Histórico PDV exibe total');
  assert.strictEqual(pdvHistHide.includes('R$ 430.00'), true, 'Linha individual da venda no Histórico PDV exibe subtotal');

  // Relatórios consolidados de OS e PDV permanecem ocultos com hideRevenue=true
  const osReportHide = await renderWorkOrders({ mainTab: 'relatorio', hideRevenue: true, canViewReports: true });
  assert.strictEqual(osReportHide.includes('R$ •••••'), true, 'Aba Relatório OS continua ocultando indicadores consolidados com hideRevenue=true');
  assert.strictEqual(osReportHide.includes('12.5%'), false, 'Comissão no relatório OS fica oculta quando hideRevenue=true');

  const pdvReportHide = await renderPos({ activeTab: 'relatorio', hideRevenue: true, canViewReports: true });
  assert.strictEqual(pdvReportHide.includes('R$ •••••'), true, 'Aba Relatório PDV continua ocultando indicadores consolidados com hideRevenue=true');

  // 4 & 5. Usuário sem permissions.reports com hideRevenue=false e true: custos/margem/comissão bloqueados
  for (const hr of [false, true]) {
    const osNoReportsModal = await renderWorkOrders({
      mainTab: 'ordens',
      isModalOpen: true,
      editingOS: sampleWorkOrder,
      items: sampleWorkOrder.items.map(({ costPrice: _omit, ...rest }) => rest),
      discount: 20,
      hideRevenue: hr,
      canViewReports: false,
    });
    assert.strictEqual(osNoReportsModal.includes('Custo:'), false, `Sem reports (hideRevenue=${hr}): input Custo permanece oculto`);
    assert.strictEqual(osNoReportsModal.includes('Preço Custo'), false, `Sem reports (hideRevenue=${hr}): Preço Custo avulso permanece oculto`);
    assert.strictEqual(osNoReportsModal.includes('value="430"'), true, `Sem reports (hideRevenue=${hr}): Unit de venda permanece visível`);

    const pdvNoReportsCustom = await renderPos({
      activeTab: 'pdv',
      isCustomModal: true,
      hideRevenue: hr,
      canViewReports: false,
    });
    assert.strictEqual(pdvNoReportsCustom.includes('Preço Custo'), false, `PDV sem reports (hideRevenue=${hr}): Preço Custo permanece oculto`);
  }

  // Dashboard continua ocultando faturamento global
  const { DashboardView } = await loadBundledComponent('src/views/DashboardView.tsx');
  const dashHtmlHide = ReactDOMServer.renderToStaticMarkup(
    React.createElement(DashboardView, {
      metrics: {
        todaySalesCount: 1,
        todaySalesTotal: 420,
        monthRevenueTotal: 980,
        openOSCount: 1,
        readyOSCount: 0,
        deliveredMonthOSCount: 0,
        lowStockCount: 0,
      },
      recentWorkOrders: [sampleWorkOrder],
      recentSales: [sampleSale],
      lowStockProducts: [],
      canViewReports: true,
      hideRevenue: true,
      onNavigate: () => {},
      onNewOS: () => {},
      onNewSale: () => {},
      onNewQuote: () => {},
      onQuickBackup: () => {},
      onPrintOS: () => {},
      onPrintSale: () => {},
    })
  );
  assert.strictEqual(dashHtmlHide.includes('R$ ••••'), true, 'Dashboard mantém ocultação de faturamento global');
  assert.strictEqual(dashHtmlHide.includes('980.00') || dashHtmlHide.includes('980,00'), false);

  // 6, 7 & 8. Backend isolado: edição de OS preserva custo real (nunca vira 0), item avulso no catálogo & PDV/cancelamento/estoque intactos
  const passwordHash = authService.hashPassword('senha1234');
  const initialDb = {
    storeSettings: {
      storeName: 'Power Tech HideRev Test',
      adminPasswordHash: passwordHash,
      nextWorkOrderNumber: 8000,
      nextSaleNumber: 9000,
    },
    users: [
      {
        id: 'u-admin',
        username: 'admin',
        name: 'Admin',
        role: 'admin',
        active: true,
        passwordHash,
      },
      {
        id: 'u-op',
        username: 'op_pdv_os',
        name: 'Operador Balcao',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: true,
          pos: true,
          inventory: true,
          services: true,
          customers: true,
          reports: false,
          expenses: false,
        },
      },
    ],
    customers: sampleCustomers,
    products: sampleProducts,
    services: sampleServices,
    sellers: sampleSellers,
    workOrders: [
      {
        ...sampleWorkOrder,
        items: [
          ...sampleWorkOrder.items,
          {
            id: 'osi-custom-1',
            type: 'peca',
            isCustom: true,
            description: 'PARAFUSO ESPECIAL IMPORTADO',
            quantity: 1,
            unitPrice: 80.0,
            costPrice: 45.5,
            total: 80.0,
          },
        ],
        partsTotal: 510.0,
        total: 640.0,
      },
    ],
    sales: [],
    quotes: [],
    expenses: [],
    receivables: [],
    stockMovements: [
      {
        id: 'mov-init-1',
        productId: 'prod-1',
        type: 'saida_os',
        quantity: 1,
        referenceType: 'workOrder',
        referenceId: 'os-1',
        createdAt: todayIso,
      },
    ],
    stockOperations: [],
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
      assert.strictEqual(r.status, 200);
      return r.json.token;
    };
    const adminToken = await login('admin');
    const opToken = await login('op_pdv_os');

    // 7a. Admin edita OS omitindo costPrice dos itens (como ocorre com hideRevenue=true): custo histórico preservado
    const editAdminOmitted = await apiRequest(port, 'PUT', '/api/work-orders/os-1', {
      token: adminToken,
      body: {
        clientRequestId: 'os-edit-hiderev-admin-1',
        customerId: 'cust-1',
        customerName: 'JOAO CLIENTE',
        status: 'concluida',
        discount: 10,
        items: [
          {
            id: 'osi-1',
            type: 'peca',
            description: 'SSD NVME 1TB WD',
            quantity: 1,
            unitPrice: 450.0,
            total: 450.0,
            productId: 'prod-1',
          },
          {
            id: 'osi-2',
            type: 'servico',
            description: 'INSTALACAO SISTEMA OPERACIONAL',
            quantity: 1,
            unitPrice: 150.0,
            total: 150.0,
            serviceId: 'srv-1',
          },
          {
            id: 'osi-custom-1',
            type: 'peca',
            isCustom: true,
            description: 'PARAFUSO ESPECIAL IMPORTADO',
            quantity: 1,
            unitPrice: 90.0,
            total: 90.0,
          },
        ],
      },
    });
    assert.strictEqual(editAdminOmitted.status, 200);
    const dbAfterAdminEdit = dbModule.getDatabase().workOrders.find((o) => o.id === 'os-1');
    assert.strictEqual(dbAfterAdminEdit.items[0].costPrice, 177.77, 'Edição admin sem costPrice preserva custo real da peça');
    assert.strictEqual(dbAfterAdminEdit.items[1].costPrice, 33.33, 'Edição admin sem costPrice preserva custo real do serviço');
    assert.strictEqual(dbAfterAdminEdit.items[2].costPrice, 45.5, 'Edição admin sem costPrice preserva custo real do item avulso');

    // 7b. Operador sem reports edita OS (mesmo tentando injetar costPrice: 0): custo real preservado e costPrice oculto na resposta
    const editOpRes = await apiRequest(port, 'PUT', '/api/work-orders/os-1', {
      token: opToken,
      body: {
        clientRequestId: 'os-edit-hiderev-op-1',
        customerId: 'cust-1',
        customerName: 'JOAO CLIENTE',
        status: 'concluida',
        discount: 5,
        items: [
          {
            id: 'osi-1',
            type: 'peca',
            description: 'SSD NVME 1TB WD',
            quantity: 1,
            unitPrice: 460.0,
            costPrice: 0,
            total: 460.0,
            productId: 'prod-1',
          },
          {
            id: 'osi-custom-1',
            type: 'peca',
            isCustom: true,
            description: 'PARAFUSO ESPECIAL IMPORTADO',
            quantity: 1,
            unitPrice: 95.0,
            costPrice: 0,
            total: 95.0,
          },
        ],
      },
    });
    assert.strictEqual(editOpRes.status, 200);
    assert.strictEqual('costPrice' in editOpRes.json.items[0], false, 'Resposta API para !reports não expõe costPrice');
    assert.strictEqual('costPrice' in editOpRes.json.items[1], false);
    const dbAfterOpEdit = dbModule.getDatabase().workOrders.find((o) => o.id === 'os-1');
    assert.strictEqual(dbAfterOpEdit.items[0].costPrice, 177.77, 'Operador !reports não zera custo da peça');
    assert.strictEqual(dbAfterOpEdit.items[1].costPrice, 45.5, 'Operador !reports não zera custo do item avulso');

    // 4 & 6. Venda no PDV por operador sem reports + cancelamento + comissão/custos protegidos
    const saleCreateRes = await apiRequest(port, 'POST', '/api/sales', {
      token: opToken,
      body: {
        clientRequestId: 'sale-hiderev-op-1',
        customerId: 'cust-1',
        customerName: 'JOAO CLIENTE',
        sellerId: 'sel-1',
        sellerName: 'CARLOS VENDEDOR',
        items: [
          {
            id: 'sli-1',
            productId: 'prod-1',
            productName: 'SSD NVME 1TB WD',
            quantity: 2,
            unitPrice: 430.0,
            total: 860.0,
          },
        ],
        subtotal: 860.0,
        discount: 10.0,
        total: 850.0,
        paymentMethod: 'dinheiro',
        receivedAmount: 900.0,
        changeAmount: 50.0,
      },
    });
    assert.strictEqual(saleCreateRes.status, 201);
    assert.strictEqual('costPrice' in saleCreateRes.json.items[0], false, 'Venda API omite costPrice para !reports');
    const createdSaleDb = dbModule.getDatabase().sales.find((s) => s.id === saleCreateRes.json.id);
    assert.strictEqual(createdSaleDb.items[0].costPrice, 177.77, 'CMV histórico gravado corretamente sem enviar costPrice');
    assert.strictEqual(dbModule.getDatabase().products[0].stock, 6, 'Baixa de 2 unidades no estoque (8 -> 6)');

    // Sellers endpoint mantém commissionRate oculto para !reports
    const sellersOp = await apiRequest(port, 'GET', '/api/sellers', { token: opToken });
    assert.strictEqual(sellersOp.status, 200);
    assert.strictEqual('commissionRate' in sellersOp.json[0], false, 'Comissão oculta para !reports');

    // Cancelamento estorna corretamente
    const cancelRes = await apiRequest(port, 'POST', `/api/sales/${createdSaleDb.id}/cancel`, {
      token: adminToken,
      body: { clientRequestId: 'sale-cancel-hiderev-1', adminPassword: 'senha1234' },
    });
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(dbModule.getDatabase().products[0].stock, 8, 'Cancelamento estorna exatamente as 2 unidades (6 -> 8)');

    // 6b. handleRegisterCartItem em PosView.tsx não força costPrice: 0 artificialmente
    const posSrc = fs.readFileSync(path.join(ROOT, 'src/views/PosView.tsx'), 'utf8');
    assert.strictEqual(
      posSrc.includes('costPrice: !canViewReports || hideRevenue ? 0'),
      false,
      'PosView não deve mais forçar costPrice: 0 por causa de hideRevenue ou !canViewReports'
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log('ALL HIDE_REVENUE OPERATIONAL VS GLOBAL TESTS PASSED (8/8 scenarios verified)');
}

main().catch((err) => {
  console.error('HIDE_REVENUE OPERATIONAL VS GLOBAL TEST FAILED:', err);
  process.exit(1);
});
