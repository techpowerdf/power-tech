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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa2-fees-'));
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
process.env.JWT_SECRET = 'isolated_etapa2_fees_secret_0123456789abcdef0123456789abcdef';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const stockService = require('../server/stockService.js');
const feeService = require('../server/infinitePayFeeService.js');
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
    navigator: { userAgent: 'Mozilla/5.0' },
    fetch: async () => ({ ok: true, json: async () => ({}), blob: async () => new Blob(['%PDF']) }),
    window: {
      location: { origin: 'http://127.0.0.1:4567', hostname: '127.0.0.1', port: '4567' },
      innerWidth: 1280,
      open: () => null,
      addEventListener() {},
      removeEventListener() {},
      print() {},
      requestAnimationFrame(cb) {
        cb();
        return 1;
      },
    },
    document: {
      title: 'Power Tech',
      body: { appendChild() {}, removeChild() {}, contains: () => false },
      createElement: () => ({ href: '', download: '', click() {}, style: {} }),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    localStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {},
    },
    sessionStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {},
    },
  };

  vm.runInNewContext(code, sandboxGlobals, { filename: fullPath });
  return mod.exports;
}

function createInteractiveReactHarness() {
  const states = [];
  const refs = [];
  let cursor = 0;
  const mockReact = {
    ...React,
    useState(init) {
      const idx = cursor++;
      if (!(idx in states)) {
        states[idx] = typeof init === 'function' ? init() : init;
      }
      return [
        states[idx],
        (next) => {
          states[idx] = typeof next === 'function' ? next(states[idx]) : next;
        },
      ];
    },
    useRef(init) {
      const idx = cursor++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx];
    },
    useEffect() {},
    useMemo(fn) {
      return fn();
    },
    useCallback(fn) {
      return fn;
    },
  };
  return {
    react: mockReact,
    resetCursor() {
      cursor = 0;
    },
  };
}

function collectNodes(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props && node.props.children) {
    collectNodes(node.props.children, predicate, out);
  }
  return out;
}

