const assert = require('assert');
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
    const contractHelpers = await viteServer.ssrLoadModule('/src/utils/contractHelpers.ts');
    const companyHelpers = await viteServer.ssrLoadModule('/src/utils/companyHelpers.ts');

    // 1. Verificar que 'contratos' integra CompanyTabId sem quebrar tabs de filtro legadas
    const initialFilters = companyHelpers.createInitialFiltersByTab();
    assert.ok(initialFilters.empresas);
    assert.ok(initialFilters.equipamentos);
    assert.ok(initialFilters.manutencoes);
    assert.ok(initialFilters.planos);

    // 2. Verificar que MRR legado continua calculado exclusivamente por Company (sem duplicar com Contracts)
    const legacyCompany = {
      id: 'comp-leg-1',
      corporateName: 'EMPRESA LEGADO LTDA',
      planStatus: 'ativo',
      planValue: 1200,
      active: true
    };
    const legacyMetrics = companyHelpers.calculateCompaniesMetrics([legacyCompany], [], []);
    assert.strictEqual(legacyMetrics.monthlyRevenue, 1200);

    // 3. Filtros e resumo em contractHelpers.ts
    const sampleContracts = [
      {
        id: 'ctr-1',
        code: 'CTR-0001',
        companyId: 'comp-a',
        companyNameSnapshot: 'EMPRESA A',
        currentCompanyName: 'EMPRESA A NOVA',
        planId: 'plan-1',
        planNameSnapshot: 'PLANO OURO',
        title: 'Suporte Matriz',
        description: 'Atendimento integral',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 1500,
        billingDay: 10,
        startDate: '2026-01-01',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: [],
        monthlyEquivalentValue: 1500,
        isOrphanCompany: false,
        isOrphanPlan: false,
        canDeletePhysically: false
      },
      {
        id: 'ctr-2',
        code: 'CTR-0002',
        companyId: 'comp-a',
        companyNameSnapshot: 'EMPRESA A',
        title: 'Backup Nuvem',
        status: 'ativo',
        billingCycle: 'trimestral',
        billingAmount: 900,
        billingDay: 15,
        startDate: '2026-02-01',
        includedServicesSnapshot: [],
        createdAt: '2026-02-01T10:00:00.000Z',
        updatedAt: '2026-02-01T10:00:00.000Z',
        history: [],
        monthlyEquivalentValue: 300,
        isOrphanCompany: false,
        isOrphanPlan: false,
        canDeletePhysically: false
      },
      {
        id: 'ctr-3',
        code: 'CTR-0003',
        companyId: 'comp-missing',
        companyNameSnapshot: 'EMPRESA ANTIGA',
        planId: 'plan-missing',
        planNameSnapshot: 'PLANO ANTIGO',
        title: 'Legado Órfão',
        status: 'suspenso',
        billingCycle: 'anual',
        billingAmount: 12000,
        billingDay: 20,
        startDate: '2025-01-01',
        includedServicesSnapshot: [],
        createdAt: '2025-01-01T10:00:00.000Z',
        updatedAt: '2025-01-01T10:00:00.000Z',
        history: [],
        monthlyEquivalentValue: 1000,
        isOrphanCompany: true,
        isOrphanPlan: true,
        canDeletePhysically: false
      }
    ];

    const summary = contractHelpers.calculateContractListSummary(sampleContracts);
    assert.strictEqual(summary.total, 3);
    assert.strictEqual(summary.active, 2);
    assert.strictEqual(summary.suspended, 1);
    assert.strictEqual(summary.orphanCount, 1);
    assert.strictEqual(summary.activeMonthlyEquivalentTotal, 1800);

    // Filtros individuais e combinados
    const fCompany = contractHelpers.filterContracts(
      sampleContracts,
      contractHelpers.createDefaultContractFilters({ companyFilter: 'comp-a' })
    );
    assert.strictEqual(fCompany.length, 2);

    const fOrphanCompany = contractHelpers.filterContracts(
      sampleContracts,
      contractHelpers.createDefaultContractFilters({ companyFilter: '__orpha__' })
    );
    assert.deepStrictEqual(fOrphanCompany.map((c) => c.id), ['ctr-3']);

    const fNoPlan = contractHelpers.filterContracts(
      sampleContracts,
      contractHelpers.createDefaultContractFilters({ planFilter: '__sem_plano__' })
    );
    assert.deepStrictEqual(fNoPlan.map((c) => c.id), ['ctr-2']);

    const fCycle = contractHelpers.filterContracts(
      sampleContracts,
      contractHelpers.createDefaultContractFilters({ cycleFilter: 'trimestral' })
    );
    assert.deepStrictEqual(fCycle.map((c) => c.id), ['ctr-2']);

    const fSearchCurrentName = contractHelpers.filterContracts(
      sampleContracts,
      contractHelpers.createDefaultContractFilters({ searchTerm: 'NOVA' })
    );
    assert.deepStrictEqual(fSearchCurrentName.map((c) => c.id), ['ctr-1']);

    assert.strictEqual(
      contractHelpers.hasActiveContractFilters(contractHelpers.createDefaultContractFilters()),
      false
    );
    assert.strictEqual(
      contractHelpers.hasActiveContractFilters(
        contractHelpers.createDefaultContractFilters({ statusFilter: 'ativo' })
      ),
      true
    );

    // Formatadores e erro OCC
    assert.strictEqual(contractHelpers.formatIsoDateBr('2026-04-05'), '05/04/2026');
    assert.strictEqual(
      contractHelpers.formatBillingCycleLabel('personalizado', 5),
      'A cada 5 mes(es)'
    );
    const occMsg = contractHelpers.formatApiErrorMessage(
      { message: 'Conflito', code: 'OCC_CONFLICT' },
      'Fallback'
    );
    assert.ok(occMsg.includes('Conflito de versão'));

    console.log('ALL_CONTRACTS_BLOCK33_UI_HELPERS_PASSED');
  } finally {
    await viteServer.close();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
