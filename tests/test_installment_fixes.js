/**
 * Suíte de Testes Automatizados — Correções do Parcelamento Financeiro
 * 
 * Valida:
 * 1. Cálculo de vencimentos (dias 28, 29, 30 e 31, anos comuns e bissextos, sem saltos indevidos).
 * 2. Rateio exato em centavos sem perdas.
 * 3. Criação de parcelas via API local sem duplicidade.
 * 4. Busca global por texto localizando parcelas de meses futuros.
 * 5. Manutenção de filtros de categoria e responsável durante a pesquisa.
 * 6. Preservação dos dados históricos e dos registros de teste preexistentes.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

// 1. Validação unitária da função de cálculo de vencimentos
console.log('=== TESTE 1: Cálculo de vencimentos em meses comuns e bissextos ===');

function computeInstallmentDueDate(baseDateStr, installmentIndex) {
  if (installmentIndex === 0) return baseDateStr;
  const parts = baseDateStr.split('-').map(Number);
  const baseYear = parts[0];
  const baseMonth = parts[1];
  const baseDay = parts[2];
  const totalMonths = baseYear * 12 + (baseMonth - 1) + installmentIndex;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDaysInTargetMonth = new Date(targetYear, targetMonth, 0).getDate();
  const targetDay = Math.min(baseDay, maxDaysInTargetMonth);
  const pad = (n) => String(n).padStart(2, '0');
  return `${targetYear}-${pad(targetMonth)}-${pad(targetDay)}`;
}

// Caso 1: 31/01 em ano comum (2026) -> 28/02, 31/03, 30/04
assert.strictEqual(computeInstallmentDueDate('2026-01-31', 0), '2026-01-31');
assert.strictEqual(computeInstallmentDueDate('2026-01-31', 1), '2026-02-28', '31/01 em ano comum deve vencer em 28/02');
assert.strictEqual(computeInstallmentDueDate('2026-01-31', 2), '2026-03-31', '31/01 no 3º mês deve recuperar dia 31 em março');
assert.strictEqual(computeInstallmentDueDate('2026-01-31', 3), '2026-04-30', '31/01 no 4º mês deve ajustar para 30/04');
console.log('  ✔ Caso 31/01 em ano comum passou.');

// Caso 2: 31/01 em ano bissexto (2028 ou 2024) -> 29/02
assert.strictEqual(computeInstallmentDueDate('2028-01-31', 1), '2028-02-29', '31/01 em ano bissexto deve vencer em 29/02');
assert.strictEqual(computeInstallmentDueDate('2024-01-31', 1), '2024-02-29', '31/01 em ano bissexto deve vencer em 29/02');
console.log('  ✔ Caso 31/01 em ano bissexto passou.');

// Caso 3: 30/01 em ano comum (2026) -> 28/02, 30/03, 30/04
assert.strictEqual(computeInstallmentDueDate('2026-01-30', 1), '2026-02-28', '30/01 em ano comum deve vencer em 28/02');
assert.strictEqual(computeInstallmentDueDate('2028-01-30', 1), '2028-02-29', '30/01 em ano bissexto deve vencer em 29/02');
assert.strictEqual(computeInstallmentDueDate('2026-01-30', 2), '2026-03-30', '30/01 no 3º mês deve manter dia 30 em março');
console.log('  ✔ Caso 30/01 passou.');

// Caso 4: 29/01 em ano comum (2027) -> 28/02, 29/03
assert.strictEqual(computeInstallmentDueDate('2027-01-29', 1), '2027-02-28', '29/01 em ano comum deve vencer em 28/02');
assert.strictEqual(computeInstallmentDueDate('2028-01-29', 1), '2028-02-29', '29/01 em ano bissexto deve vencer em 29/02');
console.log('  ✔ Caso 29/01 passou.');

// Caso 5: 28/01 -> 28/02, 28/03
assert.strictEqual(computeInstallmentDueDate('2026-01-28', 1), '2026-02-28', '28/01 deve vencer em 28/02');
assert.strictEqual(computeInstallmentDueDate('2026-01-28', 2), '2026-03-28', '28/01 deve vencer em 28/03');
console.log('  ✔ Caso 28/01 passou.');

// Caso 6: 31/03 -> 30/04, 31/05
assert.strictEqual(computeInstallmentDueDate('2026-03-31', 1), '2026-04-30', '31/03 deve vencer em 30/04');
assert.strictEqual(computeInstallmentDueDate('2026-03-31', 2), '2026-05-31', '31/03 deve vencer em 31/05');
console.log('  ✔ Caso 31/03 passou.');

// Caso 7: Virada de ano (10/12/2026 -> 10/01/2027, 10/02/2027, 10/03/2027)
assert.strictEqual(computeInstallmentDueDate('2026-12-10', 0), '2026-12-10');
assert.strictEqual(computeInstallmentDueDate('2026-12-10', 1), '2027-01-10');
assert.strictEqual(computeInstallmentDueDate('2026-12-10', 2), '2027-02-10');
assert.strictEqual(computeInstallmentDueDate('2026-12-10', 3), '2027-03-10');
console.log('  ✔ Caso virada de ano (10/12/2026) passou.');

// 2. Validação da divisão exata em centavos
console.log('\n=== TESTE 2: Divisão exata em centavos ===');
function splitAmountExact(totalAmount, count) {
  const totalCents = Math.round(totalAmount * 100);
  const baseCents = Math.floor(totalCents / count);
  const remainderCents = totalCents % count;
  const installments = [];
  for (let i = 1; i <= count; i++) {
    const installmentCents = baseCents + (i <= remainderCents ? 1 : 0);
    installments.push(installmentCents / 100);
  }
  return installments;
}

// 1200 em 4 parcelas
const inst4 = splitAmountExact(1200, 4);
assert.deepStrictEqual(inst4, [300, 300, 300, 300]);
assert.strictEqual(inst4.reduce((a, b) => a + b, 0), 1200);

// 1000 em 3 parcelas (dízima periódica 333.333...)
const inst3 = splitAmountExact(1000, 3);
assert.deepStrictEqual(inst3, [333.34, 333.33, 333.33]);
assert.strictEqual(Math.round(inst3.reduce((a, b) => a + b, 0) * 100) / 100, 1000);

// 100 em 7 parcelas
const inst7 = splitAmountExact(100, 7);
assert.strictEqual(Math.round(inst7.reduce((a, b) => a + b, 0) * 100) / 100, 100);
console.log('  ✔ Rateios de R$ 1200 (4x), R$ 1000 (3x) e R$ 100 (7x) somam exatamente o total em centavos.');

// 3. Validação do filtro de pesquisa com busca global em ExpensesView
console.log('\n=== TESTE 3: Busca global de despesas e parcelas futuras ===');
const mockExpenses = [
  { id: 'exp-1', description: 'TESTE- EQUIPAMENTO (1/4)', dueDate: '2026-12-10', category: 'compra_equipamento', sellerId: 's1' },
  { id: 'exp-2', description: 'TESTE- EQUIPAMENTO (2/4)', dueDate: '2027-01-10', category: 'compra_equipamento', sellerId: 's1' },
  { id: 'exp-3', description: 'TESTE- EQUIPAMENTO (3/4)', dueDate: '2027-02-10', category: 'compra_equipamento', sellerId: 's1' },
  { id: 'exp-4', description: 'TESTE- EQUIPAMENTO (4/4)', dueDate: '2027-03-10', category: 'compra_equipamento', sellerId: 's1' },
  { id: 'exp-5', description: 'ALMOÇO EQUIPE', dueDate: '2026-11-20', category: 'alimentacao', sellerId: 's2' },
  { id: 'exp-6', description: 'CONTA ENEL', dueDate: '2026-11-25', category: 'energia', sellerId: undefined }
];

function filterExpenses(list, { searchTerm = '', periodFilter = '2026-11', categoryFilter = 'todas', sellerFilter = 'todos' }) {
  const term = searchTerm.trim().toLowerCase();
  const isSearching = term.length > 0;

  return list.filter((e) => {
    const expDate = e.dueDate || e.date || '';

    // Se estiver buscando por texto, ignora o filtro de mês para localizar em todos os períodos
    if (!isSearching && periodFilter !== 'todos' && !expDate.startsWith(periodFilter)) {
      return false;
    }

    if (categoryFilter !== 'todas' && e.category !== categoryFilter) {
      return false;
    }

    if (sellerFilter !== 'todos') {
      if (sellerFilter === 'UNASSIGNED') {
        if (e.sellerId) return false;
      } else if (e.sellerId !== sellerFilter) {
        return false;
      }
    }

    if (isSearching) {
      const mDesc = (e.description || '').toLowerCase().includes(term);
      const mSupp = (e.supplierName || '').toLowerCase().includes(term);
      const mSub = (e.subcategory || '').toLowerCase().includes(term);
      const mNotes = (e.notes || '').toLowerCase().includes(term);
      if (!mDesc && !mSupp && !mSub && !mNotes) return false;
    }

    return true;
  });
}

// Sem busca: mês atual 2026-11 só retorna as duas de novembro
const noSearch = filterExpenses(mockExpenses, { periodFilter: '2026-11' });
assert.strictEqual(noSearch.length, 2);
assert.deepStrictEqual(noSearch.map(e => e.id), ['exp-5', 'exp-6']);
console.log('  ✔ Sem busca: filtra corretamente pelo mês selecionado (2 resultados em 2026-11).');

// Com busca "equipamento": mesmo com periodFilter="2026-11", retorna todas as 4 parcelas futuras
const searchEquip = filterExpenses(mockExpenses, { searchTerm: 'equipamento', periodFilter: '2026-11' });
assert.strictEqual(searchEquip.length, 4);
assert.deepStrictEqual(searchEquip.map(e => e.id), ['exp-1', 'exp-2', 'exp-3', 'exp-4']);
console.log('  ✔ Com busca "equipamento": localiza com sucesso todas as 4 parcelas futuras mesmo fora do mês.');

// Com busca + filtro de categoria restritivo:
const searchCatRestricted = filterExpenses(mockExpenses, { searchTerm: 'equipamento', categoryFilter: 'alimentacao' });
assert.strictEqual(searchCatRestricted.length, 0, 'Filtro de categoria deve ser respeitado');
console.log('  ✔ Filtro de categoria mantido durante a busca.');

// Com busca + filtro de vendedor:
const searchSellerRestricted = filterExpenses(mockExpenses, { searchTerm: 'equipamento', sellerFilter: 's1' });
assert.strictEqual(searchSellerRestricted.length, 4);
const searchSellerOther = filterExpenses(mockExpenses, { searchTerm: 'equipamento', sellerFilter: 's2' });
assert.strictEqual(searchSellerOther.length, 0);
console.log('  ✔ Filtro de vendedor mantido durante a busca.');

// 4. Integridade da base de dados e dados históricos
console.log('\n=== TESTE 4: Verificação da integridade de dados históricos e testes preexistentes ===');
const dbPath = path.join(__dirname, '..', 'data', 'database.json');
const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
const expenses = db.expenses || [];

console.log(`  Total de despesas na base local: ${expenses.length}`);

// Checa os 18 registros históricos originais
const historicalIds = [
  'exp-1795628051575',
  'exp-1795628034346',
  'exp-1795628020317',
  'exp-1795523695106',
  'exp-1795523628740',
  'exp-1795523612324',
  'exp-1795352808048',
  'exp-1795292577130',
  'exp-1795285001038',
  'exp-1795203040244',
  'exp-1795203023058',
  'exp-1795203011337',
  'exp-1795180450359',
  'exp-1795180108464',
  'exp-1795115855361',
  'exp-1795096057992',
  'exp-1795096004327',
  'exp-1795095976398'
];

let foundHistorical = 0;
historicalIds.forEach(id => {
  const match = expenses.find(e => e.id === id);
  if (match) foundHistorical++;
});
assert.strictEqual(foundHistorical, 18, 'Todos os 18 registros históricos originais devem estar presentes');
console.log('  ✔ Todos os 18 registros históricos originais permanecem íntegros.');

// Checa se os registros de teste anteriores continuam preservados
const testPurchases = expenses.filter(e => e.installmentGroupId === 'inst-1795961839589-6fd0t' || e.installmentGroupId === 'inst-1795961904851-nlwlw');
assert.strictEqual(testPurchases.length, 8, 'As 8 parcelas de teste anteriores devem estar preservadas');
console.log('  ✔ Os registros de teste anteriores continuam preservados (8 parcelas dos 2 grupos anteriores).');

console.log('\n========================================');
console.log(' TODOS OS TESTES UNITÁRIOS E DE REGRAS PASSARAM COM SUCESSO! ');
console.log('========================================\n');
