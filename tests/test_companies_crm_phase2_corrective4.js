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
    const helpers = await viteServer.ssrLoadModule('/src/utils/crmHelpers.ts');
    const today = '2026-12-02';

    const companies = [
      { id: 'comp-existing-1', corporateName: 'EMPRESA EXISTENTE LTDA', active: true },
      { id: 'comp-created-1', corporateName: 'NOVA EMPRESA CONVERTIDA LTDA', active: true },
      { id: 'comp-inactive-1', corporateName: 'EMPRESA INATIVADA LTDA', active: false }
    ];

    // 1. Nenhuma oportunidade convertida -> indicador zero
    assert.strictEqual(helpers.calculateCrmMetrics([], today, companies).convertedCount, 0);

    // 2. Oportunidade ganha, mas nao convertida -> nao contabilizar
    const onlyWon = [
      {
        id: 'opp-won-not-converted',
        originType: 'prospecto',
        companyName: 'GANHA NAO CONVERTIDA',
        segment: 'escritorio',
        contactName: 'ANA',
        stage: 'fechado_ganho',
        priority: 'alta',
        estimatedMonthlyValue: 1500,
        activities: []
      }
    ];
    const mOnlyWon = helpers.calculateCrmMetrics(onlyWon, today, companies);
    assert.strictEqual(mOnlyWon.wonCount, 1);
    assert.strictEqual(mOnlyWon.convertedCount, 0);

    // 3. Metadados incompletos ou convertedCompanyId inexistente -> nao contabilizar
    const invalidConvertedOpps = [
      {
        id: 'opp-meta-no-company',
        originType: 'prospecto',
        companyName: 'SEM CONVERTED COMPANY ID',
        segment: 'escritorio',
        contactName: 'BRUNO',
        stage: 'fechado_ganho',
        priority: 'media',
        estimatedMonthlyValue: 1000,
        convertedAt: '2026-12-01T10:00:00.000Z',
        convertedBy: 'Admin',
        conversionRequestId: 'req-incomplete',
        activities: []
      },
      {
        id: 'opp-blank-converted-id',
        originType: 'prospecto',
        companyName: 'CONVERTED ID EM BRANCO',
        segment: 'contabilidade',
        contactName: 'CARLA',
        stage: 'fechado_ganho',
        priority: 'media',
        estimatedMonthlyValue: 900,
        convertedCompanyId: '   ',
        activities: []
      },
      {
        id: 'opp-missing-company',
        originType: 'prospecto',
        companyName: 'EMPRESA INEXISTENTE',
        segment: 'imobiliaria',
        contactName: 'DIEGO',
        stage: 'fechado_ganho',
        priority: 'alta',
        estimatedMonthlyValue: 2000,
        convertedCompanyId: 'comp-inexistente',
        convertedAt: '2026-12-01T12:00:00.000Z',
        activities: []
      },
      {
        id: '',
        originType: 'prospecto',
        companyName: 'SEM ID DE OPORTUNIDADE',
        segment: 'outro',
        contactName: 'EVA',
        stage: 'fechado_ganho',
        priority: 'baixa',
        estimatedMonthlyValue: 500,
        convertedCompanyId: 'comp-existing-1',
        activities: []
      }
    ];
    const mInvalid = helpers.calculateCrmMetrics(invalidConvertedOpps, today, companies);
    assert.strictEqual(mInvalid.wonCount, 4);
    assert.strictEqual(mInvalid.convertedCount, 0);
    assert.strictEqual(helpers.calculateCrmMetrics(invalidConvertedOpps, today, []).convertedCount, 0);

    // 4. Oportunidade convertida com empresa existente -> contabilizar 1 (sem duplicidade com companyId)
    const oppConvertedExisting = {
      id: 'opp-conv-existing',
      originType: 'empresa_existente',
      companyId: 'comp-existing-1',
      convertedCompanyId: 'comp-existing-1',
      convertedAt: '2026-12-01T14:00:00.000Z',
      companyName: 'EMPRESA EXISTENTE',
      segment: 'contabilidade',
      contactName: 'FERNANDO',
      stage: 'fechado_ganho',
      priority: 'alta',
      estimatedMonthlyValue: 1800,
      activities: []
    };
    assert.strictEqual(
      helpers.calculateCrmMetrics([oppConvertedExisting], today, companies).convertedCount,
      1
    );

    // 5. Oportunidade convertida criando nova empresa -> contabilizar 1
    const oppConvertedNew = {
      id: 'opp-conv-new',
      originType: 'prospecto',
      convertedCompanyId: 'comp-created-1',
      convertedAt: '2026-12-01T16:00:00.000Z',
      companyName: 'NOVA EMPRESA CONVERTIDA',
      segment: 'escritorio',
      contactName: 'GABRIELA',
      stage: 'fechado_ganho',
      priority: 'alta',
      estimatedMonthlyValue: 2200,
      activities: []
    };
    assert.strictEqual(
      helpers.calculateCrmMetrics([oppConvertedNew], today, companies).convertedCount,
      1
    );

    // 6. Duas oportunidades convertidas + deduplicacao + regressao dos demais indicadores + filtros
    const openOpp = {
      id: 'opp-open-1',
      originType: 'prospecto',
      companyName: 'PROSPECTO ABERTO NEGOCIACAO',
      segment: 'imobiliaria',
      contactName: 'HENRIQUE',
      stage: 'negociacao',
      priority: 'alta',
      estimatedMonthlyValue: 3000,
      nextActionDate: '2026-12-02', // hoje
      activities: []
    };
    const overdueOpp = {
      id: 'opp-open-overdue',
      originType: 'prospecto',
      companyName: 'PROSPECTO ATRASADO',
      segment: 'escritorio',
      contactName: 'ISABELA',
      stage: 'proposta_enviada',
      priority: 'media',
      estimatedMonthlyValue: 1200,
      nextActionDate: '2026-12-01', // atrasado
      activities: []
    };
    const lostOpp = {
      id: 'opp-lost-1',
      originType: 'prospecto',
      companyName: 'PROSPECTO PERDIDO',
      segment: 'outro',
      contactName: 'JOAO',
      stage: 'fechado_perdido',
      priority: 'baixa',
      estimatedMonthlyValue: 600,
      activities: []
    };

    const mixedList = [
      oppConvertedExisting,
      oppConvertedNew,
      oppConvertedNew, // duplicada intencionalmente para validar deduplicacao por opp.id
      onlyWon[0],
      invalidConvertedOpps[2], // convertedCompanyId inexistente
      openOpp,
      overdueOpp,
      lostOpp
    ];

    const mixedMetrics = helpers.calculateCrmMetrics(mixedList, today, companies);
    assert.strictEqual(mixedMetrics.convertedCount, 2, 'Deve contabilizar exatamente 2 conversoes validas');
    assert.strictEqual(mixedMetrics.wonCount, 5);
    assert.strictEqual(mixedMetrics.lostCount, 1);
    assert.strictEqual(mixedMetrics.openCount, 2);
    assert.strictEqual(mixedMetrics.negotiationCount, 1);
    assert.strictEqual(mixedMetrics.potentialMonthlyValue, 4200);
    assert.strictEqual(mixedMetrics.overdueFollowUpsCount, 1);
    assert.strictEqual(mixedMetrics.todayFollowUpsCount, 1);

    // Empresa vinculada inativada continua existente no cadastro -> nao zera conversao historica
    const oppInactiveCompany = {
      id: 'opp-conv-inactive',
      originType: 'prospecto',
      convertedCompanyId: 'comp-inactive-1',
      companyName: 'EMPRESA INATIVADA',
      segment: 'escritorio',
      contactName: 'KAREN',
      stage: 'fechado_ganho',
      priority: 'media',
      estimatedMonthlyValue: 1000,
      activities: []
    };
    assert.strictEqual(
      helpers.calculateCrmMetrics([oppInactiveCompany], today, companies).convertedCount,
      1
    );

    // Filtros combinados + contagem coerente no recorte filtrado
    const defaults = helpers.createDefaultCrmFilters();
    const onlyEscritorio = helpers.filterCrmOpportunities(
      [oppConvertedExisting, oppConvertedNew, onlyWon[0], openOpp],
      { ...defaults, segmentFilter: 'escritorio' },
      today
    );
    assert.strictEqual(
      helpers.calculateCrmMetrics(onlyEscritorio, today, companies).convertedCount,
      1
    );

    const columns = helpers.groupCrmOpportunitiesByStage([
      oppConvertedExisting,
      oppConvertedNew,
      onlyWon[0],
      openOpp
    ]);
    assert.strictEqual(columns.find((c) => c.stage === 'fechado_ganho').items.length, 3);

    console.log('ALL_CRM_PHASE2_CORRECTIVE4_HELPER_TESTS_PASSED');
  } finally {
    await viteServer.close();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
