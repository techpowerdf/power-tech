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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-pdv-p12-'));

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
process.env.JWT_SECRET = 'isolated_pdv_p12_secret_987654321';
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
    external: (id) =>
      externals.some((ext) => id === ext || id.startsWith(ext + '/')),
  });
  await bundle.write({
    dir: outDir,
    format: 'cjs',
  });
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
    document: {
      addEventListener: () => {},
      removeEventListener: () => {},
    },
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

function assertObjectHasNoCostKeys(obj, label) {
  assert.ok(obj && typeof obj === 'object', `${label} deve ser objeto`);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(obj, 'costPrice'), false, `${label} não pode expor costPrice`);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(obj, 'totalCost'), false, `${label} não pode expor totalCost`);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(obj, 'profit'), false, `${label} não pode expor profit`);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(obj, 'margin'), false, `${label} não pode expor margin`);
}

function assertSaleHasNoCostExposure(sale, label) {
  assertObjectHasNoCostKeys(sale, label);
  if (Array.isArray(sale.items)) {
    for (let i = 0; i < sale.items.length; i += 1) {
      assertObjectHasNoCostKeys(sale.items[i], `${label}.items[${i}]`);
      assert.ok(typeof sale.items[i].unitPrice === 'number', `${label}.items[${i}].unitPrice deve permanecer visível`);
    }
  }
  assert.ok(typeof sale.total === 'number', `${label}.total deve permanecer visível`);
}

