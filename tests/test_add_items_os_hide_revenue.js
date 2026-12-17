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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-os-additems-hiderev-'));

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
process.env.JWT_SECRET = 'isolated_os_additems_secret_123456';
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

async function bundleComponent(entryRelPath, reactOverride, { origin = 'http://127.0.0.1', authToken = null, fetchImpl = null } = {}) {
  const safeName = entryRelPath.replace(/[^a-zA-Z0-9_-]/g, '_') + '_' + Math.random().toString(36).slice(2, 7);
  const outDir = path.join(tempDir, 'bundle_' + safeName);
  const bundle = await rolldown({
    input: path.join(ROOT, entryRelPath),
    external: (id) =>
      id === 'react' ||
      id.startsWith('react/') ||
      id === 'lucide-react' ||
      id.startsWith('lucide-react/'),
  });
  await bundle.write({ dir: outDir, format: 'cjs' });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const code = fs.readFileSync(filePath, 'utf8');
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === 'react' && reactOverride) return reactOverride;
    return rootRequire(id);
  };
  const winStub = {
    location: { origin },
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
    sessionStorage: {
      getItem: (k) => (k === 'powertech_auth_token' ? authToken : null),
      setItem: () => {},
      removeItem: () => {},
    },
    window: winStub,
    self: winStub,
    fetch: fetchImpl || global.fetch,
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

function createStatefulReactHarness() {
  const stateSlots = [];
  const refSlots = [];
  let stateIdx = 0;
  let refIdx = 0;

  const harness = {
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
    },
    getState(slotIndex) {
      return stateSlots[slotIndex];
    },
    createReactMock() {
      const apiObj = {
        ...React,
        useState: (initial) => {
          const i = stateIdx++;
          if (!(i in stateSlots)) {
            stateSlots[i] = typeof initial === 'function' ? initial() : initial;
          }
          const setter = (valOrFn) => {
            stateSlots[i] = typeof valOrFn === 'function' ? valOrFn(stateSlots[i]) : valOrFn;
          };
          return [stateSlots[i], setter];
        },
        useEffect: () => {},
        useRef: (initial) => {
          const i = refIdx++;
          if (!(i in refSlots)) {
            refSlots[i] = { current: initial };
          }
          return refSlots[i];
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

function createModalReactForState({ tab, pendingItems = [], selectedServiceId = '', servicePrice = '', selectedProductId = '', productPrice = '' }) {
  let stateCallIndex = 0;
  return {
    ...React,
    default: {
      ...React,
      useState: (initial) => {
        stateCallIndex++;
        if (stateCallIndex === 1 && initial === 'servico_cadastrado') return [tab, () => {}];
        if (stateCallIndex === 2 && Array.isArray(initial)) return [pendingItems, () => {}];
        if (initial === '' && selectedServiceId && stateCallIndex <= 10) {
          // selectedServiceId is declared right before serviceQty/servicePrice
        }
        return React.useState(initial);
      },
      useEffect: () => {},
      useRef: React.useRef,
    },
    useState: (initial) => {
      stateCallIndex++;
      if (stateCallIndex === 1 && initial === 'servico_cadastrado') return [tab, () => {}];
      if (stateCallIndex === 2 && Array.isArray(initial)) return [pendingItems, () => {}];
      return React.useState(initial);
    },
    useEffect: () => {},
    useRef: React.useRef,
  };
}

async function main() {
  const sampleProducts = [
    {
      id: 'prod-1',
      code: 'SSD-480',
      name: 'SSD SATA 480GB KINGSTON',
      category: 'pecas',
      brand: 'KINGSTON',
      costPrice: 88.88,
      sellingPrice: 245.9,
      stock: 6,
      minStock: 1,
      unit: 'UN',
      warrantyDays: 180,
      isActive: true,
    },
  ];
  const sampleServices = [
    {
      id: 'srv-1',
      code: 'SRV-LIMPEZA',
      name: 'LIMPEZA COMPLETA E PASTA TERMICA',
      category: 'manutencao',
      costPrice: 44.44,
      price: 135.0,
      estimatedHours: 2,
      defaultWarrantyDays: 90,
    },
  ];
  const sampleWorkOrder = {
    id: 'os-1',
    number: 7001,
    customerId: 'cust-1',
    customerName: 'CLIENTE TESTE OS',
    status: 'analise',
    items: [],
    partsTotal: 0,
    servicesTotal: 0,
    discount: 0,
    total: 200.0,
    createdAt: new Date().toISOString(),
  };
  const samplePending = [
    {
      id: 'pend-1',
      type: 'peca',
      description: 'SSD SATA 480GB KINGSTON',
      quantity: 2,
      unitPrice: 245.9,
      costPrice: 88.88,
      warrantyDays: 180,
      total: 491.8,
      productId: 'prod-1',
      isCustom: false,
    },
  ];

  async function renderModal({ tab, hideRevenue, canViewReports = true, pendingItems = [] }) {
    const reactMock = createModalReactForState({ tab, pendingItems });
    const { AddItemsToOSModal } = await bundleComponent('src/components/AddItemsToOSModal.tsx', reactMock);
    return ReactDOMServer.renderToStaticMarkup(
      React.createElement(AddItemsToOSModal, {
        workOrder: sampleWorkOrder,
        products: sampleProducts,
        services: sampleServices,
        isOpen: true,
        canManageInventory: true,
        canViewReports,
        hideRevenue,
        onClose: () => {},
        onSaveSuccess: async () => {},
      })
    );
  }

  // 1 & 2. Com hideRevenue = true, preços de venda de produtos e serviços aparecem e inputs continuam editáveis
  const htmlProdRegHide = await renderModal({
    tab: 'produto_cadastrado',
    hideRevenue: true,
    canViewReports: true,
    pendingItems: samplePending,
  });
  assert.strictEqual(htmlProdRegHide.includes('R$ 245.90'), true, 'Preço de venda do produto deve aparecer na lista com hideRevenue=true');
  assert.strictEqual(htmlProdRegHide.includes('placeholder="0,00"'), true, 'Campo editável de valor unitário do produto deve ser renderizado com hideRevenue=true');
  assert.strictEqual(htmlProdRegHide.includes('value="245.9"'), true, 'Input editável Unit do item pendente deve permanecer visível com hideRevenue=true');
  assert.strictEqual(htmlProdRegHide.includes('R$ 491.80'), true, 'Total do item/subtotal deve permanecer visível no modal com hideRevenue=true');
  assert.strictEqual(htmlProdRegHide.includes('R$ 200.00'), true, 'Total Atual da OS no modal deve permanecer visível com hideRevenue=true');
  assert.strictEqual(htmlProdRegHide.includes('R$ 691.80'), true, 'Novo Total da OS no modal deve permanecer visível com hideRevenue=true');
  assert.strictEqual(htmlProdRegHide.includes('R$ •••••'), false, 'Preços na janela de adicionar itens não devem ficar mascarados com hideRevenue=true');

  const htmlProdCustomHide = await renderModal({
    tab: 'produto_avulso',
    hideRevenue: true,
    canViewReports: true,
  });
  assert.strictEqual(htmlProdCustomHide.includes('placeholder="0.00"'), true, 'Peça avulsa deve manter input editável de valor unitário com hideRevenue=true');
  assert.strictEqual(htmlProdCustomHide.includes('Preço Custo'), false, 'Peça avulsa deve continuar ocultando Preço Custo com hideRevenue=true');

  const htmlServRegHide = await renderModal({
    tab: 'servico_cadastrado',
    hideRevenue: true,
    canViewReports: true,
  });
  assert.strictEqual(htmlServRegHide.includes('R$ 135.00'), true, 'Preço de venda do serviço deve aparecer na lista com hideRevenue=true');
  assert.strictEqual(htmlServRegHide.includes('placeholder="0,00"'), true, 'Campo editável de valor unitário do serviço deve ser renderizado com hideRevenue=true');
  assert.strictEqual(htmlServRegHide.includes('R$ •••••'), false, 'Preços de serviços na janela de adicionar itens não devem ficar mascarados');

  const htmlServCustomHide = await renderModal({
    tab: 'servico_avulso',
    hideRevenue: true,
    canViewReports: true,
  });
  assert.strictEqual(htmlServCustomHide.includes('placeholder="0.00"'), true, 'Serviço avulso deve manter input editável de valor unitário com hideRevenue=true');
  assert.strictEqual(htmlServCustomHide.includes('Preço Custo'), false, 'Serviço avulso deve continuar ocultando Preço Custo com hideRevenue=true');

  // 3. Com hideRevenue = false e canViewReports = true, tudo funciona normalmente incluindo campo Custo
  const htmlProdVisible = await renderModal({
    tab: 'produto_cadastrado',
    hideRevenue: false,
    canViewReports: true,
    pendingItems: samplePending,
  });
  assert.strictEqual(htmlProdVisible.includes('R$ 245.90'), true);
  assert.strictEqual(htmlProdVisible.includes('value="245.9"'), true);
  assert.strictEqual(htmlProdVisible.includes('Custo:'), true, 'Com hideRevenue=false e canViewReports=true, Custo aparece normalmente');
  assert.strictEqual(htmlProdVisible.includes('value="88.88"'), true);

  // 4. Campos de custo continuam protegidos para hideRevenue=true e para canViewReports=false
  assert.strictEqual(htmlProdRegHide.includes('Custo:'), false, 'Custo no item pendente não pode vazar com hideRevenue=true');
  assert.strictEqual(htmlProdRegHide.includes('88.88'), false, 'costPrice do produto não pode aparecer com hideRevenue=true');
  assert.strictEqual(htmlServRegHide.includes('44.44'), false, 'costPrice do serviço não pode aparecer com hideRevenue=true');
  assert.strictEqual(/lucro|margem/i.test(htmlProdRegHide), false, 'Margem/lucro não pode aparecer no modal');

  const htmlNoReports = await renderModal({
    tab: 'produto_avulso',
    hideRevenue: false,
    canViewReports: false,
    pendingItems: samplePending,
  });
  assert.strictEqual(htmlNoReports.includes('Preço Custo'), false, 'Preço Custo oculto quando canViewReports=false');
  assert.strictEqual(htmlNoReports.includes('Custo:'), false, 'Custo pendente oculto quando canViewReports=false');
  assert.strictEqual(htmlNoReports.includes('value="245.9"'), true, 'Preço Unitário visível para usuário sem reports');

  // 5 & 6. Backend isolado: adicionar produto e serviço via POST /api/work-orders/:id/items continua funcionando
  const passwordHash = authService.hashPassword('senha1234');
  const initialDb = {
    storeSettings: {
      storeName: 'Power Tech OS Modal Test',
      adminPasswordHash: passwordHash,
      nextWorkOrderNumber: 7000,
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
        username: 'tecnico_os',
        name: 'Tecnico OS',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: true,
          inventory: true,
          services: true,
          customers: true,
          reports: false,
        },
      },
    ],
    customers: [{ id: 'cust-1', name: 'CLIENTE TESTE OS', document: '12345678909' }],
    products: sampleProducts,
    services: sampleServices,
    workOrders: [
      sampleWorkOrder,
      {
        ...sampleWorkOrder,
        id: 'os-admin-hide',
        number: 7002,
        items: [],
        total: 0,
      },
      {
        ...sampleWorkOrder,
        id: 'os-explicit-cost',
        number: 7003,
        items: [],
        total: 0,
      },
    ],
    sales: [],
    quotes: [],
    stockMovements: [],
    stockOperations: [],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialDb, null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();
  const { server, port } = await startEphemeralServer(app);

  try {
    const loginRes = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username: 'tecnico_os', password: 'senha1234' },
    });
    assert.strictEqual(loginRes.status, 200);
    const opToken = loginRes.json.token;

    const addItemsRes = await apiRequest(port, 'POST', '/api/work-orders/os-1/items', {
      token: opToken,
      body: {
        clientRequestId: 'additems-hiderev-test-1',
        items: [
          {
            type: 'peca',
            description: 'SSD SATA 480GB KINGSTON',
            quantity: 2,
            unitPrice: 250,
            warrantyDays: 180,
            total: 500,
            productId: 'prod-1',
            isCustom: false,
          },
          {
            type: 'servico',
            description: 'LIMPEZA COMPLETA E PASTA TERMICA',
            quantity: 1,
            unitPrice: 135,
            warrantyDays: 90,
            total: 135,
            serviceId: 'srv-1',
            isCustom: false,
          },
        ],
      },
    });
    assert.strictEqual(addItemsRes.status, 200, 'POST /api/work-orders/:id/items deve adicionar peça e serviço normalmente');
    assert.strictEqual(addItemsRes.json.items.length, 2);
    assert.strictEqual(addItemsRes.json.total, 635);
    assert.strictEqual('costPrice' in addItemsRes.json.items[0], false, 'Resposta API para !reports mantém costPrice omitido');

    const freshDb = dbModule.getDatabase();
    assert.strictEqual(freshDb.products[0].stock, 4, 'Estoque do produto reduzido de 6 para 4');
    assert.strictEqual(freshDb.stockMovements.length, 1, 'Exatamente 1 movimentação física de saída para a peça');
    assert.strictEqual(freshDb.stockMovements[0].type, 'saida_os');
    assert.strictEqual(freshDb.workOrders[0].items[0].costPrice, 88.88, 'CMV histórico do produto preservado no banco');
    assert.strictEqual(freshDb.workOrders[0].items[1].costPrice, 44.44, 'Custo histórico do serviço preservado no banco');

    // 7. Demais telas preservam sua proteção de valores com hideRevenue = true
    const { DashboardView } = await bundleComponent('src/views/DashboardView.tsx');
    const dashHtmlHide = ReactDOMServer.renderToStaticMarkup(
      React.createElement(DashboardView, {
        metrics: {
          todaySalesCount: 1,
          todaySalesTotal: 999.9,
          monthRevenueTotal: 5555.5,
          openOSCount: 1,
          readyOSCount: 0,
          deliveredMonthOSCount: 0,
          lowStockCount: 0,
        },
        recentWorkOrders: [sampleWorkOrder],
        recentSales: [],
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
    assert.strictEqual(dashHtmlHide.includes('R$ ••••'), true, 'DashboardView continua ocultando valores quando hideRevenue=true');
    assert.strictEqual(dashHtmlHide.includes('999.90') || dashHtmlHide.includes('999,90'), false);
    assert.strictEqual(dashHtmlHide.includes('5555.50') || dashHtmlHide.includes('5.555,50'), false);

    const { ServicesView } = await bundleComponent('src/views/ServicesView.tsx');
    const servViewHide = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ServicesView, {
        services: sampleServices,
        canViewReports: true,
        hideRevenue: true,
        onSaveService: async () => {},
        onDeleteService: async () => {},
      })
    );
    assert.strictEqual(servViewHide.includes('R$ •••••'), true, 'ServicesView continua mascarando custo quando hideRevenue=true e canViewReports=true');
    assert.strictEqual(servViewHide.includes('135.00'), true, 'ServicesView mantém preço individual de venda visível na tabela quando hideRevenue=true');
    assert.strictEqual(servViewHide.includes('44.44'), false, 'ServicesView continua ocultando costPrice quando hideRevenue=true');

    // 8. Fluxo real de preservação de custo em updatePendingItemField e fluxo completo no AddItemsToOSModal (cenários 1-10)
    const adminLoginRes = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: 'senha1234' },
    });
    assert.strictEqual(adminLoginRes.status, 200);
    const adminToken = adminLoginRes.json.token;

    const capturedPayloads = [];
    const interceptingFetch = async (url, options = {}) => {
      if (String(url).includes('/items') && options?.body) {
        capturedPayloads.push(JSON.parse(options.body));
      }
      return global.fetch(url, options);
    };

    const harness = createStatefulReactHarness();
    const hookReact = harness.createReactMock();
    const modalMod = await bundleComponent('src/components/AddItemsToOSModal.tsx', hookReact, {
      origin: `http://127.0.0.1:${port}`,
      authToken: adminToken,
      fetchImpl: interceptingFetch,
    });

    // Teste direto da função updatePendingItemField
    const pendingNoCost = {
      id: 'p-test-1',
      type: 'peca',
      description: 'SSD SATA 480GB KINGSTON',
      quantity: 1,
      unitPrice: 245.9,
      warrantyDays: 180,
      total: 245.9,
      productId: 'prod-1',
      isCustom: false,
    };
    const afterQty = modalMod.updatePendingItemField(pendingNoCost, 'quantity', 3);
    assert.strictEqual('costPrice' in afterQty, false, 'updatePendingItemField(quantity) não cria costPrice=0 quando ausente');
    assert.strictEqual(afterQty.quantity, 3);
    assert.strictEqual(afterQty.total, 737.7);

    const afterUnit = modalMod.updatePendingItemField(afterQty, 'unitPrice', 260);
    assert.strictEqual('costPrice' in afterUnit, false, 'updatePendingItemField(unitPrice) mantém costPrice ausente');
    assert.strictEqual(afterUnit.unitPrice, 260);
    assert.strictEqual(afterUnit.total, 780);

    const afterNullCost = modalMod.updatePendingItemField({ ...pendingNoCost, costPrice: null }, 'unitPrice', 270);
    assert.strictEqual('costPrice' in afterNullCost, false, 'updatePendingItemField não converte null em 0');

    const withExplicitCost = modalMod.updatePendingItemField(pendingNoCost, 'costPrice', 55.25);
    assert.strictEqual(withExplicitCost.costPrice, 55.25);
    const afterExplicitQty = modalMod.updatePendingItemField(withExplicitCost, 'quantity', 2);
    assert.strictEqual(afterExplicitQty.costPrice, 55.25, 'Custo explicitamente informado continua preservado após editar Qtd');

    // Fluxo completo do componente AddItemsToOSModal (Admin com hideRevenue=true)
    const osAdminHideTarget = { ...sampleWorkOrder, id: 'os-admin-hide', number: 7002, items: [], total: 0 };
    let saveCallbackCount = 0;
    const renderTree = (overrideProps = {}) => {
      harness.beginRender();
      return modalMod.AddItemsToOSModal({
        workOrder: osAdminHideTarget,
        products: sampleProducts,
        services: sampleServices,
        isOpen: true,
        canManageInventory: true,
        canViewReports: true,
        hideRevenue: true,
        onClose: () => {},
        onSaveSuccess: async () => {
          saveCallbackCount++;
        },
        ...overrideProps,
      });
    };

    // 1) Abrir aba "Peça do Estoque", selecionar produto de catálogo e incluir na lista pendente
    let tree = renderTree();
    const tabProdBtn = findElements(tree, (n) => n.type === 'button' && extractText(n).includes('Peça do Estoque'))[0];
    assert.ok(tabProdBtn);
    tabProdBtn.props.onClick();
    tree = renderTree();

    const prodSelect = findElements(tree, (n) => n.type === 'select' && extractText(n).includes('SSD SATA 480GB KINGSTON'))[0];
    assert.ok(prodSelect);
    prodSelect.props.onChange({ target: { value: 'prod-1' } });
    tree = renderTree();

    const addProdBtn = findElements(tree, (n) => n.type === 'button' && extractText(n).includes('Incluir Peça do Estoque na Lista'))[0];
    assert.ok(addProdBtn);
    addProdBtn.props.onClick();
    tree = renderTree();

    // Verifica item pendente #1 sem costPrice após inclusão
    let pendingList = harness.getState(1);
    assert.strictEqual(pendingList.length, 1);
    assert.strictEqual('costPrice' in pendingList[0], false, 'Produto adicionado com hideRevenue=true entra sem costPrice');

    // Altera quantidade e preço unitário do produto pendente
    let qtdInputProd = findElements(
      tree,
      (n) => n.type === 'input' && n.props?.min === '1' && n.props?.value === 1 && String(n.props?.className || '').includes('w-12')
    )[0];
    assert.ok(qtdInputProd);
    qtdInputProd.props.onChange({ target: { value: '2' } });
    tree = renderTree();

    let unitInputProd = findElements(
      tree,
      (n) => n.type === 'input' && n.props?.value === 245.9 && String(n.props?.className || '').includes('w-20')
    )[0];
    assert.ok(unitInputProd);
    unitInputProd.props.onChange({ target: { value: '260' } });
    tree = renderTree();

    pendingList = harness.getState(1);
    assert.strictEqual(pendingList[0].quantity, 2);
    assert.strictEqual(pendingList[0].unitPrice, 260);
    assert.strictEqual('costPrice' in pendingList[0], false, 'Após editar Qtd e Unit do produto, costPrice segue ausente');

    // 2) Repete o cenário com Serviço Cadastrado
    const tabSrvBtn = findElements(tree, (n) => n.type === 'button' && extractText(n).includes('Serviço Cadastrado'))[0];
    tabSrvBtn.props.onClick();
    tree = renderTree();

    const srvSelect = findElements(tree, (n) => n.type === 'select' && extractText(n).includes('LIMPEZA COMPLETA E PASTA TERMICA'))[0];
    assert.ok(srvSelect);
    srvSelect.props.onChange({ target: { value: 'srv-1' } });
    tree = renderTree();

    const addSrvBtn = findElements(tree, (n) => n.type === 'button' && extractText(n).includes('Incluir Serviço na Lista'))[0];
    assert.ok(addSrvBtn);
    addSrvBtn.props.onClick();
    tree = renderTree();

    pendingList = harness.getState(1);
    assert.strictEqual(pendingList.length, 2);
    assert.strictEqual('costPrice' in pendingList[1], false, 'Serviço adicionado com hideRevenue=true entra sem costPrice');

    const unitInputSrv = findElements(
      tree,
      (n) => n.type === 'input' && n.props?.value === 135 && String(n.props?.className || '').includes('w-20')
    )[0];
    assert.ok(unitInputSrv);
    unitInputSrv.props.onChange({ target: { value: '140' } });
    tree = renderTree();

    pendingList = harness.getState(1);
    assert.strictEqual(pendingList[1].unitPrice, 140);
    assert.strictEqual('costPrice' in pendingList[1], false, 'Após editar Unit do serviço, costPrice segue ausente');

    // Confirma que valores de venda estão visíveis no HTML e nenhum custo apareceu
    const modalMarkup = ReactDOMServer.renderToStaticMarkup(tree).replace(/<!--\s*-->/g, '');
    assert.strictEqual(modalMarkup.includes('520.00'), true, 'Subtotal editado da peça visível com hideRevenue=true');
    assert.strictEqual(modalMarkup.includes('140.00'), true, 'Subtotal editado do serviço visível com hideRevenue=true');
    assert.strictEqual(modalMarkup.includes('88.88'), false, 'costPrice do produto não aparece no DOM');
    assert.strictEqual(modalMarkup.includes('44.44'), false, 'costPrice do serviço não aparece no DOM');

    // 3) Confirma a inclusão via handler real -> fetch -> Express -> Banco
    const confirmBtn = findElements(
      tree,
      (n) => n.type === 'button' && extractText(n).includes('Confirmar e Salvar na OS')
    )[0];
    assert.ok(confirmBtn, 'Botão Confirmar e Salvar na OS deve existir');
    await confirmBtn.props.onClick();

    assert.strictEqual(saveCallbackCount, 1);
    assert.strictEqual(capturedPayloads.length, 1);
    assert.strictEqual('costPrice' in capturedPayloads[0].items[0], false, 'Payload HTTP do produto não enviou costPrice=0');
    assert.strictEqual('costPrice' in capturedPayloads[0].items[1], false, 'Payload HTTP do serviço não enviou costPrice=0');

    const dbAfterAdminHideAdd = dbModule.getDatabase();
    const persistedOsAdmin = dbAfterAdminHideAdd.workOrders.find((o) => o.id === 'os-admin-hide');
    assert.strictEqual(persistedOsAdmin.items.length, 2);
    assert.strictEqual(persistedOsAdmin.items[0].costPrice, 88.88, 'Backend resolveu costPrice real do catálogo para produto (nunca 0)');
    assert.strictEqual(persistedOsAdmin.items[1].costPrice, 44.44, 'Backend resolveu costPrice real do catálogo para serviço (nunca 0)');

    // 4) Confirma que custo explicitamente informado (inclusive 0 legítimo ou 55.25) com hideRevenue=false continua preservado
    const explicitSaveRes = await apiRequest(port, 'POST', '/api/work-orders/os-explicit-cost/items', {
      token: adminToken,
      body: {
        clientRequestId: 'explicit-cost-check-1',
        items: [
          afterExplicitQty,
          modalMod.updatePendingItemField({
            id: 'p-zero-ok',
            type: 'servico',
            description: 'CORTESIA SEM CUSTO',
            quantity: 1,
            unitPrice: 50,
            costPrice: 0,
            isCustom: true,
            total: 50,
          }, 'unitPrice', 60),
        ],
      },
    });
    assert.strictEqual(explicitSaveRes.status, 200);
    const persistedOsExplicit = dbModule.getDatabase().workOrders.find((o) => o.id === 'os-explicit-cost');
    assert.strictEqual(persistedOsExplicit.items[0].costPrice, 55.25, 'Custo explicitamente informado (55.25) preservado');
    assert.strictEqual(persistedOsExplicit.items[1].costPrice, 0, 'Custo zero legítimo (0) preservado para admin');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log('ALL ADD_ITEMS_TO_OS HIDE_REVENUE TESTS PASSED (17/17 scenarios verified)');
}

main().catch((err) => {
  console.error('ADD_ITEMS_TO_OS HIDE_REVENUE TEST FAILED:', err);
  process.exit(1);
});
