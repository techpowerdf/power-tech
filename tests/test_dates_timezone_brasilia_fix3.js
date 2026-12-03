const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createServer } = require('vite');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const ADMIN_USER = 'fix3_tz_admin';
const ADMIN_PASS = 'Fix3Tz#2026';

// Hook deterministico de relogio para subprocessos de teste
if (process.env.TEST_FIXED_NOW_ISO) {
  const fixedMs = new Date(process.env.TEST_FIXED_NOW_ISO).getTime();
  const RealDate = Date;
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) {
        super(fixedMs);
      } else {
        super(...args);
      }
    }
    static now() {
      return fixedMs;
    }
  }
  MockDate.UTC = RealDate.UTC;
  MockDate.parse = RealDate.parse;
  global.Date = MockDate;
}

function hashPass(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function httpRequest(baseUrl, method, routePath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(routePath, baseUrl);
    const payload = body !== null && body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      target,
      {
        method,
        headers: {
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
            : {}),
          ...headers
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {
            json = { raw };
          }
          resolve({ status: res.statusCode, body: json });
        });
      }
    );
    req.setTimeout(15000, () => req.destroy(new Error(`Timeout em ${method} ${routePath}`)));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function createIsolatedEnv(tempDir, tzName, fixedNowIso) {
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
  childEnv.TEST_TEMP_DIR = tempDir;
  childEnv.TZ = tzName;
  if (fixedNowIso) childEnv.TEST_FIXED_NOW_ISO = fixedNowIso;
  else delete childEnv.TEST_FIXED_NOW_ISO;
  return childEnv;
}

