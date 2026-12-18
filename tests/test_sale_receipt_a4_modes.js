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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-sale-a4-'));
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
process.env.JWT_SECRET = 'isolated_sale_a4_secret_0123456789abcdef0123456789abcdef';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const settingsService = require('../server/settingsService.js');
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
    URL: {
      createObjectURL: () => 'blob:mock-pdf-url',
      revokeObjectURL: () => {},
    },
    navigator: customMocks.navigator || { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    fetch: customMocks.fetch || (async () => ({ ok: true, blob: async () => new Blob(['%PDF']) })),
    window: {
      URL: {
        createObjectURL: () => 'blob:mock-pdf-url',
        revokeObjectURL: () => {},
      },
      ...(customMocks.window || {
        location: { origin: 'http://127.0.0.1:4567', hostname: '127.0.0.1', port: '4567' },
        innerWidth: 1280,
        open: customMocks.windowOpen || (() => null),
        addEventListener() {},
        removeEventListener() {},
        print() {},
        requestAnimationFrame(cb) {
          cb();
          return 1;
        },
      }),
    },
    document: customMocks.document || {
      title: 'Power Tech',
      body: { appendChild() {}, removeChild() {} },
      createElement() {
        return { href: '', download: '', click() {}, style: {} };
      },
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
    sessionStorage: {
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

    const db = dbModule.getDatabase();
    db.users = [
      {
        id: 'usr-admin-sale-a4',
        username: 'adminsalea4',
        name: 'Admin Sale A4',
        role: 'admin',
        active: true,
        passwordHash: authService.hashPassword('Admin#A4Test'),
      },
    ];

    const sampleSale = {
      id: 'sale-a4-test-1',
      number: 901,
      receiptToken: 'tok_sale_a4_secure_901',
      customerId: 'cust-a4-1',
      customerName: 'MARIA OLIVEIRA',
      customerCpf: '123.456.789-00',
      customerPhone: '(61) 99999-1234',
      sellerName: 'Lucas Técnico',
      items: [
        {
          productId: 'p-ssd',
          code: 'SSD512',
          productName: 'SSD NVMe 512GB Kingston',
          quantity: 1,
          unitPrice: 320,
          total: 320,
          warrantyDays: 180,
        },
        {
          productId: 'p-cabo',
          code: 'CABO-HDMI',
          productName: 'Cabo HDMI 2.0 2m',
          quantity: 2,
          unitPrice: 40,
          total: 80,
          warrantyDays: 90,
        },
      ],
      subtotal: 400,
      discount: 20,
      total: 380,
      paymentMethod: 'PIX',
      notes: 'Entregue testado na bancada.',
      createdAt: '2026-12-18T14:00:00.000Z',
    };

    db.sales = db.sales || [];
    db.sales.push(sampleSale);
    await dbModule.saveDatabase(db);

    const loginRes = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username: 'adminsalea4', password: 'Admin#A4Test' },
    });
    assert.strictEqual(loginRes.status, 200, 'Login admin sintetico deve funcionar');
    const token = loginRes.json.token;

    // 1. Helpers (retrocompatibilidade + novo modo 3 vias)
    const helpers = await loadFrontendModule('src/utils/storeDocumentHelpers.ts');
    assert.strictEqual(helpers.resolveDefaultSaleCopies({ defaultSaleCopies: 1 }), 1);
    assert.strictEqual(helpers.resolveDefaultSaleCopies({ defaultSaleCopies: 2 }), 2);
    assert.strictEqual(helpers.resolveDefaultSaleCopiesMode({}), 'meia', 'Padrao legado deve ser meia');
    assert.strictEqual(
      helpers.resolveDefaultSaleCopiesMode({ defaultSaleCopies: 2, defaultSaleA4Layout: 'folha_inteira' }),
      'duas_vias',
      'defaultSaleCopies=2 deve ter prioridade para manter compatibilidade'
    );
    assert.strictEqual(
      helpers.resolveDefaultSaleCopiesMode({ defaultSaleCopies: 1, defaultSaleA4Layout: 'folha_inteira' }),
      'inteira',
      'defaultSaleCopies=1 + folha_inteira deve resolver para inteira'
    );
    assert.strictEqual(
      helpers.resolveDefaultSaleCopiesMode({ defaultSaleCopies: 2 }, 'inteira'),
      'inteira',
      'initialSaleCopiesMode explicito sobrescreve config padrao'
    );
    console.log('[PASS] Helpers storeDocumentHelpers preservam padroes e resolvem os 3 modos A4');

    // 2. settingsService validation + endpoint PUT /api/settings
    const validSettingsPatch = settingsService.validateAndSanitizeSettingsPatch(
      { defaultSaleCopies: 1, defaultSaleA4Layout: 'folha_inteira', printerType: 'a4' },
      { allowVisual: true }
    );
    assert.strictEqual(validSettingsPatch.defaultSaleA4Layout, 'folha_inteira');
    assert.throws(
      () => settingsService.validateAndSanitizeSettingsPatch({ defaultSaleA4Layout: 'a5_invalido' }),
      (err) => err && err.code === 'INVALID_SALE_A4_LAYOUT' && err.statusCode === 400
    );

    const getSettings0 = await apiRequest(port, 'GET', '/api/settings', { token });
    assert.strictEqual(getSettings0.status, 200);
    const saveSettings1 = await apiRequest(port, 'PUT', '/api/settings', {
      token,
      body: {
        settingsVersion: getSettings0.json.settingsVersion,
        printerType: 'a4',
        defaultSaleCopies: 1,
        defaultSaleA4Layout: 'folha_inteira',
      },
    });
    assert.strictEqual(saveSettings1.status, 200);
    assert.strictEqual(saveSettings1.json.defaultSaleA4Layout, 'folha_inteira');
    console.log('[PASS] settingsService e PUT /api/settings validam defaultSaleA4Layout preservando retrocompatibilidade');

    // 3. SaleReceiptDocument: compact vs full_a4
    const saleDocMod = await loadFrontendModule('src/components/SaleReceiptDocument.tsx');
    const compactHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(saleDocMod.SaleReceiptDocument, {
        sale: sampleSale,
        storeSettings: { storeName: 'Power Tech Teste', documentFooterNote: 'Obrigado pela preferencia' },
      })
    );
    assert(compactHtml.includes('data-sale-variant="compact"'));
    assert(compactHtml.includes('min-h-[110mm]'));
    assert(!compactHtml.includes('Assinatura do Cliente'));

    const fullA4Html = ReactDOMServer.renderToStaticMarkup(
      React.createElement(saleDocMod.SaleReceiptDocument, {
        sale: sampleSale,
        storeSettings: { storeName: 'Power Tech Teste', documentFooterNote: 'Obrigado pela preferencia' },
        variant: 'full_a4',
      })
    );
    assert(fullA4Html.includes('data-sale-variant="full_a4"'));
    assert(fullA4Html.includes('min-h-[268mm]'));
    assert(fullA4Html.includes('Assinatura do Cliente'));
    assert(fullA4Html.includes('Estabelecimento / Vendedor'));
    assert(fullA4Html.includes('Lucas Técnico'));
    assert(fullA4Html.includes('(61) 99999-1234'));
    console.log('[PASS] SaleReceiptDocument renderiza compact e full_a4 corretamente');

    // 4. PrintModal: 3 opcoes em desktop + mobile, troca dinamica, sufixo de PDF, WhatsApp layout e bobinas preservadas
    const printMod = await loadFrontendModule('src/components/PrintModal.tsx');

    // Render static check across all 3 A4 modes + 80mm + 58mm
    for (const [label, storeCfg, initialMode, expectedChecks] of [
      [
        'Folha Inteira A4',
        { storeName: 'Power Tech', printerType: 'a4', defaultSaleCopies: 1, defaultSaleA4Layout: 'folha_inteira' },
        undefined,
        ['data-sale-variant="full_a4"', 'Folha Inteira', '1 Via (Meia)', '2 Vias', 'Assinatura do Cliente'],
      ],
      [
        '1 Via Meia Folha (Padrao)',
        { storeName: 'Power Tech', printerType: 'a4', defaultSaleCopies: 1 },
        undefined,
        ['data-sale-variant="compact"', 'Limite de meia folha A4'],
      ],
      [
        '2 Vias',
        { storeName: 'Power Tech', printerType: 'a4', defaultSaleCopies: 2 },
        undefined,
        ['1ª VIA - CLIENTE', '2ª VIA - LOJA / CONTROLE', 'CORTAR AQUI'],
      ],
      [
        'Termica 80mm preservada',
        { storeName: 'Power Tech', printerType: 'termica_80mm', defaultSaleCopies: 1 },
        undefined,
        ['id="printable-thermal"', 'data-thermal-width="80mm"', 'w-[80mm]'],
      ],
      [
        'Termica 58mm preservada',
        { storeName: 'Power Tech', printerType: 'termica_58mm', defaultSaleCopies: 1 },
        undefined,
        ['id="printable-thermal"', 'data-thermal-width="58mm"', 'w-[58mm]'],
      ],
    ]) {
      const html = ReactDOMServer.renderToStaticMarkup(
        React.createElement(printMod.PrintModal, {
          type: 'sale',
          data: sampleSale,
          storeSettings: storeCfg,
          initialSaleCopiesMode: initialMode,
          onClose: () => {},
        })
      );
      for (const snippet of expectedChecks) {
        assert(html.includes(snippet), `${label}: esperado trecho "${snippet}"`);
      }
      if (label === 'Folha Inteira A4') {
        assert(!html.includes('Limite de meia folha A4'), 'Folha Inteira A4 nao deve exibir aviso de meia folha');
      }
    }
    console.log('[PASS] PrintModal renderiza Folha Inteira A4, 1 Via (Meia), 2 Vias, Termica 80mm e 58mm');

    // Interactive PrintModal state & PDF/WhatsApp capture
    const capturedDownloads = [];
    const fetchedUrls = [];
    let interactiveCursor = 0;
    const interactiveStates = [];
    const interactiveRefs = [];
    const fakeReact = {
      ...React,
      useState(init) {
        const idx = interactiveCursor++;
        if (!(idx in interactiveStates)) {
          interactiveStates[idx] = typeof init === 'function' ? init() : init;
        }
        return [
          interactiveStates[idx],
          (next) => {
            interactiveStates[idx] = typeof next === 'function' ? next(interactiveStates[idx]) : next;
          },
        ];
      },
      useRef(init) {
        const idx = interactiveCursor++;
        if (!(idx in interactiveRefs)) interactiveRefs[idx] = { current: init };
        return interactiveRefs[idx];
      },
      useEffect() {},
      useMemo(fn) {
        return fn();
      },
    };
    const fakeDoc = {
      title: 'Power Tech',
      fonts: { ready: Promise.resolve() },
      body: {
        appendChild() {},
        removeChild() {},
        contains() {
          return false;
        },
      },
      createElement(tag) {
        const el = { tagName: tag, href: '', download: '', style: {}, click() { if (el.download) capturedDownloads.push(el.download); } };
        return el;
      },
      getElementById(id) {
        if (id === 'printable-document' || id === 'printable-thermal') {
          return {
            querySelectorAll() {
              return [];
            },
          };
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
    };
    const interactivePrintMod = await loadFrontendModule('src/components/PrintModal.tsx', {
      react: fakeReact,
      document: fakeDoc,
      fetch: async (url) => {
        fetchedUrls.push(String(url));
        return {
          ok: true,
          json: async () => ({ success: false }),
          blob: async () => new Blob(['%PDF-1.4\n%Mock'], { type: 'application/pdf' }),
        };
      },
      window: {
        location: { origin: 'http://127.0.0.1:' + port, hostname: '127.0.0.1', port: String(port) },
        innerWidth: 375,
        open: () => ({ closed: false, close() {} }),
        addEventListener() {},
        removeEventListener() {},
        print() {},
        requestAnimationFrame(cb) {
          cb();
          return 1;
        },
      },
    });

    const renderInteractive = () => {
      interactiveCursor = 0;
      return interactivePrintMod.PrintModal({
        type: 'sale',
        data: sampleSale,
        storeSettings: {
          storeName: 'Power Tech',
          printerType: 'a4',
          defaultSaleCopies: 1,
          defaultSaleA4Layout: 'folha_inteira',
        },
        onClose: () => {},
      });
    };

    // Save PDF as Folha Inteira A4
    let tree = renderInteractive();
    const pdfBtn = collectNodes(
      tree,
      (el) => el.type === 'button' && String(el.props?.title || '').includes('Salvar Recibo de Venda em PDF')
    )[0];
    assert(pdfBtn, 'Botao Salvar PDF da venda encontrado');
    await pdfBtn.props.onClick();
    assert.strictEqual(capturedDownloads.pop(), 'Recibo 901 - MARIA OLIVEIRA_Folha_A4.pdf');

    // Click WhatsApp with Folha Inteira selected -> must include layout=inteira
    const wppBtn = collectNodes(
      tree,
      (el) =>
        el.type === 'button' &&
        typeof el.props?.onClick === 'function' &&
        String(el.props?.title || '').includes('Enviar Recibo de Venda pelo WhatsApp')
    )[0];
    assert(wppBtn, 'Botao WhatsApp encontrado');
    wppBtn.props.onClick();
    await new Promise((r) => setTimeout(r, 40));
    assert(
      fetchedUrls.some((u) => u.includes('/api/public/sales/receipt/tok_sale_a4_secure_901/pdf?layout=inteira')),
      `WhatsApp deve baixar PDF com layout=inteira, obtido: ${JSON.stringify(fetchedUrls)}`
    );

    // Switch to 2 Vias via button click -> save PDF -> _2Vias.pdf
    const twoViaBtn = collectNodes(
      tree,
      (el) => el.type === 'button' && el.props?.children === '2 Vias'
    )[0];
    assert(twoViaBtn, 'Botao 2 Vias encontrado');
    twoViaBtn.props.onClick();
    tree = renderInteractive();
    const pdfBtn2 = collectNodes(
      tree,
      (el) => el.type === 'button' && String(el.props?.title || '').includes('Salvar Recibo de Venda em PDF')
    )[0];
    await pdfBtn2.props.onClick();
    assert.strictEqual(capturedDownloads.pop(), 'Recibo 901 - MARIA OLIVEIRA_2Vias.pdf');
    console.log('[PASS] PrintModal troca dinamicamente entre Folha Inteira A4 e 2 Vias, gera nomes de PDF e aciona WhatsApp com layout');

    // 5. Public receipt HTML route (/api/public/sales/receipt/:token/imprimir) for all 3 modes & store fallback
    const pubFull = await apiRequest(port, 'GET', '/api/public/sales/receipt/tok_sale_a4_secure_901/imprimir?layout=inteira');
    assert.strictEqual(pubFull.status, 200);
    assert(pubFull.raw.includes('class="receipt-box receipt-box--full" data-sale-layout="inteira"'));
    assert(pubFull.raw.includes('Assinatura do Cliente'));

    const pubHalf = await apiRequest(port, 'GET', '/api/public/sales/receipt/tok_sale_a4_secure_901/imprimir?layout=meia');
    assert.strictEqual(pubHalf.status, 200);
    assert(pubHalf.raw.includes('class="receipt-box" data-sale-layout="meia"'));
    assert(!pubHalf.raw.includes('class="receipt-box receipt-box--full"'));
    assert(!pubHalf.raw.includes('Assinatura do Cliente'));

    const pubTwo = await apiRequest(port, 'GET', '/api/public/sales/receipt/tok_sale_a4_secure_901/imprimir?layout=duas_vias');
    assert.strictEqual(pubTwo.status, 200);
    assert(pubTwo.raw.includes('class="receipt-box" data-sale-layout="duas_vias"'));
    assert(pubTwo.raw.includes('1ª VIA - CLIENTE'));
    assert(pubTwo.raw.includes('2ª VIA - LOJA / CONTROLE'));

    // Without ?layout=, must honor storeSettings.defaultSaleA4Layout ('folha_inteira' saved above)
    const pubDefault = await apiRequest(port, 'GET', '/api/public/sales/receipt/tok_sale_a4_secure_901/imprimir');
    assert.strictEqual(pubDefault.status, 200);
    assert(pubDefault.raw.includes('class="receipt-box receipt-box--full" data-sale-layout="inteira"'), 'Sem query param deve usar folha_inteira salva na loja');
    console.log('[PASS] Rota publica /api/public/sales/receipt/:token/imprimir suporta Folha Inteira A4, 1 Via Meia e 2 Vias + fallback da loja');

    console.log('ALL_SALE_RECEIPT_A4_TESTS_PASSED');
  } finally {
    if (server) server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST_FAILURE:', err);
  process.exit(1);
});
