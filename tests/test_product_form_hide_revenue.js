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
    .replace(/\bexport\s+function\s+(\w+)/g, 'exports.$1 = function $1');

  const mod = { exports: {} };
  vm.runInNewContext(stripped, {
    module: mod,
    exports: mod.exports,
  });
  const { buildProductSavePayload } = mod.exports;
  assert.strictEqual(typeof buildProductSavePayload, 'function');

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

  // 6. Verificação estrutural de InventoryView.tsx: tanto cadastro quanto edição ocultam inputs financeiros sob hideRevenue
  const inventorySource = fs.readFileSync('src/views/InventoryView.tsx', 'utf8');
  assert.strictEqual(
    inventorySource.includes('editingProduct && hideRevenue'),
    false,
    'Não deve restringir ocultação apenas à edição; deve proteger também o cadastro (!editingProduct)'
  );
  assert.ok(
    inventorySource.includes('{hideRevenue ? ('),
    'InventoryView.tsx deve usar {hideRevenue ? (...)} cobrindo cadastro e edição'
  );
  assert.ok(
    inventorySource.includes('!hideRevenue && !editingProduct && Number(prodSellingPrice) <= 0'),
    'Validação de preço na criação deve ser ignorada quando hideRevenue estiver ativo'
  );
  console.log('[PASS] 6. InventoryView.tsx oculta inputs editáveis de custo/venda tanto no cadastro quanto na edição sob hideRevenue');

  console.log('\nResumo hideRevenue produtos (cadastro e edição): 6/6 aprovados.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