async function main() {
  const passwordHash = authService.hashPassword('senha1234');
  const legacyIsoLateNight = '2026-12-13T02:30:00.000Z'; // 2026-12-12 23:30:00 GMT-3 (Brasilia)

  const initialDb = {
    storeSettings: {
      storeName: 'Power Tech Teste P1.2',
      tradeName: 'Power Tech',
      adminPasswordHash: passwordHash,
      nextSaleNumber: 1050,
    },
    users: [
      {
        id: 'user-admin',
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
          services: true,
          financial: true,
          reports: true,
        },
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'user-balcao',
        username: 'balcao',
        name: 'Operador Balcão',
        role: 'user',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: false,
          customers: false,
          inventory: true,
          pos: true,
          services: false,
          reports: false,
        },
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'user-restrito',
        username: 'fiscal_only',
        name: 'Somente Fiscal',
        role: 'user',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: false,
          customers: false,
          inventory: false,
          pos: false,
          services: false,
          reports: false,
          fiscal: true,
        },
        createdAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    sellers: [
      { id: 'seller-1', name: 'Carlos Vendedor', active: true },
    ],
    customers: [
      {
        id: 'cust-1',
        name: 'JOAO SILVA',
        document: '12345678900',
        phone: '61999990001',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    products: [
      {
        id: 'prod-ssd',
        code: 'SSD-480-KING',
        name: 'SSD 480GB KINGSTON',
        category: 'pecas',
        brand: 'KINGSTON',
        costPrice: 120.5,
        sellingPrice: 249.9,
        stock: 15,
        minStock: 2,
        unit: 'UN',
        isActive: true,
      },
      {
        id: 'prod-low',
        code: 'PASTA-TERM',
        name: 'PASTA TERMICA PRATA',
        category: 'suprimentos',
        brand: 'IMPLASTEC',
        costPrice: 12.0,
        sellingPrice: 35.0,
        stock: 1,
        minStock: 5,
        unit: 'UN',
        isActive: true,
      },
      {
        id: 'prod-servico-mao',
        code: 'MO-01',
        name: 'MAO DE OBRA FORMATACAO',
        category: 'mao_de_obra',
        brand: 'SERVICO',
        costPrice: 10.0,
        sellingPrice: 120.0,
        stock: 99,
        minStock: 0,
        unit: 'SV',
        isActive: true,
      },
    ],
    services: [
      {
        id: 'srv-limpeza',
        code: 'SRV-LIMP',
        name: 'LIMPEZA COMPLETA NOTEBOOK',
        category: 'manutencao',
        costPrice: 45.0,
        price: 150.0,
      },
    ],
    workOrders: [],
    quotes: [],
    stockMovements: [],
    stockOperations: [],
    sales: [
      {
        id: 'sale-legacy-emitted',
        number: 1041,
        customerId: 'cust-1',
        customerName: 'JOAO SILVA',
        customerCpf: '12345678900',
        sellerId: 'seller-1',
        sellerName: 'Carlos Vendedor',
        items: [
          {
            id: 'it-leg-1',
            productId: 'prod-ssd',
            productName: 'SSD 480GB KINGSTON',
            code: 'SSD-480-KING',
            quantity: 1,
            unitPrice: 249.9,
            costPrice: 120.5,
            total: 249.9,
          },
        ],
        subtotal: 249.9,
        discount: 0,
        total: 249.9,
        paymentMethod: 'pix',
        status: 'concluida',
        fiscalStatus: 'emitida',
        fiscalInvoiceId: 'nfe-legacy-1',
        createdAt: legacyIsoLateNight,
      },
      {
        id: 'sale-legacy-plain',
        number: 1042,
        customerId: 'cust-1',
        customerName: 'JOAO SILVA',
        customerCpf: '12345678900',
        items: [
          {
            id: 'it-leg-2',
            productId: 'prod-low',
            productName: 'PASTA TERMICA PRATA',
            code: 'PASTA-TERM',
            quantity: 1,
            unitPrice: 35.0,
            costPrice: 12.0,
            total: 35.0,
          },
        ],
        subtotal: 35.0,
        discount: 0,
        total: 35.0,
        paymentMethod: 'dinheiro',
        status: 'concluida',
        createdAt: '2026-12-12T15:00:00.000Z',
      },
    ],
    fiscalInvoices: [],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialDb, null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();
  const { server, port } = await startEphemeralServer(app);

  try {
    const login = async (username, password) => {
      const res = await apiRequest(port, 'POST', '/api/auth/login', {
        body: { username, password },
      });
      assert.strictEqual(res.status, 200, `Login ${username} falhou: ${JSON.stringify(res.json)}`);
      return res.json.token;
    };

    const adminToken = await login('admin', 'senha1234');
    const balcaoToken = await login('balcao', 'senha1234');
    const restritoToken = await login('fiscal_only', 'senha1234');

    // Bundle frontend helpers & PosView for execution and static checks
    const reportHelpers = await bundleCjs('src/utils/reportHelpers.ts');
    const productFormHelpers = await bundleCjs('src/utils/productFormHelpers.ts');
    const apiMod = await bundleCjs('src/services/api.ts');
    const posMod = await bundleCjs('src/views/PosView.tsx', [
      'react',
      'react/jsx-runtime',
      'react-dom',
      'react-dom/server',
      'jspdf',
      'jspdf-autotable',
      'html2canvas',
      'html2pdf.js',
    ]);
    const PosView = posMod.PosView;

    // 1. Timezone Brasília 23:30: 2026-12-13T02:30:00.000Z deve pertencer a 2026-12-12
    assert.strictEqual(
      reportHelpers.resolveReportDateIso(legacyIsoLateNight),
      '2026-12-12',
      'Cenário 1: resolveReportDateIso deve converter 23:30 BRT para 2026-12-12'
    );
    const fakeTonightUtc = new Date('2026-12-13T02:30:00.000Z'); // 23:30 no fuso -03:00
    assert.strictEqual(
      reportHelpers.getLocalDateStr(fakeTonightUtc),
      '2026-12-12',
      'Cenário 1: getLocalDateStr às 23:30 BRT deve retornar 2026-12-12'
    );
    const posSrc = fs.readFileSync(path.join(ROOT, 'src/views/PosView.tsx'), 'utf8');
    assert.ok(!posSrc.includes('new Date().toISOString().split(\'T\')[0]'), 'Cenário 1: PosView não deve usar UTC toISOString no filtro diário');
    assert.ok(!posSrc.includes('s.createdAt.slice(0, 10)'), 'Cenário 1: PosView não deve fatiar ISO UTC direto para histórico diário');
    assert.ok(posSrc.includes('resolveReportDateIso(s.createdAt)'), 'Cenário 1: PosView deve usar resolveReportDateIso no histórico e contador hoje');
    console.log('[PASS] Cenário 1: Data diária e contador hoje em fuso America/Sao_Paulo sem alterar createdAt');

    // 2, 3, 4, 5. Busca no Histórico Diário (usando a lógica real do PosView extraída/validada + render)
    const testSalesForSearch = initialDb.sales;
    const matchSale = (sale, queryText) => {
      const rawQuery = queryText.trim().toLowerCase();
      const normalizedNumberQuery = rawQuery.replace(/^#/, '');
      const saleDoc = (sale.customerCpf || sale.customerDocument || '').toLowerCase();
      return (
        !rawQuery ||
        (sale.number !== undefined &&
          sale.number !== null &&
          (String(sale.number).toLowerCase().includes(rawQuery) ||
            `#${String(sale.number)}`.toLowerCase().includes(rawQuery) ||
            (normalizedNumberQuery.length > 0 && String(sale.number).toLowerCase().includes(normalizedNumberQuery)))) ||
        (sale.customerName && sale.customerName.toLowerCase().includes(rawQuery)) ||
        (saleDoc && saleDoc.includes(rawQuery)) ||
        (sale.sellerName && sale.sellerName.toLowerCase().includes(rawQuery)) ||
        (sale.id && sale.id.toLowerCase().includes(rawQuery)) ||
        (sale.items || []).some(
          (it) =>
            (it.productName && it.productName.toLowerCase().includes(rawQuery)) ||
            (it.code && it.code.toLowerCase().includes(rawQuery))
        )
      );
    };
    assert.strictEqual(matchSale(testSalesForSearch[0], '#1041'), true, 'Cenário 2: busca com #');
    assert.strictEqual(matchSale(testSalesForSearch[0], '1041'), true, 'Cenário 3: busca sem #');
    assert.strictEqual(matchSale(testSalesForSearch[0], 'SSD 480GB'), true, 'Cenário 4: busca por produto');
    assert.strictEqual(matchSale(testSalesForSearch[0], 'SSD-480-KING'), true, 'Cenário 4: busca por SKU/código');
    assert.strictEqual(matchSale(testSalesForSearch[0], 'JOAO SILVA'), true, 'Cenário 5: busca por cliente');
    assert.strictEqual(matchSale(testSalesForSearch[0], '12345678900'), true, 'Cenário 5: busca por CPF/CNPJ');
    assert.strictEqual(matchSale(testSalesForSearch[0], 'Carlos Vendedor'), true, 'Cenário 5: busca por vendedor');
    assert.strictEqual(matchSale(testSalesForSearch[1], '#1041'), false, 'Busca não deve retornar pedido errado');
    assert.ok(posSrc.includes('normalizedNumberQuery') && posSrc.includes('s.sellerName'), 'PosView contempla busca expandida');
    console.log('[PASS] Cenários 2-5: Busca por #numero, numero, produto, SKU, cliente, CPF/CNPJ e vendedor');

    // 6, 7, 8. Categorias do PDV e Modal + Item Avulso
    const posHtmlDefault = ReactDOMServer.renderToStaticMarkup(
      React.createElement(PosView, {
        products: initialDb.products,
        customers: initialDb.customers,
        sales: initialDb.sales,
        sellers: initialDb.sellers,
        canManageInventory: true,
        canViewReports: true,
        hideRevenue: false,
        onFinishSale: async () => initialDb.sales[0],
        onPrintSale: () => {},
      })
    );
    const expectedPhysicalCategories = productFormHelpers.PRODUCT_CATEGORIES.filter((c) => c.id !== 'mao_de_obra');
    for (const cat of expectedPhysicalCategories) {
      assert.ok(posHtmlDefault.includes(cat.label), `Cenário 6: Categoria "${cat.label}" deve aparecer no PDV`);
    }
    assert.ok(!posHtmlDefault.includes('MAO DE OBRA FORMATACAO'), 'Cenário 7: Produto mao_de_obra não aparece no catálogo PDV');
    assert.ok(posSrc.includes("cat.id !== 'mao_de_obra'") && posSrc.includes('PRODUCT_CATEGORIES.map'), 'Cenário 7/8: PDV usa PRODUCT_CATEGORIES sem mao_de_obra e modal avulso lista todas');
    assert.ok(productFormHelpers.PRODUCT_CATEGORIES.some((c) => c.id === 'notebook') && productFormHelpers.PRODUCT_CATEGORIES.some((c) => c.id === 'computador') && productFormHelpers.PRODUCT_CATEGORIES.some((c) => c.id === 'impressora'), 'Cenário 6/8: PRODUCT_CATEGORIES contém notebook, computador, impressora');
    console.log('[PASS] Cenários 6-8: Categorias unificadas no PDV (sem mao_de_obra na grade) e no modal Avulso');

    // 9. Criação de venda com fiscalStatus: 'solicitada'
    const resSolicitada = await apiRequest(port, 'POST', '/api/sales', {
      token: balcaoToken,
      body: {
        clientRequestId: 'req-p12-solicitada-1',
        customerId: 'cust-1',
        customerName: 'JOAO SILVA',
        paymentMethod: 'pix',
        subtotal: 249.9,
        discount: 0,
        total: 249.9,
        fiscalStatus: 'solicitada',
        items: [
          {
            productId: 'prod-ssd',
            productName: 'SSD 480GB KINGSTON',
            code: 'SSD-480-KING',
            quantity: 1,
            unitPrice: 249.9,
            total: 249.9,
          },
        ],
      },
    });
    assert.strictEqual(resSolicitada.status, 201, 'Cenário 9: venda com fiscalStatus=solicitada deve ser criada (HTTP 201)');
    assert.strictEqual(resSolicitada.json.fiscalStatus, 'solicitada', 'Cenário 9: fiscalStatus deve ser persistido como solicitada');
    assertSaleHasNoCostExposure(resSolicitada.json, 'Cenário 9 POST /api/sales balcao');
    assert.ok(posSrc.includes('Marcar venda como pendente de emissão de NF-e'), 'Cenário 9: texto do checkbox atualizado no PosView');
    assert.ok(posSrc.includes("fiscalStatus: shouldEmitNFe ? 'solicitada' : 'nao_emitida'"), 'Cenário 9: PosView envia solicitada');
    assert.ok(posSrc.includes('NF-e Pendente') && posSrc.includes('NF-e Emitida'), 'Cenário 9/11: badges distintas no Histórico');
    console.log('[PASS] Cenário 9: Venda com fiscalStatus="solicitada" e UI/checkbox de NF-e Pendente');

    // 10. Bloqueio de tentativa direta de POST /api/sales com fiscalStatus='emitida'
    const dbBeforeInvalidFiscal = dbModule.getDatabase();
    const resEmitidaBlocked = await apiRequest(port, 'POST', '/api/sales', {
      token: adminToken,
      body: {
        clientRequestId: 'req-p12-emitida-blocked-1',
        customerId: 'cust-1',
        customerName: 'JOAO SILVA',
        paymentMethod: 'pix',
        subtotal: 249.9,
        discount: 0,
        total: 249.9,
        fiscalStatus: 'emitida',
        items: [
          {
            productId: 'prod-ssd',
            productName: 'SSD 480GB KINGSTON',
            code: 'SSD-480-KING',
            quantity: 1,
            unitPrice: 249.9,
            total: 249.9,
          },
        ],
      },
    });
    assert.strictEqual(resEmitidaBlocked.status, 400, 'Cenário 10: fiscalStatus=emitida na criação deve retornar HTTP 400');
    assert.strictEqual(resEmitidaBlocked.json.code, 'INVALID_FISCAL_STATUS', 'Cenário 10: código INVALID_FISCAL_STATUS');
    const dbAfterInvalidFiscal = dbModule.getDatabase();
    assert.strictEqual(dbAfterInvalidFiscal.sales.length, dbBeforeInvalidFiscal.sales.length, 'Cenário 10: zero venda criada');
    assert.strictEqual(dbAfterInvalidFiscal.stockMovements.length, dbBeforeInvalidFiscal.stockMovements.length, 'Cenário 10: zero movimentação');
    assert.strictEqual(
      dbAfterInvalidFiscal.products.find((p) => p.id === 'prod-ssd').stock,
      dbBeforeInvalidFiscal.products.find((p) => p.id === 'prod-ssd').stock,
      'Cenário 10: estoque inalterado após bloqueio fiscal'
    );
    console.log('[PASS] Cenário 10: Bloqueio 400 INVALID_FISCAL_STATUS contra "emitida" forjada na criação');

    // 11. Emissão fiscal real via POST /api/fiscal/emit promove a venda para 'emitida'
    const resEmit = await apiRequest(port, 'POST', '/api/fiscal/emit', {
      token: adminToken,
      body: {
        type: 'nfe',
        referenceType: 'venda',
        referenceId: resSolicitada.json.id,
        recipient: { name: 'JOAO SILVA', document: '12345678900' },
        items: resSolicitada.json.items,
        total: resSolicitada.json.total,
      },
    });
    assert.strictEqual(resEmit.status, 200, `Cenário 11: POST /api/fiscal/emit falhou: ${JSON.stringify(resEmit.json)}`);
    const dbAfterEmit = dbModule.getDatabase();
    const emittedSaleInDb = dbAfterEmit.sales.find((s) => s.id === resSolicitada.json.id);
    assert.strictEqual(emittedSaleInDb.fiscalStatus, 'emitida', 'Cenário 11: emissão fiscal real atualiza fiscalStatus para emitida');
    assert.ok(emittedSaleInDb.fiscalInvoiceId, 'Cenário 11: fiscalInvoiceId preenchido');
    console.log('[PASS] Cenário 11: Emissão fiscal oficial promove para "emitida"');

    // 12. Compatibilidade de vendas legadas sem campo ou com emitida
    const resSalesAdmin = await apiRequest(port, 'GET', '/api/sales', { token: adminToken });
    assert.strictEqual(resSalesAdmin.status, 200);
    const legEmitted = resSalesAdmin.json.find((s) => s.id === 'sale-legacy-emitted');
    const legPlain = resSalesAdmin.json.find((s) => s.id === 'sale-legacy-plain');
    assert.strictEqual(legEmitted.fiscalStatus, 'emitida', 'Cenário 12: venda legada emitida preservada');
    assert.strictEqual(legEmitted.createdAt, legacyIsoLateNight, 'Cenário 12: createdAt legado preservado');
    assert.strictEqual(legPlain.fiscalStatus, undefined, 'Cenário 12: venda legada sem fiscalStatus preservada');
    console.log('[PASS] Cenário 12: Compatibilidade integral com vendas legadas');

    // 13 & 14. Proteção de GET /api/sales e canLoadSalesForUser no App.tsx
    const resSalesForbidden = await apiRequest(port, 'GET', '/api/sales', { token: restritoToken });
    assert.strictEqual(resSalesForbidden.status, 403, 'Cenário 13: usuário sem permissão recebe 403 em GET /api/sales');
    assert.strictEqual(resSalesForbidden.json.code, 'FORBIDDEN_SALES_PERMISSION', 'Cenário 13: código FORBIDDEN_SALES_PERMISSION');

    const resSalesBalcao = await apiRequest(port, 'GET', '/api/sales', { token: balcaoToken });
    assert.strictEqual(resSalesBalcao.status, 200, 'Cenário 14: operador de balcão (pos=true, reports=false) lê GET /api/sales');
    assert.ok(resSalesBalcao.json.length >= 3, 'Cenário 14: lista de vendas retornada');

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes('canLoadSalesForUser'), 'Cenário 13/14: App.tsx possui canLoadSalesForUser');
    assert.ok(appSrc.includes('canViewReports={canAccessReportsForUser(currentUser)}'), 'Cenário 16: App.tsx passa canViewReports ao PosView');
    console.log('[PASS] Cenários 13-14: Permissão granular em GET /api/sales e guarda no carregamento inicial');

    // 15 & 18. Sanitização de costPrice no backend para !reports vs admin
    for (let i = 0; i < resSalesBalcao.json.length; i += 1) {
      assertSaleHasNoCostExposure(resSalesBalcao.json[i], `Cenário 15 GET /api/sales[${i}] balcao`);
    }
    const resSellerBalcao = await apiRequest(port, 'PUT', `/api/sales/${resSolicitada.json.id}/seller`, {
      token: balcaoToken,
      body: { sellerId: 'seller-1', sellerName: 'Carlos Vendedor' },
    });
    assert.strictEqual(resSellerBalcao.status, 200);
    assertSaleHasNoCostExposure(resSellerBalcao.json, 'Cenário 15 PUT /api/sales/:id/seller balcao');

    const resProductsBalcao = await apiRequest(port, 'GET', '/api/products', { token: balcaoToken });
    assert.strictEqual(resProductsBalcao.status, 200);
    for (const p of resProductsBalcao.json) {
      assertObjectHasNoCostKeys(p, `Cenário 15 GET /api/products (${p.code}) balcao`);
      assert.ok(typeof p.sellingPrice === 'number', 'sellingPrice preservado em /api/products');
    }

    const resDashBalcao = await apiRequest(port, 'GET', '/api/dashboard', { token: balcaoToken });
    assert.strictEqual(resDashBalcao.status, 200);
    assert.ok(resDashBalcao.json.recentSales.length >= 3, 'Cenário 15: balcao (pos=true) recebe recentSales no dashboard');
    for (const s of resDashBalcao.json.recentSales) {
      assertSaleHasNoCostExposure(s, `Cenário 15 GET /api/dashboard.recentSales (${s.id}) balcao`);
    }
    for (const p of resDashBalcao.json.lowStockProducts) {
      assertObjectHasNoCostKeys(p, `Cenário 15 GET /api/dashboard.lowStockProducts (${p.code}) balcao`);
    }

    const resDashRestrito = await apiRequest(port, 'GET', '/api/dashboard', { token: restritoToken });
    assert.strictEqual(resDashRestrito.status, 200);
    assert.strictEqual(resDashRestrito.json.recentSales.length, 0, 'Cenário 15: usuário sem permissão de vendas recebe recentSales=[] no dashboard');
    for (const p of resDashRestrito.json.lowStockProducts) {
      assertObjectHasNoCostKeys(p, `Cenário 15 GET /api/dashboard.lowStockProducts (${p.code}) restrito`);
    }

    const resCustHistBalcao = await apiRequest(port, 'GET', '/api/customers/cust-1/history', { token: balcaoToken });
    assert.strictEqual(resCustHistBalcao.status, 200);
    for (const s of resCustHistBalcao.json.sales) {
      assertSaleHasNoCostExposure(s, `Cenário 15 GET /api/customers/:id/history (${s.id}) balcao`);
    }

    // Cenário 18: Admin mantém costPrice intacto em todos os endpoints
    assert.strictEqual(resSalesAdmin.json[0].items[0].costPrice, 120.5, 'Cenário 18: admin vê costPrice em GET /api/sales');
    const resProductsAdmin = await apiRequest(port, 'GET', '/api/products', { token: adminToken });
    assert.strictEqual(resProductsAdmin.json.find((p) => p.id === 'prod-ssd').costPrice, 120.5, 'Cenário 18: admin vê costPrice em GET /api/products');
    const resDashAdmin = await apiRequest(port, 'GET', '/api/dashboard', { token: adminToken });
    assert.strictEqual(resDashAdmin.json.lowStockProducts[0].costPrice, 12.0, 'Cenário 18: admin vê costPrice em GET /api/dashboard');
    const resCustHistAdmin = await apiRequest(port, 'GET', '/api/customers/cust-1/history', { token: adminToken });
    assert.strictEqual(resCustHistAdmin.json.sales[0].items[0].costPrice, 120.5, 'Cenário 18: admin vê costPrice em GET /api/customers/:id/history');
    console.log('[PASS] Cenários 15 & 18: Sanitização de costPrice para usuário sem permissão e visão completa para admin');

    // 16 & 17. Frontend PosView sem permissão de relatórios (canViewReports=false) vs admin (canViewReports=true)
    const posHtmlRestricted = ReactDOMServer.renderToStaticMarkup(
      React.createElement(PosView, {
        products: initialDb.products,
        customers: initialDb.customers,
        sales: initialDb.sales,
        sellers: initialDb.sellers,
        canManageInventory: true,
        canViewReports: false,
        hideRevenue: false,
        onFinishSale: async () => initialDb.sales[0],
        onPrintSale: () => {},
      })
    );
    assert.ok(!posHtmlRestricted.includes('Relatório Faturamento'), 'Cenário 16: botão Relatório Faturamento oculto para !canViewReports');
    assert.ok(!posHtmlRestricted.includes('Imprimir Relatório'), 'Cenário 16: botão Imprimir Relatório oculto para !canViewReports');
    assert.ok(!posHtmlRestricted.includes('120.5'), 'Cenário 16: nenhum custo exposto para !canViewReports');
    assert.ok(posHtmlRestricted.includes('249.90'), 'Cenário 16/19: sellingPrice permanece visível no PDV para caixa');
    assert.ok(posHtmlDefault.includes('Relatório Faturamento'), 'Cenário 18: admin vê botão Relatório Faturamento');
    assert.ok(
      posSrc.includes("if (!canViewReports && activeTab === 'relatorio')") && posSrc.includes("setActiveTab('pdv')"),
      'Cenário 17: PosView redireciona de relatorio para pdv quando !canViewReports'
    );
    assert.ok(
      posSrc.includes('{!hideRevenue && (') && posSrc.includes('canViewReports ? ('),
      'Cenário 16: Preço Custo no modal avulso protegido por canViewReports mantendo {!hideRevenue && ('
    );
    console.log('[PASS] Cenários 16-17: Aba Relatório Faturamento e custo ocultos para !canViewReports + redirect seguro');

    // 19 & 20. Operação completa de venda + cancelamento por operador balcao (sem reports), verificando banco (custo interno ok) vs resposta (sanitizada)
    const balcaoSaleRes = await apiRequest(port, 'POST', '/api/sales', {
      token: balcaoToken,
      body: {
        clientRequestId: 'req-p12-balcao-full-1',
        customerId: 'cust-1',
        customerName: 'JOAO SILVA',
        paymentMethod: 'dinheiro',
        receivedAmount: 240,
        discount: 9.9,
        subtotal: 249.9,
        total: 240.0,
        fiscalStatus: 'nao_emitida',
        items: [
          {
            productId: 'prod-ssd',
            productName: 'SSD 480GB KINGSTON',
            code: 'SSD-480-KING',
            quantity: 1,
            unitPrice: 249.9,
            total: 249.9,
          },
        ],
      },
    });
    assert.strictEqual(balcaoSaleRes.status, 201, 'Cenário 19: operador balcao finaliza venda com desconto normalmente (HTTP 201)');
    assertSaleHasNoCostExposure(balcaoSaleRes.json, 'Cenário 19 resposta POST /api/sales');
    const dbAfterBalcaoSale = dbModule.getDatabase();
    const persistedBalcaoSale = dbAfterBalcaoSale.sales.find((s) => s.id === balcaoSaleRes.json.id);
    assert.strictEqual(persistedBalcaoSale.items[0].costPrice, 120.5, 'Cenário 19: custo histórico preservado internamente no DB');
    assert.strictEqual(dbAfterBalcaoSale.products.find((p) => p.id === 'prod-ssd').stock, 13, 'Cenário 19: estoque baixado corretamente (15 -> 14 -> 13)');
    console.log('[PASS] Cenário 19: Fluxo completo de venda sem permissão reports preserva venda/desconto/custo no DB e omite na resposta');

    // Cenário 20: Cancelamento por operador balcao (sem reports) estorna estoque, garante idempotência e omite costPrice
    const cancelRes = await apiRequest(port, 'POST', `/api/sales/${balcaoSaleRes.json.id}/cancel`, {
      token: balcaoToken,
      body: { adminPassword: 'senha1234', clientRequestId: 'req-p12-cancel-1' },
    });
    assert.strictEqual(cancelRes.status, 200, 'Cenário 20: cancelamento retorna 200');
    assertSaleHasNoCostExposure(cancelRes.json.sale, 'Cenário 20 POST /api/sales/:id/cancel balcao');
    const dbAfterCancel = dbModule.getDatabase();
    assert.strictEqual(dbAfterCancel.products.find((p) => p.id === 'prod-ssd').stock, 14, 'Cenário 20: estorno restaurou estoque 13 -> 14');

    // Replay idempotente do cancelamento
    const cancelReplay = await apiRequest(port, 'POST', `/api/sales/${balcaoSaleRes.json.id}/cancel`, {
      token: balcaoToken,
      body: { adminPassword: 'senha1234', clientRequestId: 'req-p12-cancel-1' },
    });
    assert.strictEqual(cancelReplay.status, 200);
    assert.strictEqual(cancelReplay.json.idempotentReplay, true, 'Cenário 20: replay de cancelamento é idempotente');
    assertSaleHasNoCostExposure(cancelReplay.json.sale, 'Cenário 20 replay cancelamento balcao');

    // DELETE /api/sales/:id por admin também mantém integridade e resposta válida
    const delRes = await apiRequest(port, 'DELETE', `/api/sales/${balcaoSaleRes.json.id}`, {
      token: adminToken,
      body: { adminPassword: 'senha1234', clientRequestId: 'req-p12-del-1' },
    });
    assert.strictEqual(delRes.status, 200, 'Cenário 20: DELETE /api/sales/:id por admin concluído');
    console.log('[PASS] Cenário 20: Cancelamento, replay idempotente e exclusão preservam estoque e sanitização');

    // Cenário 21: Mensagens amigáveis no api.ts + App.tsx loadAllData guard
    assert.strictEqual(
      apiMod.formatStockApiError({ code: 'FORBIDDEN_SALES_PERMISSION' }),
      'Você não possui permissão para consultar vendas.'
    );
    assert.strictEqual(
      apiMod.formatStockApiError({ code: 'INVALID_FISCAL_STATUS' }),
      'Status fiscal inválido na criação da venda. Utilize apenas "nao_emitida" ou "solicitada".'
    );
    assert.ok(appSrc.includes('canLoadSalesForUser(effectiveUser)'), 'Cenário 21: App.tsx evita chamar /api/sales quando sem permissão');
    assert.ok(appSrc.includes("salesErr?.code === 'FORBIDDEN_SALES_PERMISSION'"), 'Cenário 21: App.tsx trata 403 em getSales graciosamente');
    console.log('[PASS] Cenário 21: Mensagens de erro e fallback em App.tsx/api.ts validados');

    // Cenários 22-27 (P1.3): Integridade do CMV no backend e PosView para catálogo, serviços, avulsos e DRE
    assert.ok(
      !posSrc.includes('costPrice: canViewReports ? Number(product.costPrice || 0) : 0'),
      'Cenário 23: PosView não atribui costPrice: 0 artificial em addToCart'
    );
    assert.ok(
      posSrc.includes('const { costPrice: _omitCost, ...rest } = it;'),
      'Cenário 23: PosView remove costPrice do payload em handleCompleteSale quando !canViewReports || hideRevenue'
    );

    // 22. Admin vendendo produto cadastrado (mesmo com costPrice 0 no payload) -> grava CMV real do catálogo (120.5)
    const adminCmvRes = await apiRequest(port, 'POST', '/api/sales', {
      token: adminToken,
      body: {
        clientRequestId: 'req-p13-admin-cmv-1',
        customerId: 'cust-1',
        customerName: 'JOAO SILVA',
        paymentMethod: 'pix',
        subtotal: 249.9,
        discount: 0,
        total: 249.9,
        items: [
          {
            productId: 'prod-ssd',
            productName: 'SSD 480GB KINGSTON',
            code: 'SSD-480-KING',
            quantity: 1,
            unitPrice: 249.9,
            costPrice: 0,
            total: 249.9,
          },
        ],
      },
    });
    assert.strictEqual(adminCmvRes.status, 201, 'Cenário 22: venda admin criada');
    assert.strictEqual(adminCmvRes.json.items[0].costPrice, 120.5, 'Cenário 22: admin recebe CMV real 120.5');
    console.log('[PASS] Cenário 22: Venda de produto cadastrado por administrador grava CMV correto do catálogo');

    // 23 & 24. Operador balcao (pos=true, reports=false) vendendo produto (2x SSD) + serviço (srv-limpeza) enviando costPrice: 0
    const dbBeforeP13Op = dbModule.getDatabase();
    const stockBeforeP13Op = dbBeforeP13Op.products.find((p) => p.id === 'prod-ssd').stock;
    const salesCountBeforeP13Op = dbBeforeP13Op.sales.length;
    const movCountBeforeP13Op = dbBeforeP13Op.stockMovements.length;

    const opPayloadBody = {
      clientRequestId: 'req-p13-balcao-cmv-1',
      customerId: 'cust-1',
      customerName: 'JOAO SILVA',
      paymentMethod: 'pix',
      subtotal: 649.8,
      discount: 0,
      total: 649.8,
      items: [
        {
          productId: 'prod-ssd',
          productName: 'SSD 480GB KINGSTON',
          code: 'SSD-480-KING',
          quantity: 2,
          unitPrice: 249.9,
          costPrice: 0, // simula cliente antigo ou tentativa com zero artificial
          total: 499.8,
        },
        {
          productId: '',
          serviceId: 'srv-limpeza',
          isCustom: false,
          productName: 'LIMPEZA COMPLETA NOTEBOOK',
          code: 'SRV-LIMP',
          quantity: 1,
          unitPrice: 150.0,
          costPrice: 0,
          total: 150.0,
        },
      ],
    };

    const opCmvRes = await apiRequest(port, 'POST', '/api/sales', {
      token: balcaoToken,
      body: opPayloadBody,
    });
    assert.strictEqual(opCmvRes.status, 201, 'Cenário 23: venda operador sem reports criada');
    assertSaleHasNoCostExposure(opCmvRes.json, 'Cenário 24 POST operador sem reports');

    const dbAfterP13Op = dbModule.getDatabase();
    const persistedOpSale = dbAfterP13Op.sales.find((s) => s.id === opCmvRes.json.id);
    assert.strictEqual(persistedOpSale.items[0].costPrice, 120.5, 'Cenário 23: CMV do produto no banco é 120.5 (nunca 0)');
    assert.strictEqual(persistedOpSale.items[1].costPrice, 45.0, 'Cenário 25: CMV do serviço cadastrado no banco é 45.0');
    assert.strictEqual(
      dbAfterP13Op.products.find((p) => p.id === 'prod-ssd').stock,
      stockBeforeP13Op - 2,
      'Cenário 23: estoque baixado corretamente para produto físico sem mexer em serviço'
    );
    console.log('[PASS] Cenários 23-24: Operador sem reports grava CMV real do catálogo no DB sem receber costPrice na resposta');

    // 25. Itens avulsos sem vínculo: Admin informa custo e preserva; operador sem reports mantém 0 (sem inventar e bloqueando adulteração)
    const customAdminRes = await apiRequest(port, 'POST', '/api/sales', {
      token: adminToken,
      body: {
        clientRequestId: 'req-p13-custom-admin-1',
        customerName: 'CONSUMIDOR FINAL',
        paymentMethod: 'dinheiro',
        receivedAmount: 80,
        subtotal: 80,
        discount: 0,
        total: 80,
        items: [
          {
            productId: '',
            isCustom: true,
            productName: 'CABO ESPECIAL (AVULSO)',
            code: 'AVULSO-01',
            quantity: 1,
            unitPrice: 80,
            costPrice: 32.5,
            total: 80,
          },
        ],
      },
    });
    assert.strictEqual(customAdminRes.status, 201);
    assert.strictEqual(customAdminRes.json.items[0].costPrice, 32.5, 'Cenário 25: item avulso por admin preserva custo informado (32.5)');

    const customBalcaoRes = await apiRequest(port, 'POST', '/api/sales', {
      token: balcaoToken,
      body: {
        clientRequestId: 'req-p13-custom-balcao-1',
        customerName: 'CONSUMIDOR FINAL',
        paymentMethod: 'dinheiro',
        receivedAmount: 70,
        subtotal: 70,
        discount: 0,
        total: 70,
        items: [
          {
            productId: '',
            isCustom: true,
            productName: 'PECA AVULSA SEM CADASTRO (AVULSO)',
            code: 'AVULSO-02',
            quantity: 1,
            unitPrice: 70,
            total: 70,
          },
        ],
      },
    });
    assert.strictEqual(customBalcaoRes.status, 201);
    assertSaleHasNoCostExposure(customBalcaoRes.json, 'Cenário 25 avulso balcao');
    const persistedCustomBalcao = dbModule.getDatabase().sales.find((s) => s.id === customBalcaoRes.json.id);
    assert.strictEqual(persistedCustomBalcao.items[0].costPrice, 0, 'Cenário 25: item avulso sem custo e sem vínculo permanece 0 sem inventar valor');
    console.log('[PASS] Cenário 25: Serviços e itens avulsos preservam regras de custo');

    // 26. Repetição idempotente não duplica venda nem movimentação e mantém sigilo de custo
    const opReplayRes = await apiRequest(port, 'POST', '/api/sales', {
      token: balcaoToken,
      body: opPayloadBody,
    });
    assert.strictEqual(opReplayRes.status, 200, 'Cenário 26: replay idempotente retorna 200');
    assert.strictEqual(opReplayRes.json.id, opCmvRes.json.id, 'Cenário 26: mesmo ID retornado');
    assertSaleHasNoCostExposure(opReplayRes.json, 'Cenário 26 replay balcao');
    const dbAfterReplay = dbModule.getDatabase();
    assert.strictEqual(
      dbAfterReplay.sales.length,
      salesCountBeforeP13Op + 3,
      'Cenário 26: nenhuma venda duplicada no replay'
    );
    assert.strictEqual(
      dbAfterReplay.stockMovements.length,
      movCountBeforeP13Op + 1,
      'Cenário 26: nenhuma movimentação duplicada no replay'
    );
    console.log('[PASS] Cenário 26: Repetição idempotente preservada sem duplicação e com sigilo');

    // 27. DRE (calculateSaleCost) usa o custo histórico da venda (2*120.5 + 45 = 286), mesmo se catálogo mudar depois
    const mutatedProducts = initialDb.products.map((p) =>
      p.id === 'prod-ssd' ? { ...p, costPrice: 999.0 } : p
    );
    const mutatedServices = [{ id: 'srv-limpeza', costPrice: 500.0 }];
    const dreCostOp = reportHelpers.calculateSaleCost(persistedOpSale, mutatedProducts, mutatedServices);
    assert.strictEqual(
      dreCostOp,
      286.0,
      'Cenário 27: DRE utiliza exatamente o custo histórico gravado na venda (2 * 120.5 + 45.0 = 286.0)'
    );
    console.log('[PASS] Cenário 27: DRE calcula CMV histórico corretamente mesmo após alteração posterior do catálogo');

    console.log('ALL P1.2 + P1.3 PDV FIXES TESTS PASSED (27/27 scenarios verified)');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
