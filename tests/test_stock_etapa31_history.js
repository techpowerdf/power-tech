const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const { rolldown } = require('rolldown');
const React = require('react');
const ReactDOMServer = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const rootRequire = createRequire(path.join(ROOT, 'package.json'));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-estoque-etapa31-'));

for (const key of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
]) {
  delete process.env[key];
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_estoque_etapa31_test_secret_12345';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

async function bundleEntry(entryRelPath, options = {}) {
  const outDir = path.join(tempDir, 'bundle_' + path.basename(entryRelPath, path.extname(entryRelPath)));
  const bundle = await rolldown({
    input: path.join(ROOT, entryRelPath),
    external: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', 'lucide-react'],
  });
  await bundle.write({
    dir: outDir,
    format: 'cjs',
  });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const code = fs.readFileSync(filePath, 'utf8');
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: (id) => {
      if (id === 'react') return React;
      if (id.startsWith('./') || id.startsWith('../')) {
        return rootRequire(path.resolve(outDir, id));
      }
      return rootRequire(id);
    },
    fetch: options.fetchMock || global.fetch,
    localStorage: options.localStorageMock || {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    sessionStorage: options.sessionStorageMock || {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    window: { location: { origin: 'http://127.0.0.1' } },
    URLSearchParams,
    __filename: filePath,
    __dirname: outDir,
    console,
    process,
    Buffer,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });
  return mod.exports;
}

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function httpRequest(port, method, reqPath, token, body) {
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
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let parsed = data;
          try {
            parsed = JSON.parse(data);
          } catch {}
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const REFERENCE_NOW = new Date(2026, 11, 12, 15, 0, 0, 0); // 12/12/2026 15:00 local

const PRODUCT_SSD = {
  id: 'prod-ssd-1',
  code: 'SSD500',
  name: 'SSD KINGSTON NV2 500GB',
  category: 'pecas',
  brand: 'KINGSTON',
  costPrice: 150,
  sellingPrice: 320,
  stock: 11,
  minStock: 3,
  unit: 'UN',
  isActive: true,
};

const PRODUCT_RAM = {
  id: 'prod-ram-1',
  code: 'RAM16D4',
  name: 'MEMORIA DDR4 16GB',
  category: 'pecas',
  brand: 'CRUCIAL',
  costPrice: 210,
  sellingPrice: 390,
  stock: 4,
  minStock: 2,
  unit: 'UN',
  isActive: true,
};

const ALL_REAL_MOVEMENTS = [
  {
    id: 'mov-1',
    productId: 'prod-ssd-1',
    productCode: 'SSD500',
    productName: 'SSD KINGSTON NV2 500GB',
    type: 'entrada_manual',
    direction: 'in',
    quantity: 10,
    previousStock: 0,
    newStock: 10,
    unitCost: 150,
    reason: 'Compra fornecedor NF 8841',
    referenceType: 'manual',
    referenceId: 'NF-8841',
    referenceLabel: 'NF-8841',
    userId: 'u-admin',
    userName: 'Carlos Eduardo',
    createdAt: new Date(2026, 11, 12, 10, 0, 0).toISOString(), // Hoje
  },
  {
    id: 'mov-2',
    productId: 'prod-ssd-1',
    productCode: 'SSD500',
    productName: 'SSD KINGSTON NV2 500GB',
    type: 'saida_os',
    direction: 'out',
    quantity: 2,
    previousStock: 10,
    newStock: 8,
    unitCost: 150,
    reason: 'Troca de unidade de armazenamento em notebook',
    referenceType: 'work_order',
    referenceId: 'wo-1005',
    referenceLabel: 'OS #1005',
    userId: 'u-tec',
    userName: 'Marcos Técnico',
    createdAt: new Date(2026, 11, 10, 14, 30, 0).toISOString(), // 2 dias atrás (7d)
  },
  {
    id: 'mov-3',
    productId: 'prod-ssd-1',
    productCode: 'SSD500',
    productName: 'SSD KINGSTON NV2 500GB',
    type: 'estorno_os',
    direction: 'in',
    quantity: 1,
    previousStock: 8,
    newStock: 9,
    unitCost: 150,
    reason: 'Cancelamento parcial da ordem',
    referenceType: 'work_order',
    referenceId: 'wo-1005',
    referenceLabel: 'OS #1005',
    userId: 'u-admin',
    userName: 'Carlos Eduardo',
    createdAt: new Date(2026, 11, 11, 9, 15, 0).toISOString(), // 1 dia atrás (7d)
  },
  {
    id: 'mov-4',
    productId: 'prod-ram-1',
    productCode: 'RAM16D4',
    productName: 'MEMORIA DDR4 16GB',
    type: 'saida_venda',
    direction: 'out',
    quantity: 3,
    previousStock: 7,
    newStock: 4,
    unitCost: 210,
    reason: 'Venda direta no balcão',
    referenceType: 'sale',
    referenceId: 'sale-901',
    referenceLabel: 'Venda #901',
    userId: 'u-caixa',
    userName: 'Juliana PDV',
    createdAt: new Date(2026, 10, 28, 16, 0, 0).toISOString(), // 14 dias atrás (30d)
  },
  {
    id: 'mov-5',
    productId: 'prod-ram-1',
    productCode: 'RAM16D4',
    productName: 'MEMORIA DDR4 16GB',
    type: 'estorno_venda',
    direction: 'in',
    quantity: 1,
    previousStock: 4,
    newStock: 5,
    unitCost: 210,
    reason: 'Devolução do cliente no PDV',
    referenceType: 'sale',
    referenceId: 'sale-901',
    referenceLabel: 'Venda #901',
    userId: 'u-caixa',
    userName: 'Juliana PDV',
    createdAt: new Date(2026, 10, 29, 11, 0, 0).toISOString(), // 13 dias atrás (30d)
  },
  {
    id: 'mov-6',
    productId: 'prod-ssd-1',
    productCode: 'SSD500',
    productName: 'SSD KINGSTON NV2 500GB',
    type: 'ajuste_positivo',
    direction: 'in',
    quantity: 2.5,
    previousStock: 9,
    newStock: 11.5,
    reason: 'Inventário rotativo com sobra física',
    referenceType: 'manual',
    referenceId: 'INV-01',
    referenceLabel: 'Contagem Cega',
    userId: 'u-admin',
    userName: 'Carlos Eduardo',
    createdAt: new Date(2026, 9, 15, 8, 0, 0).toISOString(), // ~58 dias atrás (fora 30d)
  },
  {
    id: 'mov-7',
    productId: 'prod-ssd-1',
    productCode: 'SSD500',
    productName: 'SSD KINGSTON NV2 500GB',
    type: 'ajuste_negativo',
    direction: 'out',
    quantity: 0.5,
    previousStock: 11.5,
    newStock: 11,
    reason: 'Diferença de conferência',
    referenceType: 'manual',
    referenceId: 'INV-02',
    referenceLabel: 'Ajuste #02',
    userId: 'u-tec',
    userName: 'Marcos Técnico',
    createdAt: new Date(2026, 9, 16, 8, 0, 0).toISOString(),
  },
  {
    id: 'mov-8',
    productId: 'prod-ram-1',
    productCode: 'RAM16D4',
    productName: 'MEMORIA DDR4 16GB',
    type: 'perda_avaria',
    direction: 'out',
    quantity: 1,
    previousStock: 5,
    newStock: 4,
    reason: 'Pino danificado em bancada',
    referenceType: 'quote_conversion',
    referenceId: 'qt-44',
    referenceLabel: 'Orçamento #44',
    userId: 'u-tec',
    userName: 'Marcos Técnico',
    createdAt: new Date(2026, 11, 5, 17, 0, 0).toISOString(), // 7 dias atrás -> fora da janela de 7 dias inclusive [6..12]
  },
  {
    id: 'mov-9',
    productId: 'prod-ram-1',
    productCode: 'RAM16D4',
    productName: 'MEMORIA DDR4 16GB',
    type: 'ajuste_edicao_cadastro',
    direction: 'in',
    quantity: 1,
    previousStock: 3,
    newStock: 4,
    reason: 'Sincronização de cadastro',
    referenceType: 'product_edit',
    referenceId: 'prod-ram-1',
    referenceLabel: 'Cadastro RAM16D4',
    userId: 'u-admin',
    userName: 'Carlos Eduardo',
    createdAt: new Date(2026, 11, 12, 8, 0, 0).toISOString(),
  },
];

async function runTests() {
  const helpers = await bundleEntry('src/components/inventory/stockHistoryHelpers.ts');
  const { StockHistoryModal } = await bundleEntry('src/components/inventory/StockHistoryModal.tsx');

  const capturedApiUrls = [];
  const apiMod = await bundleEntry('src/services/api.ts', {
    fetchMock: async (url) => {
      capturedApiUrls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => [],
      };
    },
  });

  // 1. Rótulos reais amigáveis (nunca exibir slugs técnicos crus)
  assert.strictEqual(helpers.formatMovementTypeLabel('entrada_manual'), 'Entrada manual');
  assert.strictEqual(helpers.formatMovementTypeLabel('ajuste_positivo'), 'Ajuste positivo');
  assert.strictEqual(helpers.formatMovementTypeLabel('ajuste_negativo'), 'Ajuste negativo');
  assert.strictEqual(helpers.formatMovementTypeLabel('saida_os'), 'Saída por OS');
  assert.strictEqual(helpers.formatMovementTypeLabel('estorno_os'), 'Estorno de OS');
  assert.strictEqual(helpers.formatMovementTypeLabel('saida_venda'), 'Saída por venda');
  assert.strictEqual(helpers.formatMovementTypeLabel('estorno_venda'), 'Estorno de venda');
  assert.strictEqual(helpers.formatMovementTypeLabel('perda_avaria'), 'Perda / Avaria');
  assert.strictEqual(helpers.formatMovementTypeLabel('ajuste_edicao_cadastro'), 'Ajuste de cadastro');

  assert.strictEqual(helpers.formatMovementOriginLabel('manual'), 'Manual');
  assert.strictEqual(helpers.formatMovementOriginLabel('work_order'), 'Ordem de Serviço');
  assert.strictEqual(helpers.formatMovementOriginLabel('sale'), 'Venda / PDV');
  assert.strictEqual(helpers.formatMovementOriginLabel('quote_conversion'), 'Conversão de Orçamento');
  assert.strictEqual(helpers.formatMovementOriginLabel('product_edit'), 'Edição de Cadastro');

  // Render geral verificando que todos os tipos reais aparecem sem slugs crus no HTML
  const fullHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(StockHistoryModal, {
      isOpen: true,
      product: null,
      hideRevenue: false,
      canViewFinancial: true,
      canManageInventory: true,
      onClose: () => {},
      initialMovements: ALL_REAL_MOVEMENTS,
    })
  );
  assert(fullHtml.includes('Histórico Completo de Movimentações'));
  assert(fullHtml.includes('Entrada manual'));
  assert(fullHtml.includes('Saída por OS'));
  assert(fullHtml.includes('Estorno de OS'));
  assert(fullHtml.includes('Saída por venda'));
  assert(fullHtml.includes('Estorno de venda'));
  assert(fullHtml.includes('Ajuste positivo'));
  assert(fullHtml.includes('Ajuste negativo'));
  assert(fullHtml.includes('Perda / Avaria'));
  assert(fullHtml.includes('Ajuste de cadastro'));
  assert(fullHtml.includes('+2,5') && fullHtml.includes('-0,5'), 'Quantidades fracionárias devem usar vírgula brasileira');
  assert(
    fullHtml.includes('aria-controls="stock-history-filters-panel"') &&
      fullHtml.includes('aria-expanded="false"'),
    'Seção de filtros mobile deve iniciar recolhida com controles acessíveis'
  );
  assert(
    fullHtml.includes('hidden md:block') && fullHtml.includes('md:hidden'),
    'Layout deve conter alternância entre tabela desktop e cards mobile'
  );
  for (const rawSlug of ['entrada_manual', 'saida_os', 'estorno_os', 'saida_venda', 'estorno_venda', 'perda_avaria', 'ajuste_edicao_cadastro']) {
    assert(
      !fullHtml.includes(`>${rawSlug}<`),
      `Slug técnico ${rawSlug} não deve ser exibido na tabela/badges`
    );
  }
  console.log('✓ Cenário 1: Todos os tipos e origens reais renderizados em português sem slugs crus.');

  // 2. Combinação de múltiplos filtros + grupo Estornos + outras origens
  const estornos = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: '',
    typeFilter: 'estornos',
    originFilter: 'todos',
    periodFilter: 'todos',
    referenceNow: REFERENCE_NOW,
  });
  assert.deepStrictEqual(
    estornos.map((m) => m.id),
    ['mov-3', 'mov-5']
  );

  const combined = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: 'Marcos Técnico',
    typeFilter: 'saida_os',
    originFilter: 'work_order',
    periodFilter: '7dias',
    referenceNow: REFERENCE_NOW,
  });
  assert.deepStrictEqual(
    combined.map((m) => m.id),
    ['mov-2']
  );

  const otherOrigins = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: '',
    typeFilter: 'todos',
    originFilter: 'outras',
    periodFilter: 'todos',
    referenceNow: REFERENCE_NOW,
  });
  assert.deepStrictEqual(
    otherOrigins.map((m) => m.id),
    ['mov-9', 'mov-8']
  );
  console.log('✓ Cenário 2: Filtros combináveis (tipo, estornos, origem, período e pesquisa).');

  // 3. Pesquisa por produto, código/SKU, número da OS/venda, motivo e responsável
  assert.deepStrictEqual(
    helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
      searchTerm: 'RAM16D4',
      typeFilter: 'todos',
      originFilter: 'todos',
      periodFilter: 'todos',
      referenceNow: REFERENCE_NOW,
    }).map((m) => m.id),
    ['mov-9', 'mov-8', 'mov-5', 'mov-4']
  );
  assert.deepStrictEqual(
    helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
      searchTerm: 'OS #1005',
      typeFilter: 'todos',
      originFilter: 'todos',
      periodFilter: 'todos',
      referenceNow: REFERENCE_NOW,
    }).map((m) => m.id),
    ['mov-3', 'mov-2']
  );
  assert.deepStrictEqual(
    helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
      searchTerm: 'fornecedor',
      typeFilter: 'todos',
      originFilter: 'todos',
      periodFilter: 'todos',
      referenceNow: REFERENCE_NOW,
    }).map((m) => m.id),
    ['mov-1']
  );
  assert.deepStrictEqual(
    helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
      searchTerm: 'Juliana PDV',
      typeFilter: 'todos',
      originFilter: 'todos',
      periodFilter: 'todos',
      referenceNow: REFERENCE_NOW,
    }).map((m) => m.id),
    ['mov-5', 'mov-4']
  );
  console.log('✓ Cenário 3: Pesquisa funciona por nome, SKU, documento OS/venda, motivo e responsável.');

  // 4. Filtros por período (Hoje, 7 dias, 30 dias e Personalizado)
  const hoje = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: '',
    typeFilter: 'todos',
    originFilter: 'todos',
    periodFilter: 'hoje',
    referenceNow: REFERENCE_NOW,
  });
  assert.deepStrictEqual(hoje.map((m) => m.id), ['mov-1', 'mov-9']);

  const ultimos7 = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: '',
    typeFilter: 'todos',
    originFilter: 'todos',
    periodFilter: '7dias',
    referenceNow: REFERENCE_NOW,
  });
  assert.deepStrictEqual(ultimos7.map((m) => m.id), ['mov-1', 'mov-9', 'mov-3', 'mov-2']);

  const ultimos30 = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: '',
    typeFilter: 'todos',
    originFilter: 'todos',
    periodFilter: '30dias',
    referenceNow: REFERENCE_NOW,
  });
  assert.deepStrictEqual(ultimos30.map((m) => m.id), ['mov-1', 'mov-9', 'mov-3', 'mov-2', 'mov-8', 'mov-5', 'mov-4']);

  const customRange = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: '',
    typeFilter: 'todos',
    originFilter: 'todos',
    periodFilter: 'personalizado',
    startDate: '2026-10-15',
    endDate: '2026-10-16',
    referenceNow: REFERENCE_NOW,
  });
  assert.deepStrictEqual(customRange.map((m) => m.id), ['mov-7', 'mov-6']);
  console.log('✓ Cenário 4: Filtros de período (Hoje, 7d, 30d e Personalizado) validados.');

  // 5. Ordenações (Mais recentes, Mais antigos, Maior quantidade, Menor quantidade)
  const oldest = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: '',
    typeFilter: 'todos',
    originFilter: 'todos',
    periodFilter: 'todos',
    sortBy: 'mais_antigos',
    referenceNow: REFERENCE_NOW,
  });
  assert.strictEqual(oldest[0].id, 'mov-6');
  assert.strictEqual(oldest[oldest.length - 1].id, 'mov-1');

  const largestQty = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: '',
    typeFilter: 'todos',
    originFilter: 'todos',
    periodFilter: 'todos',
    sortBy: 'maior_qtd',
    referenceNow: REFERENCE_NOW,
  });
  assert.strictEqual(largestQty[0].id, 'mov-1'); // qty 10
  assert.strictEqual(largestQty[1].id, 'mov-4'); // qty 3

  const smallestQty = helpers.filterStockMovements(ALL_REAL_MOVEMENTS, {
    searchTerm: '',
    typeFilter: 'todos',
    originFilter: 'todos',
    periodFilter: 'todos',
    sortBy: 'menor_qtd',
    referenceNow: REFERENCE_NOW,
  });
  assert.strictEqual(smallestQty[0].id, 'mov-7'); // qty 0.5
  console.log('✓ Cenário 5: Ordenação cronológica e por quantidade validada.');

  // 6. Histórico individual de produto (SSR e métricas)
  const ssdMovements = ALL_REAL_MOVEMENTS.filter((m) => m.productId === PRODUCT_SSD.id);
  const ssdTotals = helpers.computeMovementTotals(ssdMovements);
  assert.strictEqual(ssdTotals.totalQuantityIn, 13.5);
  assert.strictEqual(ssdTotals.totalQuantityOut, 2.5);
  assert.strictEqual(ssdTotals.netDelta, 11);

  const individualHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(StockHistoryModal, {
      isOpen: true,
      product: PRODUCT_SSD,
      hideRevenue: false,
      canViewFinancial: true,
      canManageInventory: true,
      onClose: () => {},
      initialMovements: ALL_REAL_MOVEMENTS,
    })
  );
  assert(individualHtml.includes('Histórico do Produto: SSD KINGSTON NV2 500GB'));
  assert(individualHtml.includes('Saldo Atual'));
  assert(individualHtml.includes('Total de Entradas'));
  assert(individualHtml.includes('+13,5'));
  assert(individualHtml.includes('Total de Saídas'));
  assert(individualHtml.includes('-2,5'));
  assert(!individualHtml.includes('MEMORIA DDR4 16GB'), 'Histórico individual não deve misturar movimentações de outro produto');
  console.log('✓ Cenário 6: Histórico individual exibe identificação, saldo atual, totais de entrada/saída e isola o produto.');

  // 7. Paginação com >200 registros (frontend + api.ts sem limit + backend GET /api/stock-movements)
  const bulkMovements = [];
  for (let i = 1; i <= 235; i++) {
    bulkMovements.push({
      id: `bulk-mov-${i}`,
      productId: PRODUCT_SSD.id,
      productCode: PRODUCT_SSD.code,
      productName: PRODUCT_SSD.name,
      type: i % 2 === 0 ? 'entrada_manual' : 'saida_os',
      direction: i % 2 === 0 ? 'in' : 'out',
      quantity: 1,
      previousStock: 10,
      newStock: i % 2 === 0 ? 11 : 9,
      reason: `Movimentação em lote #${i}`,
      referenceType: i % 2 === 0 ? 'manual' : 'work_order',
      referenceId: `ref-${i}`,
      referenceLabel: i % 2 === 0 ? `Lote ${i}` : `OS #${i}`,
      userId: 'u-admin',
      userName: 'Carlos Eduardo',
      createdAt: new Date(2026, 11, 12, 10, 0, i).toISOString(),
    });
  }
  const page1 = helpers.paginateMovements(bulkMovements, 1, 25);
  const page10 = helpers.paginateMovements(bulkMovements, 10, 25);
  assert.strictEqual(page1.totalItems, 235);
  assert.strictEqual(page1.totalPages, 10);
  assert.strictEqual(page1.items.length, 25);
  assert.strictEqual(page1.startItem, 1);
  assert.strictEqual(page1.endItem, 25);
  assert.strictEqual(page10.items.length, 10);
  assert.strictEqual(page10.startItem, 226);
  assert.strictEqual(page10.endItem, 235);

  await apiMod.api.getStockMovements();
  await apiMod.api.getStockMovements({ productId: PRODUCT_SSD.id });
  assert.strictEqual(capturedApiUrls[0].endsWith('/stock-movements'), true);
  assert.strictEqual(capturedApiUrls[1].endsWith(`/stock-movements?productId=${PRODUCT_SSD.id}`), true);
  assert(!capturedApiUrls[0].includes('limit='), 'Chamada geral não deve enviar limit=200');
  assert(!capturedApiUrls[1].includes('limit='), 'Chamada individual não deve enviar limit=200');

  const bulkHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(StockHistoryModal, {
      isOpen: true,
      product: null,
      hideRevenue: false,
      canViewFinancial: true,
      canManageInventory: true,
      onClose: () => {},
      initialMovements: bulkMovements,
    })
  );
  assert(bulkHtml.includes('Exibindo') && bulkHtml.includes('1–25') && bulkHtml.includes('235'));
  assert(bulkHtml.includes('Página 1 de 10'));
  console.log('✓ Cenário 7: Paginação e carga completa (>200 registros) sem corte silencioso em 200.');

  // 8. Privacidade financeira (hideRevenue e canViewFinancial)
  assert(fullHtml.includes('R$ 150,00'), 'Usuário autorizado sem hideRevenue deve ver custo unitário formatado');

  const maskedHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(StockHistoryModal, {
      isOpen: true,
      product: null,
      hideRevenue: true,
      canViewFinancial: true,
      canManageInventory: true,
      onClose: () => {},
      initialMovements: [ALL_REAL_MOVEMENTS[0]],
    })
  );
  assert(maskedHtml.includes('R$ •••••'));
  assert(!maskedHtml.includes('150,00'));

  const noFinancialHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(StockHistoryModal, {
      isOpen: true,
      product: null,
      hideRevenue: false,
      canViewFinancial: false,
      canManageInventory: true,
      onClose: () => {},
      initialMovements: [ALL_REAL_MOVEMENTS[0]],
    })
  );
  assert(!noFinancialHtml.includes('Custo un.:'));
  assert(!noFinancialHtml.includes('150,00'));
  assert(!noFinancialHtml.includes('R$ •••••'));
  console.log('✓ Cenário 8: Privacidade financeira respeita hideRevenue e canViewFinancial.');

  // 9. Permissões e imutabilidade (SSR + backend real isolado com 235 registros)
  const deniedHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(StockHistoryModal, {
      isOpen: true,
      product: null,
      hideRevenue: false,
      canViewFinancial: true,
      canManageInventory: false,
      onClose: () => {},
      initialMovements: ALL_REAL_MOVEMENTS,
    })
  );
  assert(deniedHtml.includes('Acesso restrito ao histórico de estoque'));
  assert(!deniedHtml.includes('SSD KINGSTON NV2 500GB'));
  assert(!fullHtml.includes('Excluir movimentação') && !fullHtml.includes('Editar movimentação'));
  assert(fullHtml.includes('Registro imutável'));

  // Empty states SSR
  const emptyHistoryHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(StockHistoryModal, {
      isOpen: true,
      product: null,
      hideRevenue: false,
      canViewFinancial: true,
      canManageInventory: true,
      onClose: () => {},
      initialMovements: [],
    })
  );
  assert(emptyHistoryHtml.includes('Nenhuma movimentação registrada ainda.'));

  // Teste HTTP real isolado garantindo que GET /api/stock-movements retorna >200 registros, valida permissão e proíbe mutação
  const initialDb = {
    storeSettings: { storeName: 'Power Tech Teste Etapa 3.1' },
    customers: [],
    products: [PRODUCT_SSD, PRODUCT_RAM],
    services: [],
    workOrders: [],
    sales: [],
    quotes: [],
    transactions: [],
    contracts: [],
    stockMovements: bulkMovements,
    stockOperations: [],
    users: [
      {
        id: 'u-admin',
        username: 'admin_hist',
        name: 'Carlos Eduardo',
        email: 'admin@teste.local',
        role: 'admin',
        active: true,
        passwordHash: authService.hashPassword('SenhaTeste123!'),
        permissions: { inventory: true, financial: true, dashboard: true },
        createdAt: new Date().toISOString(),
      },
      {
        id: 'u-viewer',
        username: 'sem_estoque',
        name: 'Usuário Sem Estoque',
        email: 'semestoque@teste.local',
        role: 'operador',
        active: true,
        passwordHash: authService.hashPassword('SenhaTeste123!'),
        permissions: { inventory: false, workOrders: true, dashboard: true },
        createdAt: new Date().toISOString(),
      },
    ],
  };
  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialDb, null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();

  const adminToken = authService.createToken(initialDb.users[0]);
  const noInvToken = authService.createToken(initialDb.users[1]);

  const { server, port } = await startEphemeralServer(app);
  try {
    const unauthorizedRes = await httpRequest(port, 'GET', '/api/stock-movements', noInvToken);
    assert.strictEqual(unauthorizedRes.status, 403);

    const allRes = await httpRequest(port, 'GET', '/api/stock-movements', adminToken);
    assert.strictEqual(allRes.status, 200);
    assert.strictEqual(Array.isArray(allRes.body), true);
    assert.strictEqual(allRes.body.length, 235, 'Sem limit, endpoint deve retornar todos os 235 registros');

    const delRes = await httpRequest(port, 'DELETE', '/api/stock-movements/bulk-mov-1', adminToken);
    assert([404, 405].includes(delRes.status), 'Histórico de movimentações não deve permitir exclusão');

    const putRes = await httpRequest(port, 'PUT', '/api/stock-movements/bulk-mov-1', adminToken, { quantity: 999 });
    assert([404, 405].includes(putRes.status), 'Histórico de movimentações não deve permitir edição');

    const afterMutationAttempt = await httpRequest(port, 'GET', '/api/stock-movements', adminToken);
    assert.strictEqual(afterMutationAttempt.body.length, 235);
    assert.strictEqual(afterMutationAttempt.body.find((m) => m.id === 'bulk-mov-1').quantity, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  console.log('✓ Cenários 9 e 10: Permissões (403/200), retorno completo >200 via API, estado vazio e imutabilidade.');
}

runTests()
  .then(() => {
    console.log('\nPASS: Todos os cenários da Etapa 3.1 (Histórico Completo de Movimentações) aprovados!');
    fs.rmSync(tempDir, { recursive: true, force: true });
    process.exit(0);
  })
  .catch((err) => {
    console.error('\nFAIL:', err);
    fs.rmSync(tempDir, { recursive: true, force: true });
    process.exit(1);
  });
