const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createServer } = require('vite');

const WORKSPACE_DIR = path.resolve(__dirname, '..');

function getLocalIsoDate(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function hashPass(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function makeValidCnpj(base12) {
  const clean = String(base12).toUpperCase().replace(/[^0-9A-Z]/g, '');
  const calc = (vals, weights) => {
    let s = 0;
    for (let i = 0; i < weights.length; i += 1) s += vals[i] * weights[i];
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const vals = clean.split('').map((c) => c.charCodeAt(0) - 48);
  const d1 = calc(vals, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = calc([...vals, d1], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${clean}${d1}${d2}`;
}

function httpRequest(baseUrl, method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(reqPath, baseUrl);
    const payload = body !== null && body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      urlObj,
      {
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers
        }
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            parsed = raw;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function createIsolatedEnv(tempDir) {
  const childEnv = { ...process.env };
  const cloudVars = [
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_ANON_KEY',
    'DATABASE_URL',
    'POSTGRES_URL',
    'DIRECT_URL',
    'POSTGRES_HOST',
    'POSTGRES_USER',
    'POSTGRES_PASSWORD',
    'POSTGRES_DATABASE',
    'PGHOST',
    'PGUSER',
    'PGPASSWORD',
    'PGDATABASE',
    'JWT_SECRET',
    'ADMIN_INITIAL_PASSWORD',
    'PORT',
    'VERCEL',
    'VERCEL_ENV'
  ];
  for (const key of cloudVars) delete childEnv[key];
  childEnv.NODE_ENV = 'test';
  childEnv.DOTENV_CONFIG_PATH = '';
  childEnv.DATA_DIR = tempDir;
  childEnv.DISABLE_AUTO_LISTEN = 'true';
  childEnv.DISABLE_BACKGROUND_JOBS = 'true';
  return childEnv;
}

function runWorkerSubprocess(flag, tempDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, flag], {
      cwd: WORKSPACE_DIR,
      env: { ...createIsolatedEnv(tempDir), TEST_TEMP_DIR: tempDir }
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function testPureHelpers() {
  const cjs = require('../server/receivableHelpers');
  const viteServer = await createServer({
    root: WORKSPACE_DIR,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent'
  });

  try {
    const reportHelpers = await viteServer.ssrLoadModule('/src/utils/reportHelpers.ts');
    const receivableHelpers = await viteServer.ssrLoadModule('/src/utils/receivableHelpers.ts');

    // 1. Correção YYYY-MM-DD em UTC-3 (dia 1 do mês NÃO pode cair no mês anterior)
    const refNow = new Date(2026, 11, 3, 12, 0, 0, 0); // 2026-12-03 local
    assert.strictEqual(
      reportHelpers.isDateInPeriod('2026-12-01', 'mensal', { selectedMonth: '2026-12', now: refNow }),
      true
    );
    assert.strictEqual(
      reportHelpers.isDateInPeriod('2026-12-01', 'mensal', { selectedMonth: '2026-11', now: refNow }),
      false
    );
    assert.strictEqual(
      reportHelpers.isDateInPeriod('2026-12-01', 'diario', { selectedDate: '2026-12-01', now: refNow }),
      true
    );
    assert.strictEqual(
      reportHelpers.isDateInPeriod('2026-12-01', 'semanal', { now: refNow }),
      true
    );
    assert.strictEqual(
      reportHelpers.isDateInPeriod('2026-12-01', 'anual', { selectedYear: '2026', now: refNow }),
      true
    );
    assert.strictEqual(
      reportHelpers.isDateInPeriod('2025-12-31', 'anual', { selectedYear: '2026', now: refNow }),
      false
    );

    // 2. Deduplicação de eventId + precisão em centavos no backend e no frontend
    const duplicatedEvents = [
      {
        eventId: 'evt-dup-1',
        paymentId: 'pay-1',
        receivableId: 'rcv-1',
        receivableCode: 'COB-00001',
        companyId: 'c1',
        companyName: 'EMPRESA A',
        companyNameSnapshot: 'EMPRESA A',
        contractId: 'ctr-1',
        contractCode: 'CTR-0001',
        contractTitle: 'Mensalidade',
        referenceMonth: '2026-12',
        receivableStatus: 'pago_parcial',
        effectiveDate: '2026-12-01',
        eventType: 'recebimento',
        amount: 333.33,
        paymentMethod: 'pix',
        actor: 'admin',
        timestamp: '2026-12-01T10:00:00.000Z'
      },
      {
        eventId: 'evt-dup-1', // duplicado intencional
        paymentId: 'pay-1',
        receivableId: 'rcv-1',
        receivableCode: 'COB-00001',
        companyId: 'c1',
        companyName: 'EMPRESA A',
        companyNameSnapshot: 'EMPRESA A',
        contractId: 'ctr-1',
        contractCode: 'CTR-0001',
        contractTitle: 'Mensalidade',
        referenceMonth: '2026-12',
        receivableStatus: 'pago_parcial',
        effectiveDate: '2026-12-01',
        eventType: 'recebimento',
        amount: 333.33,
        paymentMethod: 'pix',
        actor: 'admin',
        timestamp: '2026-12-01T10:00:00.000Z'
      },
      {
        eventId: 'evt-2',
        paymentId: 'pay-2',
        receivableId: 'rcv-1',
        receivableCode: 'COB-00001',
        companyId: 'c1',
        companyName: 'EMPRESA A',
        companyNameSnapshot: 'EMPRESA A',
        contractId: 'ctr-1',
        contractCode: 'CTR-0001',
        contractTitle: 'Mensalidade',
        referenceMonth: '2026-12',
        receivableStatus: 'pago',
        effectiveDate: '2026-12-02',
        eventType: 'recebimento',
        amount: 666.67,
        paymentMethod: 'boleto',
        actor: 'admin',
        timestamp: '2026-12-02T11:00:00.000Z'
      },
      {
        eventId: 'evt-rev-1',
        paymentId: 'pay-2',
        receivableId: 'rcv-1',
        receivableCode: 'COB-00001',
        companyId: 'c1',
        companyName: 'EMPRESA A',
        companyNameSnapshot: 'EMPRESA A',
        contractId: 'ctr-1',
        contractCode: 'CTR-0001',
        contractTitle: 'Mensalidade',
        referenceMonth: '2026-12',
        receivableStatus: 'pago_parcial',
        effectiveDate: '2026-12-03',
        eventType: 'estorno',
        amount: -666.67,
        paymentMethod: 'boleto',
        actor: 'admin',
        reason: 'Estorno teste',
        timestamp: '2026-12-03T15:00:00.000Z'
      }
    ];

    const filteredDre = reportHelpers.filterContractReceivableEventsInPeriod(
      duplicatedEvents,
      'mensal',
      { selectedMonth: '2026-12', now: refNow }
    );
    assert.strictEqual(filteredDre.length, 3);
    const dreSummary = reportHelpers.summarizeContractReceivableEvents(filteredDre);
    assert.strictEqual(dreSummary.receiptsCount, 2);
    assert.strictEqual(dreSummary.receiptsTotal, 1000);
    assert.strictEqual(dreSummary.reversalsCount, 1);
    assert.strictEqual(dreSummary.reversalsTotal, 666.67);
    assert.strictEqual(dreSummary.netRealizedTotal, 333.33);

    // Deduplicação em receivableHelpers TS e CJS calculateRealizedReceivablesSummary
    const fakeRcv = [
      {
        id: 'rcv-x',
        status: 'pago_parcial',
        originalAmount: 100,
        dueDate: '2026-12-10',
        financialEvents: [
          { id: 'e1', type: 'recebimento', effectiveDate: '2026-12-01', amount: 0.1 },
          { id: 'e1', type: 'recebimento', effectiveDate: '2026-12-01', amount: 0.1 },
          { id: 'e2', type: 'recebimento', effectiveDate: '2026-12-02', amount: 0.2 }
        ],
        payments: []
      }
    ];
    assert.strictEqual(cjs.calculateRealizedReceivablesSummary(fakeRcv).netRealizedTotal, 0.3);
    assert.strictEqual(
      receivableHelpers.calculateRealizedReceivablesSummary(fakeRcv).netRealizedTotal,
      0.3
    );

    console.log('HELPERS_BLOCK352_OK');
  } finally {
    await viteServer.close();
  }
}

function seedIsolatedDatabase(tempDir) {
  const now = new Date();
  const todayLocal = getLocalIsoDate(now);
  const currentMonth = todayLocal.slice(0, 7);
  const [yr, mo] = currentMonth.split('-').map(Number);
  const prevDate = new Date(yr, mo - 2, 15, 12, 0, 0, 0);
  const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0, 0);
  const yesterdayIso = getLocalIsoDate(yesterday);
  const dayOneIso = `${currentMonth}-01`;
  const todayUtcPrefix = new Date().toISOString().substring(0, 10);

  const db = {
    users: [
      {
        id: 'u-admin',
        username: 'admin',
        name: 'Admin',
        role: 'admin',
        active: true,
        passwordHash: hashPass('Admin#2026'),
        permissions: {
          dashboard: true,
          expenses: true,
          reports: true,
          companies: true
        }
      },
      {
        id: 'u-rep-only',
        username: 'rep_only',
        name: 'Somente Relatorios',
        role: 'operador',
        active: true,
        passwordHash: hashPass('Rep#2026'),
        permissions: {
          dashboard: true,
          reports: true,
          expenses: false,
          companies: false
        }
      },
      {
        id: 'u-exp-only',
        username: 'exp_only',
        name: 'Somente Financeiro',
        role: 'operador',
        active: true,
        passwordHash: hashPass('Exp#2026'),
        permissions: {
          dashboard: true,
          reports: false,
          expenses: true,
          companies: true
        }
      },
      {
        id: 'u-restricted',
        username: 'restricted',
        name: 'Operador Sem Fin/Rel',
        role: 'operador',
        active: true,
        passwordHash: hashPass('Rest#2026'),
        permissions: {
          dashboard: true,
          reports: false,
          expenses: false,
          companies: false
        }
      },
      {
        id: 'u-legacy',
        username: 'legacy_op',
        name: 'Operador Legado',
        role: 'operador',
        active: true,
        passwordHash: hashPass('Leg#2026')
      }
    ],
    companies: [
      {
        id: 'comp-alfa',
        cnpj: makeValidCnpj('111111110001'),
        corporateName: 'ALFA SOLUCOES LTDA',
        tradeName: 'ALFA SOLUCOES',
        planStatus: 'ativo',
        planValue: 5000, // MRR legado alto para garantir que NAO entra em DRE/Dashboard
        active: true
      }
    ],
    companyContracts: [
      {
        id: 'ctr-a',
        code: 'CTR-0001',
        companyId: 'comp-alfa',
        companyNameSnapshot: 'ALFA SOLUCOES',
        title: 'Suporte Empresarial',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 1000,
        billingDay: 28,
        startDate: `${prevMonth}-01`,
        includedServicesSnapshot: [],
        history: []
      },
      {
        id: 'ctr-b',
        code: 'CTR-0002',
        companyId: 'comp-alfa',
        companyNameSnapshot: 'ALFA SOLUCOES',
        title: 'Monitoramento Extra',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 800,
        billingDay: 10,
        startDate: `${prevMonth}-01`,
        includedServicesSnapshot: [],
        history: []
      }
    ],
    receivables: [
      // Cobrança quitada no mês anterior (para testar estorno em mês posterior)
      {
        id: 'rcv-prev',
        code: 'COB-PREV-0001',
        contractId: 'ctr-a',
        companyId: 'comp-alfa',
        contractCodeSnapshot: 'CTR-0001',
        contractTitleSnapshot: 'Suporte Empresarial',
        companyNameSnapshot: 'ALFA SOLUCOES',
        billingPeriodKey: prevMonth,
        referenceMonth: prevMonth,
        billingCycleSnapshot: 'mensal',
        originalAmount: 400,
        paidAmount: 400,
        remainingBalance: 0,
        dueDate: `${prevMonth}-20`,
        issueDate: `${prevMonth}-01`,
        status: 'pago',
        payments: [
          {
            id: 'pay-prev-1',
            receivableId: 'rcv-prev',
            amount: 400,
            paymentDate: `${prevMonth}-15`,
            paymentMethod: 'pix',
            status: 'confirmado',
            recordedBy: 'admin',
            recordedAt: `${prevMonth}-15T12:00:00.000Z`
          }
        ],
        financialEvents: [
          {
            id: 'evt-prev-1',
            receivableId: 'rcv-prev',
            paymentId: 'pay-prev-1',
            type: 'recebimento',
            effectiveDate: `${prevMonth}-15`,
            amount: 400,
            paymentMethod: 'pix',
            actor: 'admin',
            timestamp: `${prevMonth}-15T12:00:00.000Z`
          }
        ],
        history: [],
        createdBy: 'admin',
        createdAt: `${prevMonth}-01T10:00:00.000Z`,
        updatedAt: `${prevMonth}-15T12:00:00.000Z`
      },
      // Cobrança vencida em aberto (dueDate = ontem local -> nunca entra na receita realizada)
      {
        id: 'rcv-overdue',
        code: 'COB-OVD-0002',
        contractId: 'ctr-b',
        companyId: 'comp-alfa',
        contractCodeSnapshot: 'CTR-0002',
        contractTitleSnapshot: 'Monitoramento Extra',
        companyNameSnapshot: 'ALFA SOLUCOES',
        billingPeriodKey: prevMonth,
        referenceMonth: prevMonth,
        billingCycleSnapshot: 'mensal',
        originalAmount: 800,
        paidAmount: 0,
        remainingBalance: 800,
        dueDate: yesterdayIso,
        issueDate: `${prevMonth}-01`,
        status: 'em_aberto',
        payments: [],
        financialEvents: [],
        history: [],
        createdBy: 'admin',
        createdAt: `${prevMonth}-01T10:00:00.000Z`,
        updatedAt: `${prevMonth}-01T10:00:00.000Z`
      }
    ],
    sales: [
      {
        id: 'sale-today-1',
        number: 1,
        total: 150,
        status: 'concluida',
        paymentMethod: 'PIX',
        createdAt: `${todayUtcPrefix}T14:00:00.000Z`,
        items: []
      }
    ],
    workOrders: [
      {
        id: 'os-month-1',
        number: 1001,
        total: 250,
        status: 'entregue',
        deliveredDate: `${todayUtcPrefix}T15:00:00.000Z`,
        items: []
      }
    ],
    customers: [],
    products: [],
    services: [],
    quotes: [],
    expenses: [],
    sellers: [],
    companyPlans: [],
    companyEquipments: [],
    companyMaintenances: [],
    crmOpportunities: []
  };

  const lastDayPrev = String(new Date(yr, mo - 1, 0).getDate()).padStart(2, '0');
  const lastDayCurr = String(new Date(yr, mo, 0).getDate()).padStart(2, '0');

  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(db, null, 2), 'utf8');
  return { todayLocal, currentMonth, prevMonth, dayOneIso, lastDayPrev, lastDayCurr };
}

async function runStage1(tempDir) {
  const { todayLocal, currentMonth, prevMonth, dayOneIso, lastDayPrev, lastDayCurr } = seedIsolatedDatabase(tempDir);
  process.env.DATA_DIR = tempDir;
  process.env.DISABLE_AUTO_LISTEN = 'true';
  process.env.DISABLE_BACKGROUND_JOBS = 'true';

  const app = require(path.join(WORKSPACE_DIR, 'server', 'index.js'));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const login = async (username, password) => {
      const r = await httpRequest(baseUrl, 'POST', '/api/auth/login', { username, password });
      assert.strictEqual(r.status, 200);
      return { Authorization: `Bearer ${r.body.token}` };
    };

    const adminHeaders = await login('admin', 'Admin#2026');
    const repOnlyHeaders = await login('rep_only', 'Rep#2026');
    const expOnlyHeaders = await login('exp_only', 'Exp#2026');
    const restrictedHeaders = await login('restricted', 'Rest#2026');
    const legacyHeaders = await login('legacy_op', 'Leg#2026');

    // 1. Permissões iniciais e preservação de Vendas + OS (150 + 250 = 400) e MRR legado excluído
    const dashAdmin0 = await httpRequest(
      baseUrl,
      'GET',
      `/api/dashboard?asOfDate=${todayLocal}`,
      null,
      adminHeaders
    );
    assert.strictEqual(dashAdmin0.status, 200);
    assert.strictEqual(dashAdmin0.body.metrics.todaySalesTotal, 150);
    assert.strictEqual(dashAdmin0.body.metrics.monthRevenueTotal, 400);
    assert.strictEqual(dashAdmin0.body.metrics.contractsRealizedMonthTotal, 0);
    assert.strictEqual(dashAdmin0.body.metrics.contractsOpenTotal, 800);
    assert.strictEqual(dashAdmin0.body.metrics.contractsOpenCount, 1);
    assert.strictEqual(dashAdmin0.body.metrics.contractsOverdueTotal, 800);
    assert.strictEqual(dashAdmin0.body.metrics.contractsOverdueCount, 1);

    // rep_only: NÃO acessa /api/receivables (403), acessa DRE (200), Dashboard oculta inadimplência
    assert.strictEqual(
      (await httpRequest(baseUrl, 'GET', '/api/receivables', null, repOnlyHeaders)).status,
      403
    );
    const dreRepOnly = await httpRequest(
      baseUrl,
      'GET',
      '/api/reports/contract-receivables',
      null,
      repOnlyHeaders
    );
    assert.strictEqual(dreRepOnly.status, 200);
    const dashRepOnly = await httpRequest(
      baseUrl,
      'GET',
      `/api/dashboard?asOfDate=${todayLocal}`,
      null,
      repOnlyHeaders
    );
    assert.strictEqual(dashRepOnly.status, 200);
    assert.deepStrictEqual(dashRepOnly.body.metrics.contractsAccess, {
      canViewRealized: true,
      canViewReceivablesStatus: false
    });
    assert.strictEqual(dashRepOnly.body.metrics.contractsRealizedMonthTotal, 0);
    assert.strictEqual(dashRepOnly.body.metrics.contractsOpenTotal, null);
    assert.strictEqual(dashRepOnly.body.metrics.contractsOverdueTotal, null);
    assert.strictEqual(dashRepOnly.body.metrics.contractsOverdueCount, null);

    // exp_only: acessa DRE (200) e ambos blocos do Dashboard
    assert.strictEqual(
      (await httpRequest(baseUrl, 'GET', '/api/reports/contract-receivables', null, expOnlyHeaders))
        .status,
      200
    );

    // restricted (reports=false, expenses=false): DRE -> 403; Dashboard protege indicadores financeiros e zera/oculta contratuais
    const dreRestricted = await httpRequest(
      baseUrl,
      'GET',
      '/api/reports/contract-receivables',
      null,
      restrictedHeaders
    );
    assert.strictEqual(dreRestricted.status, 403);
    assert.strictEqual(dreRestricted.body.code, 'FORBIDDEN_REPORTS_OR_EXPENSES_PERMISSION');

    const dashRestricted = await httpRequest(
      baseUrl,
      'GET',
      `/api/dashboard?asOfDate=${todayLocal}`,
      null,
      restrictedHeaders
    );
    assert.strictEqual(dashRestricted.status, 200);
    assert.strictEqual(dashRestricted.body.metrics.todaySalesTotal, null);
    assert.strictEqual(dashRestricted.body.metrics.monthRevenueTotal, null);
    assert.strictEqual(dashRestricted.body.metrics.todaySalesCount, 1);
    assert.deepStrictEqual(dashRestricted.body.metrics.contractsAccess, {
      canViewRealized: false,
      canViewReceivablesStatus: false
    });
    assert.strictEqual(dashRestricted.body.metrics.contractsRealizedMonthTotal, null);
    assert.strictEqual(dashRestricted.body.metrics.contractsOpenTotal, null);

    // Usuário legado sem permissions -> compatibilidade total
    assert.strictEqual(
      (await httpRequest(baseUrl, 'GET', '/api/reports/contract-receivables', null, legacyHeaders))
        .status,
      200
    );
    const dashLegacy = await httpRequest(
      baseUrl,
      'GET',
      `/api/dashboard?asOfDate=${todayLocal}`,
      null,
      legacyHeaders
    );
    assert.deepStrictEqual(dashLegacy.body.metrics.contractsAccess, {
      canViewRealized: true,
      canViewReceivablesStatus: true
    });

    // Validação de parâmetros inválidos na API de DRE
    assert.strictEqual(
      (
        await httpRequest(
          baseUrl,
          'GET',
          '/api/reports/contract-receivables?startDate=2026-99-01',
          null,
          adminHeaders
        )
      ).status,
      400
    );

    // 2. Emitir nova cobrança (R$ 1000.00 no mês atual) -> NÃO gera receita realizada
    const genRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/generate',
      { targetMonth: currentMonth, contractId: 'ctr-a', issueDate: dayOneIso },
      adminHeaders
    );
    assert.strictEqual(genRes.status, 201);
    const newRcv = genRes.body.receivables[0];

    const dashAfterGen = await httpRequest(
      baseUrl,
      'GET',
      `/api/dashboard?asOfDate=${todayLocal}`,
      null,
      adminHeaders
    );
    assert.strictEqual(dashAfterGen.body.metrics.monthRevenueTotal, 400);
    assert.strictEqual(dashAfterGen.body.metrics.contractsRealizedMonthTotal, 0);
    assert.strictEqual(dashAfterGen.body.metrics.contractsOpenTotal, 1800);
    assert.strictEqual(dashAfterGen.body.metrics.contractsOpenCount, 2);

    // 3. Cancelar cobrança vencida sem pagamento (rcv-overdue) -> sai de em aberto/vencidas, 0 em realizada
    const cancelRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/rcv-overdue/cancel',
      { reason: 'Cancelamento teste B352' },
      { ...adminHeaders, 'x-admin-password': encodeURIComponent('Admin#2026') }
    );
    assert.strictEqual(cancelRes.status, 200);

    const dashAfterCancel = await httpRequest(
      baseUrl,
      'GET',
      `/api/dashboard?asOfDate=${todayLocal}`,
      null,
      adminHeaders
    );
    assert.strictEqual(dashAfterCancel.body.metrics.contractsOpenTotal, 1000);
    assert.strictEqual(dashAfterCancel.body.metrics.contractsOverdueTotal, 0);
    assert.strictEqual(dashAfterCancel.body.metrics.contractsOverdueCount, 0);
    assert.strictEqual(dashAfterCancel.body.metrics.contractsRealizedMonthTotal, 0);

    // 4. Múltiplos pagamentos na mesma cobrança (333.33 no dia 1 + 666.67 hoje) -> R$ 1000.00 sem duplicidade
    const pay1Res = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${newRcv.id}/payments`,
      { amount: 333.33, paymentDate: dayOneIso, paymentMethod: 'pix' },
      adminHeaders
    );
    assert.strictEqual(pay1Res.status, 200);

    const pay2Res = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${newRcv.id}/payments`,
      { amount: 666.67, paymentDate: todayLocal, paymentMethod: 'boleto' },
      adminHeaders
    );
    assert.strictEqual(pay2Res.status, 200);
    const pay2Id = pay2Res.body.payments[1].id;

    const dashAfterPays = await httpRequest(
      baseUrl,
      'GET',
      `/api/dashboard?asOfDate=${todayLocal}`,
      null,
      adminHeaders
    );
    assert.strictEqual(dashAfterPays.body.metrics.monthRevenueTotal, 400); // Legado preservado!
    assert.strictEqual(dashAfterPays.body.metrics.contractsRealizedTodayTotal, 666.67);
    assert.strictEqual(dashAfterPays.body.metrics.contractsRealizedMonthTotal, 1000);
    assert.strictEqual(dashAfterPays.body.metrics.contractsOpenTotal, 0);

    // 5. Estorno no MESMO mês (estornar 666.67 hoje -> hoje = 0, mês = 333.33)
    const revSameMonth = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${newRcv.id}/payments/${pay2Id}/reverse`,
      { reason: 'Estorno mesmo mes', reversalDate: todayLocal },
      { ...adminHeaders, 'x-admin-password': encodeURIComponent('Admin#2026') }
    );
    assert.strictEqual(revSameMonth.status, 200);

    const dashAfterSameRev = await httpRequest(
      baseUrl,
      'GET',
      `/api/dashboard?asOfDate=${todayLocal}`,
      null,
      adminHeaders
    );
    assert.strictEqual(dashAfterSameRev.body.metrics.contractsRealizedTodayTotal, 0);
    assert.strictEqual(dashAfterSameRev.body.metrics.contractsRealizedMonthTotal, 333.33);
    assert.strictEqual(dashAfterSameRev.body.metrics.contractsRealizedMonthReceiptsTotal, 1000);
    assert.strictEqual(dashAfterSameRev.body.metrics.contractsRealizedMonthReversalsTotal, 666.67);
    assert.strictEqual(dashAfterSameRev.body.metrics.contractsOpenTotal, 666.67);

    // 6. Estorno em MÊS POSTERIOR (estornar pay-prev-1 de prevMonth na data dayOneIso do mês atual)
    const revCrossMonth = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/rcv-prev/payments/pay-prev-1/reverse',
      { reason: 'Estorno mes posterior', reversalDate: dayOneIso },
      { ...adminHeaders, 'x-admin-password': encodeURIComponent('Admin#2026') }
    );
    assert.strictEqual(revCrossMonth.status, 200);

    // Verificar que o mês anterior NÃO foi reescrito (continua +400.00!)
    const drePrevMonth = await httpRequest(
      baseUrl,
      'GET',
      `/api/reports/contract-receivables?startDate=${prevMonth}-01&endDate=${prevMonth}-${lastDayPrev}`,
      null,
      adminHeaders
    );
    assert.strictEqual(drePrevMonth.status, 200);
    assert.strictEqual(drePrevMonth.body.summary.receiptsTotal, 400);
    assert.strictEqual(drePrevMonth.body.summary.reversalsTotal, 0);
    assert.strictEqual(drePrevMonth.body.summary.netRealizedTotal, 400);

    // Verificar mês atual: +1000 recebidos, -1066.67 estornados (666.67 + 400) = -66.67 líquido
    const dreCurrMonth = await httpRequest(
      baseUrl,
      'GET',
      `/api/reports/contract-receivables?startDate=${dayOneIso}&endDate=${currentMonth}-${lastDayCurr}`,
      null,
      adminHeaders
    );
    assert.strictEqual(dreCurrMonth.status, 200);
    assert.strictEqual(dreCurrMonth.body.summary.receiptsTotal, 1000);
    assert.strictEqual(dreCurrMonth.body.summary.reversalsTotal, 1066.67);
    assert.strictEqual(dreCurrMonth.body.summary.netRealizedTotal, -66.67);

    // Conferir rastreabilidade individual de evento
    const prevRevEvt = dreCurrMonth.body.events.find((e) => e.receivableCode === 'COB-PREV-0001');
    assert.ok(prevRevEvt);
    assert.strictEqual(prevRevEvt.eventType, 'estorno');
    assert.strictEqual(prevRevEvt.amount, -400);
    assert.strictEqual(prevRevEvt.effectiveDate, dayOneIso);
    assert.strictEqual(prevRevEvt.contractCode, 'CTR-0001');
    assert.strictEqual(prevRevEvt.companyName, 'ALFA SOLUCOES');

    console.log('Stage 1 (API, Permissões, Parcial/Total, Estorno Mesmo Mês & Mês Posterior, Não-Duplicidade): OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runStage2(tempDir) {
  process.env.DATA_DIR = tempDir;
  process.env.DISABLE_AUTO_LISTEN = 'true';
  process.env.DISABLE_BACKGROUND_JOBS = 'true';

  const todayLocal = getLocalIsoDate(new Date());
  const app = require(path.join(WORKSPACE_DIR, 'server', 'index.js'));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const login = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: 'admin',
      password: 'Admin#2026'
    });
    const headers = { Authorization: `Bearer ${login.body.token}` };

    const dash = await httpRequest(
      baseUrl,
      'GET',
      `/api/dashboard?asOfDate=${todayLocal}`,
      null,
      headers
    );
    assert.strictEqual(dash.status, 200);
    assert.strictEqual(dash.body.metrics.monthRevenueTotal, 400);
    assert.strictEqual(dash.body.metrics.contractsRealizedMonthTotal, -66.67);
    assert.strictEqual(dash.body.metrics.contractsOpenTotal, 1066.67); // 666.67 (mês atual) + 400 (rcv-prev estornada)
    assert.strictEqual(dash.body.metrics.contractsOpenCount, 2);
    assert.strictEqual(dash.body.metrics.contractsOverdueTotal, 400);
    assert.strictEqual(dash.body.metrics.contractsOverdueCount, 1);

    console.log('Stage 2 (Persistência após recarga em processo limpo): OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function main() {
  const mode = process.argv[2];
  if (mode === '--stage1') {
    await runStage1(process.env.TEST_TEMP_DIR);
    return;
  }
  if (mode === '--stage2') {
    await runStage2(process.env.TEST_TEMP_DIR);
    return;
  }

  await testPureHelpers();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-b352-int-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);
  try {
    const s1 = await runWorkerSubprocess('--stage1', tempDir);
    if (s1.stdout) process.stdout.write(s1.stdout);
    if (s1.stderr) process.stderr.write(s1.stderr);
    assert.strictEqual(s1.code, 0, `Stage 1 falhou com exit ${s1.code}`);

    const s2 = await runWorkerSubprocess('--stage2', tempDir);
    if (s2.stdout) process.stdout.write(s2.stdout);
    if (s2.stderr) process.stderr.write(s2.stderr);
    assert.strictEqual(s2.code, 0, `Stage 2 falhou com exit ${s2.code}`);

    console.log('ALL_BLOCK352_INTEGRATION_TESTS_PASSED');
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error('FALHA EM test_companies_contracts_receivables_integration_block352:', err);
  process.exit(1);
});
