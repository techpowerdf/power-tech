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

    const sampleOpportunities = [
      {
        id: 'opp-1',
        code: 'CRM-0001',
        originType: 'prospecto',
        companyName: 'ESCRITORIO CENTRAL ADVOCACIA',
        corporateName: 'CENTRAL ADVOGADOS ASSOCIADOS LTDA',
        cnpj: '12ABC34501DE35',
        segment: 'escritorio',
        contactName: 'MARINA COSTA',
        contactWhatsapp: '(48) 99999-1001',
        stage: 'prospeccao',
        priority: 'alta',
        estimatedMonthlyValue: 1800,
        estimatedEquipmentsCount: 8,
        nextActionDate: '2026-12-01', // atrasado
        nextActionType: 'ligacao',
        activities: [],
        createdAt: '2026-11-20T10:00:00.000Z'
      },
      {
        id: 'opp-2',
        code: 'CRM-0002',
        originType: 'empresa_existente',
        companyId: 'comp-1',
        companyName: 'CONTABILIDADE SUL NORTE',
        cnpj: '11222333000181',
        segment: 'contabilidade',
        contactName: 'RICARDO ALVES',
        contactPhone: '(48) 3333-2002',
        stage: 'negociacao',
        priority: 'alta',
        estimatedMonthlyValue: 2500,
        estimatedEquipmentsCount: 14,
        nextActionDate: '2026-12-02', // hoje
        nextActionType: 'reuniao',
        activities: [],
        createdAt: '2026-11-22T10:00:00.000Z'
      },
      {
        id: 'opp-3',
        code: 'CRM-0003',
        originType: 'prospecto',
        companyName: 'IMOBILIARIA ILHA MAR',
        segment: 'imobiliaria',
        contactName: 'FERNANDA DIAS',
        stage: 'proposta_enviada',
        priority: 'media',
        estimatedMonthlyValue: 1200,
        nextActionDate: '2026-12-05', // futuro
        nextActionType: 'enviar_proposta',
        activities: [],
        createdAt: '2026-11-25T10:00:00.000Z'
      },
      {
        id: 'opp-4',
        code: 'CRM-0004',
        originType: 'prospecto',
        companyName: 'CONTABILIDADE MODELO FECHADA',
        segment: 'contabilidade',
        contactName: 'JOAO PEREIRA',
        stage: 'fechado_ganho',
        priority: 'baixa',
        estimatedMonthlyValue: 950,
        nextActionDate: '2026-11-30', // fechada nao deve contar como atrasado nem aberta
        closedAt: '2026-12-01',
        activities: [],
        createdAt: '2026-11-10T10:00:00.000Z'
      },
      {
        id: 'opp-5',
        code: 'CRM-0005',
        originType: 'prospecto',
        companyName: 'ESCRITORIO ALFA SEM DATA',
        segment: 'escritorio',
        contactName: 'BRUNA LIMA',
        stage: 'contato_inicial',
        priority: 'baixa',
        estimatedMonthlyValue: 700,
        activities: [],
        createdAt: '2026-11-29T10:00:00.000Z'
      }
    ];

    // 1. Calculo de indicadores internos do CRM
    const metrics = helpers.calculateCrmMetrics(sampleOpportunities, today);
    assert.strictEqual(metrics.totalCount, 5);
    assert.strictEqual(metrics.openCount, 4, 'Deve contar 4 abertas (exclui fechado_ganho)');
    assert.strictEqual(metrics.negotiationCount, 1, 'Deve contar 1 em negociacao');
    assert.strictEqual(metrics.potentialMonthlyValue, 6200, 'Soma 1800 + 2500 + 1200 + 700 = 6200');
    assert.strictEqual(metrics.overdueFollowUpsCount, 1, 'Apenas opp-1 esta atrasada em aberto');
    assert.strictEqual(metrics.todayFollowUpsCount, 1, 'Apenas opp-2 e para hoje');
    assert.strictEqual(metrics.futureFollowUpsCount, 1);
    assert.strictEqual(metrics.wonCount, 1);

    // 2. Classificacao de status de retorno
    assert.strictEqual(helpers.getCrmFollowUpStatus(sampleOpportunities[0], today), 'atrasado');
    assert.strictEqual(helpers.getCrmFollowUpStatus(sampleOpportunities[1], today), 'hoje');
    assert.strictEqual(helpers.getCrmFollowUpStatus(sampleOpportunities[2], today), 'futuro');
    assert.strictEqual(helpers.getCrmFollowUpStatus(sampleOpportunities[3], today), 'fechado');
    assert.strictEqual(helpers.getCrmFollowUpStatus(sampleOpportunities[4], today), 'sem_data');
    assert.strictEqual(helpers.formatIsoDateBr('2026-12-02'), '02/12/2026');

    // 3. Busca por nome, contato e CNPJ formatado (numerico e alfanumerico)
    const defaults = helpers.createDefaultCrmFilters();
    const byAlphaCnpj = helpers.filterCrmOpportunities(
      sampleOpportunities,
      { ...defaults, searchTerm: '12.ABC.345/01DE-35' },
      today
    );
    assert.deepStrictEqual(byAlphaCnpj.map((o) => o.id), ['opp-1']);

    const byContact = helpers.filterCrmOpportunities(
      sampleOpportunities,
      { ...defaults, searchTerm: 'ricardo' },
      today
    );
    assert.deepStrictEqual(byContact.map((o) => o.id), ['opp-2']);

    // 4. Filtros combinados (segmento + prioridade + retorno + origem)
    const combined = helpers.filterCrmOpportunities(
      sampleOpportunities,
      {
        ...defaults,
        segmentFilter: 'contabilidade',
        priorityFilter: 'alta',
        followUpFilter: 'hoje',
        originFilter: 'empresa_existente'
      },
      today
    );
    assert.deepStrictEqual(combined.map((o) => o.id), ['opp-2']);

    const onlyOverdue = helpers.filterCrmOpportunities(
      sampleOpportunities,
      { ...defaults, followUpFilter: 'atrasados' },
      today
    );
    assert.deepStrictEqual(onlyOverdue.map((o) => o.id), ['opp-1']);

    const onlyProspects = helpers.filterCrmOpportunities(
      sampleOpportunities,
      { ...defaults, originFilter: 'prospecto', stageFilter: 'abertas' },
      today
    );
    assert.deepStrictEqual(onlyProspects.map((o) => o.id), ['opp-1', 'opp-3', 'opp-5']);

    // 5. Agrupamento Kanban e totais por coluna
    const columns = helpers.groupCrmOpportunitiesByStage(sampleOpportunities);
    assert.strictEqual(columns.length, 7);
    const negCol = columns.find((c) => c.stage === 'negociacao');
    assert.strictEqual(negCol.items.length, 1);
    assert.strictEqual(negCol.monthlyTotal, 2500);

    console.log('ALL_CRM_PHASE2_BLOCK2_HELPER_TESTS_PASSED');
  } finally {
    await viteServer.close();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
