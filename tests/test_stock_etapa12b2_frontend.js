const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

// Importa helpers TS diretamente via Node stripTypeScriptTypes (ou extrai funções testáveis)
const apiSrc = readText('src/services/api.ts');
const appSrc = readText('src/App.tsx');
const workOrdersSrc = readText('src/views/WorkOrdersView.tsx');
const addItemsSrc = readText('src/components/AddItemsToOSModal.tsx');
const quotesSrc = readText('src/views/QuotesView.tsx');

// Verifica generateClientRequestId e formatStockApiError executando module TS de forma isolada
// Substituindo apenas a referência a import.meta.env para execução direta em Node
const runnableApiPath = require('os').tmpdir() + `/powertech_api_check_${Date.now()}.mts`;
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

runCase('1. generateClientRequestId gera chaves únicas com prefixo sanitizado', () => {
  const k1 = apiMod.generateClientRequestId('os-create');
  const k2 = apiMod.generateClientRequestId('os-create');
  assert.ok(k1.startsWith('os-create-'));
  assert.ok(k2.startsWith('os-create-'));
  assert.notStrictEqual(k1, k2);
});

runCase('2. formatStockApiError mapeia todos os 6 códigos de erro obrigatórios', () => {
  const m1 = apiMod.formatStockApiError({
    code: 'INSUFFICIENT_STOCK',
    details: { productName: 'SSD 500GB', availableStock: 1, requestedQuantity: 3 }
  });
  assert.ok(m1.includes('SSD 500GB') && m1.includes('1') && m1.includes('3'));

  const m2 = apiMod.formatStockApiError({ code: 'INACTIVE_PRODUCT' });
  assert.ok(m2.toLowerCase().includes('inativo'));

  const m3 = apiMod.formatStockApiError({ code: 'OCC_CONFLICT' });
  assert.ok(m3.toLowerCase().includes('simultaneamente') || m3.toLowerCase().includes('atualizada'));

  const m4 = apiMod.formatStockApiError({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
  assert.ok(m4.toLowerCase().includes('conflito'));

  const m5 = apiMod.formatStockApiError({ code: 'QUOTE_ALREADY_CONVERTED' });
  assert.ok(m5.toLowerCase().includes('convertido'));

  const m6 = apiMod.formatStockApiError({ code: 'WORK_ORDER_CANCELED' });
  assert.ok(m6.toLowerCase().includes('cancelada'));
});

runCase('3. api.ts envia clientRequestId em OS, itens de OS, exclusão e conversão de orçamento + captura details', () => {
  assert.ok(apiSrc.includes('err.details = (res as any).__parsedDetails'));
  assert.ok(apiSrc.includes('createWorkOrder: (data: Partial<WorkOrder>, clientRequestId?: string)'));
  assert.ok(apiSrc.includes('updateWorkOrder: (id: string, data: Partial<WorkOrder>, clientRequestId?: string)'));
  assert.ok(apiSrc.includes("'x-idempotency-key': clientRequestId"));
  assert.ok(apiSrc.includes('addItemsToWorkOrder:') && apiSrc.includes('clientRequestId?: string'));
  assert.ok(apiSrc.includes('convertQuoteToOS: (id: string, clientRequestId?: string, confirmExpired?: boolean)'));
});

runCase('4. PUT /api/work-orders/:id redundante foi removido após AddItemsToOSModal', () => {
  const modalBlockMatch = workOrdersSrc.match(/<AddItemsToOSModal[\s\S]*?\/>/);
  assert.ok(modalBlockMatch, 'AddItemsToOSModal precisa ser renderizado em WorkOrdersView');
  const modalBlock = modalBlockMatch[0];
  assert.ok(!modalBlock.includes('onSaveWorkOrder('), 'Não deve disparar PUT redundante via onSaveWorkOrder no onSaveSuccess');
  assert.ok(modalBlock.includes('onRefreshData'), 'Deve atualizar via onRefreshData (GET)');
  assert.ok(appSrc.includes('onRefreshData={loadAllData}'));
});

runCase('5. Seletores de peças filtram produtos inativos e categoria mao_de_obra nas 3 telas', () => {
  const expectedFilter = "p && p.isActive !== false && p.category !== 'mao_de_obra'";
  assert.ok(workOrdersSrc.includes(expectedFilter), 'WorkOrdersView deve filtrar inativos e mao_de_obra');
  assert.ok(addItemsSrc.includes(expectedFilter), 'AddItemsToOSModal deve filtrar inativos e mao_de_obra');
  assert.ok(quotesSrc.includes(expectedFilter), 'QuotesView deve filtrar inativos e mao_de_obra');
});

runCase('6. Cadastro rápido aguarda resposta real do backend, sem criar ID falso nem depender sem permissão inventory', () => {
  assert.ok(!workOrdersSrc.includes("productId: createdId || `prod-${Date.now()}`"), 'Não deve fabricar prod-* fake ID');
  assert.ok(!workOrdersSrc.includes("serviceId: createdId || `serv-${Date.now()}`"), 'Não deve fabricar serv-* fake ID');
  assert.ok(workOrdersSrc.includes('(customItemCategory === \'servico\' || canManageInventory)'), 'WorkOrdersView deve restringir opção de produto permanente à permissão inventory');
  assert.ok(addItemsSrc.includes('canManageInventory && ('), 'AddItemsToOSModal deve restringir cadastro permanente de peça à permissão inventory');
  assert.ok(!addItemsSrc.includes('.then(res =>'), 'AddItemsToOSModal deve usar await ao cadastrar item permanente');
  assert.ok(appSrc.includes('const handleSaveProduct = async (prodData: Partial<Product>): Promise<Product>'));
});

runCase('7. Proteção anti-duplo-clique, preservação de formulário/notificações e hideRevenue implementados', () => {
  assert.ok(workOrdersSrc.includes('isSubmittingOSRef.current'));
  assert.ok(workOrdersSrc.includes('updatingStatusRef.current'));
  assert.ok(addItemsSrc.includes('isSubmittingRef.current'));
  assert.ok(quotesSrc.includes('convertingQuoteRef.current'));

  assert.ok(workOrdersSrc.includes('setOsModalError(friendlyErr)'), 'Erro em OS deve ser exibido preservando modal aberto');
  assert.ok(!appSrc.includes('alert(res.message);\n      await loadAllData()') || appSrc.includes('try {\n      const res = await api.convertQuoteToOS'), 'Conversão de orçamento deve alertar somente após sucesso');

  assert.ok(addItemsSrc.includes('hideRevenue'), 'AddItemsToOSModal deve respeitar hideRevenue');
  assert.ok(quotesSrc.includes('hideRevenue'), 'QuotesView deve respeitar hideRevenue');
  assert.ok(workOrdersSrc.includes("{hideRevenue ? 'R$ •••••' : `R$ ${dailyOSMetrics.totalRevenue.toFixed(2)}`}"), 'WorkOrdersView deve mascarar faturamento diário consolidado sob hideRevenue');
  assert.ok(workOrdersSrc.includes("{hideRevenue ? 'R$ •••••' : `R$ ${reportOSMetrics.totalRevenue.toFixed(2)}`}"), 'WorkOrdersView deve mascarar relatório consolidado sob hideRevenue');
  assert.ok(workOrdersSrc.includes('<span>{totalCalculated.toFixed(2)}</span>'), 'WorkOrdersView mantém total individual da OS visível na operação');
});

const passedCount = results.filter((r) => r.passed).length;
console.log(`\nResumo Etapa 1.2B.2 (Frontend/Invariantes): ${passedCount}/${results.length} cenários aprovados.`);
if (passedCount !== results.length) {
  process.exit(1);
}
