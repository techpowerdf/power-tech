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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa242-'));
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
process.env.JWT_SECRET = 'isolated_etapa242_secret_0123456789abcdef0123456789abcdef';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const stockService = require('../server/stockService.js');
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
          resolve({ status: res.statusCode, json: parsed });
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
    const outDir = path.join(tempDir, 'bundle_' + path.basename(entryRelPath, path.extname(entryRelPath)));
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
        return (props) => React.createElement('span', { 'data-icon': String(prop), ...(props || {}) });
      },
    }
  );
  const localRequire = (id) => {
    if (id === 'react') return customMocks.react || React;
    if (id === 'react-dom') return customMocks.reactDom || { flushSync: (fn) => fn() };
    if (id === 'lucide-react') return lucideProxy;
    if (id === 'html2pdf.js') {
      return (
        customMocks.html2pdf ||
        (() => ({
          from() {
            return this;
          },
          set() {
            return this;
          },
          async outputPdf() {
            return new Blob(['%PDF-1.4\n%MockPDF'], { type: 'application/pdf' });
          },
        }))
      );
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
    window: customMocks.window || {
      location: { origin: 'http://127.0.0.1:4567', hostname: '127.0.0.1', port: '4567' },
      innerWidth: 1280,
      addEventListener() {},
      removeEventListener() {},
      print() {},
      requestAnimationFrame(cb) {
        cb();
        return 1;
      },
    },
    document: customMocks.document || {
      title: 'Power Tech',
      getElementById() {
        return null;
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
    },
    localStorage: {
      getItem() {
        return null;
      },
      setItem() {},
      removeItem() {},
    },
  };
  vm.runInNewContext(code, sandboxGlobals, { filename: fullPath });
  return mod.exports;
}

function collectNodes(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props && node.props.children !== undefined) {
    collectNodes(node.props.children, predicate, out);
  }
  return out;
}

function createInteractiveReactHarness() {
  const states = [];
  let cursor = 0;
  const mockReact = {
    ...React,
    useState(initial) {
      const idx = cursor++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = (updater) => {
        states[idx] = typeof updater === 'function' ? updater(states[idx]) : updater;
      };
      return [states[idx], setState];
    },
    useRef(initial) {
      const idx = cursor++;
      if (!(idx in states)) {
        states[idx] = { current: initial };
      }
      return states[idx];
    },
    useEffect() {},
    useMemo(factory) {
      return factory();
    },
  };
  return {
    react: mockReact,
    resetCursor() {
      cursor = 0;
    },
  };
}

