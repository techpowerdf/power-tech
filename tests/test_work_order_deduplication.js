const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const vm = require('vm');
const { rolldown } = require('rolldown');

const ROOT = path.resolve(__dirname, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-os-dedupe-'));

for (const k of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
]) {
  delete process.env[k];
}
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-work-order-dedupe-1234567890abcdef';
process.env.INITIAL_ADMIN_PASSWORD = 'Admin@123';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';
process.env.DATA_DIR = tempDir;

const dbFile = path.join(tempDir, 'database.json');
const seedDb = {
  users: [],
  customers: [
    { id: 'cust-1', name: 'CLIENTE TESTE DEDUPE', phone: '61999990000', document: '' },
  ],
  products: [
    {
      id: 'prod-ssd',
      code: 'SSD-1',
      name: 'SSD NVME 500GB',
      category: 'pecas',
      costPrice: 150,
      sellingPrice: 300,
      stock: 10,
      minStock: 2,
      unit: 'UN',
      isActive: true,
    },
  ],
  services: [],
  workOrders: [],
  sales: [],
  quotes: [],
  expenses: [],
  sellers: [],
  stockMovements: [],
  stockOperations: [],
  deletedSalesHistory: [],
  deletedWorkOrdersHistory: [],
  storeSettings: { storeName: 'Power Tech Teste', osReadyMessageEnabled: false, osDeliveredMessageEnabled: false },
};
fs.writeFileSync(dbFile, JSON.stringify(seedDb, null, 2), 'utf8');

const app = require('../server/index.js');
const dbModule = require('../server/db.js');
const stockService = require('../server/stockService.js');

async function apiRequest(port, method, apiPath, { token, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: apiPath,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let json = null;
          try {
            json = data ? JSON.parse(data) : null;
          } catch (_) {
            json = { raw: data };
          }
          resolve({ status: res.statusCode, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) {
      req.write(payload);
    }
    req.end();
  });
}

let totalCases = 0;
let passedCases = 0;

async function runCase(name, fn) {
  totalCases += 1;
  try {
    await fn();
    passedCases += 1;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    throw err;
  }
}

function collectNodes(node, pred, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, pred, out);
    return out;
  }
  if (typeof node === 'object') {
    if (pred(node)) out.push(node);
    if (node.props && node.props.children !== undefined) {
      collectNodes(node.props.children, pred, out);
    }
  }
  return out;
}

function textContent(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textContent).join('');
  if (typeof node === 'object' && node.props && node.props.children !== undefined) {
    return textContent(node.props.children);
  }
  return '';
}

