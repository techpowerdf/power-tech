const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

const apiSrc = readText('src/services/api.ts');
const appSrc = readText('src/App.tsx');
const posSrc = readText('src/views/PosView.tsx');

// Carrega helpers TS de api.ts de forma isolada
const runnableApiPath = path.join(require('os').tmpdir(), `powertech_api_12c2_${Date.now()}.mts`);
const cleanApiSrc = apiSrc
  .replace(/\(import\.meta as any\)\.env\?\.VITE_API_URL/g, 'undefined')
  .replace(/^import \{[\s\S]*?\} from '\.\.\/types';/m, '');
fs.writeFileSync(runnableApiPath, cleanApiSrc, 'utf8');

let apiMod;
try {
  apiMod = require(runnableApiPath);
} finally {
  fs.rmSync(runnableApiPath, { force: true });
}

const results = [];
function runCase(name, fn) {
  try {
    fn();
    results.push({ name, passed: true });
    console.log(`[PASS] ${name}`);
  } catch (err) {
    results.push({ name, passed: false, error: err?.stack || String(err) });
    console.error(`[FAIL] ${name}:`, err);
  }
}

runCase('1. formatStockApiError mapeia todos os codigos obrigatorios do PDV', () => {
  const m1 = apiMod.formatStockApiError({
    code: 'INSUFFICIENT_STOCK',
    details: { productName: 'SSD 480GB', availableStock: 1, requestedQuantity: 2 },
  });
  assert.ok(m1.includes('SSD 480GB') && m1.includes('1') && m1.includes('2'));

  const m2 = apiMod.formatStockApiError({ code: 'INACTIVE_PRODUCT' });
  assert.ok(m2.toLowerCase().includes('inativo'));

  const m3 = apiMod.formatStockApiError({ code: 'OCC_CONFLICT' });
  assert.ok(m3.toLowerCase().includes('simultaneamente') || m3.toLowerCase().includes('atualizada'));

  const m4 = apiMod.formatStockApiError({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
  assert.ok(m4.toLowerCase().includes('conflito'));

  const m5 = apiMod.formatStockApiError({ code: 'PRODUCT_NOT_FOUND' });
  assert.ok(m5.toLowerCase().includes('encontrado'));

  const m6 = apiMod.formatStockApiError({ code: 'SALE_ALREADY_CANCELED' });
  assert.ok(m6.toLowerCase().includes('cancelada'));
});

runCase('2. api.ts suporta clientRequestId em criacao, vendedor, cancelamento, exclusao e produto', () => {
  assert.ok(apiSrc.includes("createSale: (data: Partial<Sale> & { clientRequestId?: string })"));
  assert.ok(apiSrc.includes('updateSaleSeller: (id: string, sellerId: string, sellerName: string, clientRequestId?: string)'));
  assert.ok(apiSrc.includes('cancelSale: (id: string, adminPassword?: string, clientRequestId?: string)'));
  assert.ok(apiSrc.includes('deleteSale: (id: string, adminPassword?: string, clientRequestId?: string)'));
  assert.ok(apiSrc.includes('createProduct: (data: Partial<Product> & { clientRequestId?: string })'));
});

runCase('3. App.tsx retorna entidade real ao PosView e propaga onRefreshData + canManageInventory', () => {
  assert.ok(appSrc.includes('onSaveProduct={handleSaveProduct}'));
  assert.ok(appSrc.includes('onSaveService={handleSaveService}'));
  assert.ok(appSrc.includes('onRefreshData={loadAllData}'));
  assert.ok(appSrc.includes('canManageInventory={!currentUser || currentUser.role === \'admin\' || !currentUser.permissions || currentUser.permissions.inventory !== false}'));
  assert.ok(appSrc.includes("err?.code === 'OCC_CONFLICT'") && appSrc.includes("err?.code === 'SALE_ALREADY_CANCELED'"));
});

runCase('4. PosView.tsx remove pre-subtracao de estoque e elimina IDs ficticios reg-*/prod-*/serv-*', () => {
  assert.ok(!posSrc.includes('(customItemStock || qty) - qty'), 'Não pode pré-subtrair qty no cadastro avulso');
  assert.ok(!posSrc.includes('`reg-'), 'Não deve gerar ID fictício reg-*');
  assert.ok(!posSrc.includes('`serv-${Date.now()}`'), 'Não deve gerar ID fictício serv-*');
  assert.ok(!posSrc.includes('`prod-${Date.now()}`'), 'Não deve gerar ID fictício prod-*');
  assert.ok(posSrc.includes('O servidor não retornou o identificador real do produto cadastrado.'));
  assert.ok(posSrc.includes('O servidor não retornou o identificador real do serviço cadastrado.'));
});

runCase('5. PosView.tsx filtra produtos inativos e categoria mao_de_obra no catalogo e addToCart', () => {
  assert.ok(posSrc.includes('if (!p || p.isActive === false) return false;'));
  assert.ok(posSrc.includes("if (p.category === 'mao_de_obra') return false;"));
  assert.ok(posSrc.includes("if (product.isActive === false)"));
  assert.ok(posSrc.includes("if (product.category === 'mao_de_obra')"));
});

runCase('6. PosView.tsx protege contra duplo clique, envia clientRequestId estavel e preserva carrinho em erros', () => {
  assert.ok(posSrc.includes('isSubmittingSaleRef.current'));
  assert.ok(posSrc.includes('pendingSaleKeyRef.current'));
  assert.ok(posSrc.includes('buildSaleFingerprint'));
  assert.ok(posSrc.includes("generateClientRequestId('sale-create')"));
  assert.ok(posSrc.includes("generateClientRequestId('sale-cancel')"));
  assert.ok(posSrc.includes("generateClientRequestId('sale-seller')"));
  assert.ok(posSrc.includes('setCheckoutError(friendlyMsg)'));

  const completeFnStart = posSrc.indexOf('const handleCompleteSale =');
  const completeFnEnd = posSrc.indexOf('const handleSendSaleWhatsApp =', completeFnStart);
  const completeBlock = posSrc.slice(completeFnStart, completeFnEnd);
  const finishCallIdx = completeBlock.indexOf('await onFinishSale(salePayload)');
  const clearIdx = completeBlock.indexOf('setCartItems([])');
  const printIdx = completeBlock.indexOf('onPrintSale(createdSale)');
  const waIdx = completeBlock.indexOf('sendSaleReceiptViaWhatsApp(');
  assert.ok(finishCallIdx > 0 && clearIdx > finishCallIdx && printIdx > finishCallIdx && waIdx > finishCallIdx);
});

runCase('7. PosView.tsx respeita permissao inventory no cadastro permanente', () => {
  assert.ok(posSrc.includes('const shouldRegisterPermanently = Boolean(saveToInventory && canManageInventory);'));
  assert.ok(posSrc.includes('if (!canManageInventory) {'));
  assert.ok(posSrc.includes('{canManageInventory && ('));
  assert.ok(posSrc.includes('canManageInventory ? ('));
});

runCase('8. PosView.tsx aplica hideRevenue em cards, carrinho, checkout, relatorios e dialogos', () => {
  assert.ok(posSrc.includes("{hideRevenue ? 'R$ •••••' : `R$ ${p.sellingPrice.toFixed(2)}`}"));
  assert.ok(posSrc.includes("Total: {hideRevenue ? 'R$ •••••' : `R$ ${total.toFixed(2)}`}"));
  assert.ok(posSrc.includes("{hideRevenue ? 'R$ •••••' : `R$ ${item.total.toFixed(2)}`}"));
  assert.ok(posSrc.includes("{hideRevenue ? 'R$ •••••' : `R$ ${subtotal.toFixed(2)}`}"));
  assert.ok(posSrc.includes("{hideRevenue ? 'R$ •••••' : `R$ ${changeAmount.toFixed(2)}`}"));
  assert.ok(posSrc.includes("{num}x de {hideRevenue ? 'R$ •••••' : `R$ ${(total / num).toFixed(2)}`}"));
  assert.ok(posSrc.includes("{hideRevenue ? 'R$ •••••' : `R$ ${prod.revenue.toFixed(2)}`}"));
  assert.ok(posSrc.includes("${hideRevenue ? '' : ` - Total: R$ ${Number(sale.total).toFixed(2)}`}"));
  assert.ok(posSrc.includes('{!hideRevenue && ('));
});

const passedCount = results.filter((r) => r.passed).length;
console.log(`\nResumo Etapa 1.2C.2 (Frontend/Invariantes): ${passedCount}/${results.length} cenários aprovados.`);
if (passedCount !== results.length) {
  process.exit(1);
}
