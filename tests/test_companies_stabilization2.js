const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createServer } = require('vite');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const ADMIN_USER = 'stab2_admin';
const ADMIN_PASS = 'Stab2Admin#2026';

function createFictionalPasswordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function makeValidCnpj(base12) {
  const cleanBase = String(base12).toUpperCase().replace(/[^0-9A-Z]/g, '');
  const calcDigit = (values, weights) => {
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) sum += values[i] * weights[i];
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };
  const values = cleanBase.split('').map((ch) => ch.charCodeAt(0) - 48);
  const d1 = calcDigit(values, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = calcDigit([...values, d1], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${cleanBase}${d1}${d2}`;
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
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = raw ? JSON.parse(raw) : null; } catch { json = { raw }; }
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
    'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY',
    'DATABASE_URL', 'POSTGRES_URL', 'DIRECT_URL',
    'POSTGRES_HOST', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DATABASE',
    'PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE',
    'JWT_SECRET', 'ADMIN_INITIAL_PASSWORD', 'PORT', 'VERCEL', 'VERCEL_ENV'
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
        id: 'usr-s2-admin',
        username: ADMIN_USER,
        name: 'Admin Estab 2',
        role: 'admin',
        active: true,
        passwordHash: createFictionalPasswordHash(ADMIN_PASS),
        permissions: {
          dashboard: true, workOrders: true, workOrdersDelete: true,
          pos: true, quotes: true, inventory: true, services: true,
          customers: true, companies: true, fiscal: true, backup: true, settings: true
        },
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companyPlans: [{ id: 'plan-s2-1', name: 'PLANO S2', monthlyFee: 1000, active: true }],
    companies: [
      {
        id: 'comp-link-cust-only',
        cnpj: makeValidCnpj('121212120001'),
        corporateName: 'EMPRESA VINCULO CLIENTE LTDA',
        tradeName: 'EMPRESA VINCULO CLIENTE',
        customerId: 'cust-comp-only',
        planStatus: 'ativo',
        planValue: 1000,
        active: true,
        createdAt: '2026-01-02T10:00:00.000Z'
      },
      {
        id: 'comp-link-both',
        cnpj: makeValidCnpj('232323230001'),
        corporateName: 'EMPRESA VINCULO DUPLO LTDA',
        tradeName: 'EMPRESA VINCULO DUPLO',
        customerId: 'cust-both',
        planStatus: 'ativo',
        planValue: 1500,
        active: true,
        createdAt: '2026-01-03T10:00:00.000Z'
      },
      {
        id: 'comp-legacy-no-planstatus',
        cnpj: makeValidCnpj('343434340001'),
        corporateName: 'EMPRESA LEGADA SEM PLANSTATUS LTDA',
        tradeName: 'LEGADA SEM STATUS',
        planValue: 800,
        createdAt: '2025-05-01T10:00:00.000Z'
      }
    ],
    customers: [
      { id: 'cust-clean', name: 'CLIENTE LIMPO SEM VINCULO', document: '111.222.333-44', createdAt: '2026-01-01T10:00:00.000Z' },
      { id: 'cust-comp-only', name: 'CLIENTE SO EMPRESA LTDA', document: makeValidCnpj('121212120001'), createdAt: '2026-01-02T10:00:00.000Z' },
      { id: 'cust-crm-only', name: 'CLIENTE SO CRM LTDA', document: makeValidCnpj('454545450001'), createdAt: '2026-01-03T10:00:00.000Z' },
      { id: 'cust-both', name: 'CLIENTE DUPLO VINCULO LTDA', document: makeValidCnpj('232323230001'), createdAt: '2026-01-04T10:00:00.000Z' }
    ],
    companyEquipments: [],
    companyMaintenances: [],
    workOrders: [],
    sales: [],
    expenses: [],
    products: [],
    services: [],
    quotes: [],
    crmOpportunities: [
      {
        id: 'opp-crm-cust-only',
        code: 'CRM-0001',
        originType: 'prospecto',
        convertedCompanyId: 'comp-link-cust-only',
        convertedCustomerId: 'cust-crm-only',
        convertedAt: '2026-11-10T10:00:00.000Z',
        companyName: 'EMPRESA SO CRM',
        segment: 'escritorio',
        contactName: 'ALINE',
        stage: 'fechado_ganho',
        priority: 'alta',
        estimatedMonthlyValue: 900,
        activities: [
          {
            id: 'act-s2-1',
            opportunityId: 'opp-crm-cust-only',
            type: 'ligacao',
            date: '2026-11-09T11:00:00',
            summary: 'Contato preservado S2',
            createdAt: '2026-11-09T11:00:00.000Z'
          }
        ],
        createdAt: '2026-11-01T10:00:00.000Z'
      },
      {
        id: 'opp-crm-both',
        code: 'CRM-0002',
        originType: 'empresa_existente',
        companyId: 'comp-link-both',
        convertedCompanyId: 'comp-link-both',
        convertedCustomerId: 'cust-both',
        convertedAt: '2026-11-12T10:00:00.000Z',
        companyName: 'EMPRESA VINCULO DUPLO',
        segment: 'contabilidade',
        contactName: 'BRUNO',
        stage: 'fechado_ganho',
        priority: 'alta',
        estimatedMonthlyValue: 1500,
        activities: [],
        createdAt: '2026-11-02T10:00:00.000Z'
      }
    ],
    settings: { companyName: 'POWER TECH STAB2' }
  };

  fs.mkdirSync(tempDir, { recursive: true });
  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(seeded, null, 2), 'utf8');
}

function runWorkerSubprocess(modeFlag, tempDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, modeFlag], {
      cwd: WORKSPACE_DIR,
      env: { ...createIsolatedEnv(tempDir), TEST_TEMP_DIR: tempDir },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.on('error', reject);
  });
}

async function runHelpersTests() {
  const viteServer = await createServer({
    root: WORKSPACE_DIR,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent'
  });

  try {
    const helpers = await viteServer.ssrLoadModule('/src/utils/crmHelpers.ts');
    const companies = [{ id: 'comp-ok-1' }, { id: 'comp-ok-2' }];
    const validIds = helpers.buildValidCompanyIdSet(companies);

    const oppValid = { id: 'o1', convertedCompanyId: 'comp-ok-1', stage: 'fechado_ganho' };
    const oppOrphan = { id: 'o2', convertedCompanyId: 'comp-nao-existe', stage: 'fechado_ganho' };
    const oppNone = { id: 'o3', stage: 'fechado_ganho' };

    assert.strictEqual(helpers.getCrmConversionLinkStatus(oppValid, validIds), 'valid');
    assert.strictEqual(helpers.getCrmConversionLinkStatus(oppOrphan, validIds), 'orphan');
    assert.strictEqual(helpers.getCrmConversionLinkStatus(oppNone, validIds), 'none');

    const metrics = helpers.calculateCrmMetrics([oppValid, oppOrphan, oppNone], '2026-12-02', companies);
    assert.strictEqual(metrics.convertedCount, 1);
    assert.strictEqual(metrics.wonCount, 3);
    console.log('HELPERS_STAB2_OK');
  } finally {
    await viteServer.close();
  }
}

async function runIsolatedWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir);

  const supabaseService = require('../server/supabaseService');
  assert.strictEqual(supabaseService.isSupabaseConfigured(), false);

  const dbModule = require('../server/db');
  await dbModule.ensureDatabaseLoaded();
  const app = require('../server/index');
  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const loginRes = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: ADMIN_USER,
      password: ADMIN_PASS
    });
    assert.strictEqual(loginRes.status, 200);
    const authHeaders = { Authorization: `Bearer ${loginRes.body.token}` };
    const adminHeaders = {
      ...authHeaders,
      'x-admin-password': encodeURIComponent(ADMIN_PASS)
    };
    const wrongAdminHeaders = {
      ...authHeaders,
      'x-admin-password': encodeURIComponent('Errada999')
    };

    // 1. DELETE /api/customers/:id: auth, senha admin, exclusao limpa, bloqueios 409
    assert.strictEqual((await httpRequest(baseUrl, 'DELETE', '/api/customers/cust-clean')).status, 401);
    assert.strictEqual((await httpRequest(baseUrl, 'DELETE', '/api/customers/cust-clean', null, authHeaders)).status, 403);
    assert.strictEqual((await httpRequest(baseUrl, 'DELETE', '/api/customers/cust-clean', null, wrongAdminHeaders)).status, 403);
    assert.strictEqual((await httpRequest(baseUrl, 'DELETE', '/api/customers/cust-inexistente', null, adminHeaders)).status, 404);

    // Cliente sem vinculos -> 200
    const delCleanCust = await httpRequest(baseUrl, 'DELETE', '/api/customers/cust-clean', null, adminHeaders);
    assert.strictEqual(delCleanCust.status, 200);
    assert.strictEqual(delCleanCust.body.success, true);

    // Cliente vinculado apenas a empresa -> 409 HAS_DEPENDENCIES
    const delCompOnlyCust = await httpRequest(baseUrl, 'DELETE', '/api/customers/cust-comp-only', null, adminHeaders);
    assert.strictEqual(delCompOnlyCust.status, 409);
    assert.strictEqual(delCompOnlyCust.body.code, 'HAS_DEPENDENCIES');
    assert.deepStrictEqual(delCompOnlyCust.body.dependencies, { companies: 1, crmOpportunities: 0 });
    assert.match(delCompOnlyCust.body.error, /empresa/i);

    // Cliente vinculado apenas a oportunidade convertida -> 409 HAS_DEPENDENCIES
    const delCrmOnlyCust = await httpRequest(baseUrl, 'DELETE', '/api/customers/cust-crm-only', null, adminHeaders);
    assert.strictEqual(delCrmOnlyCust.status, 409);
    assert.strictEqual(delCrmOnlyCust.body.code, 'HAS_DEPENDENCIES');
    assert.deepStrictEqual(delCrmOnlyCust.body.dependencies, { companies: 0, crmOpportunities: 1 });
    assert.match(delCrmOnlyCust.body.error, /CRM/i);

    // Cliente com ambos os vinculos -> 409 HAS_DEPENDENCIES
    const delBothCust = await httpRequest(baseUrl, 'DELETE', '/api/customers/cust-both', null, adminHeaders);
    assert.strictEqual(delBothCust.status, 409);
    assert.strictEqual(delBothCust.body.code, 'HAS_DEPENDENCIES');
    assert.deepStrictEqual(delBothCust.body.dependencies, { companies: 1, crmOpportunities: 1 });

    // Confirmar que nenhum vinculo foi alterado apos tentativas
    const compsAfterCustBlock = await httpRequest(baseUrl, 'GET', '/api/companies', null, authHeaders);
    assert.strictEqual(compsAfterCustBlock.body.find((c) => c.id === 'comp-link-cust-only').customerId, 'cust-comp-only');
    assert.strictEqual(compsAfterCustBlock.body.find((c) => c.id === 'comp-link-both').customerId, 'cust-both');
    const oppAfterCustBlock = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities/opp-crm-cust-only', null, authHeaders);
    assert.strictEqual(oppAfterCustBlock.body.convertedCustomerId, 'cust-crm-only');
    assert.strictEqual(oppAfterCustBlock.body.activities.length, 1);

    // 2. Validacao de planStatus em POST /api/companies e PUT /api/companies/:id
    const allowedStatuses = ['ativo', 'em_negociacao', 'suspenso', 'cancelado'];
    const createdCompanyIds = [];
    for (const status of allowedStatuses) {
      const res = await httpRequest(
        baseUrl,
        'POST',
        '/api/companies',
        { corporateName: `EMPRESA STATUS ${status}`, cnpj: '', planStatus: status },
        authHeaders
      );
      assert.strictEqual(res.status, 201, `POST falhou para status permitido ${status}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.planStatus, status);
      createdCompanyIds.push(res.body.id);
    }

    const editTargetId = createdCompanyIds[0];
    for (const status of allowedStatuses) {
      const res = await httpRequest(
        baseUrl,
        'PUT',
        `/api/companies/${editTargetId}`,
        { planStatus: status },
        authHeaders
      );
      assert.strictEqual(res.status, 200, `PUT falhou para status permitido ${status}`);
      assert.strictEqual(res.body.planStatus, status);
    }

    const invalidStatuses = ['pendente', 'arquivado', '', '   ', null, 123, { status: 'ativo' }];
    for (const badStatus of invalidStatuses) {
      const postBad = await httpRequest(
        baseUrl,
        'POST',
        '/api/companies',
        { corporateName: 'EMPRESA INVALIDA LTDA', cnpj: '', planStatus: badStatus },
        authHeaders
      );
      assert.strictEqual(postBad.status, 400, `POST deveria rejeitar planStatus=${JSON.stringify(badStatus)}`);
      assert.strictEqual(postBad.body.code, 'INVALID_PLAN_STATUS');

      const putBad = await httpRequest(
        baseUrl,
        'PUT',
        `/api/companies/${editTargetId}`,
        { planStatus: badStatus },
        authHeaders
      );
      assert.strictEqual(putBad.status, 400, `PUT deveria rejeitar planStatus=${JSON.stringify(badStatus)}`);
      assert.strictEqual(putBad.body.code, 'INVALID_PLAN_STATUS');
    }

    // Compatibilidade com registro legado sem planStatus (nao altera automaticamente o campo no DB)
    const legacyList = await httpRequest(baseUrl, 'GET', '/api/companies', null, authHeaders);
    const legacyComp = legacyList.body.find((c) => c.id === 'comp-legacy-no-planstatus');
    assert.strictEqual(legacyComp.planStatus, 'ativo');
    assert.strictEqual(legacyComp.countsForActiveMrr, true);

    const legacyEditOtherField = await httpRequest(
      baseUrl,
      'PUT',
      '/api/companies/comp-legacy-no-planstatus',
      { contactRole: 'DIRETOR' },
      authHeaders
    );
    assert.strictEqual(legacyEditOtherField.status, 200);
    assert.strictEqual(legacyEditOtherField.body.planStatus, 'ativo');

    console.log('WORKER_STAB2_OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runReloadWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir);

  const dbModule = require('../server/db');
  await dbModule.ensureDatabaseLoaded();
  const db = dbModule.getDatabase();

  // Cliente limpo excluido; os 3 vinculados preservados
  assert.strictEqual(db.customers.some((c) => c.id === 'cust-clean'), false);
  assert.strictEqual(db.customers.length, 3);
  assert.ok(db.customers.some((c) => c.id === 'cust-comp-only'));
  assert.ok(db.customers.some((c) => c.id === 'cust-crm-only'));
  assert.ok(db.customers.some((c) => c.id === 'cust-both'));

  // Registro legado sem planStatus nao teve planStatus gravado automaticamente ao editar outro campo
  const rawLegacy = db.companies.find((c) => c.id === 'comp-legacy-no-planstatus');
  assert.strictEqual(rawLegacy.planStatus, undefined);
  assert.strictEqual(rawLegacy.contactRole, 'DIRETOR');

  console.log('RELOAD_STAB2_OK');
}

async function runCoordinator() {
  await runHelpersTests();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-stab2-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir);
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_STAB2_OK')) {
      throw new Error(`Worker Estabilizacao 2 falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`);
    }
    console.log('Stage 1 (DELETE customer 409/200, planStatus POST/PUT 200/400 e legado): OK');

    const reload = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reload.code !== 0 || !reload.stdout.includes('RELOAD_STAB2_OK')) {
      throw new Error(`Reload Estabilizacao 2 falhou (code=${reload.code}):\nSTDOUT:\n${reload.stdout}\nSTDERR:\n${reload.stderr}`);
    }
    console.log('Stage 2 (Persistencia apos recarga limpa): OK');
    console.log('ALL_STABILIZATION2_TESTS_PASSED');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv.includes('--isolated-worker')) {
  runIsolatedWorker().catch((err) => { console.error(err); process.exit(1); });
} else if (process.argv.includes('--reload-worker')) {
  runReloadWorker().catch((err) => { console.error(err); process.exit(1); });
} else {
  runCoordinator().catch((err) => { console.error(err); process.exit(1); });
}