function createReactHookHarness(renderFn) {
  const React = require('react');
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const hooks = [];
  let hookIdx = 0;
  let pendingEffects = [];
  let currentProps = {};
  let lastTree = null;

  const areDepsEqual = (a, b) => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const dispatcher = {
    useState(initial) {
      const idx = hookIdx++;
      if (idx >= hooks.length) {
        hooks[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = (action) => {
        const nextVal = typeof action === 'function' ? action(hooks[idx]) : action;
        hooks[idx] = nextVal;
      };
      return [hooks[idx], setState];
    },
    useReducer(reducer, initialArg, init) {
      const idx = hookIdx++;
      if (idx >= hooks.length) {
        hooks[idx] = init ? init(initialArg) : initialArg;
      }
      const dispatch = (action) => {
        hooks[idx] = reducer(hooks[idx], action);
      };
      return [hooks[idx], dispatch];
    },
    useRef(initial) {
      const idx = hookIdx++;
      if (idx >= hooks.length) {
        hooks[idx] = { current: initial };
      }
      return hooks[idx];
    },
    useMemo(factory, deps) {
      const idx = hookIdx++;
      const prev = hooks[idx];
      if (!prev || !areDepsEqual(prev.deps, deps)) {
        hooks[idx] = { value: factory(), deps };
      }
      return hooks[idx].value;
    },
    useCallback(cb, deps) {
      return dispatcher.useMemo(() => cb, deps);
    },
    useEffect(effect, deps) {
      const idx = hookIdx++;
      const prev = hooks[idx];
      if (!prev || deps === undefined || !areDepsEqual(prev.deps, deps)) {
        hooks[idx] = { deps, cleanup: prev?.cleanup };
        pendingEffects.push({ idx, effect });
      }
    },
    useLayoutEffect(effect, deps) {
      dispatcher.useEffect(effect, deps);
    },
    useContext(ctx) {
      return ctx._currentValue;
    },
    useId() {
      const idx = hookIdx++;
      if (idx >= hooks.length) hooks[idx] = `:r${idx}:`;
      return hooks[idx];
    },
  };

  const render = (nextProps) => {
    if (nextProps !== undefined) {
      currentProps = nextProps;
    }
    const prevDispatcher = internals.H;
    internals.H = dispatcher;
    hookIdx = 0;
    pendingEffects = [];
    try {
      lastTree = renderFn(currentProps);
      for (const eff of pendingEffects) {
        if (typeof hooks[eff.idx]?.cleanup === 'function') {
          hooks[eff.idx].cleanup();
        }
        const cleanup = eff.effect();
        if (typeof cleanup === 'function') {
          hooks[eff.idx].cleanup = cleanup;
        }
      }
      return lastTree;
    } finally {
      internals.H = prevDispatcher;
    }
  };

  return {
    render,
    getTree: () => lastTree,
    flush: (nextProps) => render(nextProps),
  };
}

async function compileWorkOrdersViewAndApi() {
  const bundle = await rolldown({
    input: path.join(ROOT, 'src', 'views', 'WorkOrdersView.tsx'),
    external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react', 'html2pdf.js'],
    transform: {
      define: { 'import.meta': '{}' },
    },
  });
  const woOut = await bundle.generate({ format: 'cjs' });

  const apiBundle = await rolldown({
    input: path.join(ROOT, 'src', 'services', 'api.ts'),
    external: [],
    transform: {
      define: { 'import.meta': '{}' },
    },
  });
  const apiOut = await apiBundle.generate({ format: 'cjs' });

  const React = require('react');
  const iconProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        return function MockIcon(props) {
          return React.createElement('svg', { ...props, 'data-icon': String(prop) });
        };
      },
    }
  );

  const loadCjs = (code, extraRequire = {}) => {
    const mod = { exports: {} };
    const req = (id) => {
      if (id in extraRequire) return extraRequire[id];
      return require(id);
    };
    const fn = new Function('require', 'module', 'exports', code);
    fn(req, mod, mod.exports);
    return mod.exports;
  };

  const apiMod = loadCjs(apiOut.output[0].code);
  const woMod = loadCjs(woOut.output[0].code, {
    'lucide-react': iconProxy,
    'html2pdf.js': () => ({ from: () => ({ set: () => ({ save: async () => {} }) }) }),
  });
  return { WorkOrdersView: woMod.WorkOrdersView, apiMod };
}