async function runTests() {
  let server;
  try {
    await app.ensureAppInitialized();
    const { port } = await startEphemeralServer(app).then((s) => {
      server = s.server;
      return s;
    });

    const nowIso = new Date().toISOString();
    const db = dbModule.getDatabase();
    db.users = [
      {
        id: 'usr-admin-e2',
        username: 'admine2',
        name: 'Admin E2',
        role: 'admin',
        active: true,
        passwordHash: authService.hashPassword('Admin#E2Test'),
      },
      {
        id: 'usr-pos-only',
        username: 'caixae2',
        name: 'Operador Caixa E2',
        role: 'operador',
        active: true,
        passwordHash: authService.hashPassword('Caixa#E2Test'),
        permissions: {
          dashboard: true,
          pos: true,
          customers: true,
          inventory: false,
          services: false,
          workOrders: false,
          quotes: false,
          expenses: false,
          reports: false,
          fiscal: false,
          settings: false,
        },
      },
    ];
    db.products = [
      {
        id: 'prod-e2-ssd',
        code: 'SSD500',
        name: 'SSD 500GB TESTE E2',
        category: 'pecas',
        brand: 'KINGSTON',
        costPrice: 120,
        sellingPrice: 200,
        stock: 50,
        minStock: 2,
        unit: 'UN',
        warrantyDays: 90,
        isActive: true,
      },
      {
        id: 'prod-e2-ram',
        code: 'RAM16',
        name: 'MEMORIA 16GB TESTE E2',
        category: 'pecas',
        brand: 'CRUCIAL',
        costPrice: 150,
        sellingPrice: 300,
        stock: 50,
        minStock: 2,
        unit: 'UN',
        warrantyDays: 180,
        isActive: true,
      },
    ];
    // Cenario 11: Venda antiga legada sem paymentFeeSummary
    db.sales = [
      {
        id: 'sale-legacy-001',
        number: 101,
        receiptToken: 'tok_legacy_101',
        customerName: 'CLIENTE LEGADO',
        items: [{ productId: 'prod-e2-ssd', productName: 'SSD 500GB TESTE E2', quantity: 1, unitPrice: 200, costPrice: 120, total: 200 }],
        subtotal: 200,
        discount: 0,
        total: 200,
        paymentMethod: 'credito',
        installments: 3,
        createdAt: '2026-10-01T12:00:00.000Z',
        status: 'concluida',
      },
    ];
    await dbModule.saveDatabase(db);

    const adminLogin = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username: 'admine2', password: 'Admin#E2Test' },
    });
    assert.strictEqual(adminLogin.status, 200);
    const adminToken = adminLogin.json.token;

    const cashierLogin = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username: 'caixae2', password: 'Caixa#E2Test' },
    });
    assert.strictEqual(cashierLogin.status, 200);
    const cashierToken = cashierLogin.json.token;

    // -------------------------------------------------------------------------
    // Cenário 6 (Inicial): Sem taxas cadastradas NÃO presume 0% nem em Dinheiro nem em PIX
    // -------------------------------------------------------------------------
    const initialSettings = await apiRequest(port, 'GET', '/api/settings', { token: adminToken });
    assert.strictEqual(initialSettings.status, 200);
    assert(!initialSettings.json.infinitePayFees, 'Nao deve haver percentuais ficticios preenchidos por padrao');

    const unconfiguredCashRes = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-unconf-cash-01',
        customerName: 'CLIENTE SEM TAXA DINHEIRO',
        items: [{ productId: 'prod-e2-ssd', productName: 'SSD 500GB TESTE E2', quantity: 1, unitPrice: 200, total: 200 }],
        subtotal: 200,
        discount: 0,
        total: 200,
        paymentMethod: 'dinheiro',
        receivedAmount: 200,
      },
    });
    assert.strictEqual(unconfiguredCashRes.status, 201, 'Ausencia de taxa nao pode impedir venda');
    assert.strictEqual(unconfiguredCashRes.json.total, 200, 'Valor bruto preservado');
    assert.strictEqual(unconfiguredCashRes.json.paymentFeeSummary.calculationStatus, 'unavailable');
    assert.strictEqual(unconfiguredCashRes.json.paymentFeeSummary.estimatedFeeTotal, null);
    assert.strictEqual(unconfiguredCashRes.json.paymentFeeSummary.estimatedNetTotal, null);
    assert.strictEqual(unconfiguredCashRes.json.paymentFeeSummary.splits[0].feeStatus, 'unavailable');
    assert(unconfiguredCashRes.json.paymentFeeSummary.splits[0].unavailableReason.includes('não cadastrada'));
    console.log('[PASS] Cenario 6: Sem taxa cadastrada nao presume 0% em Dinheiro/PIX e nao bloqueia a venda');

    // -------------------------------------------------------------------------
    // Cenário 1, 2, 3 e 12: Cadastro/edicao de taxas, parcelas 2x..12x, validacoes e permissoes
    // -------------------------------------------------------------------------
    // Usuário sem settings (caixa) não pode alterar configurações (403), mas pode consultar GET /api/settings
    const cashierGetSettings = await apiRequest(port, 'GET', '/api/settings', { token: cashierToken });
    assert.strictEqual(cashierGetSettings.status, 200);
    const cashierPutSettings = await apiRequest(port, 'PUT', '/api/settings', {
      token: cashierToken,
      body: {
        infinitePayFees: {
          modalities: { debito: { enabled: true, ratePercent: 1.5 } },
        },
      },
    });
    assert.strictEqual(cashierPutSettings.status, 403);
    assert.strictEqual(cashierPutSettings.json.code, 'FORBIDDEN_SETTINGS_PERMISSION');

    // Rejeita taxas negativas ou > 100 ou parcela fora 2..12
    const invalidNegativeFee = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: {
        infinitePayFees: {
          modalities: { debito: { enabled: true, ratePercent: -1.5 } },
        },
      },
    });
    assert.strictEqual(invalidNegativeFee.status, 400);
    assert.strictEqual(invalidNegativeFee.json.code, 'INVALID_INFINITEPAY_FEE_RATE');

    const invalidInstallmentKey = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: {
        infinitePayFees: {
          creditInstallments: { '13': { enabled: true, ratePercent: 9.99 } },
        },
      },
    });
    assert.strictEqual(invalidInstallmentKey.status, 400);
    assert.strictEqual(invalidInstallmentKey.json.code, 'INVALID_INFINITEPAY_INSTALLMENT');

    // Cadastro válido pelo Admin com TODAS modalidades e parcelas de 2x até 12x:
    const fullCreditInstallments = {};
    for (let i = 2; i <= 12; i++) {
      fullCreditInstallments[String(i)] = {
        enabled: i !== 5,
        ratePercent: Number((3.5 + i * 0.75).toFixed(2)),
      };
    }
    fullCreditInstallments['2'] = { enabled: true, ratePercent: 4.49 };
    fullCreditInstallments['3'] = { enabled: true, ratePercent: 5.39 };
    fullCreditInstallments['5'] = { enabled: false, ratePercent: 6.99 };
    fullCreditInstallments['7'] = { enabled: true, ratePercent: 8.79 };
    fullCreditInstallments['12'] = { enabled: true, ratePercent: 12.49 };

    const feeTableV1 = {
      modalities: {
        dinheiro: { enabled: true, ratePercent: 0 },
        pix: { enabled: true, ratePercent: 0.79 },
        debito: { enabled: true, ratePercent: 1.99 },
        credito_avista: { enabled: true, ratePercent: 3.15 },
      },
      creditInstallments: fullCreditInstallments,
    };
    const saveFeesV1 = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: {
        _expectedVersion: initialSettings.json.settingsVersion,
        storeName: 'POWER TECH HOMOLOGACAO TESTE',
        printerType: 'a4',
        defaultSaleA4Layout: 'folha_inteira',
        infinitePayFees: feeTableV1,
      },
    });
    assert.strictEqual(saveFeesV1.status, 200);
    assert.strictEqual(saveFeesV1.json.storeName, 'POWER TECH HOMOLOGACAO TESTE', 'Demais configuracoes globais salvas normalmente');
    assert.strictEqual(saveFeesV1.json.printerType, 'a4');
    assert.strictEqual(saveFeesV1.json.defaultSaleA4Layout, 'folha_inteira');
    assert.strictEqual(saveFeesV1.json.infinitePayFees.modalities.dinheiro.ratePercent, 0);
    assert.strictEqual(saveFeesV1.json.infinitePayFees.modalities.pix.ratePercent, 0.79);
    assert.strictEqual(saveFeesV1.json.infinitePayFees.modalities.credito_avista.ratePercent, 3.15);
    assert.strictEqual(Object.keys(saveFeesV1.json.infinitePayFees.creditInstallments).length, 11, 'Todas parcelas 2x..12x salvas');
    assert.strictEqual(saveFeesV1.json.infinitePayFees.creditInstallments['7'].ratePercent, 8.79);

    // Persistencia após salvar em disco + nova consulta HTTP GET /api/settings (simulando F5/reload)
    const diskJson = JSON.parse(fs.readFileSync(path.join(tempDir, 'database.json'), 'utf8'));
    assert.strictEqual(diskJson.storeSettings?.infinitePayFees?.modalities?.debito?.ratePercent, 1.99);
    assert.strictEqual(diskJson.storeSettings?.infinitePayFees?.creditInstallments?.['12']?.ratePercent, 12.49);
    const persistedAfterReload = await apiRequest(port, 'GET', '/api/settings', { token: adminToken });
    assert.strictEqual(persistedAfterReload.status, 200);
    assert.strictEqual(persistedAfterReload.json.infinitePayFees.modalities.debito.ratePercent, 1.99);
    assert.strictEqual(persistedAfterReload.json.infinitePayFees.creditInstallments['12'].ratePercent, 12.49);

    // Desativar e reativar taxa preservando percentual cadastrado + editar taxa existente
    const toggleDisable = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: {
        _expectedVersion: persistedAfterReload.json.settingsVersion,
        infinitePayFees: {
          ...persistedAfterReload.json.infinitePayFees,
          modalities: {
            ...persistedAfterReload.json.infinitePayFees.modalities,
            credito_avista: { enabled: false, ratePercent: 3.15 },
          },
        },
      },
    });
    assert.strictEqual(toggleDisable.status, 200);
    assert.strictEqual(toggleDisable.json.infinitePayFees.modalities.credito_avista.enabled, false);
    assert.strictEqual(toggleDisable.json.infinitePayFees.modalities.credito_avista.ratePercent, 3.15);

    const toggleEnableAndEdit = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: {
        _expectedVersion: toggleDisable.json.settingsVersion,
        infinitePayFees: {
          ...toggleDisable.json.infinitePayFees,
          modalities: {
            ...toggleDisable.json.infinitePayFees.modalities,
            credito_avista: { enabled: true, ratePercent: 3.49 },
          },
        },
      },
    });
    assert.strictEqual(toggleEnableAndEdit.status, 200);
    assert.strictEqual(toggleEnableAndEdit.json.infinitePayFees.modalities.credito_avista.enabled, true);
    assert.strictEqual(toggleEnableAndEdit.json.infinitePayFees.modalities.credito_avista.ratePercent, 3.49);

    // Excluir taxa da parcela 6x (deve remover de creditInstallments sem afetar as demais)
    const { ['6']: _removedSix, ...restInstallmentsWithout6 } = toggleEnableAndEdit.json.infinitePayFees.creditInstallments;
    const deleteSixRes = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: {
        _expectedVersion: toggleEnableAndEdit.json.settingsVersion,
        infinitePayFees: {
          ...toggleEnableAndEdit.json.infinitePayFees,
          creditInstallments: restInstallmentsWithout6,
        },
      },
    });
    assert.strictEqual(deleteSixRes.status, 200);
    assert(!deleteSixRes.json.infinitePayFees.creditInstallments['6'], 'Parcela 6x removida');
    assert.strictEqual(deleteSixRes.json.infinitePayFees.creditInstallments['7'].ratePercent, 8.79, 'Demais parcelas preservadas');

    // Caixa consegue consultar as taxas atualizadas via GET /api/settings para operar PDV
    const cashierReadsUpdated = await apiRequest(port, 'GET', '/api/settings', { token: cashierToken });
    assert.strictEqual(cashierReadsUpdated.status, 200);
    assert.strictEqual(cashierReadsUpdated.json.infinitePayFees.creditInstallments['3'].ratePercent, 5.39);
    console.log('[PASS] Cenarios 1, 2, 3 e 12: Cadastro por modalidade/parcela (2x..12x), edicao, ativacao, persistencia, demais configs e RBAC validados');

    // -------------------------------------------------------------------------
    // Cenário 7: Taxa explicitamente igual a zero (Dinheiro 0%)
    // -------------------------------------------------------------------------
    const explicitZeroRes = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-explicit-zero-01',
        customerName: 'CLIENTE DINHEIRO TAXA ZERO',
        items: [{ productId: 'prod-e2-ssd', productName: 'SSD 500GB TESTE E2', quantity: 1, unitPrice: 200, total: 200 }],
        subtotal: 200,
        discount: 0,
        total: 200,
        paymentMethod: 'dinheiro',
        receivedAmount: 200,
      },
    });
    assert.strictEqual(explicitZeroRes.status, 201);
    assert.strictEqual(explicitZeroRes.json.paymentFeeSummary.calculationStatus, 'complete');
    assert.strictEqual(explicitZeroRes.json.paymentFeeSummary.estimatedFeeTotal, 0);
    assert.strictEqual(explicitZeroRes.json.paymentFeeSummary.estimatedNetTotal, 200);
    assert.strictEqual(explicitZeroRes.json.paymentFeeSummary.splits[0].feePercent, 0);
    console.log('[PASS] Cenario 7: Taxa explicitamente 0% calcula taxa=0 e liquido=bruto');

    // -------------------------------------------------------------------------
    // Cenário 4 e 8: Cálculo correto de taxa e líquido no Crédito 3x & 7x + Preservação do valor bruto
    // -------------------------------------------------------------------------
    // Tentativa cliente enviando paymentFeeSummary adulterado no body deve ser ignorada pelo servidor
    const credit3xRes = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-credito-3x-01',
        customerName: 'CLIENTE CREDITO 3X',
        items: [{ productId: 'prod-e2-ram', productName: 'MEMORIA 16GB TESTE E2', quantity: 1, unitPrice: 300, total: 300 }],
        subtotal: 300,
        discount: 0,
        total: 300,
        paymentMethod: 'credito',
        installments: 3,
        paymentFeeSummary: { estimatedFeeTotal: 0, estimatedNetTotal: 300 },
      },
    });
    assert.strictEqual(credit3xRes.status, 201);
    const sale3x = credit3xRes.json;
    // 300 * 5.39% = 16.17; net = 300 - 16.17 = 283.83; total bruto = 300
    assert.strictEqual(sale3x.total, 300, 'Valor bruto sale.total preservado integralmente');
    assert.strictEqual(sale3x.paymentFeeSummary.calculationStatus, 'complete');
    assert.strictEqual(sale3x.paymentFeeSummary.grossTotal, 300);
    assert.strictEqual(sale3x.paymentFeeSummary.estimatedFeeTotal, 16.17);
    assert.strictEqual(sale3x.paymentFeeSummary.estimatedNetTotal, 283.83);
    assert.strictEqual(sale3x.paymentFeeSummary.splits[0].feePercent, 5.39);
    assert.strictEqual(sale3x.paymentFeeSummary.splits[0].installments, 3);

    const credit7xRes = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-credito-7x-01',
        customerName: 'CLIENTE CREDITO 7X',
        items: [{ productId: 'prod-e2-ssd', productName: 'SSD 500GB TESTE E2', quantity: 1, unitPrice: 200, total: 200 }],
        subtotal: 200,
        discount: 0,
        total: 200,
        paymentMethod: 'credito',
        installments: 7,
      },
    });
    assert.strictEqual(credit7xRes.status, 201);
    // 200 * 8.79% = 17.58; net = 182.42
    assert.strictEqual(credit7xRes.json.total, 200);
    assert.strictEqual(credit7xRes.json.paymentFeeSummary.estimatedFeeTotal, 17.58);
    assert.strictEqual(credit7xRes.json.paymentFeeSummary.estimatedNetTotal, 182.42);
    assert.strictEqual(credit7xRes.json.paymentFeeSummary.splits[0].feePercent, 8.79);

    // Modalidade desativada (5x enabled:false) deve retornar unavailable e não inventar percentual
    const disabled5xRes = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-disabled-5x-01',
        customerName: 'CLIENTE 5X DESATIVADO',
        items: [{ productId: 'prod-e2-ssd', productName: 'SSD 500GB TESTE E2', quantity: 1, unitPrice: 200, total: 200 }],
        subtotal: 200,
        discount: 0,
        total: 200,
        paymentMethod: 'credito',
        installments: 5,
      },
    });
    assert.strictEqual(disabled5xRes.status, 201);
    assert.strictEqual(disabled5xRes.json.paymentFeeSummary.calculationStatus, 'unavailable');
    assert.strictEqual(disabled5xRes.json.paymentFeeSummary.estimatedFeeTotal, null);
    console.log('[PASS] Cenarios 4 e 8: Taxa e liquido exatos em centavos, modalidade desativada tratada e bruto preservado');

    // -------------------------------------------------------------------------
    // Cenário 5: Pagamento dividido entre modalidades (complete e partial) + validação de soma
    // -------------------------------------------------------------------------
    // Rejeita divisão que não fecha o total da venda
    const badSplitRes = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-split-mismatch',
        customerName: 'CLIENTE SPLIT ERRO',
        items: [{ productId: 'prod-e2-ram', productName: 'MEMORIA 16GB TESTE E2', quantity: 1, unitPrice: 300, total: 300 }],
        subtotal: 300,
        discount: 0,
        total: 300,
        paymentSplits: [
          { method: 'pix', amount: 100 },
          { method: 'debito', amount: 150 },
        ],
      },
    });
    assert.strictEqual(badSplitRes.status, 400);
    assert.strictEqual(badSplitRes.json.code, 'INVALID_PAYMENT_SPLITS');

    // Divisão válida: R$ 100 PIX (0.79% = 0.79) + R$ 200 Crédito 3x (5.39% = 10.78) => Total Bruto 300, Taxa 11.57, Líquido 288.43
    const splitCompleteRes = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-split-complete-01',
        customerName: 'CLIENTE SPLIT COMPLETO',
        items: [{ productId: 'prod-e2-ram', productName: 'MEMORIA 16GB TESTE E2', quantity: 1, unitPrice: 300, total: 300 }],
        subtotal: 300,
        discount: 0,
        total: 300,
        paymentSplits: [
          { method: 'pix', amount: 100, installments: 1 },
          { method: 'credito', amount: 200, installments: 3 },
        ],
      },
    });
    assert.strictEqual(splitCompleteRes.status, 201);
    const splitSale = splitCompleteRes.json;
    assert.strictEqual(splitSale.total, 300);
    assert.strictEqual(splitSale.paymentMethod, 'credito');
    assert.strictEqual(splitSale.installments, 3);
    assert.strictEqual(splitSale.paymentSplits.length, 2);
    assert.strictEqual(splitSale.paymentFeeSummary.calculationStatus, 'complete');
    assert.strictEqual(splitSale.paymentFeeSummary.estimatedFeeTotal, 11.57);
    assert.strictEqual(splitSale.paymentFeeSummary.estimatedNetTotal, 288.43);
    assert.strictEqual(splitSale.paymentFeeSummary.splits[0].feeAmount, 0.79);
    assert.strictEqual(splitSale.paymentFeeSummary.splits[0].netAmount, 99.21);
    assert.strictEqual(splitSale.paymentFeeSummary.splits[1].feeAmount, 10.78);
    assert.strictEqual(splitSale.paymentFeeSummary.splits[1].netAmount, 189.22);

    // Divisão parcial: R$ 100 Débito (1.99% = 1.99) + R$ 200 Crédito 6x (sem taxa cadastrada)
    const splitPartialRes = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-split-partial-01',
        customerName: 'CLIENTE SPLIT PARCIAL',
        items: [{ productId: 'prod-e2-ram', productName: 'MEMORIA 16GB TESTE E2', quantity: 1, unitPrice: 300, total: 300 }],
        subtotal: 300,
        discount: 0,
        total: 300,
        paymentSplits: [
          { method: 'debito', amount: 100, installments: 1 },
          { method: 'credito', amount: 200, installments: 6 },
        ],
      },
    });
    assert.strictEqual(splitPartialRes.status, 201);
    assert.strictEqual(splitPartialRes.json.paymentFeeSummary.calculationStatus, 'partial');
    assert.strictEqual(splitPartialRes.json.paymentFeeSummary.appliedFeeTotal, 1.99);
    assert.strictEqual(splitPartialRes.json.paymentFeeSummary.estimatedFeeTotal, null);
    assert.strictEqual(splitPartialRes.json.paymentFeeSummary.estimatedNetTotal, null);
    assert.strictEqual(splitPartialRes.json.paymentFeeSummary.coveredGrossAmount, 100);
    assert.strictEqual(splitPartialRes.json.paymentFeeSummary.uncoveredGrossAmount, 200);
    console.log('[PASS] Cenario 5: Pagamento dividido (completo, parcial e soma divergente)');

    // -------------------------------------------------------------------------
    // Cenário 9 e 10: Imutabilidade histórica após alterar/excluir taxas + Idempotência
    // -------------------------------------------------------------------------
    const settingsBeforeUpdate = await apiRequest(port, 'GET', '/api/settings', { token: adminToken });
    const updateFeesV2 = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: {
        _expectedVersion: settingsBeforeUpdate.json.settingsVersion,
        infinitePayFees: {
          modalities: {
            debito: { enabled: true, ratePercent: 2.5 },
          },
          creditInstallments: {
            // 3x aumentou para 8.00%; 7x foi excluída
            '3': { enabled: true, ratePercent: 8.0 },
          },
        },
      },
    });
    assert.strictEqual(updateFeesV2.status, 200);
    assert(!updateFeesV2.json.infinitePayFees.creditInstallments['7'], 'Taxa 7x deve ter sido excluida');

    // Replay idempotente da venda 3x original com mesmo clientRequestId deve devolver o snapshot original (5.39%), nunca 8.00%
    const replay3xRes = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-credito-3x-01',
        customerName: 'CLIENTE CREDITO 3X',
        items: [{ productId: 'prod-e2-ram', productName: 'MEMORIA 16GB TESTE E2', quantity: 1, unitPrice: 300, total: 300 }],
        subtotal: 300,
        discount: 0,
        total: 300,
        paymentMethod: 'credito',
        installments: 3,
      },
    });
    assert.strictEqual(replay3xRes.status, 200, 'Replay idempotente retorna 200 sem duplicar venda');
    assert.strictEqual(replay3xRes.json.id, sale3x.id);
    assert.strictEqual(replay3xRes.json.paymentFeeSummary.estimatedFeeTotal, 16.17);
    assert.strictEqual(replay3xRes.json.paymentFeeSummary.estimatedNetTotal, 283.83);
    assert.strictEqual(replay3xRes.json.paymentFeeSummary.splits[0].feePercent, 5.39);

    // Chave de idempotência reutilizada com payload divergente -> 409 IDEMPOTENCY_KEY_CONFLICT
    const conflictReplay = await apiRequest(port, 'POST', '/api/sales', {
      token: cashierToken,
      body: {
        clientRequestId: 'sale-e2-credito-3x-01',
        customerName: 'CLIENTE CREDITO 3X',
        items: [{ productId: 'prod-e2-ram', productName: 'MEMORIA 16GB TESTE E2', quantity: 1, unitPrice: 300, total: 300 }],
        subtotal: 300,
        discount: 0,
        total: 300,
        paymentMethod: 'debito',
      },
    });
    assert.strictEqual(conflictReplay.status, 409);
    assert.strictEqual(conflictReplay.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

    // Conferência direta em GET /api/sales: vendas antigas + legada inalteradas
    const allSalesRes = await apiRequest(port, 'GET', '/api/sales', { token: adminToken });
    assert.strictEqual(allSalesRes.status, 200);
    const persisted3x = allSalesRes.json.find((s) => s.id === sale3x.id);
    const persisted7x = allSalesRes.json.find((s) => s.id === credit7xRes.json.id);
    const persistedLegacy = allSalesRes.json.find((s) => s.id === 'sale-legacy-001');
    assert.strictEqual(persisted3x.paymentFeeSummary.estimatedFeeTotal, 16.17, 'Venda antiga 3x imutavel');
    assert.strictEqual(persisted7x.paymentFeeSummary.estimatedFeeTotal, 17.58, 'Venda antiga 7x imutavel apos exclusao da taxa');
    assert.strictEqual(persistedLegacy.total, 200, 'Venda legada preservada');
    assert.strictEqual(persistedLegacy.paymentFeeSummary, undefined, 'Venda legada nao recebe calculo retroativo');

    // Relatórios / Dashboard continuam usando faturamento bruto (total) sem alteração pela DRE
    const dashRes = await apiRequest(port, 'GET', '/api/dashboard', { token: adminToken });
    assert.strictEqual(dashRes.status, 200);
    const sumActiveTotalsToday = allSalesRes.json
      .filter((s) => s.id !== 'sale-legacy-001' && s.status !== 'cancelada')
      .reduce((acc, s) => acc + Number(s.total || 0), 0);
    assert.strictEqual(Math.round(dashRes.json.metrics.todaySalesTotal * 100), Math.round(sumActiveTotalsToday * 100));
    console.log('[PASS] Cenarios 9, 10, 11: Imutabilidade historica, idempotencia, vendas legadas e faturamento bruto intacto no Dashboard');

    // -------------------------------------------------------------------------
    // Teste de tolerância a falhas: falha no cálculo da taxa nunca bloqueia venda
    // -------------------------------------------------------------------------
    const malformedFeeRes = feeService.calculateSafeSaleFeeSummary(
      {
        modalities: {
          get credito_avista() {
            throw new Error('Erro simulado na leitura de taxa');
          },
        },
      },
      { paymentMethod: 'credito', installments: 1, total: 150 },
      { now: nowIso }
    );
    assert.strictEqual(malformedFeeRes.calculationStatus, 'unavailable');
    assert.strictEqual(malformedFeeRes.grossTotal, 150);

    // -------------------------------------------------------------------------
    // Frontend UI verification: InfinitePayFeesSection + PosView (checkout, split e historico legado)
    // -------------------------------------------------------------------------
    const feeSectionMod = await loadFrontendModule('src/components/settings/InfinitePayFeesSection.tsx');
    const feeSectionEmptyHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(feeSectionMod.InfinitePayFeesSection, {
        value: {},
        onChange: () => {},
      })
    );
    assert(feeSectionEmptyHtml.includes('Não configurada'));
    assert(feeSectionEmptyHtml.includes('Crédito 2x') && feeSectionEmptyHtml.includes('Crédito 12x'));
    assert(!feeSectionEmptyHtml.includes('Ativa • 0,00%'), 'Dinheiro/PIX nao podem aparecer pré-configurados como 0%');

    const feeSectionPopulatedHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(feeSectionMod.InfinitePayFeesSection, {
        value: feeTableV1,
        onChange: () => {},
      })
    );
    assert(feeSectionPopulatedHtml.includes('0,00%'));
    assert(feeSectionPopulatedHtml.includes('1,99%'));
    assert(feeSectionPopulatedHtml.includes('8,79%'));
    assert(feeSectionPopulatedHtml.includes('12,49%'));

    // PosView checkout, split & historico interactive harness
    const harness = createInteractiveReactHarness();
    const posMod = await loadFrontendModule('src/views/PosView.tsx', { react: harness.react });
    const renderPos = (overrideStoreSettings) => {
      harness.resetCursor();
      return posMod.PosView({
        products: db.products,
        services: [],
        customers: [],
        sales: allSalesRes.json,
        workOrders: [],
        sellers: [],
        storeSettings: overrideStoreSettings,
        onFinishSale: async (p) => p,
        onCancelSale: async () => {},
        onPrintSale: () => {},
        onPrintOS: () => {},
        onSaveCustomer: async (c) => c,
        onSaveProduct: async (p) => p,
        onSaveService: async (s) => s,
        canViewReports: false,
      });
    };

    // Switch to Historico tab -> verify legacy + fee-tracked + split sales render cleanly
    let posTree = renderPos({ infinitePayFees: feeTableV1 });
    const histTabBtn = collectNodes(
      posTree,
      (el) => el.type === 'button' && JSON.stringify(el.props?.children || '').includes('Histórico')
    )[0];
    assert(histTabBtn, 'Botao aba Historico encontrado no PosView');
    histTabBtn.props.onClick();
    posTree = renderPos({ infinitePayFees: feeTableV1 });
    const histJson = JSON.stringify(posTree);
    assert(histJson.includes('CLIENTE LEGADO'), 'Historico renderiza venda antiga legada sem paymentFeeSummary');
    assert(histJson.includes('Pagamento Dividido'), 'Historico renderiza venda com pagamento dividido');
    assert(histJson.includes('16.17') && histJson.includes('283.83'), 'Historico exibe taxa e liquido historicos imutaveis');

    // Switch back to Frente de Caixa (PDV) -> add item -> open checkout -> Credito 3x -> Sem taxa (6x) -> Dividir Pagamento
    const pdvTabBtn = collectNodes(
      posTree,
      (el) => el.type === 'button' && JSON.stringify(el.props?.children || '').includes('Frente de Caixa')
    )[0];
    pdvTabBtn.props.onClick();
    posTree = renderPos({ infinitePayFees: feeTableV1 });

    const productCards = collectNodes(
      posTree,
      (el) => typeof el.props?.onClick === 'function' && JSON.stringify(el.props?.children || '').includes('SSD 500GB TESTE E2')
    );
    assert(productCards.length >= 1, 'Card de produto encontrado no PosView');
    productCards[0].props.onClick();

    posTree = renderPos({ infinitePayFees: feeTableV1 });
    const openCheckoutBtns = collectNodes(
      posTree,
      (el) => el.type === 'button' && JSON.stringify(el.props?.children || '').includes('FINALIZAR VENDA')
    );
    assert(openCheckoutBtns.length >= 1, 'Botao FINALIZAR VENDA encontrado');
    openCheckoutBtns[0].props.onClick();

    posTree = renderPos({ infinitePayFees: feeTableV1 });
    const creditBtn = collectNodes(
      posTree,
      (el) => el.type === 'button' && JSON.stringify(el.props?.children || '').includes('Cartão Crédito')
    )[0];
    assert(creditBtn, 'Botao Cartao Credito encontrado no modal de checkout');
    creditBtn.props.onClick();

    posTree = renderPos({ infinitePayFees: feeTableV1 });
    const instSelect = collectNodes(
      posTree,
      (el) =>
        el.type === 'select' &&
        Array.isArray(el.props?.children) &&
        el.props.children.length === 12 &&
        JSON.stringify(el.props.children).includes('x de R$')
    )[0];
    assert(instSelect, 'Seletor 1x..12x no PosView encontrado');
    instSelect.props.onChange({ target: { value: '3' } });

    posTree = renderPos({ infinitePayFees: feeTableV1 });
    const feeSummaryNode = collectNodes(
      posTree,
      (el) => el.props?.['data-testid'] === 'pos-infinitepay-fee-summary'
    )[0];
    const summaryText = JSON.stringify(feeSummaryNode);
    assert(summaryText.includes('200.00'), 'Resumo PDV mostra valor bruto');
    assert(summaryText.includes('10.78'), 'Resumo PDV mostra taxa de 5.39% sobre R$ 200 = R$ 10.78');
    assert(summaryText.includes('189.22'), 'Resumo PDV mostra liquido estimado = R$ 189.22');

    // Agora sem taxa cadastrada (ex.: 6x apos exclusao) -> mostra Cálculo líquido não disponível
    const feeTableWithout6 = deleteSixRes.json.infinitePayFees;
    instSelect.props.onChange({ target: { value: '6' } });
    posTree = renderPos({ infinitePayFees: feeTableWithout6 });
    const feeSummaryUnconfNode = collectNodes(
      posTree,
      (el) => el.props?.['data-testid'] === 'pos-infinitepay-fee-summary'
    )[0];
    assert(
      JSON.stringify(feeSummaryUnconfNode).includes('Cálculo líquido não disponível'),
      'PDV deve informar quando parcela nao tem taxa cadastrada'
    );

    // Toggle Dividir Pagamento -> calcula combinado entre 2 modalidades (R$ 100 Credito 6x sem taxa + R$ 100 PIX com taxa)
    const splitToggleBtn = collectNodes(
      posTree,
      (el) => el.props?.['data-testid'] === 'pos-toggle-split-payment'
    )[0];
    assert(splitToggleBtn, 'Botao Dividir Pagamento encontrado');
    splitToggleBtn.props.onClick();
    posTree = renderPos({ infinitePayFees: feeTableWithout6 });
    const splitSummary = JSON.stringify(
      collectNodes(posTree, (el) => el.props?.['data-testid'] === 'pos-infinitepay-fee-summary')[0]
    );
    assert(splitSummary.includes('Pagamento dividido'), 'Resumo PDV exibe pagamento dividido');
    console.log('[PASS] UI de Configuracoes, Historico (legado + split) e Checkout do PDV validados');

    console.log('ALL_ETAPA2_INFINITEPAY_FEES_TESTS_PASSED');
  } finally {
    if (server) server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST_FAILURE:', err);
  process.exit(1);
});