async function runTests() {
  let server = null;
  try {
    await app.ensureAppInitialized();
    const db = dbModule.getDatabase();
    const nowIso = new Date().toISOString();

    db.users = [
      {
        id: 'usr-admin-242',
        username: 'admin242',
        name: 'Admin 242',
        role: 'admin',
        active: true,
        passwordHash: authService.hashPassword('Admin#242'),
      },
      {
        id: 'usr-op-norep',
        username: 'opnorep242',
        name: 'Operador Sem Reports',
        role: 'operador',
        active: true,
        passwordHash: authService.hashPassword('Op#242'),
        permissions: {
          workOrders: true,
          quotes: true,
          services: true,
          inventory: true,
          pos: true,
          reports: false,
          expenses: false,
        },
      },
    ];
    db.customers = [
      {
        id: 'cust-242',
        name: 'CLIENTE GARANTIA 242',
        document: '12345678909',
        whatsapp: '61999992420',
        phone: '61999992420',
        createdAt: nowIso,
      },
    ];
    db.services = [
      {
        id: 'srv-30d',
        code: 'SRV30',
        name: 'MANUTENCAO BASICA 30D',
        category: 'outro',
        costPrice: 35,
        price: 120,
        estimatedHours: 1,
        defaultWarrantyDays: 30,
        createdAt: nowIso,
      },
      {
        id: 'srv-180d',
        code: 'SRV180',
        name: 'REPARO AVANCADO 180D',
        category: 'outro',
        costPrice: 80,
        price: 280,
        estimatedHours: 3,
        defaultWarrantyDays: 180,
        createdAt: nowIso,
      },
      {
        id: 'srv-none',
        code: 'SRVNONE',
        name: 'SERVICO SEM GARANTIA CADASTRADA',
        category: 'outro',
        costPrice: 15,
        price: 90,
        estimatedHours: 1,
        createdAt: nowIso,
      },
    ];
    db.products = [
      {
        id: 'prod-180d',
        code: 'PRD180',
        name: 'SSD 480GB GARANTIA 180D',
        category: 'armazenamento',
        brand: 'KINGSTON',
        costPrice: 130,
        sellingPrice: 260,
        stock: 20,
        minStock: 2,
        unit: 'UN',
        warrantyDays: 180,
        isActive: true,
        createdAt: nowIso,
      },
      {
        id: 'prod-none',
        code: 'PRDNONE',
        name: 'CABO ADAPTADOR SEM GARANTIA',
        category: 'acessorios',
        brand: 'GENERICO',
        costPrice: 12,
        sellingPrice: 40,
        stock: 20,
        minStock: 2,
        unit: 'UN',
        isActive: true,
        createdAt: nowIso,
      },
    ];
    db.quotes = [];
    db.workOrders = [];
    db.sales = [];
    db.stockMovements = [];
    db.stockOperations = [];
    await dbModule.saveDatabase(db);

    const started = await startEphemeralServer(app);
    server = started.server;
    const port = started.port;

    const adminToken = authService.createToken(db.users[0]);
    const opNoRepToken = authService.createToken(db.users[1]);

    // -------------------------------------------------------------------------
    // CENÁRIO 1: Conversão de orçamento com serviço 30d + peça 180d
    // -------------------------------------------------------------------------
    const q1Create = await apiRequest(port, 'POST', '/api/quotes', {
      token: adminToken,
      body: {
        clientRequestId: 'q1-create-242',
        customerId: 'cust-242',
        customerName: 'CLIENTE GARANTIA 242',
        equipmentDesc: 'NOTEBOOK DELL',
        validDays: 10,
        items: [
          { type: 'servico', serviceId: 'srv-30d', description: 'MANUTENCAO BASICA 30D', quantity: 1, unitPrice: 120, total: 120 },
          { type: 'peca', productId: 'prod-180d', description: 'SSD 480GB GARANTIA 180D', quantity: 1, unitPrice: 260, total: 260 },
        ],
      },
    });
    assert.strictEqual(q1Create.status, 201);
    assert.strictEqual(q1Create.json.items[0].warrantyDays, 30);
    assert.strictEqual(q1Create.json.items[1].warrantyDays, 180);

    await apiRequest(port, 'PUT', `/api/quotes/${q1Create.json.id}`, {
      token: adminToken,
      body: { status: 'aprovado' },
    });

    const conv1 = await apiRequest(port, 'POST', `/api/quotes/${q1Create.json.id}/convert-to-os`, {
      token: adminToken,
      body: { clientRequestId: 'q1-conv-242' },
    });
    assert.strictEqual(conv1.status, 201);
    assert.strictEqual(conv1.json.workOrder.warrantyDays, null, 'OS convertida com prazos distintos (30d e 180d) não deve unificar nem assumir 180d/90d');
    assert.strictEqual(conv1.json.workOrder.items[0].warrantyDays, 30);
    assert.strictEqual(conv1.json.workOrder.items[1].warrantyDays, 180);
    console.log('[PASS] Cenario 1: Conversao 30d + 180d preserva prazos individuais e OS warrantyDays=null');

    // -------------------------------------------------------------------------
    // CENÁRIO 2: Conversão com item sem garantia cadastrada (não inventar 90d)
    // -------------------------------------------------------------------------
    const q2Create = await apiRequest(port, 'POST', '/api/quotes', {
      token: adminToken,
      body: {
        clientRequestId: 'q2-create-242',
        customerId: 'cust-242',
        customerName: 'CLIENTE GARANTIA 242',
        validDays: 10,
        items: [
          { type: 'servico', serviceId: 'srv-none', description: 'SERVICO SEM GARANTIA CADASTRADA', quantity: 1, unitPrice: 90, total: 90 },
          { type: 'peca', productId: 'prod-none', description: 'CABO ADAPTADOR SEM GARANTIA', quantity: 1, unitPrice: 40, total: 40 },
        ],
      },
    });
    assert.strictEqual(q2Create.status, 201);
    assert.strictEqual(q2Create.json.items[0].warrantyDays, undefined, 'Quote sem garantia no servico nao deve inventar 90d');
    assert.strictEqual(q2Create.json.items[1].warrantyDays, undefined, 'Quote sem garantia no produto nao deve inventar 90d');

    await apiRequest(port, 'PUT', `/api/quotes/${q2Create.json.id}`, {
      token: adminToken,
      body: { status: 'aprovado' },
    });

    const conv2 = await apiRequest(port, 'POST', `/api/quotes/${q2Create.json.id}/convert-to-os`, {
      token: adminToken,
      body: { clientRequestId: 'q2-conv-242' },
    });
    assert.strictEqual(conv2.status, 201);
    assert.strictEqual(conv2.json.workOrder.warrantyDays, null, 'OS convertida sem garantias cadastradas nao deve inventar 90d');
    assert.strictEqual(conv2.json.workOrder.items[0].warrantyDays, undefined);
    assert.strictEqual(conv2.json.workOrder.items[1].warrantyDays, undefined);
    console.log('[PASS] Cenario 2: Conversao sem garantia cadastrada mantem itens e OS sem prazo presumido');

    // -------------------------------------------------------------------------
    // CENÁRIO 3: Conversão com todos os itens possuindo a mesma garantia (180d)
    // -------------------------------------------------------------------------
    const q3Create = await apiRequest(port, 'POST', '/api/quotes', {
      token: adminToken,
      body: {
        clientRequestId: 'q3-create-242',
        customerId: 'cust-242',
        customerName: 'CLIENTE GARANTIA 242',
        validDays: 10,
        items: [
          { type: 'servico', serviceId: 'srv-180d', description: 'REPARO AVANCADO 180D', quantity: 1, unitPrice: 280, total: 280 },
          { type: 'peca', productId: 'prod-180d', description: 'SSD 480GB GARANTIA 180D', quantity: 1, unitPrice: 260, total: 260 },
        ],
      },
    });
    await apiRequest(port, 'PUT', `/api/quotes/${q3Create.json.id}`, {
      token: adminToken,
      body: { status: 'aprovado' },
    });
    const conv3 = await apiRequest(port, 'POST', `/api/quotes/${q3Create.json.id}/convert-to-os`, {
      token: adminToken,
      body: { clientRequestId: 'q3-conv-242' },
    });
    assert.strictEqual(conv3.status, 201);
    assert.strictEqual(conv3.json.workOrder.warrantyDays, 180, 'Todos os itens 180d devem resultar em OS uniforme 180d');
    console.log('[PASS] Cenario 3: Conversao uniforme (todos 180d) atribui warrantyDays=180 na OS');

    // -------------------------------------------------------------------------
    // CENÁRIO 4: Preservação de garantia manual na conversão
    // -------------------------------------------------------------------------
    const q4Create = await apiRequest(port, 'POST', '/api/quotes', {
      token: adminToken,
      body: {
        clientRequestId: 'q4-create-242',
        customerId: 'cust-242',
        customerName: 'CLIENTE GARANTIA 242',
        validDays: 10,
        items: [
          { type: 'servico', serviceId: 'srv-30d', description: 'MANUTENCAO BASICA 30D', quantity: 1, unitPrice: 120, total: 120 },
          { type: 'peca', productId: 'prod-180d', description: 'SSD 480GB GARANTIA 180D', quantity: 1, unitPrice: 260, total: 260 },
        ],
      },
    });
    await apiRequest(port, 'PUT', `/api/quotes/${q4Create.json.id}`, {
      token: adminToken,
      body: { status: 'aprovado' },
    });
    const conv4 = await apiRequest(port, 'POST', `/api/quotes/${q4Create.json.id}/convert-to-os`, {
      token: adminToken,
      body: { clientRequestId: 'q4-conv-242', warrantyDays: 45 },
    });
    assert.strictEqual(conv4.status, 201);
    assert.strictEqual(conv4.json.workOrder.warrantyDays, 45, 'Garantia manual explícita (45d) deve ser respeitada na conversão');
    assert.strictEqual(conv4.json.workOrder.items[0].warrantyDays, 30);
    assert.strictEqual(conv4.json.workOrder.items[1].warrantyDays, 180);
    console.log('[PASS] Cenario 4: Garantia manual explicita (45d) preservada na conversao');

    // -------------------------------------------------------------------------
    // CENÁRIOS 5, 6 e 7: AddItemsToOSModal preview vs backend & preservação de itens antigos
    // -------------------------------------------------------------------------
    const baseOsRes = await apiRequest(port, 'POST', '/api/work-orders', {
      token: adminToken,
      body: {
        clientRequestId: 'os-base-242',
        customerId: 'cust-242',
        customerName: 'CLIENTE GARANTIA 242',
        equipmentType: 'notebook',
        brand: 'LENOVO',
        model: 'IDEAPAD',
        reportedIssue: 'AVALIACAO',
        status: 'aprovada',
        items: [
          {
            id: 'orig-item-1',
            type: 'servico',
            serviceId: 'srv-30d',
            description: 'MANUTENCAO BASICA 30D',
            quantity: 1,
            unitPrice: 120,
            total: 120,
            warrantyDays: 30,
          },
        ],
        partsTotal: 0,
        servicesTotal: 120,
        discount: 0,
        total: 120,
      },
    });
    assert.strictEqual(baseOsRes.status, 201);
    assert.strictEqual(baseOsRes.json.warrantyDays, 30);

    // OS sem garantia uniforme previa (null) com itens pré-existentes de prazos distintos (30d e 15d)
    const osMixedBase = await apiRequest(port, 'POST', '/api/work-orders', {
      token: adminToken,
      body: {
        clientRequestId: 'os-mixed-base-242',
        customerId: 'cust-242',
        customerName: 'CLIENTE GARANTIA 242',
        equipmentType: 'notebook',
        brand: 'ASUS',
        model: 'VIVOBOOK',
        reportedIssue: 'REPARO',
        status: 'aprovada',
        items: [
          {
            id: 'orig-mixed-1',
            type: 'servico',
            serviceId: 'srv-30d',
            description: 'MANUTENCAO BASICA 30D',
            quantity: 1,
            unitPrice: 120,
            total: 120,
            warrantyDays: 30,
          },
          {
            id: 'orig-mixed-2',
            type: 'peca',
            description: 'COOLER AVULSO 15D',
            quantity: 1,
            unitPrice: 80,
            total: 80,
            warrantyDays: 15,
            isCustom: true,
          },
        ],
        partsTotal: 80,
        servicesTotal: 120,
        discount: 0,
        total: 200,
      },
    });
    assert.strictEqual(osMixedBase.status, 201);
    assert.strictEqual(osMixedBase.json.warrantyDays, null);

    const warrantyHelpersMod = await loadFrontendModule('src/utils/warrantyHelpers.ts');
    const addModalMod = await loadFrontendModule('src/components/AddItemsToOSModal.tsx');

    const pendingNewItems = [
      {
        id: 'new-p-180',
        type: 'peca',
        productId: 'prod-180d',
        description: 'SSD 480GB GARANTIA 180D',
        quantity: 1,
        unitPrice: 260,
        total: 260,
        warrantyDays: 180,
      },
      {
        id: 'new-s-none',
        type: 'servico',
        serviceId: 'srv-none',
        description: 'SERVICO SEM GARANTIA CADASTRADA',
        quantity: 1,
        unitPrice: 90,
        total: 90,
      },
    ];

    const previewSummary = addModalMod.computeAddItemsOSWarrantyPreview(
      osMixedBase.json,
      pendingNewItems,
      db.products,
      db.services
    );

    const addItemsRes = await apiRequest(port, 'POST', `/api/work-orders/${osMixedBase.json.id}/items`, {
      token: adminToken,
      body: {
        clientRequestId: 'add-items-242-1',
        items: pendingNewItems,
      },
    });
    assert.strictEqual(addItemsRes.status, 200);
    assert.strictEqual(addItemsRes.json.warrantyDays, null, 'addWorkOrderItemsTransactional mantém warrantyDays=null da OS');
    assert.strictEqual(addItemsRes.json.items[0].warrantyDays, 30, 'Item existente 1 na OS mantém 30d');
    assert.strictEqual(addItemsRes.json.items[1].warrantyDays, 15, 'Item existente 2 na OS mantém 15d');
    assert.strictEqual(addItemsRes.json.items[2].warrantyDays, 180, 'Novo item mantém 180d');
    assert.strictEqual(addItemsRes.json.items[3].warrantyDays, undefined, 'Novo item sem garantia não inventa 90d');

    const savedSummary = warrantyHelpersMod.resolveWorkOrderEffectiveWarrantySummary(
      addItemsRes.json,
      db.products,
      db.services
    );
    assert.strictEqual(previewSummary.label, savedSummary.label, 'Prévia do modal deve coincidir exatamente com o estado salvo');
    assert.strictEqual(previewSummary.itemsSummary.mode, 'mixed');
    assert.strictEqual(previewSummary.itemsSummary.itemEntries[3].label, 'Garantia não informada');

    // Renderizar AddItemsToOSModal com a OS base e verificar ausência de fallback automático 90d em serviços sem garantia
    const hAdd = createInteractiveReactHarness();
    const addModRender = await loadFrontendModule('src/components/AddItemsToOSModal.tsx', { react: hAdd.react });
    hAdd.resetCursor();
    const modalHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(addModRender.AddItemsToOSModal, {
        workOrder: osMixedBase.json,
        products: db.products,
        services: db.services,
        isOpen: true,
        canManageInventory: true,
        canViewReports: true,
        hideRevenue: false,
        onClose: () => {},
        onSaveSuccess: async () => {},
      })
    );
    assert.strictEqual(modalHtml.includes('SERVICO SEM GARANTIA CADASTRADA (R$ 90.00 • Não informada)'), true, 'Select deve mostrar "Não informada" para serviço sem garantia');
    assert.strictEqual(modalHtml.includes('SERVICO SEM GARANTIA CADASTRADA (R$ 90.00 • 90d'), false, 'Select não deve inventar 90d');
    console.log('[PASS] Cenarios 5, 6 e 7: AddItemsToOSModal prévia igual ao salvo, itens preservados e sem fallback 90d');

    // -------------------------------------------------------------------------
    // CENÁRIO 8: Impressão A4 de Orçamento e buildQuoteEditablePayload sem garantia presumida 90d
    // -------------------------------------------------------------------------
    const quoteHelpersMod = await loadFrontendModule('src/components/quotes/quoteHelpers.ts');
    const builtPayload = quoteHelpersMod.buildQuoteEditablePayload({
      isEditing: false,
      customerId: 'cust-242',
      customerName: 'CLIENTE GARANTIA 242',
      customerPhone: '61999992420',
      equipmentDesc: 'NOTEBOOK',
      reportedIssue: 'AVALIACAO',
      items: [
        { id: 'i1', type: 'servico', serviceId: 'srv-30d', description: 'MANUTENCAO 30D', quantity: 1, unitPrice: 120, warrantyDays: 30 },
        { id: 'i2', type: 'peca', productId: 'prod-180d', description: 'SSD 180D', quantity: 1, unitPrice: 260, warrantyDays: 180 },
        { id: 'i3', type: 'servico', description: 'DIAGNOSTICO SEM GARANTIA', quantity: 1, unitPrice: 50, isCustom: true },
      ],
      discount: 0,
      validDays: 10,
      notes: '',
      canViewReports: false,
      hideRevenue: true,
      clientRequestId: 'q-payload-242',
    });
    assert.strictEqual(builtPayload.items[0].warrantyDays, 30);
    assert.strictEqual(builtPayload.items[1].warrantyDays, 180);
    assert.strictEqual('warrantyDays' in builtPayload.items[2], false, 'buildQuoteEditablePayload não deve inventar warrantyDays: 90');

    const hPrint = createInteractiveReactHarness();
    const printMod = await loadFrontendModule('src/components/PrintModal.tsx', { react: hPrint.react });
    hPrint.resetCursor();
    const quotePrintHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(printMod.PrintModal, {
        type: 'quote',
        data: {
          id: 'orc-print-242',
          number: 599,
          customerName: 'CLIENTE GARANTIA 242',
          equipmentDesc: 'NOTEBOOK',
          items: builtPayload.items,
          subtotal: 430,
          discount: 0,
          total: 430,
          validDays: 10,
          validUntil: new Date(Date.now() + 86400000 * 10).toISOString(),
          status: 'aprovado',
          createdAt: nowIso,
        },
        customers: db.customers,
        onClose: () => {},
      })
    );
    assert.strictEqual(quotePrintHtml.includes('30d garantia'), true, 'Impressão A4 de Orçamento preserva 30d');
    assert.strictEqual(quotePrintHtml.includes('180d garantia'), true, 'Impressão A4 de Orçamento preserva 180d');
    assert.strictEqual(quotePrintHtml.includes('Não informada'), true, 'Impressão A4 de Orçamento exibe "Não informada" para item sem garantia');
    assert.strictEqual(quotePrintHtml.includes('90d garantia'), false, 'Impressão A4 de Orçamento não inventa 90d garantia');
    console.log('[PASS] Cenario 8: Impressao A4 de Orcamento preserva prazos individuais e nao inventa 90d');

    // -------------------------------------------------------------------------
    // CENÁRIOS 9 e 10: API de Serviços com hideRevenue=true (preço editável, costPrice protegido)
    // -------------------------------------------------------------------------
    const srvCreateHideRes = await apiRequest(port, 'POST', '/api/services', {
      token: opNoRepToken,
      body: {
        clientRequestId: 'srv-create-hiderev-242',
        code: 'SRVHR01',
        name: 'INSTALACAO SISTEMA OPERACIONAL',
        category: 'formatacao',
        price: 145,
        costPrice: 999, // usuário sem reports tentando injetar costPrice
        hideRevenue: true,
      },
    });
    assert.strictEqual(srvCreateHideRes.status, 201);
    assert.strictEqual(srvCreateHideRes.json.price, 145, 'Preço operacional deve ser salvo mesmo com hideRevenue=true');
    assert.strictEqual('costPrice' in srvCreateHideRes.json, false, 'costPrice não deve ser retornado para usuário sem reports');

    const storedSrv = dbModule.getDatabase().services.find((s) => s.id === srvCreateHideRes.json.id);
    assert.strictEqual(storedSrv.costPrice, 0, 'Usuário sem reports não pode gravar costPrice arbitrário');

    // Admin define costPrice = 45
    await apiRequest(port, 'PUT', `/api/services/${storedSrv.id}`, {
      token: adminToken,
      body: { price: 150, costPrice: 45 },
    });

    // Admin atualiza somente o preço com hideRevenue=true no payload -> preço atualiza e costPrice preserva 45!
    const adminHideUpdateRes = await apiRequest(port, 'PUT', `/api/services/${storedSrv.id}`, {
      token: adminToken,
      body: { price: 175, costPrice: 12, hideRevenue: true },
    });
    assert.strictEqual(adminHideUpdateRes.status, 200);
    assert.strictEqual(adminHideUpdateRes.json.price, 175, 'Atualização de preço operacional deve funcionar com hideRevenue=true');
    assert.strictEqual(adminHideUpdateRes.json.costPrice, 45, 'Com hideRevenue=true, costPrice existente (45) não deve ser sobrescrito');

    // Operador sem reports atualiza preço (inclusive para cortesia 0) -> preço atualiza e costPrice=45 permanece intacto!
    const opUpdateRes = await apiRequest(port, 'PUT', `/api/services/${storedSrv.id}`, {
      token: opNoRepToken,
      body: { price: 0, costPrice: 999, hideRevenue: true },
    });
    assert.strictEqual(opUpdateRes.status, 200);
    assert.strictEqual(opUpdateRes.json.price, 0, 'Cortesia R$ 0,00 deve ser permitida com hideRevenue=true');
    assert.strictEqual('costPrice' in opUpdateRes.json, false, 'Resposta não deve expor costPrice sem reports');
    const afterOpUpdate = dbModule.getDatabase().services.find((s) => s.id === storedSrv.id);
    assert.strictEqual(afterOpUpdate.costPrice, 45, 'costPrice real (45) deve permanecer protegido e preservado no banco');
    console.log('[PASS] Cenarios 9 e 10: Preco operacional de servico editavel com hideRevenue=true e costPrice 100% protegido');

    // -------------------------------------------------------------------------
    // CENÁRIO 11: Nome correto do PDF térmico de OS (_Termica_80mm.pdf)
    // -------------------------------------------------------------------------
    const capturedDownloads = [];
    const thermalWindow = {
      location: { origin: 'http://127.0.0.1:4567', hostname: '127.0.0.1', port: '4567' },
      innerWidth: 1280,
      addEventListener() {},
      removeEventListener() {},
      print() {},
      requestAnimationFrame(cb) {
        cb();
        return 1;
      },
      async showSaveFilePicker(opts = {}) {
        return {
          async createWritable() {
            return {
              async write() {},
              async close() {
                capturedDownloads.push(opts.suggestedName);
              },
            };
          },
        };
      },
    };
    const thermalDoc = {
      title: 'Power Tech',
      fonts: { ready: Promise.resolve() },
      getElementById(id) {
        if (id === 'printable-thermal' || id === 'printable-document') {
          return {
            id,
            querySelectorAll() {
              return [];
            },
          };
        }
        return null;
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
    };

    // Harness onde o primeiro useState ('a4' | 'termica') pode ser alternado para 'termica'
    const tStates = ['termica']; // index 0 = printFormat
    let tCursor = 0;
    const thermalReact = {
      ...React,
      useState(initial) {
        const idx = tCursor++;
        if (!(idx in tStates)) {
          tStates[idx] = typeof initial === 'function' ? initial() : initial;
        }
        return [
          tStates[idx],
          (u) => {
            tStates[idx] = typeof u === 'function' ? u(tStates[idx]) : u;
          },
        ];
      },
      useRef(initial) {
        const idx = tCursor++;
        if (!(idx in tStates)) {
          tStates[idx] = { current: initial };
        }
        return tStates[idx];
      },
      useEffect() {},
      useMemo(f) {
        return f();
      },
    };
    const printThermalMod = await loadFrontendModule('src/components/PrintModal.tsx', {
      react: thermalReact,
      window: thermalWindow,
      document: thermalDoc,
    });
    tCursor = 0;
    const thermalTree = printThermalMod.PrintModal({
      type: 'os',
      data: {
        id: 'os-term-242',
        number: 1088,
        customerName: 'Cliente Termica Teste',
        equipmentType: 'notebook',
        brand: 'DELL',
        model: 'LATITUDE',
        reportedIssue: 'TESTE',
        items: [],
        total: 100,
        status: 'aprovada',
        entryDate: nowIso,
      },
      customers: db.customers,
      onClose: () => {},
    });
    const savePdfBtns = collectNodes(
      thermalTree,
      (el) => el.type === 'button' && typeof el.props?.onClick === 'function' && String(el.props?.title || '').includes('Salvar Ordem de Serviço em PDF')
    );
    assert(savePdfBtns.length >= 1, 'Botão Salvar PDF da OS encontrado no PrintModal');
    await savePdfBtns[0].props.onClick();
    assert.strictEqual(capturedDownloads[0], '1088 - Cliente Termica Teste_Termica_80mm.pdf', 'PDF térmico da OS deve usar sufixo _Termica_80mm.pdf e nunca _Folha_A4');
    console.log('[PASS] Cenario 11: Nome do PDF termico de OS corrigido para 1088 - Cliente Termica Teste_Termica_80mm.pdf');

    console.log('ALL_ETAPA242_TESTS_PASSED');
  } finally {
    if (server) server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('ETAPA242_TEST_FAILED:', err);
  process.exit(1);
});