async function main() {
  await app.ensureAppInitialized();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const loginRes = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: process.env.INITIAL_ADMIN_PASSWORD },
    });
    assert.strictEqual(loginRes.status, 200);
    const token = loginRes.json.token;

    const baseOsBody = {
      customerId: 'cust-1',
      customerName: 'CLIENTE TESTE DEDUPE',
      equipmentType: 'notebook',
      brand: 'DELL',
      model: 'INSPIRON 15',
      reportedIssue: 'TROCA DE SSD',
      status: 'aberta',
      items: [
        {
          id: 'item-1',
          type: 'peca',
          productId: 'prod-ssd',
          description: 'SSD NVME 500GB',
          quantity: 2,
          unitPrice: 300,
          total: 600,
          isCustom: false,
        },
      ],
      partsTotal: 600,
      servicesTotal: 0,
      total: 600,
    };

    // =====================================================
    // TESTES DE BACKEND (1 a 6)
    // =====================================================
    await runCase('Backend 1: Duas requisições simultâneas com mesma clientRequestId geram apenas 1 OS', async () => {
      const sameKey = 'os-create-concurrent-001';
      const payload = { ...baseOsBody, clientRequestId: sameKey };
      const [r1, r2] = await Promise.all([
        apiRequest(port, 'POST', '/api/work-orders', { token, body: payload }),
        apiRequest(port, 'POST', '/api/work-orders', { token, body: payload }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepStrictEqual(statuses, [200, 201]);
      assert.strictEqual(r1.json.id, r2.json.id);
      assert.strictEqual(r1.json.number, r2.json.number);

      const db = dbModule.getDatabase();
      assert.strictEqual(db.workOrders.length, 1);
      assert.strictEqual(db.products.find((p) => p.id === 'prod-ssd').stock, 8);
      assert.strictEqual(db.stockMovements.length, 1);
    });

    await runCase('Backend 2 & 5: Replay após sucesso retorna OS original sem nova numeração e sem nova baixa', async () => {
      const replayRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token,
        body: { ...baseOsBody, clientRequestId: 'os-create-concurrent-001' },
      });
      assert.strictEqual(replayRes.status, 200);
      const db = dbModule.getDatabase();
      assert.strictEqual(db.workOrders.length, 1);
      assert.strictEqual(replayRes.json.id, db.workOrders[0].id);
      assert.strictEqual(replayRes.json.number, db.workOrders[0].number);
      assert.strictEqual(db.products.find((p) => p.id === 'prod-ssd').stock, 8);
      assert.strictEqual(db.stockMovements.length, 1);
    });

    await runCase('Backend 3: Duas clientRequestId diferentes com payload idêntico criam duas OS legítimas', async () => {
      const leg1 = await apiRequest(port, 'POST', '/api/work-orders', {
        token,
        body: { ...baseOsBody, clientRequestId: 'os-create-legit-001' },
      });
      const leg2 = await apiRequest(port, 'POST', '/api/work-orders', {
        token,
        body: { ...baseOsBody, clientRequestId: 'os-create-legit-002' },
      });
      assert.strictEqual(leg1.status, 201);
      assert.strictEqual(leg2.status, 201);
      assert.notStrictEqual(leg1.json.id, leg2.json.id);
      assert.strictEqual(leg2.json.number, leg1.json.number + 1);

      const db = dbModule.getDatabase();
      assert.strictEqual(db.workOrders.length, 3);
      assert.strictEqual(db.products.find((p) => p.id === 'prod-ssd').stock, 4);
      assert.strictEqual(db.stockMovements.length, 3);
    });

    await runCase('Backend 4: Requisição sem clientRequestId (ou vazia/inválida) é rejeitada com segurança (400)', async () => {
      const osBefore = dbModule.getDatabase().workOrders.length;
      const stockBefore = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock;
      const movsBefore = dbModule.getDatabase().stockMovements.length;

      const missingRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token,
        body: baseOsBody,
      });
      assert.strictEqual(missingRes.status, 400);
      assert.strictEqual(missingRes.json.code, 'IDEMPOTENCY_KEY_REQUIRED');

      const emptyRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token,
        body: { ...baseOsBody, clientRequestId: '   ' },
      });
      assert.strictEqual(emptyRes.status, 400);
      assert.strictEqual(emptyRes.json.code, 'IDEMPOTENCY_KEY_REQUIRED');

      const badRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token,
        body: { ...baseOsBody, clientRequestId: 'ab' },
      });
      assert.strictEqual(badRes.status, 400);
      assert.strictEqual(badRes.json.code, 'INVALID_REQUEST_ID');

      const headerOnlyRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token,
        headers: { 'x-idempotency-key': 'os-header-only-001' },
        body: baseOsBody,
      });
      assert.strictEqual(headerOnlyRes.status, 201);

      const dbAfter = dbModule.getDatabase();
      assert.strictEqual(dbAfter.workOrders.length, osBefore + 1);
      assert.strictEqual(dbAfter.products.find((p) => p.id === 'prod-ssd').stock, stockBefore - 2);
      assert.strictEqual(dbAfter.stockMovements.length, movsBefore + 1);
    });

    await runCase('Backend 6: Falha transacional (OCC_CONFLICT) não deixa OS, movimentação nem registro parcial', async () => {
      const diskBefore = fs.readFileSync(dbFile, 'utf8');
      const osCountBefore = dbModule.getDatabase().workOrders.length;
      const stockBefore = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock;
      const movsBefore = dbModule.getDatabase().stockMovements.length;

      await assert.rejects(
        () =>
          dbModule.runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVer, saveDatabase: txSaveDb }) => {
            const txRes = stockService.createWorkOrderTransactional(
              txGetDb(),
              { ...baseOsBody, clientRequestId: 'os-tx-fail-001' },
              { user: { id: 'usr-admin', name: 'Admin' } }
            );
            await txSaveDb(txRes.nextDb, txGetVer() + 50);
          }),
        (err) => err && err.code === 'OCC_CONFLICT'
      );

      assert.strictEqual(fs.readFileSync(dbFile, 'utf8'), diskBefore);
      const dbAfter = dbModule.getDatabase();
      assert.strictEqual(dbAfter.workOrders.length, osCountBefore);
      assert.strictEqual(dbAfter.products.find((p) => p.id === 'prod-ssd').stock, stockBefore);
      assert.strictEqual(dbAfter.stockMovements.length, movsBefore);
      assert.ok(!dbAfter.stockOperations.some((op) => op.key === 'os-tx-fail-001'));
    });

    await runCase('Backend 7: Hash de idempotência detecta divergência em reportedIssue, technicalReport, accessories e additionalInfo (inclusive pós-poda)', async () => {
      const hashKey = 'os-hash-fields-001';
      const initialPayload = {
        ...baseOsBody,
        clientRequestId: hashKey,
        reportedIssue: 'NAO LIGA',
        technicalReport: 'PLACA EM CURTO',
        accessories: 'CARREGADOR ORIGINAL',
        additionalInfo: 'CLIENTE SOLICITOU URGENCIA',
      };
      const createRes = await apiRequest(port, 'POST', '/api/work-orders', { token, body: initialPayload });
      assert.strictEqual(createRes.status, 201);
      const osCountAfterCreate = dbModule.getDatabase().workOrders.length;

      // Mesmo payload com espaços/minúsculas deve normalizar e retornar replay 200
      const normalizedRetry = await apiRequest(port, 'POST', '/api/work-orders', {
        token,
        body: {
          ...initialPayload,
          reportedIssue: ' nao liga ',
          accessories: 'carregador original',
        },
      });
      assert.strictEqual(normalizedRetry.status, 200);
      assert.strictEqual(normalizedRetry.json.id, createRes.json.id);

      // Divergência em qualquer campo descritivo deve retornar 409 IDEMPOTENCY_KEY_CONFLICT
      for (const patch of [
        { reportedIssue: 'TELA QUEBRADA' },
        { technicalReport: 'TROCA DE TELA' },
        { accessories: 'SEM CARREGADOR' },
        { additionalInfo: 'SEM PRESSA' },
      ]) {
        const conflictRes = await apiRequest(port, 'POST', '/api/work-orders', {
          token,
          body: { ...initialPayload, ...patch },
        });
        assert.strictEqual(conflictRes.status, 409, `Esperado 409 ao alterar ${Object.keys(patch)[0]}`);
        assert.strictEqual(conflictRes.json.code, 'IDEMPOTENCY_KEY_CONFLICT');
      }

      // Mesmo após poda de stockOperations, createdPayloadHash persistido na OS continua bloqueando divergência
      await dbModule.runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVer, saveDatabase: txSaveDb }) => {
        const cur = txGetDb();
        await txSaveDb({ ...cur, stockOperations: [] }, txGetVer());
      });

      const postPruneConflict = await apiRequest(port, 'POST', '/api/work-orders', {
        token,
        body: { ...initialPayload, reportedIssue: 'OUTRO DEFEITO APOS PODA' },
      });
      assert.strictEqual(postPruneConflict.status, 409);
      assert.strictEqual(postPruneConflict.json.code, 'IDEMPOTENCY_KEY_CONFLICT');
      assert.strictEqual(dbModule.getDatabase().workOrders.length, osCountAfterCreate);
    });

    // =====================================================
    // TESTES DE FRONTEND COM COMPONENTE REAL WorkOrdersView (1 a 6)
    // =====================================================
    const store = new Map();
    const sessionStorageMock = {
      getItem: (k) => store.get(k) || null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    };
    const alerts = [];
    const confirms = [];
    let confirmReturnValue = true;
    const tinyJpegDataUrl =
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

    global.window = {
      location: { origin: `http://127.0.0.1:${port}`, hostname: '127.0.0.1', port: '4567' },
      sessionStorage: sessionStorageMock,
      localStorage: sessionStorageMock,
      alert: (msg) => alerts.push(String(msg)),
      confirm: (msg) => {
        confirms.push(String(msg));
        return confirmReturnValue;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    global.sessionStorage = sessionStorageMock;
    global.localStorage = sessionStorageMock;
    global.alert = global.window.alert;
    global.confirm = global.window.confirm;
    global.document = {
      createElement: (tag) => {
        if (tag === 'canvas') {
          return {
            width: 100,
            height: 100,
            getContext: () => ({ imageSmoothingEnabled: true, imageSmoothingQuality: 'high', drawImage: () => {} }),
            toBlob: (cb) => cb({ size: 200 }),
            toDataURL: () => tinyJpegDataUrl,
          };
        }
        return {};
      },
    };
    global.FileReader = class MockFileReader {
      readAsDataURL() {
        setImmediate(() => {
          this.onload && this.onload({ target: { result: tinyJpegDataUrl } });
        });
      }
    };
    global.Image = class MockImage {
      set src(_v) {
        this.naturalWidth = 100;
        this.naturalHeight = 100;
        this.width = 100;
        this.height = 100;
        setImmediate(() => this.onload && this.onload());
      }
    };

    const recordedCalls = [];
    let fetchInterceptor = null;
    const realFetch = global.fetch;
    global.fetch = async (url, init = {}) => {
      const method = (init.method || 'GET').toUpperCase();
      let parsedBody = null;
      try {
        parsedBody = init.body ? JSON.parse(init.body) : null;
      } catch (_) {}
      recordedCalls.push({ url: String(url), method, body: parsedBody, headers: init.headers || {} });
      if (fetchInterceptor) {
        return fetchInterceptor(url, init, () => realFetch(url, init));
      }
      return realFetch(url, init);
    };

    const { WorkOrdersView, apiMod } = await compileWorkOrdersViewAndApi();
    apiMod.setAuthToken(token);

    let currentWorkOrders = [...dbModule.getDatabase().workOrders];
    const refreshFromBackend = async () => {
      const res = await apiMod.api.getWorkOrders();
      currentWorkOrders = res;
    };

    let autoPrintEnabled = false;
    const printedOsCalls = [];
    const harness = createReactHookHarness((props) => WorkOrdersView(props));
    const renderView = () =>
      harness.render({
        workOrders: currentWorkOrders,
        customers: dbModule.getDatabase().customers,
        products: dbModule.getDatabase().products,
        services: dbModule.getDatabase().services,
        sales: [],
        sellers: [],
        storeSettings: {
          storeName: 'Power Tech Teste',
          autoPrintAfterSave: autoPrintEnabled,
          osReadyMessageEnabled: false,
          osDeliveredMessageEnabled: false,
        },
        canDelete: true,
        canManageInventory: true,
        onSaveWorkOrder: async (osData, options) => {
          const saved = osData.id
            ? await apiMod.api.updateWorkOrder(osData.id, osData, osData.clientRequestId)
            : await apiMod.api.createWorkOrder(osData, osData.clientRequestId);
          if (!osData.id && autoPrintEnabled && !options?.deferAutoPrint) {
            printedOsCalls.push(saved);
          }
          await refreshFromBackend();
          return saved;
        },
        onDeleteWorkOrder: async () => {},
        onRefreshData: refreshFromBackend,
        onPrintWorkOrder: (os) => printedOsCalls.push(os),
      });

    const getHeaderAndForm = () => {
      const tree = renderView();
      const headers = collectNodes(tree, (n) => typeof n.type === 'function' && n.props && typeof n.props.onOpenCreateModal === 'function');
      const forms = collectNodes(tree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function');
      return { tree, header: headers[0], form: forms[0] };
    };

    const fillMandatoryOsFields = () => {
      const tree = renderView();
      const nameInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-customer-name')[0];
      const brandInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-equipment-brand')[0];
      const modelInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-equipment-model')[0];
      nameInput.props.onChange({ target: { value: 'CLIENTE FRONT E2E' } });
      brandInput.props.onChange({ target: { value: 'DELL' } });
      modelInput.props.onChange({ target: { value: 'LATITUDE E2E' } });
      return renderView();
    };

    const getSubmitButton = (tree) =>
      collectNodes(tree, (n) => n.type === 'button' && n.props?.type === 'submit')[0];

    await runCase('Frontend 1: Duplo clique dispara apenas 1 POST /api/work-orders e desabilita o botão', async () => {
      recordedCalls.length = 0;
      const osBefore = currentWorkOrders.length;
      const { header } = getHeaderAndForm();
      header.props.onOpenCreateModal();
      const modalTree = fillMandatoryOsFields();
      const form = collectNodes(modalTree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];

      let releaseSlowPost;
      const slowGate = new Promise((r) => { releaseSlowPost = r; });
      fetchInterceptor = async (url, init, proceed) => {
        if (String(url).endsWith('/work-orders') && init.method === 'POST') {
          await slowGate;
        }
        return proceed();
      };

      const pSubmit1 = form.props.onSubmit({ preventDefault: () => {} });
      const midTree = renderView();
      const submitBtnDuring = getSubmitButton(midTree);
      assert.strictEqual(submitBtnDuring.props.disabled, true, 'Botão submit deve ficar disabled imediatamente');

      // Segundo clique síncrono durante envio em andamento
      const midForm = collectNodes(midTree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];
      const pSubmit2 = midForm.props.onSubmit({ preventDefault: () => {} });

      releaseSlowPost();
      await Promise.all([pSubmit1, pSubmit2]);
      fetchInterceptor = null;
      renderView();

      const createPosts = recordedCalls.filter((c) => c.method === 'POST' && c.url.endsWith('/work-orders'));
      assert.strictEqual(createPosts.length, 1);
      assert.strictEqual(currentWorkOrders.length, osBefore + 1);
    });

    await runCase('Frontend 2: Enter + clique simultâneos disparam apenas 1 POST /api/work-orders', async () => {
      recordedCalls.length = 0;
      const osBefore = currentWorkOrders.length;
      const { header } = getHeaderAndForm();
      header.props.onOpenCreateModal();
      const modalTree = fillMandatoryOsFields();
      const form = collectNodes(modalTree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];

      let enterPrevented = false;
      form.props.onKeyDown({
        key: 'Enter',
        target: { tagName: 'INPUT' },
        preventDefault: () => { enterPrevented = true; },
      });
      assert.strictEqual(enterPrevented, true, 'Enter em INPUT deve acionar preventDefault');

      await Promise.all([
        form.props.onSubmit({ preventDefault: () => {} }),
        form.props.onSubmit({ preventDefault: () => {} }),
      ]);
      renderView();

      const createPosts = recordedCalls.filter((c) => c.method === 'POST' && c.url.endsWith('/work-orders'));
      assert.strictEqual(createPosts.length, 1);
      assert.strictEqual(currentWorkOrders.length, osBefore + 1);
    });

    await runCase('Frontend 3: Timeout/503 após gravação no servidor mantém chave no retry e não cria 2ª OS', async () => {
      recordedCalls.length = 0;
      const osBefore = currentWorkOrders.length;
      const { header } = getHeaderAndForm();
      header.props.onOpenCreateModal();
      const modalTree = fillMandatoryOsFields();
      const form1 = collectNodes(modalTree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];

      // Simula timeout após o servidor realmente persistir a OS
      fetchInterceptor = async (url, init, proceed) => {
        if (String(url).endsWith('/work-orders') && init.method === 'POST') {
          await proceed();
          return {
            ok: false,
            status: 503,
            statusText: 'Service Unavailable',
            json: async () => ({ error: 'Timeout simulado após persistência' }),
          };
        }
        return proceed();
      };

      await form1.props.onSubmit({ preventDefault: () => {} });
      fetchInterceptor = null;

      // Modal deve continuar aberto após falha e permitir retry
      const retryTree = renderView();
      const formRetry = collectNodes(retryTree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];
      assert.ok(formRetry, 'Modal deve permanecer aberto após falha de rede/timeout');

      // 3a. Tentativa alterando um campo reutiliza a mesma chave e é bloqueada pelo backend (409) sem criar 2ª OS
      const brandRetry = collectNodes(retryTree, (n) => n.type === 'input' && n.props?.id === 'os-equipment-brand')[0];
      brandRetry.props.onChange({ target: { value: 'DELL AJUSTADO' } });
      const retryTreeChanged = renderView();
      const formRetryChanged = collectNodes(retryTreeChanged, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];
      await formRetryChanged.props.onSubmit({ preventDefault: () => {} });
      assert.strictEqual(dbModule.getDatabase().workOrders.length, osBefore + 1, 'Retry com ajuste não pode criar 2ª OS');

      // 3b. Retry com os dados originais reutiliza a mesma chave e recebe replay da OS original (HTTP 200)
      const treeBeforeReplay = renderView();
      const brandOriginal = collectNodes(treeBeforeReplay, (n) => n.type === 'input' && n.props?.id === 'os-equipment-brand')[0];
      brandOriginal.props.onChange({ target: { value: 'DELL' } });
      const retryTreeSame = renderView();
      const formRetrySame = collectNodes(retryTreeSame, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];
      await formRetrySame.props.onSubmit({ preventDefault: () => {} });
      renderView();

      const createPosts = recordedCalls.filter((c) => c.method === 'POST' && c.url.endsWith('/work-orders'));
      assert.strictEqual(createPosts.length, 3);
      assert.strictEqual(createPosts[0].body.clientRequestId, createPosts[1].body.clientRequestId);
      assert.strictEqual(createPosts[0].body.clientRequestId, createPosts[2].body.clientRequestId);
      assert.strictEqual(dbModule.getDatabase().workOrders.length, osBefore + 1, 'Retry não pode criar 2ª OS no banco');
      assert.strictEqual(currentWorkOrders.length, osBefore + 1, 'Lista da interface deve conter exatamente 1 OS criada');
    });

    await runCase('Frontend 4 & 5: Falha no upload de fotos bloqueia novo POST de OS e retomada usa ID existente', async () => {
      recordedCalls.length = 0;
      const osBefore = currentWorkOrders.length;
      const { header } = getHeaderAndForm();
      header.props.onOpenCreateModal();
      const modalTree = fillMandatoryOsFields();

      // Anexa foto em estágio pelo input de galeria real
      const galleryInput = collectNodes(modalTree, (n) => n.type === 'input' && n.props?.type === 'file' && n.props?.multiple)[0];
      await galleryInput.props.onChange({
        target: {
          files: [{ type: 'image/jpeg', name: 'avaria_teste.jpg', size: 1200 }],
          value: 'fake',
        },
      });
      await new Promise((r) => setTimeout(r, 40));

      const treeWithPhoto = renderView();
      const form = collectNodes(treeWithPhoto, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];

      // Primeira tentativa de upload de foto falha com 500
      fetchInterceptor = async (url, init, proceed) => {
        if (String(url).includes('/photos') && init.method === 'POST') {
          return {
            ok: false,
            status: 500,
            statusText: 'Internal Server Error',
            json: async () => ({ error: 'Falha simulada no Storage' }),
          };
        }
        return proceed();
      };

      await form.props.onSubmit({ preventDefault: () => {} });
      fetchInterceptor = null;

      const treeAfterFail = renderView();
      assert.strictEqual(currentWorkOrders.length, osBefore + 1, 'OS deve ter sido criada uma única vez');
      const createdOs = currentWorkOrders[0];

      const submitBtnBlocked = getSubmitButton(treeAfterFail);
      assert.strictEqual(submitBtnBlocked.props.disabled, true, 'Submit deve permanecer desabilitado após falha de foto');
      assert.ok(textContent(submitBtnBlocked).includes('Aguardando Fotos'));

      // Tentativa forçada de onSubmit não pode enviar outro POST /api/work-orders
      const blockedForm = collectNodes(treeAfterFail, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];
      await blockedForm.props.onSubmit({ preventDefault: () => {} });

      // Retoma envio das fotos usando botão "Tentar Reenviar Fotos"
      const retryBtn = collectNodes(
        treeAfterFail,
        (n) => n.type === 'button' && textContent(n).includes('Tentar Reenviar Fotos')
      )[0];
      assert.ok(retryBtn, 'Botão Tentar Reenviar Fotos deve estar disponível');
      await retryBtn.props.onClick();
      renderView();

      const createPosts = recordedCalls.filter((c) => c.method === 'POST' && c.url.endsWith('/work-orders'));
      assert.strictEqual(createPosts.length, 1, 'Nenhuma nova OS pode ser criada durante ou após falha de foto');

      const photoPosts = recordedCalls.filter((c) => c.method === 'POST' && c.url.includes(`/work-orders/${createdOs.id}/photos`));
      assert.strictEqual(photoPosts.length, 2, 'Retomada deve reutilizar exatamente o ID da OS já criada');
      assert.strictEqual(currentWorkOrders.length, osBefore + 1);
    });

    await runCase('Frontend 6: Edição de OS continua funcionando normalmente sem gerar criação', async () => {
      recordedCalls.length = 0;
      const osBefore = currentWorkOrders.length;
      const targetOs = currentWorkOrders[0];
      const tree = renderView();
      const menuNodes = collectNodes(tree, (n) => n.props && typeof n.props.onEdit === 'function');
      assert.ok(menuNodes.length > 0, 'Deve encontrar menu de ações da OS');
      menuNodes[0].props.onEdit(targetOs);

      const editTree = renderView();
      const formEdit = collectNodes(editTree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];
      assert.ok(formEdit, 'Modal de edição deve abrir');
      const saveBtn = getSubmitButton(editTree);
      assert.ok(textContent(saveBtn).includes('Salvar Alterações da OS'));

      await formEdit.props.onSubmit({ preventDefault: () => {} });
      renderView();

      const putCalls = recordedCalls.filter((c) => c.method === 'PUT' && c.url.includes(`/work-orders/${targetOs.id}`));
      const postCalls = recordedCalls.filter((c) => c.method === 'POST' && c.url.endsWith('/work-orders'));
      assert.strictEqual(putCalls.length, 1);
      assert.strictEqual(postCalls.length, 0);
      assert.strictEqual(currentWorkOrders.length, osBefore);
    });

    await runCase('Frontend 7: autoPrintAfterSave aguarda fluxo de fotos e botão X fica desabilitado durante upload', async () => {
      recordedCalls.length = 0;
      printedOsCalls.length = 0;
      autoPrintEnabled = true;
      try {
        const osBefore = currentWorkOrders.length;
        const { header } = getHeaderAndForm();
        header.props.onOpenCreateModal();
        const modalTree = fillMandatoryOsFields();

        const galleryInput = collectNodes(modalTree, (n) => n.type === 'input' && n.props?.type === 'file' && n.props?.multiple)[0];
        await galleryInput.props.onChange({
          target: {
            files: [{ type: 'image/jpeg', name: 'auto_print_foto.jpg', size: 1200 }],
            value: 'fake',
          },
        });
        await new Promise((r) => setTimeout(r, 40));

        const treeWithPhoto = renderView();
        const form = collectNodes(treeWithPhoto, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];

        let releaseUpload;
        const uploadGate = new Promise((r) => { releaseUpload = r; });
        fetchInterceptor = async (url, init) => {
          if (String(url).includes('/photos') && init.method === 'POST') {
            await uploadGate;
            return {
              ok: false,
              status: 500,
              statusText: 'Internal Server Error',
              json: async () => ({ error: 'Falha temporaria no Storage' }),
            };
          }
          return realFetch(url, init);
        };

        const submitPromise = form.props.onSubmit({ preventDefault: () => {} });
        await new Promise((r) => setTimeout(r, 40));
        const uploadingTree = renderView();
        const closeXDuringUpload = collectNodes(
          uploadingTree,
          (n) => n.type === 'button' && n.props?.title === 'Fechar janela'
        )[0];
        assert.ok(closeXDuringUpload && closeXDuringUpload.props.disabled === true, 'Botão X deve ficar desabilitado durante upload');

        releaseUpload();
        await submitPromise;
        fetchInterceptor = null;

        // Upload falhou: impressão automática NÃO pode ter sido aberta ainda
        assert.strictEqual(printedOsCalls.length, 0, 'Impressão automática deve aguardar a conclusão do fluxo de fotos');

        const afterFailTree = renderView();
        const retryBtn = collectNodes(
          afterFailTree,
          (n) => n.type === 'button' && textContent(n).includes('Tentar Reenviar Fotos')
        )[0];
        assert.ok(retryBtn);
        await retryBtn.props.onClick();
        renderView();

        assert.strictEqual(printedOsCalls.length, 1, 'Impressão automática deve disparar após conclusão do reenvio das fotos');
        assert.strictEqual(currentWorkOrders.length, osBefore + 1);
      } finally {
        autoPrintEnabled = false;
        fetchInterceptor = null;
      }
    });

    await runCase('Frontend 8: Upload parcial atualiza listagem e "Concluir sem Fotos" exige confirmação', async () => {
      recordedCalls.length = 0;
      printedOsCalls.length = 0;
      const osBefore = currentWorkOrders.length;
      const { header } = getHeaderAndForm();
      header.props.onOpenCreateModal();
      const modalTree = fillMandatoryOsFields();

      const galleryInput = collectNodes(modalTree, (n) => n.type === 'input' && n.props?.type === 'file' && n.props?.multiple)[0];
      await galleryInput.props.onChange({
        target: {
          files: [
            { type: 'image/jpeg', name: 'foto_ok_1.jpg', size: 1000 },
            { type: 'image/jpeg', name: 'foto_falha_2.jpg', size: 1000 },
          ],
          value: 'fake',
        },
      });
      await new Promise((r) => setTimeout(r, 40));

      const treeWithPhotos = renderView();
      const form = collectNodes(treeWithPhotos, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];

      let photoAttempt = 0;
      fetchInterceptor = async (url, init, proceed) => {
        if (String(url).includes('/photos') && init.method === 'POST') {
          photoAttempt += 1;
          if (photoAttempt === 2) {
            return {
              ok: false,
              status: 500,
              statusText: 'Internal Server Error',
              json: async () => ({ error: 'Falha na segunda foto' }),
            };
          }
        }
        return proceed();
      };

      await form.props.onSubmit({ preventDefault: () => {} });
      fetchInterceptor = null;
      await new Promise((r) => setTimeout(r, 30));

      const afterPartialTree = renderView();
      assert.strictEqual(currentWorkOrders.length, osBefore + 1);
      const createdOs = currentWorkOrders[0];
      assert.strictEqual((createdOs.photos || []).length, 1, 'Foto parcial já enviada deve atualizar a listagem imediatamente');

      const concludeBtn = collectNodes(
        afterPartialTree,
        (n) => n.type === 'button' && textContent(n).includes('Concluir sem Fotos')
      )[0];
      assert.ok(concludeBtn, 'Botão Concluir sem Fotos deve estar visível');

      // Cancela confirmação -> modal deve continuar aberto
      const confirmsBefore = confirms.length;
      confirmReturnValue = false;
      await concludeBtn.props.onClick();
      const stillOpenTree = renderView();
      assert.strictEqual(confirms.length, confirmsBefore + 1, 'Concluir sem Fotos deve solicitar confirmação');
      assert.ok(
        collectNodes(stillOpenTree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function').length === 1,
        'Recusar confirmação mantém o modal aberto'
      );

      // Confirma conclusão -> modal fecha e listagem segue atualizada sem duplicar OS
      confirmReturnValue = true;
      await concludeBtn.props.onClick();
      const closedTree = renderView();
      assert.strictEqual(confirms.length, confirmsBefore + 2);
      assert.strictEqual(
        collectNodes(closedTree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function').length,
        0,
        'Modal deve fechar após confirmar Concluir sem Fotos'
      );
      const createPosts = recordedCalls.filter((c) => c.method === 'POST' && c.url.endsWith('/work-orders'));
      assert.strictEqual(createPosts.length, 1);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log(`\nResumo test_work_order_deduplication: ${passedCases}/${totalCases} blocos (Backend 1-7 + Frontend 1-8) aprovados.`);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
