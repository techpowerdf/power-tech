const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const { rolldown } = require('rolldown');
const React = require('react');
const ReactDOMServer = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const rootRequire = createRequire(path.join(ROOT, 'package.json'));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-estoque-etapa2-'));

async function bundleEntry(entryRelPath) {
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

const SAMPLE_PRODUCTS = [
  {
    id: 'p-normal',
    code: 'SSD500',
    name: 'SSD KINGSTON NV2 500GB',
    category: 'pecas',
    brand: 'KINGSTON',
    costPrice: 200,
    sellingPrice: 350,
    stock: 5,
    minStock: 2,
    unit: 'UN',
    ncm: '84717090',
    warrantyDays: 90,
    isActive: true,
  },
  {
    id: 'p-critico',
    code: 'NB-01',
    name: 'NOTEBOOK DELL LATITUDE 5420',
    category: 'notebook',
    brand: 'DELL',
    costPrice: 2500,
    sellingPrice: 3800,
    stock: 2,
    minStock: 2,
    unit: 'UN',
    ncm: '84713019',
    warrantyDays: 180,
    isActive: true,
  },
  {
    id: 'p-zerado',
    code: 'IMP-01',
    name: 'IMPRESSORA EPSON L3250',
    category: 'impressora',
    brand: 'EPSON',
    costPrice: 900,
    sellingPrice: 1400,
    stock: 0,
    minStock: 1,
    unit: 'UN',
    ncm: '84433111',
    warrantyDays: 90,
    isActive: true,
  },
  {
    id: 'p-inativo',
    code: 'PC-OLD',
    name: 'COMPUTADOR LEGADO DESATIVADO',
    category: 'computador',
    brand: 'POWER TECH',
    costPrice: 1200,
    sellingPrice: 1990,
    stock: 1,
    minStock: 1,
    unit: 'UN',
    ncm: '84714100',
    warrantyDays: 0,
    isActive: false,
  },
  {
    id: 'p-labor',
    code: 'MO-01',
    name: 'MÃO DE OBRA INSTALAÇÃO',
    category: 'mao_de_obra',
    brand: '',
    costPrice: 0,
    sellingPrice: 120,
    stock: 0,
    minStock: 0,
    unit: 'SV',
    ncm: '00000000',
    warrantyDays: 90,
    isActive: true,
  },
];

const SAMPLE_SERVICES = [
  {
    id: 's-1',
    code: 'SRV01',
    name: 'FORMATAÇÃO COMPLETA',
    category: 'formatacao',
    costPrice: 25,
    price: 150,
    estimatedHours: 2,
    defaultWarrantyDays: 90,
    description: 'Reinstalação de sistema e drivers',
    serviceCode: '14.01',
    issRate: 3.5,
  },
];

async function main() {
  let passed = 0;
  try {
    const helpers = await bundleEntry('src/components/inventory/inventoryHelpers.ts');
    const { InventorySummaryCards } = await bundleEntry('src/components/inventory/InventorySummaryCards.tsx');
    const { ProductActionsMenu } = await bundleEntry('src/components/inventory/ProductActionsMenu.tsx');
    const { ProductFormModal } = await bundleEntry('src/components/inventory/ProductFormModal.tsx');
    const { InventoryView } = await bundleEntry('src/views/InventoryView.tsx');

    // 1. Indicadores KPI sem duplicidade de contagem e soma financeira correta
    const metrics = helpers.computeInventoryMetrics(SAMPLE_PRODUCTS);
    assert.strictEqual(metrics.totalProducts, 5);
    assert.strictEqual(metrics.activeCount, 4);
    assert.strictEqual(metrics.inactiveCount, 1);
    assert.strictEqual(metrics.normalCount, 1);
    assert.strictEqual(metrics.criticalCount, 1);
    assert.strictEqual(metrics.zeroCount, 1);
    assert.strictEqual(metrics.totalAttentionCount, 2);
    // Valor ativo físico positivo: (5 * 200) + (2 * 2500) = 6000 custo; (5 * 350) + (2 * 3800) = 9350 venda
    assert.strictEqual(metrics.totalCostValue, 6000);
    assert.strictEqual(metrics.totalSellingValue, 9350);
    passed++;
    console.log('[PASS] 1. computeInventoryMetrics calcula KPIs exatos sem duplicidade entre crítico, zerado e inativo');

    // 2. Filtros combinados (busca código/nome/marca/NCM + situação + condição + categoria + ordenação)
    const ncmRes = helpers.filterProducts(SAMPLE_PRODUCTS, {
      searchTerm: '84713019',
      statusFilter: 'ativos',
      categoryFilter: 'notebook',
      conditionFilter: 'critico',
    });
    assert.strictEqual(ncmRes.length, 1);
    assert.strictEqual(ncmRes[0].id, 'p-critico');

    const sortedCritFirst = helpers.filterProducts(SAMPLE_PRODUCTS, {
      searchTerm: '',
      statusFilter: 'todos',
      categoryFilter: 'todas',
      conditionFilter: 'todos',
      sortBy: 'criticos_primeiro',
    });
    assert.strictEqual(
      JSON.stringify(sortedCritFirst.map((p) => p.id)),
      JSON.stringify(['p-zerado', 'p-critico', 'p-normal', 'p-labor', 'p-inativo'])
    );
    passed++;
    console.log('[PASS] 2. filterProducts combina busca (código/nome/marca/NCM), situação, condição, categoria e ordenação');

    // 3. SummaryCards respeita permissão financeira e hideRevenue (não mascara apenas se não autorizado)
    const kpiAuthVisible = ReactDOMServer.renderToStaticMarkup(
      React.createElement(InventorySummaryCards, {
        metrics,
        statusFilter: 'todos',
        conditionFilter: 'todos',
        canViewFinancial: true,
        hideRevenue: false,
        onApplyCardFilter: () => {},
      })
    );
    assert.ok(kpiAuthVisible.includes('Valor em estoque'));
    assert.ok(kpiAuthVisible.includes('6.000,00'));
    assert.ok(kpiAuthVisible.includes('9.350,00'));

    const kpiAuthHidden = ReactDOMServer.renderToStaticMarkup(
      React.createElement(InventorySummaryCards, {
        metrics,
        statusFilter: 'todos',
        conditionFilter: 'todos',
        canViewFinancial: true,
        hideRevenue: true,
        onApplyCardFilter: () => {},
      })
    );
    assert.ok(kpiAuthHidden.includes('Valor em estoque'));
    assert.ok(kpiAuthHidden.includes('R$ •••••'));
    assert.ok(!kpiAuthHidden.includes('6.000,00') && !kpiAuthHidden.includes('9.350,00'));

    const kpiNoFinancial = ReactDOMServer.renderToStaticMarkup(
      React.createElement(InventorySummaryCards, {
        metrics,
        statusFilter: 'todos',
        conditionFilter: 'todos',
        canViewFinancial: false,
        hideRevenue: false,
        onApplyCardFilter: () => {},
      })
    );
    assert.ok(!kpiNoFinancial.includes('Valor em estoque'), 'KPI financeiro não deve ser exibido sem permissão');
    assert.ok(!kpiNoFinancial.includes('R$ •••••'), 'Sem permissão financeira, não exibir nem valor mascarado');
    passed++;
    console.log('[PASS] 3. InventorySummaryCards respeita permissão financeira e hideRevenue');

    // 4. ProductActionsMenu respeita permissões e status ativo/inativo
    const menuActive = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ProductActionsMenu, {
        product: SAMPLE_PRODUCTS[0],
        canManageInventory: true,
        canDelete: true,
        onStockEntry: () => {},
        onStockAdjust: () => {},
        onViewHistory: () => {},
        onEdit: () => {},
        onInactivate: () => {},
        onReactivate: () => {},
        onDelete: () => {},
      })
    );
    assert.ok(menuActive.includes('Registrar Entrada de Estoque'));
    assert.ok(menuActive.includes('Ações'));

    const menuInactive = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ProductActionsMenu, {
        product: SAMPLE_PRODUCTS[3],
        canManageInventory: true,
        canDelete: true,
        onViewHistory: () => {},
        onEdit: () => {},
        onReactivate: () => {},
        onDelete: () => {},
      })
    );
    assert.ok(menuInactive.includes('Reativar'));

    const menuReadOnly = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ProductActionsMenu, {
        product: SAMPLE_PRODUCTS[0],
        canManageInventory: false,
        onViewHistory: () => {},
        onEdit: () => {},
      })
    );
    assert.ok(menuReadOnly.includes('Somente leitura'));
    assert.ok(!menuReadOnly.includes('Ações'));
    passed++;
    console.log('[PASS] 4. ProductActionsMenu respeita status ativo/inativo e permissão inventory');

    // 5. Renderização completa de InventoryView (Header, atalho Mão de Obra, 9 categorias, Tabela Desktop, Cards Mobile) + hideRevenue / !canViewFinancial
    const viewAuthorized = ReactDOMServer.renderToStaticMarkup(
      React.createElement(InventoryView, {
        products: SAMPLE_PRODUCTS,
        servicesCount: SAMPLE_SERVICES.length,
        hideRevenue: false,
        canViewFinancial: true,
        canManageInventory: true,
        canAccessServices: true,
        onSaveProduct: async () => {},
        onInactivateProduct: async () => {},
        onReactivateProduct: async () => {},
        onCreateStockMovement: async () => {},
        onDeleteProduct: async () => {},
        onOpenServicesModule: () => {},
      })
    );
    assert.ok(viewAuthorized.includes('Estoque &amp; Produtos') || viewAuthorized.includes('Estoque & Produtos'));
    assert.ok(viewAuthorized.includes('Mão de Obra'), 'Deve incluir atalho curto mobile Mão de Obra');
    assert.ok(viewAuthorized.includes('Mão de Obra (Módulo Oficial)'));
    assert.ok(viewAuthorized.includes('Centralizado'));
    assert.ok(viewAuthorized.includes('sm:flex-wrap'), 'Filtros de categoria devem quebrar linha em telas médias/desktop');
    assert.ok(viewAuthorized.includes('5 produtos cadastrados'));
    assert.ok(viewAuthorized.includes('Histórico Geral'));
    assert.ok(viewAuthorized.includes('Novo Produto'));
    for (const label of ['Peças', 'Notebook', 'Computador', 'Monitor', 'Impressora', 'Suprimentos', 'Periféricos', 'Cabos', 'Mão de obra']) {
      assert.ok(viewAuthorized.includes(label), `View deve exibir categoria amigável "${label}"`);
    }
    assert.ok(viewAuthorized.includes('hidden md:block'), 'Deve incluir tabela desktop responsiva');
    assert.ok(viewAuthorized.includes('md:hidden'), 'Deve incluir cards mobile responsivos');
    assert.ok(viewAuthorized.includes('350,00'));

    const viewNoFinancial = ReactDOMServer.renderToStaticMarkup(
      React.createElement(InventoryView, {
        products: SAMPLE_PRODUCTS,
        servicesCount: SAMPLE_SERVICES.length,
        hideRevenue: false,
        canViewFinancial: false,
        canManageInventory: true,
        canAccessServices: false,
        onSaveProduct: async () => {},
        onDeleteProduct: async () => {},
      })
    );
    assert.ok(!viewNoFinancial.includes('350,00') && !viewNoFinancial.includes('3.800,00'));
    assert.ok(!viewNoFinancial.includes('Valor em estoque'));
    assert.ok(!viewNoFinancial.includes('R$ •••••'));
    assert.ok(!viewNoFinancial.includes('Mão de Obra (Módulo Oficial)'), 'Sem canAccessServices não exibe atalho de Mão de Obra');

    const modalHtmlHidden = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ProductFormModal, {
        isOpen: true,
        editingProduct: SAMPLE_PRODUCTS[0],
        hideRevenue: true,
        canViewFinancial: true,
        canManageInventory: true,
        canMoveStock: true,
        onClose: () => {},
        onSaveProduct: async () => {},
        onSavedSuccess: () => {},
      })
    );
    assert.ok(modalHtmlHidden.includes('R$ •••••'));
    assert.ok(!modalHtmlHidden.includes('value="200"') && !modalHtmlHidden.includes('value="350"'));

    const modalHtmlNoFinancial = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ProductFormModal, {
        isOpen: true,
        editingProduct: SAMPLE_PRODUCTS[0],
        hideRevenue: false,
        canViewFinancial: false,
        canManageInventory: true,
        canMoveStock: true,
        onClose: () => {},
        onSaveProduct: async () => {},
        onSavedSuccess: () => {},
      })
    );
    assert.ok(!modalHtmlNoFinancial.includes('R$ •••••'));
    assert.ok(!modalHtmlNoFinancial.includes('value="200"') && !modalHtmlNoFinancial.includes('value="350"'));
    assert.ok(modalHtmlNoFinancial.includes('exigem permissão financeira'));
    passed++;
    console.log('[PASS] 5. InventoryView e ProductFormModal renderizam layout moderno, 9 categorias e sigilo financeiro completo');

    console.log(`\nResumo Etapa 2 Modernização Visual Estoque: ${passed}/5 blocos aprovados.`);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
