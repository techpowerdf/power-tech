const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createServer } = require('vite');

const WORKSPACE_DIR = path.resolve(__dirname, '..');

async function runTests() {
  const viteServer = await createServer({
    root: WORKSPACE_DIR,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent'
  });

  try {
    const receivableHelpers = await viteServer.ssrLoadModule('/src/utils/receivableHelpers.ts');

    const today = '2026-04-15';
    const sampleReceivables = [
      {
        id: 'rcv-1',
        code: 'REC-202604-0001',
        contractId: 'ctr-1',
        companyId: 'comp-1',
        contractCodeSnapshot: 'CTR-0001',
        contractTitleSnapshot: 'Suporte Matriz',
        companyNameSnapshot: 'ALFA TECNOLOGIA ANTIGA',
        currentCompanyName: 'ALFA TECNOLOGIA LTDA',
        planNameSnapshot: 'Plano Ouro',
        billingPeriodKey: '2026-04',
        referenceMonth: '2026-04',
        billingCycleSnapshot: 'mensal',
        originalAmount: 100.1,
        paidAmount: 0,
        remainingBalance: 100.1,
        dueDate: '2026-04-10', // vencida relativamente a 2026-04-15
        issueDate: '2026-04-01',
        status: 'em_aberto',
        payments: [],
        financialEvents: [],
        history: [],
        createdBy: 'admin',
        createdAt: '2026-04-01T10:00:00Z',
        updatedAt: '2026-04-01T10:00:00Z'
      },
      {
        id: 'rcv-2',
        code: 'REC-202604-0002',
        contractId: 'ctr-2',
        companyId: 'comp-2',
        contractCodeSnapshot: 'CTR-0002',
        contractTitleSnapshot: 'Backup Nuvem',
        companyNameSnapshot: 'BETA COMERCIO',
        planNameSnapshot: 'Plano Prata',
        billingPeriodKey: '2026-04',
        referenceMonth: '2026-04',
        billingCycleSnapshot: 'mensal',
        originalAmount: 500.5,
        paidAmount: 200.2,
        remainingBalance: 300.3,
        dueDate: '2026-04-20', // vence no futuro -> pago_parcial (nao vencido)
        issueDate: '2026-04-01',
        status: 'pago_parcial',
        payments: [
          {
            id: 'pay-1',
            receivableId: 'rcv-2',
            amount: 200.2,
            paymentDate: '2026-04-05',
            paymentMethod: 'pix',
            status: 'confirmado',
            recordedBy: 'admin',
            recordedAt: '2026-04-05T12:00:00Z'
          }
        ],
        financialEvents: [
          {
            id: 'evt-1',
            receivableId: 'rcv-2',
            paymentId: 'pay-1',
            type: 'recebimento',
            effectiveDate: '2026-04-05',
            amount: 200.2,
            paymentMethod: 'pix',
            actor: 'admin',
            timestamp: '2026-04-05T12:00:00Z'
          }
        ],
        history: [],
        createdBy: 'admin',
        createdAt: '2026-04-01T10:05:00Z',
        updatedAt: '2026-04-05T12:00:00Z'
      },
      {
        id: 'rcv-3',
        code: 'REC-202603-0003',
        contractId: 'ctr-1',
        companyId: 'comp-1',
        contractCodeSnapshot: 'CTR-0001',
        contractTitleSnapshot: 'Suporte Matriz',
        companyNameSnapshot: 'ALFA TECNOLOGIA ANTIGA',
        currentCompanyName: 'ALFA TECNOLOGIA LTDA',
        billingPeriodKey: '2026-03',
        referenceMonth: '2026-03',
        billingCycleSnapshot: 'mensal',
        originalAmount: 800,
        paidAmount: 800,
        remainingBalance: 0,
        dueDate: '2026-03-10',
        issueDate: '2026-03-01',
        status: 'pago',
        payments: [],
        financialEvents: [],
        history: [],
        createdBy: 'admin',
        createdAt: '2026-03-01T10:00:00Z',
        updatedAt: '2026-03-10T10:00:00Z'
      },
      {
        id: 'rcv-4',
        code: 'REC-202604-0004',
        contractId: 'ctr-3',
        companyId: 'comp-2',
        contractCodeSnapshot: 'CTR-0003',
        contractTitleSnapshot: 'Cancelado Teste',
        companyNameSnapshot: 'BETA COMERCIO',
        billingPeriodKey: '2026-04',
        referenceMonth: '2026-04',
        billingCycleSnapshot: 'mensal',
        originalAmount: 999.99,
        paidAmount: 0,
        remainingBalance: 999.99,
        dueDate: '2026-04-02',
        issueDate: '2026-04-01',
        status: 'cancelado',
        payments: [],
        financialEvents: [],
        history: [],
        createdBy: 'admin',
        createdAt: '2026-04-01T11:00:00Z',
        updatedAt: '2026-04-02T11:00:00Z'
      }
    ];

    // 1. Filtros padrão e detecção de filtros ativos
    const def = receivableHelpers.createDefaultReceivableFilters();
    assert.strictEqual(receivableHelpers.hasActiveReceivableFilters(def), false);
    assert.strictEqual(
      receivableHelpers.filterReceivables(sampleReceivables, def, today).length,
      4
    );

    // 2. Filtro por busca (currentCompanyName, snapshot e código)
    assert.deepStrictEqual(
      receivableHelpers
        .filterReceivables(sampleReceivables, { ...def, searchTerm: 'REC-202604-0002' }, today)
        .map((r) => r.id),
      ['rcv-2']
    );
    assert.deepStrictEqual(
      receivableHelpers
        .filterReceivables(sampleReceivables, { ...def, searchTerm: 'ALFA TECNOLOGIA' }, today)
        .map((r) => r.id),
      ['rcv-1', 'rcv-3']
    );

    // 3. Filtro por status efetivo (em_aberto vencido -> vencido) e overdueOnly
    assert.deepStrictEqual(
      receivableHelpers
        .filterReceivables(sampleReceivables, { ...def, status: 'vencido' }, today)
        .map((r) => r.id),
      ['rcv-1']
    );
    assert.deepStrictEqual(
      receivableHelpers
        .filterReceivables(sampleReceivables, { ...def, overdueOnly: true }, today)
        .map((r) => r.id),
      ['rcv-1']
    );

    // 4. Filtro por empresa, contrato, competência e intervalo de vencimento
    assert.deepStrictEqual(
      receivableHelpers
        .filterReceivables(
          sampleReceivables,
          {
            ...def,
            companyId: 'comp-2',
            referenceMonth: '2026-04',
            dueDateFrom: '2026-04-15',
            dueDateTo: '2026-04-25'
          },
          today
        )
        .map((r) => r.id),
      ['rcv-2']
    );

    // 5. Cálculo de KPIs em centavos excluindo canceladas
    const kpis = receivableHelpers.calculateReceivableKpis(sampleReceivables, today);
    assert.strictEqual(kpis.activeCount, 3);
    assert.strictEqual(kpis.canceledCount, 1);
    assert.strictEqual(kpis.totalOpenAmount, 400.4); // 100.10 + 300.30 (exclui cancelada 999.99)
    assert.strictEqual(kpis.totalOpenCount, 2);
    assert.strictEqual(kpis.totalReceivedAmount, 1000.2); // 200.20 + 800.00
    assert.strictEqual(kpis.totalPaidCount, 1);
    assert.strictEqual(kpis.totalOverdueAmount, 100.1);
    assert.strictEqual(kpis.totalOverdueCount, 1);
    assert.strictEqual(kpis.totalPartiallyPaidAmount, 200.2);
    assert.strictEqual(kpis.totalPartiallyPaidRemainingAmount, 300.3);
    assert.strictEqual(kpis.totalPartiallyPaidCount, 1);

    // 6. Paginação determinística
    const many = Array.from({ length: 23 }, (_, idx) => idx + 1);
    const p1 = receivableHelpers.paginateItems(many, 1, 10);
    assert.strictEqual(p1.page, 1);
    assert.strictEqual(p1.totalPages, 3);
    assert.strictEqual(p1.items.length, 10);
    assert.strictEqual(p1.startIndex, 0);
    assert.strictEqual(p1.endIndex, 10);

    const p3 = receivableHelpers.paginateItems(many, 99, 10); // clamp para última página
    assert.strictEqual(p3.page, 3);
    assert.deepStrictEqual(p3.items, [21, 22, 23]);

    const pEmpty = receivableHelpers.paginateItems([], 2, 10);
    assert.strictEqual(pEmpty.page, 1);
    assert.strictEqual(pEmpty.totalPages, 1);
    assert.strictEqual(pEmpty.totalItems, 0);

    // 7. Formatação segura de moeda, datas e erros HTTP
    assert.strictEqual(receivableHelpers.formatCurrencyBrl(1250.5, true), 'R$ ••••');
    assert.ok(receivableHelpers.formatCurrencyBrl(1250.5, false).includes('1.250,50'));
    assert.strictEqual(receivableHelpers.formatIsoDateBr('2026-04-09'), '09/04/2026');
    assert.strictEqual(receivableHelpers.formatReferenceMonthBr('2026-04'), '04/2026');

    const id1 = receivableHelpers.generateReceivableClientRequestId('pay');
    const id2 = receivableHelpers.generateReceivableClientRequestId('pay');
    assert.notStrictEqual(id1, id2);
    assert.ok(id1.startsWith('pay-'));

    assert.strictEqual(
      receivableHelpers.formatReceivableApiError({ status: 403, message: '' }),
      'Acesso negado: verifique suas permissões ou a senha administrativa.'
    );
    assert.ok(
      receivableHelpers
        .formatReceivableApiError({ status: 409, message: 'Saldo alterado.' })
        .includes('Conflito de atualização: Saldo alterado.')
    );
    assert.strictEqual(
      receivableHelpers.formatReceivableApiError({ status: 400, message: 'Valor inválido.' }),
      'Valor inválido.'
    );

    // 8. Separação de permissões na UI (expenses vs companies vs legado vs null)
    const noUserPerms = receivableHelpers.getReceivablesPermissions(null);
    assert.strictEqual(noUserPerms.canViewReceivables, false);
    assert.strictEqual(noUserPerms.canGenerateBilling, false);

    const adminPerms = receivableHelpers.getReceivablesPermissions({
      role: 'admin',
      permissions: { expenses: false, companies: false }
    });
    assert.strictEqual(adminPerms.canViewReceivables, true);
    assert.strictEqual(adminPerms.canGenerateBilling, true);

    const financeOnlyPerms = receivableHelpers.getReceivablesPermissions({
      role: 'operador',
      permissions: { expenses: true, companies: false }
    });
    assert.strictEqual(financeOnlyPerms.canViewReceivables, true);
    assert.strictEqual(financeOnlyPerms.canRecordPayment, true);
    assert.strictEqual(financeOnlyPerms.canReversePayment, true);
    assert.strictEqual(financeOnlyPerms.canCancelReceivable, true);
    assert.strictEqual(financeOnlyPerms.canGenerateBilling, false);

    const commercialOnlyPerms = receivableHelpers.getReceivablesPermissions({
      role: 'operador',
      permissions: { expenses: false, companies: true }
    });
    assert.strictEqual(commercialOnlyPerms.canViewReceivables, false);
    assert.strictEqual(commercialOnlyPerms.canRecordPayment, false);
    assert.strictEqual(commercialOnlyPerms.canGenerateBilling, true);

    const legacyOperatorPerms = receivableHelpers.getReceivablesPermissions({
      role: 'operador',
      permissions: {}
    });
    assert.strictEqual(legacyOperatorPerms.canViewReceivables, true);
    assert.strictEqual(legacyOperatorPerms.canGenerateBilling, true);

    // 9. Verificar integração textual segura em FinancialHeader e ExpensesView (sem tocar DRE/Dashboard)
    const headerSrc = fs.readFileSync(
      path.join(WORKSPACE_DIR, 'src/components/financial/FinancialHeader.tsx'),
      'utf8'
    );
    assert.ok(headerSrc.includes("'contas_receber'"), 'FinancialHeader deve incluir contas_receber');
    assert.ok(headerSrc.includes('Contas a Receber'), 'FinancialHeader deve exibir label Contas a Receber');

    const expensesSrc = fs.readFileSync(
      path.join(WORKSPACE_DIR, 'src/views/ExpensesView.tsx'),
      'utf8'
    );
    assert.ok(
      expensesSrc.includes("currentTab === 'contas_receber'"),
      'ExpensesView deve renderizar aba contas_receber'
    );
    assert.ok(
      expensesSrc.includes('AccountsReceivableView'),
      'ExpensesView deve usar AccountsReceivableView'
    );

    console.log('✅ test_companies_contracts_receivables_ui_block351.js passou com sucesso!');
  } finally {
    await viteServer.close();
  }
}

runTests().catch((err) => {
  console.error('❌ Falha em test_companies_contracts_receivables_ui_block351.js:', err);
  process.exit(1);
});
