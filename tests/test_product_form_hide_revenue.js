const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const { stripTypeScriptTypes } = require('module');
const {
  createProductTransactional,
  updateProductTransactional,
} = require('../server/stockService.js');

async function main() {
  const helperSource = fs.readFileSync('src/utils/productFormHelpers.ts', 'utf8');
  const stripped = stripTypeScriptTypes(helperSource, { mode: 'transform' })
    .replace(/\bexport\s+function\s+(\w+)/g, 'exports.$1 = function $1')
    .replace(/\bexport\s+const\s+(\w+)\s*=/g, 'const $1 = exports.$1 =');

  const mod = { exports: {} };
  vm.runInNewContext(stripped, {
    module: mod,
    exports: mod.exports,
  });
  const {
    PRODUCT_CATEGORIES,
    formatProductCategoryLabel,
    formatServiceCategoryLabel,
    buildProductSavePayload,
    buildServiceSavePayload,
  } = mod.exports;
  assert.strictEqual(typeof buildProductSavePayload, 'function');
  assert.strictEqual(typeof buildServiceSavePayload, 'function');
  assert.ok(Array.isArray(PRODUCT_CATEGORIES) && PRODUCT_CATEGORIES.length === 9);

  const baseDraft = {
    code: 'TEC-001',
    name: 'Teclado USB Logitech',
    category: 'perifericos',
    brand: 'Logitech',
    costPrice: 0,
    sellingPrice: 0,
    stock: 4,
    minStock: 2,
    unit: 'UN',
    ncm: '84716052',
    cfop: '5102',
    warrantyDays: 180,
  };

  // 1. Cadastro com hideRevenue === true: sem costPrice/sellingPrice no payload, sem valores fictícios
  const createHiddenPayload = buildProductSavePayload({
    editingProduct: null,
    hideRevenue: true,
    draft: { ...baseDraft, costPrice: 999, sellingPrice: 1234 },
    clientRequestId: 'req-create-hide-01',
  });
  assert.strictEqual('costPrice' in createHiddenPayload, false, 'costPrice não pode estar no payload de cadastro com hideRevenue=true');
  assert.strictEqual('sellingPrice' in createHiddenPayload, false, 'sellingPrice não pode estar no payload de cadastro com hideRevenue=true');
  assert.strictEqual(createHiddenPayload.name, 'TECLADO USB LOGITECH');
  assert.strictEqual(createHiddenPayload.stock, 4);
  assert.strictEqual(createHiddenPayload.minStock, 2);
  assert.strictEqual(createHiddenPayload.warrantyDays, 180);
  assert.strictEqual(createHiddenPayload.isActive, true);
  console.log('[PASS] 1. Cadastro com hideRevenue === true omite campos financeiros e preserva demais campos');

  // 2. Edição com hideRevenue === true: omite costPrice, sellingPrice e stock
  const existingProduct = {
    id: 'prod-secret-1',
    code: 'SSD500',
    name: 'SSD KINGSTON NV2 500GB',
    category: 'pecas',
    brand: 'KINGSTON',
    costPrice: 185.5,
    sellingPrice: 349.9,
    stock: 7,
    minStock: 2,
    unit: 'UN',
    isActive: true,
  };

  const editHiddenPayload = buildProductSavePayload({
    editingProduct: existingProduct,
    hideRevenue: true,
    draft: {
      code: 'SSD500',
      name: 'SSD KINGSTON NV2 500GB ATUALIZADO',
      category: 'pecas',
      brand: 'KINGSTON',
      costPrice: 0,
      sellingPrice: 0,
      stock: 7,
      minStock: 3,
      unit: 'UN',
      ncm: '84717090',
      cfop: '5102',
      warrantyDays: 365,
    },
    clientRequestId: 'req-edit-hide-01',
  });
  assert.strictEqual('costPrice' in editHiddenPayload, false, 'costPrice não deve ser enviado na edição sob hideRevenue=true');
  assert.strictEqual('sellingPrice' in editHiddenPayload, false, 'sellingPrice não deve ser enviado na edição sob hideRevenue=true');
  assert.strictEqual('stock' in editHiddenPayload, false, 'stock não deve ser enviado na edição');
  assert.strictEqual(editHiddenPayload.name, 'SSD KINGSTON NV2 500GB ATUALIZADO');
  assert.strictEqual(editHiddenPayload.minStock, 3);
  console.log('[PASS] 2. Edição com hideRevenue === true omite campos financeiros e stock');

  // 3. Cadastro com hideRevenue === false envia custo, preço e estoque inicial
  const createVisiblePayload = buildProductSavePayload({
    editingProduct: null,
    hideRevenue: false,
    draft: { ...baseDraft, costPrice: 45, sellingPrice: 89.9 },
  });
  assert.strictEqual(createVisiblePayload.costPrice, 45);
  assert.strictEqual(createVisiblePayload.sellingPrice, 89.9);
  assert.strictEqual(createVisiblePayload.stock, 4);
  console.log('[PASS] 3. Cadastro com hideRevenue === false preserva comportamento completo');

  // 4. Edição com hideRevenue === false envia custo e preço atualizados
  const editVisiblePayload = buildProductSavePayload({
    editingProduct: existingProduct,
    hideRevenue: false,
    draft: {
      ...baseDraft,
      code: 'SSD500',
      name: 'SSD KINGSTON NV2 500GB',
      costPrice: 190,
      sellingPrice: 360,
    },
  });
  assert.strictEqual(editVisiblePayload.costPrice, 190);
  assert.strictEqual(editVisiblePayload.sellingPrice, 360);
  assert.strictEqual('stock' in editVisiblePayload, false);
  console.log('[PASS] 4. Edição com hideRevenue === false preserva atualização financeira');

  // 5. Preservação real no backend ao salvar payload com campos financeiros omitidos (e cadastro sem campos fictícios)
  const db = {
    products: [existingProduct],
    stockMovements: [],
    stockOperations: [],
    workOrders: [],
    sales: [],
    quotes: [],
  };

  const backendCreated = createProductTransactional(db, createHiddenPayload, {
    clientRequestId: 'req-create-hide-01',
  });
  assert.strictEqual(backendCreated.product.name, 'TECLADO USB LOGITECH');
  assert.strictEqual(backendCreated.product.stock, 4);
  assert.strictEqual(backendCreated.movement.type, 'entrada_manual');
  assert.strictEqual(backendCreated.movement.quantity, 4);

  const backendEdited = updateProductTransactional(backendCreated.nextDb, existingProduct.id, editHiddenPayload);
  assert.strictEqual(backendEdited.product.name, 'SSD KINGSTON NV2 500GB ATUALIZADO');
  assert.strictEqual(backendEdited.product.costPrice, 185.5);
  assert.strictEqual(backendEdited.product.sellingPrice, 349.9);
  assert.strictEqual(backendEdited.product.stock, 7);
  console.log('[PASS] 5. Backend cria cadastro e preserva custo/preço originais quando campos financeiros são omitidos');

  // 6. Verificação estrutural de ProductFormModal.tsx e InventoryView.tsx: tanto cadastro quanto edição ocultam inputs financeiros sob hideRevenue
  const inventorySource = fs.readFileSync('src/views/InventoryView.tsx', 'utf8');
  const productModalSource = fs.readFileSync('src/components/inventory/ProductFormModal.tsx', 'utf8');
  assert.strictEqual(
    inventorySource.includes('editingProduct && hideRevenue') || productModalSource.includes('editingProduct && hideRevenue'),
    false,
    'Não deve restringir ocultação apenas à edição; deve proteger também o cadastro (!editingProduct)'
  );
  assert.ok(
    productModalSource.includes('{hideRevenue ? ('),
    'ProductFormModal.tsx deve usar {hideRevenue ? (...)} cobrindo cadastro e edição'
  );
  assert.ok(
    productModalSource.includes('!hideRevenue && canViewFinancial && !editingProduct && Number(prodSellingPrice) <= 0'),
    'Validação de preço na criação deve ser ignorada quando hideRevenue estiver ativo ou sem permissão financeira'
  );
  console.log('[PASS] 6. ProductFormModal.tsx e InventoryView.tsx ocultam inputs editáveis de custo/venda tanto no cadastro quanto na edição sob hideRevenue');

  // 7. Categorias amigáveis (9 categorias) e proteção hideRevenue em Serviços
  const expectedCategories = [
    ['pecas', 'Peças'],
    ['notebook', 'Notebook'],
    ['computador', 'Computador'],
    ['monitor', 'Monitor'],
    ['impressora', 'Impressora'],
    ['suprimentos', 'Suprimentos'],
    ['perifericos', 'Periféricos'],
    ['cabos', 'Cabos'],
    ['mao_de_obra', 'Mão de obra'],
  ];
  assert.strictEqual(PRODUCT_CATEGORIES.length, 9);
  for (const [id, label] of expectedCategories) {
    assert.strictEqual(formatProductCategoryLabel(id), label, `Categoria ${id} deve mapear para ${label}`);
  }
  assert.strictEqual(formatServiceCategoryLabel('formatacao'), 'Formatação & Software');

  const serviceEditHiddenPayload = buildServiceSavePayload({
    editingService: {
      id: 'srv-1',
      code: 'SRV01',
      name: 'FORMATAÇÃO COMPLETA',
      category: 'formatacao',
      costPrice: 35,
      price: 150,
      estimatedHours: 2,
      defaultWarrantyDays: 90,
    },
    hideRevenue: true,
    draft: {
      code: 'SRV01',
      name: 'Formatação Completa Atualizada',
      description: 'Reinstalação Windows',
      category: 'formatacao',
      costPrice: 0,
      price: 0,
      estimatedHours: 3,
      defaultWarrantyDays: 90,
      serviceCode: '14.01',
      cnae: '9511-8/00',
      issRate: 3.5,
      issRetention: false,
      municipalTaxCode: '',
    },
  });
  assert.strictEqual('costPrice' in serviceEditHiddenPayload, false, 'costPrice deve ser omitido no serviço quando hideRevenue=true');
  assert.strictEqual(serviceEditHiddenPayload.price, 0, 'price operacional permanece permitido no serviço mesmo quando hideRevenue=true');
  assert.strictEqual(serviceEditHiddenPayload.name, 'FORMATAÇÃO COMPLETA ATUALIZADA');
  assert.strictEqual(serviceEditHiddenPayload.estimatedHours, 3);
  const servicesViewSource = fs.readFileSync('src/views/ServicesView.tsx', 'utf8');
  assert.ok(inventorySource.includes('PRODUCT_CATEGORIES'), 'Filtros devem usar as 9 categorias oficiais');
  assert.ok(inventorySource.includes('canAccessServices'), 'InventoryView deve respeitar canAccessServices para o atalho');
  assert.ok(servicesViewSource.includes('canManageServices'), 'Módulo oficial ServicesView deve respeitar canManageServices');
  console.log('[PASS] 7. Nove categorias amigáveis, sigilo financeiro em serviços e permissões de serviços validados');

  console.log('\nResumo hideRevenue produtos, categorias e serviços: 7/7 aprovados.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