function seedBoundaryDatabase(tempDir) {
  const seeded = {
    users: [
      {
        id: 'usr-tz-admin',
        username: ADMIN_USER,
        name: 'Admin Timezone',
        role: 'admin',
        active: true,
        passwordHash: hashPass(ADMIN_PASS),
        permissions: { dashboard: true, companies: true, expenses: true, reports: true },
        createdAt: '2025-12-01T10:00:00.000Z'
      }
    ],
    companies: [
      {
        id: 'comp-tz-1',
        cnpj: '12345678000195',
        corporateName: 'EMPRESA FUSO BRASILIA LTDA',
        tradeName: 'EMPRESA FUSO',
        planStatus: 'ativo',
        planValue: 1000,
        active: true,
        createdAt: '2025-12-01T10:00:00.000Z'
      }
    ],
    companyContracts: [
      {
        id: 'ctr-tz-1',
        code: 'CTR-TZ-01',
        companyId: 'comp-tz-1',
        companyNameSnapshot: 'EMPRESA FUSO',
        title: 'Contrato Fuso Brasilia',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 500,
        billingDay: 10,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T12:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T12:00:00.000Z',
        updatedAt: '2026-01-01T12:00:00.000Z',
        history: []
      }
    ],
    receivables: [
      {
        id: 'rcv-due-today',
        code: 'REC-HOJE',
        contractId: 'ctr-tz-1',
        companyId: 'comp-tz-1',
        contractCodeSnapshot: 'CTR-TZ-01',
        contractTitleSnapshot: 'Contrato Fuso Brasilia',
        companyNameSnapshot: 'EMPRESA FUSO',
        billingPeriodKey: '2026-03-TODAY',
        referenceMonth: '2026-03',
        billingCycleSnapshot: 'mensal',
        originalAmount: 200,
        paidAmount: 0,
        remainingBalance: 200,
        dueDate: '2026-03-31',
        issueDate: '2026-03-01',
        status: 'em_aberto',
        payments: [],
        financialEvents: [],
        history: [],
        createdAt: '2026-03-01T12:00:00.000Z',
        updatedAt: '2026-03-01T12:00:00.000Z'
      },
      {
        id: 'rcv-due-tomorrow',
        code: 'REC-AMANHA',
        contractId: 'ctr-tz-1',
        companyId: 'comp-tz-1',
        contractCodeSnapshot: 'CTR-TZ-01',
        contractTitleSnapshot: 'Contrato Fuso Brasilia',
        companyNameSnapshot: 'EMPRESA FUSO',
        billingPeriodKey: '2026-04-TMR',
        referenceMonth: '2026-04',
        billingCycleSnapshot: 'mensal',
        originalAmount: 300,
        paidAmount: 0,
        remainingBalance: 300,
        dueDate: '2026-04-01',
        issueDate: '2026-03-15',
        status: 'em_aberto',
        payments: [],
        financialEvents: [],
        history: [],
        createdAt: '2026-03-15T12:00:00.000Z',
        updatedAt: '2026-03-15T12:00:00.000Z'
      },
      {
        id: 'rcv-overdue',
        code: 'REC-VENCIDA',
        contractId: 'ctr-tz-1',
        companyId: 'comp-tz-1',
        contractCodeSnapshot: 'CTR-TZ-01',
        contractTitleSnapshot: 'Contrato Fuso Brasilia',
        companyNameSnapshot: 'EMPRESA FUSO',
        billingPeriodKey: '2026-03-OVER',
        referenceMonth: '2026-03',
        billingCycleSnapshot: 'mensal',
        originalAmount: 450,
        paidAmount: 0,
        remainingBalance: 450,
        dueDate: '2026-03-30',
        issueDate: '2026-03-01',
        status: 'em_aberto',
        payments: [],
        financialEvents: [],
        history: [],
        createdAt: '2026-03-01T12:00:00.000Z',
        updatedAt: '2026-03-01T12:00:00.000Z'
      },
      {
        id: 'rcv-paid-cross',
        code: 'REC-EVENTOS',
        contractId: 'ctr-tz-1',
        companyId: 'comp-tz-1',
        contractCodeSnapshot: 'CTR-TZ-01',
        contractTitleSnapshot: 'Contrato Fuso Brasilia',
        companyNameSnapshot: 'EMPRESA FUSO',
        billingPeriodKey: '2026-03-EVT',
        referenceMonth: '2026-03',
        billingCycleSnapshot: 'mensal',
        originalAmount: 500,
        paidAmount: 0,
        remainingBalance: 500,
        dueDate: '2026-04-10',
        issueDate: '2026-03-01',
        status: 'em_aberto',
        payments: [
          {
            id: 'pay-rev-cross',
            receivableId: 'rcv-paid-cross',
            amount: 500,
            paymentDate: '2026-03-31',
            paymentMethod: 'pix',
            status: 'estornado',
            recordedAt: '2026-04-01T02:10:00.000Z',
            reversedAt: '2026-04-01T03:20:00.000Z',
            reversalDate: '2026-04-01'
          }
        ],
        financialEvents: [
          {
            id: 'fevt-pay-mar31',
            type: 'recebimento',
            receivableId: 'rcv-paid-cross',
            paymentId: 'pay-rev-cross',
            amount: 500,
            effectiveDate: '2026-03-31',
            paymentMethod: 'pix',
            timestamp: '2026-04-01T02:10:00.000Z'
          },
          {
            id: 'fevt-rev-apr01',
            type: 'estorno',
            receivableId: 'rcv-paid-cross',
            paymentId: 'pay-rev-cross',
            amount: -500,
            effectiveDate: '2026-04-01',
            paymentMethod: 'pix',
            reason: 'Estorno em 01/04',
            timestamp: '2026-04-01T03:20:00.000Z'
          }
        ],
        history: [],
        createdAt: '2026-03-01T12:00:00.000Z',
        updatedAt: '2026-04-01T03:20:00.000Z'
      }
    ],
    sales: [
      {
        id: 'sale-brt-mar31-late',
        number: 101,
        total: 150,
        status: 'concluida',
        // 31/03/2026 23:10 em Brasilia -> 01/04/2026 02:10 UTC!
        createdAt: '2026-04-01T02:10:00.000Z'
      },
      {
        id: 'sale-brt-mar31-noon',
        number: 102,
        total: 50,
        status: 'concluida',
        createdAt: '2026-03-31T15:00:00.000Z'
      },
      {
        id: 'sale-brt-apr01-early',
        number: 103,
        total: 90,
        status: 'concluida',
        // 01/04/2026 00:05 em Brasilia -> 01/04/2026 03:05 UTC
        createdAt: '2026-04-01T03:05:00.000Z'
      },
      {
        id: 'sale-brt-nye-late',
        number: 104,
        total: 320,
        status: 'concluida',
        // 31/12/2025 23:15 em Brasilia -> 01/01/2026 02:15 UTC!
        createdAt: '2026-01-01T02:15:00.000Z'
      }
    ],
    workOrders: [
      {
        id: 'os-brt-mar31-late',
        number: 201,
        total: 400,
        status: 'entregue',
        // Data civil pura no ultimo dia de marco
        deliveredDate: '2026-03-31',
        entryDate: '2026-03-30T14:00:00.000Z',
        createdAt: '2026-03-30T14:00:00.000Z'
      },
      {
        id: 'os-brt-apr01-early',
        number: 202,
        total: 120,
        status: 'entregue',
        // Instant 00:15 BRT de 01/04
        deliveredDate: '2026-04-01T03:15:00.000Z',
        entryDate: '2026-03-31T14:00:00.000Z',
        createdAt: '2026-03-31T14:00:00.000Z'
      }
    ],
    expenses: [
      {
        id: 'exp-due-today-mar31',
        description: 'ALUGUEL MARCO',
        amount: 800,
        date: '2026-03-01',
        dueDate: '2026-03-31',
        status: 'pendente',
        createdAt: '2026-03-01T14:00:00.000Z'
      }
    ],
    storeSettings: { companyName: 'Power Tech TZ Test' }
  };

  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(seeded, null, 2), 'utf8');
}

