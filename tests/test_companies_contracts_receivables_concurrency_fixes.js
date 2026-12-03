const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const ADMIN_USER = 'conc_admin';
const ADMIN_PASS = 'Concurrency#2026';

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

function httpRequest(baseUrl, method, routePath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(routePath, baseUrl);
    const payload = body !== null ? JSON.stringify(body) : null;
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

function seedIsolatedDatabase(tempDir) {
  const seeded = {
    users: [
      {
        id: 'usr-conc-admin',
        username: ADMIN_USER,
        name: 'Admin Concorrencia',
        role: 'admin',
        active: true,
        passwordHash: hashPass(ADMIN_PASS),
        permissions: {
          dashboard: true,
          companies: true,
          expenses: true,
          reports: true
        },
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companyPlans: [
      {
        id: 'plan-conc-1',
        name: 'PLANO CONCORRENCIA',
        monthlyFee: 1000,
        billingCycle: 'mensal',
        active: true
      }
    ],
    companies: [
      {
        id: 'comp-conc-1',
        cnpj: makeValidCnpj('112233440001'),
        corporateName: 'EMPRESA CONCORRENCIA LTDA',
        tradeName: 'EMPRESA CONC',
        planId: 'plan-conc-1',
        planName: 'PLANO CONCORRENCIA',
        planStatus: 'ativo',
        planValue: 1000,
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companyContracts: [
      {
        id: 'ctr-conc-gen',
        code: 'CTR-0001',
        companyId: 'comp-conc-1',
        companyNameSnapshot: 'EMPRESA CONC',
        title: 'Contrato Teste Geracao Simultanea',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 1000,
        billingDay: 15,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-conc-over',
        code: 'CTR-0002',
        companyId: 'comp-conc-1',
        companyNameSnapshot: 'EMPRESA CONC',
        title: 'Contrato Saldo Ultrapassado',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 1000,
        billingDay: 15,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-conc-exact',
        code: 'CTR-0003',
        companyId: 'comp-conc-1',
        companyNameSnapshot: 'EMPRESA CONC',
        title: 'Contrato Saldo Exato 600+400',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 1000,
        billingDay: 15,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-conc-pay-rev',
        code: 'CTR-0004',
        companyId: 'comp-conc-1',
        companyNameSnapshot: 'EMPRESA CONC',
        title: 'Contrato Pagamento vs Estorno',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 1000,
        billingDay: 15,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-conc-pay-cancel',
        code: 'CTR-0005',
        companyId: 'comp-conc-1',
        companyNameSnapshot: 'EMPRESA CONC',
        title: 'Contrato Pagamento vs Cancelamento',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 500,
        billingDay: 15,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-conc-dates',
        code: 'CTR-0006',
        companyId: 'comp-conc-1',
        companyNameSnapshot: 'EMPRESA CONC',
        title: 'Contrato Datas Estorno',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 500,
        billingDay: 15,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      }
    ],
    customers: [],
    companyEquipments: [],
    companyMaintenances: [],
    crmOpportunities: [],
    workOrders: [],
    sales: [],
    expenses: [],
    products: [],
    services: [],
    quotes: []
  };

  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(seeded, null, 2), 'utf8');
}

function runWorkerSubprocess(flag, tempDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, flag], {
      cwd: WORKSPACE_DIR,
      env: { ...createIsolatedEnv(tempDir), TEST_TEMP_DIR: tempDir }
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function testRestFallbackOccSafety() {
  // Teste 9 em modulo isolado com mock de pg e @supabase/supabase-js (sem rede real)
  const pgPath = require.resolve('pg');
  const supaPath = require.resolve('@supabase/supabase-js');
  const svcPath = require.resolve('../server/supabaseService');

  const origPg = require.cache[pgPath];
  const origSupa = require.cache[supaPath];
  const origSvc = require.cache[svcPath];

  const prevPostgresUrl = process.env.POSTGRES_URL;
  const prevSupaUrl = process.env.SUPABASE_URL;
  const prevSupaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let fakeCloudStore = {
    key: 'main_database',
    data: { marker: 'concurrent-v2' },
    version: 2
  };
  let upsertCalled = false;
  let forceRestUpdateError = false;

  require.cache[pgPath] = {
    id: pgPath,
    filename: pgPath,
    loaded: true,
    exports: {
      Pool: class FakePool {
        on() {}
        async query() {
          throw new Error('PG Pooler temporariamente indisponivel');
        }
      }
    }
  };

  require.cache[supaPath] = {
    id: supaPath,
    filename: supaPath,
    loaded: true,
    exports: {
      createClient: () => ({
        from: () => {
          const state = { filters: {}, mode: null, payload: null };
          const builder = {
            update(payload) {
              state.mode = 'update';
              state.payload = payload;
              return builder;
            },
            upsert() {
              upsertCalled = true;
              return builder;
            },
            insert(payload) {
              state.mode = 'insert';
              state.payload = payload;
              return builder;
            },
            select() {
              if (!state.mode) state.mode = 'select';
              return builder;
            },
            eq(col, val) {
              state.filters[col] = val;
              return builder;
            },
            async maybeSingle() {
              if (!fakeCloudStore || fakeCloudStore.key !== state.filters.key) {
                return { data: null, error: null };
              }
              return { data: { version: fakeCloudStore.version }, error: null };
            },
            async single() {
              return { data: fakeCloudStore, error: null };
            },
            then(resolve, reject) {
              Promise.resolve().then(() => {
                if (state.mode === 'update') {
                  if (forceRestUpdateError) {
                    return resolve({ data: null, error: { message: 'REST error simulado' } });
                  }
                  if (
                    fakeCloudStore &&
                    fakeCloudStore.key === state.filters.key &&
                    fakeCloudStore.version === state.filters.version
                  ) {
                    fakeCloudStore = {
                      key: state.filters.key,
                      data: state.payload.data,
                      version: state.payload.version
                    };
                    return resolve({ data: [{ version: fakeCloudStore.version }], error: null });
                  }
                  return resolve({ data: [], error: null });
                }
                return resolve({ data: null, error: { message: 'Unsupported op' } });
              }).then(resolve, reject);
            }
          };
          return builder;
        }
      })
    }
  };

  delete require.cache[svcPath];
  process.env.POSTGRES_URL = 'postgresql://fake:fake@localhost:5432/fake';
  process.env.SUPABASE_URL = 'https://fake.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-key';

  try {
    const svc = require('../server/supabaseService');

    // 9a. Versao desatualizada (espera 1, banco esta na 2) -> DEVE falhar com OCC_CONFLICT e nunca chamar upsert
    let caughtOcc = false;
    try {
      await svc.saveToSupabase({ marker: 'stale-v1' }, 1);
    } catch (err) {
      if (err && err.code === 'OCC_CONFLICT') {
        caughtOcc = true;
      }
    }
    assert.strictEqual(caughtOcc, true, 'Fallback REST devia lancar OCC_CONFLICT');
    assert.strictEqual(upsertCalled, false, 'Fallback REST nao pode chamar upsert cego');
    assert.strictEqual(fakeCloudStore.data.marker, 'concurrent-v2');
    assert.strictEqual(fakeCloudStore.version, 2);

    // 9b. Erro REST controlado sem sobrescrever dados
    forceRestUpdateError = true;
    let caughtControlledErr = false;
    try {
      await svc.saveToSupabase({ marker: 'fail-over-v2' }, 2);
    } catch (err) {
      caughtControlledErr = Boolean(err && err.message.includes('REST error simulado'));
    }
    assert.strictEqual(caughtControlledErr, true);
    assert.strictEqual(fakeCloudStore.data.marker, 'concurrent-v2');

    // 9c. Versao esperada correta (2) -> atualiza atomicamente para 3
    forceRestUpdateError = false;
    const okRes = await svc.saveToSupabase({ marker: 'valid-v3' }, 2);
    assert.strictEqual(okRes.success, true);
    assert.strictEqual(okRes.version, 3);
    assert.strictEqual(fakeCloudStore.version, 3);
    assert.strictEqual(fakeCloudStore.data.marker, 'valid-v3');
    console.log('[PASS] Teste 9: Fallback REST com OCC estrito e sem upsert cego');
  } finally {
    delete require.cache[svcPath];
    if (origSvc) require.cache[svcPath] = origSvc;
    if (origPg) require.cache[pgPath] = origPg; else delete require.cache[pgPath];
    if (origSupa) require.cache[supaPath] = origSupa; else delete require.cache[supaPath];

    if (prevPostgresUrl === undefined) delete process.env.POSTGRES_URL;
    else process.env.POSTGRES_URL = prevPostgresUrl;
    if (prevSupaUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevSupaUrl;
    if (prevSupaKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevSupaKey;
  }
}

async function runConcurrencyWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir);

  const dbModule = require('../server/db');
  let artificialIoDelayMs = 45;
  let forceNextSaveMode = null; // 'THROW_ERR' | 'OCC_CONFLICT'
  const origSaveDatabase = dbModule.saveDatabase;

  dbModule.saveDatabase = async (data, expectedVersionOverride) => {
    if (forceNextSaveMode === 'THROW_ERR') {
      forceNextSaveMode = null;
      await new Promise((r) => setTimeout(r, 20));
      throw new Error('Falha inesperada simulada dentro da persistencia');
    }
    if (forceNextSaveMode === 'OCC_CONFLICT') {
      forceNextSaveMode = null;
      const err = new Error('CONFLITO_CONCORRENCIA: versao divergente simulada');
      err.code = 'OCC_CONFLICT';
      throw err;
    }
    if (artificialIoDelayMs > 0) {
      await new Promise((r) => setTimeout(r, artificialIoDelayMs));
    }
    return origSaveDatabase(data, expectedVersionOverride);
  };

  const app = require('../server/index');
  await app.ensureAppInitialized();

  const server = await new Promise((resolve, reject) => {
    const srv = http.createServer(app);
    srv.listen(0, '127.0.0.1', () => resolve(srv));
    srv.on('error', reject);
  });

  try {
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const login = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: ADMIN_USER,
      password: ADMIN_PASS
    });
    assert.strictEqual(login.status, 200);
    const headers = {
      Authorization: `Bearer ${login.body.token}`,
      'x-admin-password': ADMIN_PASS
    };

    // TESTE 1: Duas requisicoes simultaneas para gerar a mesma cobranca (sem clientRequestId repetido)
    const [g1, g2] = await Promise.all([
      httpRequest(
        baseUrl,
        'POST',
        '/api/receivables/generate',
        { targetMonth: '2026-02', contractId: 'ctr-conc-gen' },
        headers
      ),
      httpRequest(
        baseUrl,
        'POST',
        '/api/receivables/generate',
        { targetMonth: '2026-02', contractId: 'ctr-conc-gen' },
        headers
      )
    ]);
    const genStatuses = [g1.status, g2.status].sort((a, b) => a - b);
    assert.deepStrictEqual(genStatuses, [201, 409], `Esperado [201,409], obtido ${JSON.stringify([g1, g2])}`);
    const dupFail = g1.status === 409 ? g1 : g2;
    assert.strictEqual(dupFail.body.code, 'ALREADY_BILLED');
    const allAfterGen = await httpRequest(baseUrl, 'GET', '/api/receivables?contractId=ctr-conc-gen', null, headers);
    assert.strictEqual(allAfterGen.body.length, 1);
    console.log('[PASS] Teste 1: Geracao simultanea sem duplicidade (201 + 409)');

    // Preparar cobrancas individuais sequenciais (Teste 6 parcial + base para Testes 2..5,10..12)
    const rOver = (
      await httpRequest(baseUrl, 'POST', '/api/receivables/generate', { targetMonth: '2026-02', contractId: 'ctr-conc-over' }, headers)
    ).body.receivables[0];
    const rExact = (
      await httpRequest(baseUrl, 'POST', '/api/receivables/generate', { targetMonth: '2026-02', contractId: 'ctr-conc-exact' }, headers)
    ).body.receivables[0];
    const rPayRev = (
      await httpRequest(baseUrl, 'POST', '/api/receivables/generate', { targetMonth: '2026-02', contractId: 'ctr-conc-pay-rev' }, headers)
    ).body.receivables[0];
    const rPayCancel = (
      await httpRequest(baseUrl, 'POST', '/api/receivables/generate', { targetMonth: '2026-02', contractId: 'ctr-conc-pay-cancel' }, headers)
    ).body.receivables[0];
    const rDates = (
      await httpRequest(baseUrl, 'POST', '/api/receivables/generate', { targetMonth: '2026-02', contractId: 'ctr-conc-dates' }, headers)
    ).body.receivables[0];

    // TESTE 2: Dois pagamentos simultaneos cujo total ultrapassa o saldo (600 + 600 > 1000)
    const [pOver1, pOver2] = await Promise.all([
      httpRequest(
        baseUrl,
        'POST',
        `/api/receivables/${rOver.id}/payments`,
        { amount: 600, paymentDate: '2026-02-10', paymentMethod: 'pix' },
        headers
      ),
      httpRequest(
        baseUrl,
        'POST',
        `/api/receivables/${rOver.id}/payments`,
        { amount: 600, paymentDate: '2026-02-10', paymentMethod: 'boleto' },
        headers
      )
    ]);
    assert.deepStrictEqual([pOver1.status, pOver2.status].sort((a, b) => a - b), [200, 400]);
    const overFailed = pOver1.status === 400 ? pOver1 : pOver2;
    assert.strictEqual(overFailed.body.code, 'AMOUNT_EXCEEDS_BALANCE');
    const checkOver = await httpRequest(baseUrl, 'GET', `/api/receivables/${rOver.id}`, null, headers);
    assert.strictEqual(checkOver.body.paidAmount, 600);
    assert.strictEqual(checkOver.body.remainingBalance, 400);
    assert.strictEqual(checkOver.body.status, 'pago_parcial');
    console.log('[PASS] Teste 2: Pagamentos simultaneos acima do saldo bloqueados (200 + 400)');

    // TESTE 3: Dois pagamentos simultaneos cujo total eh exatamente igual ao saldo (600 + 400 = 1000)
    const [pEx1, pEx2] = await Promise.all([
      httpRequest(
        baseUrl,
        'POST',
        `/api/receivables/${rExact.id}/payments`,
        { amount: 600, paymentDate: '2026-02-10', paymentMethod: 'pix' },
        headers
      ),
      httpRequest(
        baseUrl,
        'POST',
        `/api/receivables/${rExact.id}/payments`,
        { amount: 400, paymentDate: '2026-02-11', paymentMethod: 'transferencia' },
        headers
      )
    ]);
    assert.strictEqual(pEx1.status, 200);
    assert.strictEqual(pEx2.status, 200);
    const checkExact = await httpRequest(baseUrl, 'GET', `/api/receivables/${rExact.id}`, null, headers);
    assert.strictEqual(checkExact.body.paidAmount, 1000);
    assert.strictEqual(checkExact.body.remainingBalance, 0);
    assert.strictEqual(checkExact.body.status, 'pago');
    assert.strictEqual(checkExact.body.payments.length, 2);
    assert.strictEqual(checkExact.body.financialEvents.length, 2);
    console.log('[PASS] Teste 3: Pagamentos simultaneos exatos 600+400 sem lost update');

    // TESTE 4: Pagamento simultaneo com estorno
    const pSeedRev = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rPayRev.id}/payments`,
      { amount: 500, paymentDate: '2026-02-05', paymentMethod: 'pix' },
      headers
    );
    assert.strictEqual(pSeedRev.status, 200);
    const pSeedId = pSeedRev.body.payments[0].id;

    const [simPay, simRev] = await Promise.all([
      httpRequest(
        baseUrl,
        'POST',
        `/api/receivables/${rPayRev.id}/payments`,
        { amount: 500, paymentDate: '2026-02-10', paymentMethod: 'boleto' },
        headers
      ),
      httpRequest(
        baseUrl,
        'POST',
        `/api/receivables/${rPayRev.id}/payments/${pSeedId}/reverse`,
        { reason: 'Estorno simultaneo com segundo pagamento', reversalDate: '2026-02-10' },
        headers
      )
    ]);
    assert.strictEqual(simPay.status, 200);
    assert.strictEqual(simRev.status, 200);
    const checkPayRev = await httpRequest(baseUrl, 'GET', `/api/receivables/${rPayRev.id}`, null, headers);
    assert.strictEqual(checkPayRev.body.paidAmount, 500);
    assert.strictEqual(checkPayRev.body.remainingBalance, 500);
    assert.strictEqual(checkPayRev.body.status, 'pago_parcial');
    assert.strictEqual(checkPayRev.body.payments.length, 2);
    assert.strictEqual(checkPayRev.body.payments.find((p) => p.id === pSeedId).status, 'estornado');
    assert.strictEqual(checkPayRev.body.financialEvents.length, 3);
    console.log('[PASS] Teste 4: Pagamento simultaneo com estorno serializado corretamente');

    // TESTE 5: Pagamento simultaneo com cancelamento
    const [simPayC, simCancelC] = await Promise.all([
      httpRequest(
        baseUrl,
        'POST',
        `/api/receivables/${rPayCancel.id}/payments`,
        { amount: 500, paymentDate: '2026-02-12', paymentMethod: 'pix' },
        headers
      ),
      httpRequest(
        baseUrl,
        'POST',
        `/api/receivables/${rPayCancel.id}/cancel`,
        { reason: 'Cancelamento simultaneo com pagamento' },
        headers
      )
    ]);
    const payCancelStatuses = [simPayC.status, simCancelC.status].sort((a, b) => a - b);
    assert.deepStrictEqual(
      payCancelStatuses,
      [200, 409],
      `Esperado [200,409], obtido ${JSON.stringify([simPayC.status, simCancelC.status])}`
    );
    const checkPayCancel = await httpRequest(baseUrl, 'GET', `/api/receivables/${rPayCancel.id}`, null, headers);
    assert.notStrictEqual(
      checkPayCancel.body.status === 'cancelado' && checkPayCancel.body.paidAmount > 0,
      true,
      'Estado invalido: cobranca cancelada com pagamento ativo'
    );
    console.log('[PASS] Teste 5: Pagamento simultaneo com cancelamento (200 + 409 consistente)');

    // TESTE 6: Duas operacoes financeiras independentes em sequencia
    const seqPay1 = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rOver.id}/payments`,
      { amount: 150, paymentDate: '2026-02-18', paymentMethod: 'dinheiro' },
      headers
    );
    assert.strictEqual(seqPay1.status, 200);
    const seqPay2 = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rOver.id}/payments`,
      { amount: 250, paymentDate: '2026-02-19', paymentMethod: 'pix' },
      headers
    );
    assert.strictEqual(seqPay2.status, 200);
    assert.strictEqual(seqPay2.body.status, 'pago');
    assert.strictEqual(seqPay2.body.paidAmount, 1000);
    console.log('[PASS] Teste 6: Operacoes financeiras independentes em sequencia');

    // TESTE 7: Excecao durante uma operacao e liberacao garantida da trava (sem deadlock)
    forceNextSaveMode = 'THROW_ERR';
    const excRes = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rPayRev.id}/payments`,
      { amount: 100, paymentDate: '2026-02-20', paymentMethod: 'pix' },
      headers
    );
    assert.strictEqual(excRes.status, 500);

    // Operacao imediatamente subsequente deve rodar sem travar e gravar normalmente
    const afterExcRes = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rPayRev.id}/payments`,
      { amount: 200, paymentDate: '2026-02-20', paymentMethod: 'pix' },
      headers
    );
    assert.strictEqual(afterExcRes.status, 200);
    assert.strictEqual(afterExcRes.body.paidAmount, 700);
    console.log('[PASS] Teste 7: Excecao libera trava sem deadlock');

    // TESTE 8: Conflito OCC_CONFLICT e recuperacao do estado persistido
    const dbFile = path.join(tempDir, 'database.json');
    const diskBeforeOcc = fs.readFileSync(dbFile, 'utf8');
    forceNextSaveMode = 'OCC_CONFLICT';
    const occRes = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rPayRev.id}/payments`,
      { amount: 300, paymentDate: '2026-02-21', paymentMethod: 'pix' },
      headers
    );
    assert.strictEqual(occRes.status, 409);
    assert.strictEqual(occRes.body.code, 'OCC_CONFLICT');
    assert.strictEqual(fs.readFileSync(dbFile, 'utf8'), diskBeforeOcc);
    const afterOccCheck = await httpRequest(baseUrl, 'GET', `/api/receivables/${rPayRev.id}`, null, headers);
    assert.strictEqual(afterOccCheck.status, 200);
    assert.strictEqual(afterOccCheck.body.paidAmount, 700);
    console.log('[PASS] Teste 8: OCC_CONFLICT invalida cache e recupera estado persistido');

    // TESTES 10, 11 e 12: Validacao rigorosa de reversalDate
    // Pagamento com data futura em relacao ao hoje real do servidor (2099-01-15)
    const payFuture = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rDates.id}/payments`,
      { amount: 200, paymentDate: '2099-01-15', paymentMethod: 'pix' },
      headers
    );
    assert.strictEqual(payFuture.status, 200);
    const futurePayId = payFuture.body.payments[0].id;

    // TESTE 10: Estorno com data omitida e pagamento futuro -> 400 INVALID_REVERSAL_DATE
    const revFutureOmitted = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rDates.id}/payments/${futurePayId}/reverse`,
      { reason: 'Data omitida em pagamento futuro' },
      headers
    );
    assert.strictEqual(revFutureOmitted.status, 400);
    assert.strictEqual(revFutureOmitted.body.code, 'INVALID_REVERSAL_DATE');
    console.log('[PASS] Teste 10: Estorno com data omitida e pagamento futuro bloqueado (400)');

    // Pagamento historico (2026-12-05) para testar anterior (11) e valido (12)
    const payDec05 = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rDates.id}/payments`,
      { amount: 300, paymentDate: '2026-12-05', paymentMethod: 'boleto' },
      headers
    );
    assert.strictEqual(payDec05.status, 200);
    const dec05PayId = payDec05.body.payments[1].id;

    // TESTE 11: Estorno com data anterior ao pagamento (e data invalida) -> 400 INVALID_REVERSAL_DATE
    const revBeforePay = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rDates.id}/payments/${dec05PayId}/reverse`,
      { reason: 'Data anterior', reversalDate: '2026-12-04' },
      headers
    );
    assert.strictEqual(revBeforePay.status, 400);
    assert.strictEqual(revBeforePay.body.code, 'INVALID_REVERSAL_DATE');

    const revInvalidDate = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rDates.id}/payments/${dec05PayId}/reverse`,
      { reason: 'Data invalida', reversalDate: '2026-02-30' },
      headers
    );
    assert.strictEqual(revInvalidDate.status, 400);
    assert.strictEqual(revInvalidDate.body.code, 'INVALID_REVERSAL_DATE');
    console.log('[PASS] Teste 11: Estorno com data anterior ao pagamento ou invalida bloqueado (400)');

    // TESTE 12: Estorno com data valida (2026-12-10 >= 2026-12-05)
    const revValidDate = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${rDates.id}/payments/${dec05PayId}/reverse`,
      { reason: 'Devolucao confirmada em 10/12', reversalDate: '2026-12-10' },
      headers
    );
    assert.strictEqual(revValidDate.status, 200);
    const reversedP = revValidDate.body.payments.find((p) => p.id === dec05PayId);
    assert.strictEqual(reversedP.status, 'estornado');
    assert.strictEqual(reversedP.paymentDate, '2026-12-05');
    assert.strictEqual(reversedP.reversalDate, '2026-12-10');
    const negEvt = revValidDate.body.financialEvents.find(
      (e) => e.paymentId === dec05PayId && e.type === 'estorno'
    );
    assert.ok(negEvt);
    assert.strictEqual(negEvt.effectiveDate, '2026-12-10');
    assert.strictEqual(negEvt.amount, -300);
    console.log('[PASS] Teste 12: Estorno com data valida preserva pagamento original e cria evento negativo');

    console.log('WORKER_CONCURRENCY_FIXES_OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runCoordinator() {
  await testRestFallbackOccSafety();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-conc-fixes-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedIsolatedDatabase(tempDir);
    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir);
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_CONCURRENCY_FIXES_OK')) {
      throw new Error(
        `Worker Concorrencia falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`
      );
    }
    console.log(stage1.stdout.trim());
    console.log('ALL_CONCURRENCY_AND_INTEGRITY_FIXES_TESTS_PASSED');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv.includes('--isolated-worker')) {
  runConcurrencyWorker().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  runCoordinator().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