function runSubprocess(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, ...args], {
      cwd: WORKSPACE_DIR,
      env
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

async function runMidnightBoundaryWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  const tzName = process.env.TZ;

  const contractHelpers = require('../server/contractHelpers');
  const receivableHelpers = require('../server/receivableHelpers');

  // Cenarios 1, 2, 4, 6, 7 (Relogio fixo = 2026-04-01T02:45:00.000Z -> 2026-03-31 23:45 BRT)
  assert.strictEqual(contractHelpers.getBrasiliaIsoDate(), '2026-03-31');
  assert.strictEqual(receivableHelpers.getLocalIsoDate(), '2026-03-31');
  assert.strictEqual(contractHelpers.getBrasiliaYearMonth(), '2026-03');

  // Datas civis puras permanecem identicas (Cenario 6)
  assert.strictEqual(contractHelpers.normalizeIsoDateOnly('2026-03-31'), '2026-03-31');
  assert.strictEqual(contractHelpers.normalizeIsoDateOnly('2026-04-01'), '2026-04-01');
  assert.strictEqual(contractHelpers.normalizeIsoDateOnly('2025-12-31'), '2025-12-31');

  // Instantes com fuso explicito convertidos corretamente para America/Sao_Paulo sem duplo offset (Cenario 7)
  assert.strictEqual(contractHelpers.resolveBrasiliaDateOnly('2026-04-01T01:30:00.000Z'), '2026-03-31');
  assert.strictEqual(contractHelpers.resolveBrasiliaDateOnly('2026-03-31T23:30:00-03:00'), '2026-03-31');
  assert.strictEqual(contractHelpers.resolveBrasiliaDateOnly('2026-04-01T04:30:00+02:00'), '2026-03-31');
  assert.strictEqual(contractHelpers.resolveBrasiliaDateOnly('2026-04-01T03:05:00.000Z'), '2026-04-01');

  const app = require('../server/index');
  await app.ensureAppInitialized();

  const server = await new Promise((resolve, reject) => {
    const srv = http.createServer(app);
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const login = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: ADMIN_USER,
      password: ADMIN_PASS
    });
    assert.strictEqual(login.status, 200);
    const headers = { Authorization: `Bearer ${login.body.token}` };

    // Cenario 8: Dashboard proximo da meia-noite em Brasilia (23:45 BRT de 31/03, 02:45 UTC de 01/04)
    const dash = await httpRequest(baseUrl, 'GET', '/api/dashboard', null, headers);
    assert.strictEqual(dash.status, 200);
    // Vendas de hoje (31/03 BRT): 150 (23:10 BRT = 02:10Z) + 50 (12:00 BRT = 15:00Z) = 200
    assert.strictEqual(dash.body.metrics.todaySalesCount, 2, `[TZ=${tzName}] todaySalesCount`);
    assert.strictEqual(dash.body.metrics.todaySalesTotal, 200, `[TZ=${tzName}] todaySalesTotal`);
    // Mes 2026-03: 200 vendas + 400 OS entregue em 31/03 = 600 (nao entra venda 90 nem OS 120 de 01/04)
    assert.strictEqual(dash.body.metrics.monthRevenueTotal, 600, `[TZ=${tzName}] monthRevenueTotal`);
    assert.strictEqual(dash.body.metrics.deliveredMonthOSCount, 1);
    // Contratos realizados hoje (31/03): +500; mes 03: +500 (estorno foi em 01/04)
    assert.strictEqual(dash.body.metrics.contractsRealizedTodayTotal, 500);
    assert.strictEqual(dash.body.metrics.contractsRealizedMonthTotal, 500);
    assert.strictEqual(dash.body.metrics.contractsRealizedMonthReversalsTotal, 0);
    // Apenas REC-VENCIDA (due 2026-03-30) esta vencida; REC-HOJE (03-31) e REC-AMANHA (04-01) nao estao vencidas!
    assert.strictEqual(dash.body.metrics.contractsOverdueTotal, 450);
    assert.strictEqual(dash.body.metrics.contractsOverdueCount, 1);

    // Despesa vencendo hoje (31/03) NAO pode ficar atrasada as 23:45 BRT mesmo com servidor UTC
    const expRes = await httpRequest(baseUrl, 'GET', '/api/expenses', null, headers);
    assert.strictEqual(expRes.status, 200);
    assert.strictEqual(expRes.body.find((e) => e.id === 'exp-due-today-mar31').status, 'pendente');

    // Cenarios 9, 10, 11, 12: Contas a Receber proximas da meia-noite (sem ?asOfDate)
    const rcvRes = await httpRequest(baseUrl, 'GET', '/api/receivables', null, headers);
    assert.strictEqual(rcvRes.status, 200);
    const rToday = rcvRes.body.find((r) => r.id === 'rcv-due-today');
    const rTomorrow = rcvRes.body.find((r) => r.id === 'rcv-due-tomorrow');
    const rOverdue = rcvRes.body.find((r) => r.id === 'rcv-overdue');
    assert.strictEqual(rToday.effectiveStatus, 'em_aberto');
    assert.strictEqual(rToday.isOverdue, false);
    assert.strictEqual(rTomorrow.effectiveStatus, 'em_aberto');
    assert.strictEqual(rTomorrow.isOverdue, false);
    assert.strictEqual(rOverdue.effectiveStatus, 'vencido');
    assert.strictEqual(rOverdue.isOverdue, true);

    const rTodayById = await httpRequest(baseUrl, 'GET', '/api/receivables/rcv-due-today', null, headers);
    assert.strictEqual(rTodayById.status, 200);
    assert.strictEqual(rTodayById.body.effectiveStatus, 'em_aberto');
    assert.strictEqual(rTodayById.body.isOverdue, false);

    // Preview / default targetMonth em 23:45 BRT de 31/03 eh 2026-03 e issueDate 2026-03-31
    const prevRes = await httpRequest(baseUrl, 'POST', '/api/receivables/preview', {}, headers);
    assert.strictEqual(prevRes.status, 200);
    assert.strictEqual(prevRes.body.targetMonth, '2026-03');
    assert.strictEqual(prevRes.body.issueDate, '2026-03-31');

    // Cenario 14: Recebimentos e estornos classificados pela data efetiva na API da DRE
    const dreMar = await httpRequest(
      baseUrl,
      'GET',
      '/api/reports/contract-receivables?startDate=2026-03-01&endDate=2026-03-31',
      null,
      headers
    );
    assert.strictEqual(dreMar.status, 200);
    assert.strictEqual(dreMar.body.summary.receiptsTotal, 500);
    assert.strictEqual(dreMar.body.summary.reversalsTotal, 0);
    assert.strictEqual(dreMar.body.summary.netRealizedTotal, 500);

    const dreApr = await httpRequest(
      baseUrl,
      'GET',
      '/api/reports/contract-receivables?startDate=2026-04-01&endDate=2026-04-30',
      null,
      headers
    );
    assert.strictEqual(dreApr.status, 200);
    assert.strictEqual(dreApr.body.summary.receiptsTotal, 0);
    assert.strictEqual(dreApr.body.summary.reversalsTotal, 500);
    assert.strictEqual(dreApr.body.summary.netRealizedTotal, -500);

    // Frontend helpers via Vite SSR (Cenarios 3, 4, 5, 6, 7, 13)
    const vite = await createServer({
      root: WORKSPACE_DIR,
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'silent'
    });
    try {
      const reportHelpers = await vite.ssrLoadModule('/src/utils/reportHelpers.ts');
      const rcvHelpersTs = await vite.ssrLoadModule('/src/utils/receivableHelpers.ts');
      const ctrHelpersTs = await vite.ssrLoadModule('/src/utils/contractHelpers.ts');

      assert.strictEqual(rcvHelpersTs.getTodayIsoDateLocal(), '2026-03-31');
      assert.strictEqual(rcvHelpersTs.getCurrentYearMonthLocal(), '2026-03');
      assert.strictEqual(ctrHelpersTs.getTodayIsoDateLocal(), '2026-03-31');

      // Primeiro dia e ultimo dia do mes + sem deslocamento de data civil pura (Cenarios 3, 4, 6, 13)
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2026-03-31', 'mensal', { selectedMonth: '2026-03' }),
        true
      );
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2026-04-01', 'mensal', { selectedMonth: '2026-03' }),
        false
      );
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2026-04-01', 'mensal', { selectedMonth: '2026-04' }),
        true
      );
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2026-04-01T02:10:00.000Z', 'diario', { selectedDate: '2026-03-31' }),
        true
      );
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2026-04-01T03:05:00.000Z', 'diario', { selectedDate: '2026-04-01' }),
        true
      );
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2026-03-31T23:30:00-03:00', 'mensal', { selectedMonth: '2026-03' }),
        true
      );

      // Virada de ano em filtro semanal e anual (Cenario 5)
      const nyeLate = new Date('2026-01-01T02:30:00.000Z'); // 2025-12-31 23:30 BRT
      assert.strictEqual(reportHelpers.getLocalDateStr(nyeLate), '2025-12-31');
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2026-01-01T02:15:00.000Z', 'anual', { now: nyeLate }),
        true
      );
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2026-01-01T02:15:00.000Z', 'anual', { selectedYear: '2026' }),
        false
      );
      const jan03Now = new Date('2026-01-04T01:00:00.000Z'); // 2026-01-03 22:00 BRT
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2025-12-28', 'semanal', { now: jan03Now }),
        true
      );
      assert.strictEqual(
        reportHelpers.isDateInPeriod('2025-12-27', 'semanal', { now: jan03Now }),
        false
      );

      // Formatos DD/MM/AAAA puros sem shift
      assert.strictEqual(rcvHelpersTs.formatIsoDateBr('2026-03-31'), '31/03/2026');
      assert.strictEqual(rcvHelpersTs.formatIsoDateBr('2026-04-01'), '01/04/2026');
      assert.strictEqual(ctrHelpersTs.formatIsoDateBr('2026-04-01T02:10:00.000Z'), '31/03/2026');
    } finally {
      await vite.close();
    }

    console.log(`MIDNIGHT_WORKER_OK_${tzName}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runFirstDayAndNyeWorker() {
  const tzName = process.env.TZ;
  const contractHelpers = require('../server/contractHelpers');

  // Relogio fixo passado via env
  const expectedIso = process.env.TEST_EXPECTED_ISO;
  assert.strictEqual(contractHelpers.getBrasiliaIsoDate(), expectedIso);

  const app = require('../server/index');
  await app.ensureAppInitialized();

  const server = await new Promise((resolve, reject) => {
    const srv = http.createServer(app);
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: ADMIN_USER,
      password: ADMIN_PASS
    });
    assert.strictEqual(login.status, 200);
    const headers = { Authorization: `Bearer ${login.body.token}` };

    const dash = await httpRequest(baseUrl, 'GET', '/api/dashboard', null, headers);
    assert.strictEqual(dash.status, 200);

    if (expectedIso === '2026-04-01') {
      // Cenario 3: 00:05 BRT de 01/04 -> apenas venda 90 (03:05Z) hoje; mes abril = 90 + 120 OS = 210
      assert.strictEqual(dash.body.metrics.todaySalesCount, 1);
      assert.strictEqual(dash.body.metrics.todaySalesTotal, 90);
      assert.strictEqual(dash.body.metrics.monthRevenueTotal, 210);
      // Agora REC-HOJE (2026-03-31) + REC-VENCIDA (2026-03-30) estao vencidas! REC-AMANHA (2026-04-01) vence hoje!
      assert.strictEqual(dash.body.metrics.contractsOverdueCount, 2);
      assert.strictEqual(dash.body.metrics.contractsOverdueTotal, 650);
    } else if (expectedIso === '2025-12-31') {
      // Cenario 5: 31/12/2025 23:30 BRT (2026-01-01T02:30Z em servidor UTC)
      assert.strictEqual(dash.body.metrics.todaySalesCount, 1);
      assert.strictEqual(dash.body.metrics.todaySalesTotal, 320);
      assert.strictEqual(dash.body.metrics.monthRevenueTotal, 320);
    }
    console.log(`BOUNDARY_EXTRA_OK_${tzName}_${expectedIso}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-fix3-tz-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedBoundaryDatabase(tempDir);

    // 1. Subprocesso em TZ=UTC as 23:45 BRT do dia 31/03/2026 (02:45Z de 01/04)
    const utcMidnightRes = await runSubprocess(
      ['--midnight-worker'],
      createIsolatedEnv(tempDir, 'UTC', '2026-04-01T02:45:00.000Z')
    );
    if (utcMidnightRes.code !== 0 || !utcMidnightRes.stdout.includes('MIDNIGHT_WORKER_OK_UTC')) {
      throw new Error(`Falha worker UTC meia-noite:\n${utcMidnightRes.stdout}\n${utcMidnightRes.stderr}`);
    }
    console.log('[PASS] 1. Servidor configurado em UTC (TZ=UTC) resolve calendario America/Sao_Paulo');

    // 2. Subprocesso em TZ=America/Sao_Paulo no mesmo instante
    const spMidnightRes = await runSubprocess(
      ['--midnight-worker'],
      createIsolatedEnv(tempDir, 'America/Sao_Paulo', '2026-04-01T02:45:00.000Z')
    );
    if (
      spMidnightRes.code !== 0 ||
      !spMidnightRes.stdout.includes('MIDNIGHT_WORKER_OK_America/Sao_Paulo')
    ) {
      throw new Error(`Falha worker SP meia-noite:\n${spMidnightRes.stdout}\n${spMidnightRes.stderr}`);
    }
    console.log('[PASS] 2. Servidor configurado em America/Sao_Paulo identico ao comportamento em UTC');

    // 3. Primeiro dia do mes em BRT (01/04/2026 00:05 BRT = 2026-04-01T03:05Z) sob TZ=UTC e TZ=America/Sao_Paulo
    for (const tz of ['UTC', 'America/Sao_Paulo']) {
      const env = createIsolatedEnv(tempDir, tz, '2026-04-01T03:05:00.000Z');
      env.TEST_EXPECTED_ISO = '2026-04-01';
      const r = await runSubprocess(['--extra-worker'], env);
      if (r.code !== 0 || !r.stdout.includes(`BOUNDARY_EXTRA_OK_${tz}_2026-04-01`)) {
        throw new Error(`Falha primeiro dia do mes (${tz}):\n${r.stdout}\n${r.stderr}`);
      }
    }
    console.log('[PASS] 3. Data civil no primeiro dia do mes (01/04 00:05 BRT) sem voltar para mes anterior');
    console.log('[PASS] 4. Data civil no ultimo dia do mes (31/03 23:45 BRT) sem avancar em servidor UTC');

    // 4. Virada de ano (31/12/2025 23:30 BRT = 2026-01-01T02:30Z) sob TZ=UTC e TZ=America/Sao_Paulo
    for (const tz of ['UTC', 'America/Sao_Paulo']) {
      const env = createIsolatedEnv(tempDir, tz, '2026-01-01T02:30:00.000Z');
      env.TEST_EXPECTED_ISO = '2025-12-31';
      const r = await runSubprocess(['--extra-worker'], env);
      if (r.code !== 0 || !r.stdout.includes(`BOUNDARY_EXTRA_OK_${tz}_2025-12-31`)) {
        throw new Error(`Falha virada de ano (${tz}):\n${r.stdout}\n${r.stderr}`);
      }
    }
    console.log('[PASS] 5. Virada de ano (31/12 23:30 BRT e janela semanal 28/12..03/01) sem deslocamento');
    console.log('[PASS] 6. Comparacao e formatacao de datas civis YYYY-MM-DD preservadas sem shift');
    console.log('[PASS] 7. Instantes com fuso explicito (Z, -03:00, +02:00) convertidos para Brasilia sem duplo offset');
    console.log('[PASS] 8. Dashboard proximo da meia-noite em Brasilia classifica vendas, OSs e contratos no dia/mes corretos');
    console.log('[PASS] 9. Contas a Receber proximas da meia-noite usam referencia civil de Brasilia (preview/get/payments)');
    console.log('[PASS] 10. Cobrancas vencendo hoje mantidas em_aberto (isOverdue=false)');
    console.log('[PASS] 11. Cobrancas vencendo amanha mantidas em_aberto (isOverdue=false)');
    console.log('[PASS] 12. Cobrancas vencidas classificadas com effectiveStatus=vencido (isOverdue=true)');
    console.log('[PASS] 13. Filtros de periodo da DRE (diario, semanal, mensal, anual) consistentes em UTC e SP');
    console.log('[PASS] 14. Recebimentos e estornos da DRE classificados pela data efetiva correta');
    console.log('ALL_DATES_TIMEZONE_BRASILIA_FIX3_TESTS_PASSED');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv.includes('--midnight-worker')) {
  runMidnightBoundaryWorker().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else if (process.argv.includes('--extra-worker')) {
  runFirstDayAndNyeWorker().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  runCoordinator().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
