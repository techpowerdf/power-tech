const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const ADMIN_USER = 'stab1_admin';
const ADMIN_PASS = 'Stab1Admin#2026';
const OP_ALLOWED_USER = 'stab1_op_ok';
const OP_ALLOWED_PASS = 'Stab1OpOk#2026';
const OP_DENIED_USER = 'stab1_op_no';
const OP_DENIED_PASS = 'Stab1OpNo#2026';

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
  const basePerms = {
    dashboard: true,
    workOrders: true,
    workOrdersDelete: false,
    pos: true,
    quotes: true,
    inventory: true,
    services: true,
    customers: true,
    fiscal: false,
    backup: false,
    settings: false,
    reports: true,
    expenses: true
  };

  const compCnpj = makeValidCnpj('778889990001');

  const seeded = {
    users: [
      {
        id: 'usr-s1-admin',
        username: ADMIN_USER,
        name: 'Admin Estab 1',
        role: 'admin',
        active: true,
        passwordHash: createFictionalPasswordHash(ADMIN_PASS),
        permissions: { ...basePerms, workOrdersDelete: true, companies: true },
        createdAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'usr-s1-op-ok',
        username: OP_ALLOWED_USER,
        name: 'Operador Com Permissao',
        role: 'operador',
        active: true,
        passwordHash: createFictionalPasswordHash(OP_ALLOWED_PASS),
        permissions: { ...basePerms, companies: true },
        createdAt: '2026-01-01T10:05:00.000Z'
      },
      {
        id: 'usr-s1-op-no',
        username: OP_DENIED_USER,
        name: 'Operador Sem Permissao',
        role: 'operador',
        active: true,
        passwordHash: createFictionalPasswordHash(OP_DENIED_PASS),
        permissions: { ...basePerms, companies: false },
        createdAt: '2026-01-01T10:10:00.000Z'
      }
    ],
    companyPlans: [
      { id: 'plan-s1-1', name: 'PLANO CORP S1', monthlyFee: 2000, active: true }
    ],
    companies: [
      {
        id: 'comp-s1-main',
        cnpj: compCnpj,
        corporateName: 'EMPRESA ESTABILIZACAO 1 LTDA',
        tradeName: 'EMPRESA ESTAB 1',
        contactName: 'ROGERIO',
        customerId: 'cust-s1-1',
        planId: 'plan-s1-1',
        planName: 'PLANO CORP S1',
        planStatus: 'ativo',
        planValue: 2000,
        active: true,
        createdAt: '2026-01-05T10:00:00.000Z'
      },
      {
        id: 'comp-s1-toggle-cycle',
        cnpj: makeValidCnpj('889990000001'),
        corporateName: 'EMPRESA REATIVACAO S1 LTDA',
        tradeName: 'EMPRESA REATIVACAO',
        contactName: 'SILVIA',
        customerId: 'cust-s1-1',
        planId: 'plan-s1-1',
        planName: 'PLANO CORP S1',
        planStatus: 'ativo',
        planValue: 1500,
        active: true,
        createdAt: '2026-01-06T10:00:00.000Z'
      }
    ],
    customers: [
      {
        id: 'cust-s1-1',
        name: 'EMPRESA ESTABILIZACAO 1 LTDA',
        document: compCnpj,
        createdAt: '2026-01-04T10:00:00.000Z'
      }
    ],
    companyEquipments: [
      {
        id: 'eq-s1-1',
        companyId: 'comp-s1-main',
        companyName: 'EMPRESA ESTAB 1',
        patrimonio: 'PAT-S1-001',
        type: 'Servidor',
        status: 'operacional',
        active: true,
        createdAt: '2026-02-01T10:00:00.000Z'
      }
    ],
    companyMaintenances: [
      {
        id: 'maint-s1-1',
        orderNumber: 1,
        companyId: 'comp-s1-main',
        equipmentId: 'eq-s1-1',
        type: 'preventiva',
        description: 'Manutencao preventiva S1',
        status: 'concluida',
        createdAt: '2026-02-10T10:00:00.000Z'
      }
    ],
    workOrders: [
      {
        id: 'os-s1-1',
        number: 101,
        customerId: 'cust-s1-1',
        customerName: 'EMPRESA ESTABILIZACAO 1 LTDA',
        equipment: 'Notebook',
        status: 'aberta',
        createdAt: '2026-02-11T10:00:00.000Z'
      }
    ],
    sales: [],
    expenses: [],
    products: [],
    services: [],
    quotes: [],
    crmOpportunities: [
      {
        id: 'opp-s1-linked',
        code: 'CRM-0001',
        originType: 'empresa_existente',
        companyId: 'comp-s1-main',
        convertedCompanyId: 'comp-s1-main',
        convertedAt: '2026-11-15T10:00:00.000Z',
        companyName: 'EMPRESA ESTAB 1',
        cnpj: compCnpj,
        segment: 'contabilidade',
        contactName: 'ROGERIO',
        stage: 'fechado_ganho',
        priority: 'alta',
        estimatedMonthlyValue: 2000,
        activities: [
          {
            id: 'act-s1-1',
            opportunityId: 'opp-s1-linked',
            type: 'reuniao',
            date: '2026-11-14T15:00:00',
            summary: 'Contrato assinado em reuniao',
            createdAt: '2026-11-14T15:00:00.000Z'
          }
        ],
        createdAt: '2026-11-01T10:00:00.000Z'
      },
      {
        id: 'opp-s1-won',
        code: 'CRM-0002',
        originType: 'prospecto',
        companyName: 'PROSPECTO ESTAB 1',
        cnpj: makeValidCnpj('990001110001'),
        segment: 'escritorio',
        contactName: 'TIAGO',
        stage: 'fechado_ganho',
        priority: 'media',
        estimatedMonthlyValue: 1100,
        activities: [],
        createdAt: '2026-11-02T10:00:00.000Z'
      }
    ],
    settings: { companyName: 'POWER TECH STAB1' }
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

async function loginAs(baseUrl, username, password) {
  const res = await httpRequest(baseUrl, 'POST', '/api/auth/login', { username, password });
  assert.strictEqual(res.status, 200, `Login falhou para ${username}: ${JSON.stringify(res.body)}`);
  return res.body.token;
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
    const adminToken = await loginAs(baseUrl, ADMIN_USER, ADMIN_PASS);
    const opAllowedToken = await loginAs(baseUrl, OP_ALLOWED_USER, OP_ALLOWED_PASS);
    const opDeniedToken = await loginAs(baseUrl, OP_DENIED_USER, OP_DENIED_PASS);

    const adminHeaders = {
      Authorization: `Bearer ${adminToken}`,
      'x-admin-password': encodeURIComponent(ADMIN_PASS)
    };
    const opAllowedHeaders = { Authorization: `Bearer ${opAllowedToken}` };
    const opDeniedHeaders = {
      Authorization: `Bearer ${opDeniedToken}`,
      'x-admin-password': encodeURIComponent(ADMIN_PASS)
    };

    // =========================================================================
    // 1. TESTES DE PERMISSOES (401 nao autenticado / 403 sem permissao / 200 com permissao)
    // =========================================================================
    const protectedEndpoints = [
      ['GET', '/api/companies', null],
      ['POST', '/api/companies', { corporateName: 'BLOQ LTDA', cnpj: '' }],
      ['PUT', '/api/companies/comp-s1-main', { active: false }],
      ['DELETE', '/api/companies/comp-s1-main', null],
      ['GET', '/api/company-plans', null],
      ['POST', '/api/company-plans', { name: 'PLANO BLOQ', monthlyFee: 100 }],
      ['PUT', '/api/company-plans/plan-s1-1', { name: 'PLANO ALT' }],
      ['DELETE', '/api/company-plans/plan-s1-1', null],
      ['GET', '/api/company-equipments', null],
      ['POST', '/api/company-equipments', { companyId: 'comp-s1-main', patrimonio: 'X', type: 'Desktop' }],
      ['PUT', '/api/company-equipments/eq-s1-1', { notes: 'teste' }],
      ['DELETE', '/api/company-equipments/eq-s1-1', null],
      ['GET', '/api/company-maintenances', null],
      ['POST', '/api/company-maintenances', { companyId: 'comp-s1-main', description: 'x' }],
      ['PUT', '/api/company-maintenances/maint-s1-1', { description: 'x' }],
      ['DELETE', '/api/company-maintenances/maint-s1-1', null],
      ['GET', '/api/crm/opportunities', null],
      ['GET', '/api/crm/opportunities/opp-s1-linked', null],
      ['POST', '/api/crm/opportunities', { companyName: 'CRM BLOQ', contactName: 'A', segment: 'escritorio' }],
      ['PUT', '/api/crm/opportunities/opp-s1-linked', { notes: 'bloq' }],
      ['DELETE', '/api/crm/opportunities/opp-s1-linked', null],
      ['GET', '/api/crm/opportunities/opp-s1-linked/activities', null],
      ['POST', '/api/crm/opportunities/opp-s1-linked/activities', { type: 'ligacao', summary: 'bloq', date: '2026-12-01T10:00:00' }],
      ['POST', '/api/crm/opportunities/opp-s1-won/convert', { mode: 'create_new' }]
    ];

    for (const [method, route, body] of protectedEndpoints) {
      const unauthRes = await httpRequest(baseUrl, method, route, body);
      assert.strictEqual(
        unauthRes.status,
        401,
        `Esperado 401 sem token em ${method} ${route}, recebeu ${unauthRes.status}`
      );

      const deniedRes = await httpRequest(baseUrl, method, route, body, opDeniedHeaders);
      assert.strictEqual(
        deniedRes.status,
        403,
        `Esperado 403 sem permissao companies em ${method} ${route}, recebeu ${deniedRes.status}: ${JSON.stringify(deniedRes.body)}`
      );
      assert.strictEqual(deniedRes.body.code, 'FORBIDDEN_COMPANIES_PERMISSION');
    }

    // Demais modulos continuam funcionando normalmente para o operador sem permissao de Empresas
    const osAllowedForDeniedOp = await httpRequest(baseUrl, 'GET', '/api/work-orders', null, opDeniedHeaders);
    assert.strictEqual(osAllowedForDeniedOp.status, 200);
    const custAllowedForDeniedOp = await httpRequest(baseUrl, 'GET', '/api/customers', null, opDeniedHeaders);
    assert.strictEqual(custAllowedForDeniedOp.status, 200);

    // Operador COM permissao consegue ler, criar e editar em Empresas e CRM
    assert.strictEqual((await httpRequest(baseUrl, 'GET', '/api/companies', null, opAllowedHeaders)).status, 200);
    assert.strictEqual((await httpRequest(baseUrl, 'GET', '/api/crm/opportunities', null, opAllowedHeaders)).status, 200);

    const opCreatedComp = await httpRequest(
      baseUrl,
      'POST',
      '/api/companies',
      { corporateName: 'EMPRESA OPERADOR PERMITIDO LTDA', cnpj: '', planValue: 300, planStatus: 'ativo' },
      opAllowedHeaders
    );
    assert.strictEqual(opCreatedComp.status, 201);

    const opEditedComp = await httpRequest(
      baseUrl,
      'PUT',
      `/api/companies/${opCreatedComp.body.id}`,
      { contactRole: 'TI' },
      opAllowedHeaders
    );
    assert.strictEqual(opEditedComp.status, 200);

    // Exclusao continua exigindo admin password mesmo para operador com permissao companies
    const opDeleteNoAdminPwd = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/companies/${opCreatedComp.body.id}`,
      null,
      opAllowedHeaders
    );
    assert.strictEqual(opDeleteNoAdminPwd.status, 403);

    // Admin exclui a empresa temporaria limpa
    const adminDelClean = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/companies/${opCreatedComp.body.id}`,
      null,
      adminHeaders
    );
    assert.strictEqual(adminDelClean.status, 200);

    // =========================================================================
    // 2. TESTES DE INATIVACAO E REATIVACAO PRESERVANDO VINCULOS E RECALCULANDO MRR
    // =========================================================================
    // Inativar comp-s1-main (vinculada a CRM, cliente, equipamento e manutencao)
    const inactivateMain = await httpRequest(
      baseUrl,
      'PUT',
      '/api/companies/comp-s1-main',
      { active: false },
      opAllowedHeaders
    );
    assert.strictEqual(inactivateMain.status, 200);
    assert.strictEqual(inactivateMain.body.active, false);
    assert.strictEqual(inactivateMain.body.countsForActiveMrr, false);
    assert.ok(inactivateMain.body.inactivatedAt);
    assert.strictEqual(inactivateMain.body.customerId, 'cust-s1-1');

    // Permanece cadastrada em GET /api/companies, ausente em activeOnly=true
    const allAfterInact = await httpRequest(baseUrl, 'GET', '/api/companies', null, opAllowedHeaders);
    const activeOnlyAfterInact = await httpRequest(baseUrl, 'GET', '/api/companies?activeOnly=true', null, opAllowedHeaders);
    assert.strictEqual(allAfterInact.body.some((c) => c.id === 'comp-s1-main' && c.active === false), true);
    assert.strictEqual(activeOnlyAfterInact.body.some((c) => c.id === 'comp-s1-main'), false);

    // Vinculos permanecem intactos apos inativacao
    const eqAfterInact = await httpRequest(baseUrl, 'GET', '/api/company-equipments', null, opAllowedHeaders);
    assert.strictEqual(eqAfterInact.body.some((e) => e.id === 'eq-s1-1' && e.companyId === 'comp-s1-main'), true);
    const maintAfterInact = await httpRequest(baseUrl, 'GET', '/api/company-maintenances', null, opAllowedHeaders);
    assert.strictEqual(maintAfterInact.body.some((m) => m.id === 'maint-s1-1' && m.companyId === 'comp-s1-main'), true);
    const crmAfterInact = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities/opp-s1-linked', null, opAllowedHeaders);
    assert.strictEqual(crmAfterInact.status, 200);
    assert.strictEqual(crmAfterInact.body.companyId, 'comp-s1-main');
    assert.strictEqual(crmAfterInact.body.convertedCompanyId, 'comp-s1-main');
    assert.strictEqual(crmAfterInact.body.activities.length, 1);

    // Ciclo Inativar -> Reativar em comp-s1-toggle-cycle recalcula MRR (countsForActiveMrr: true -> false -> true)
    const inactToggle = await httpRequest(
      baseUrl,
      'PUT',
      '/api/companies/comp-s1-toggle-cycle',
      { active: false },
      adminHeaders
    );
    assert.strictEqual(inactToggle.status, 200);
    assert.strictEqual(inactToggle.body.active, false);
    assert.strictEqual(inactToggle.body.countsForActiveMrr, false);

    const reactToggle = await httpRequest(
      baseUrl,
      'PUT',
      '/api/companies/comp-s1-toggle-cycle',
      { active: true },
      adminHeaders
    );
    assert.strictEqual(reactToggle.status, 200);
    assert.strictEqual(reactToggle.body.active, true);
    assert.strictEqual(reactToggle.body.planStatus, 'ativo');
    assert.strictEqual(reactToggle.body.countsForActiveMrr, true);
    assert.strictEqual(reactToggle.body.customerId, 'cust-s1-1');

    console.log('WORKER_STAB1_OK');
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

  const compMain = db.companies.find((c) => c.id === 'comp-s1-main');
  const compReactivated = db.companies.find((c) => c.id === 'comp-s1-toggle-cycle');
  assert.ok(compMain && compMain.active === false && compMain.customerId === 'cust-s1-1');
  assert.ok(compReactivated && compReactivated.active === true && compReactivated.planStatus === 'ativo');
  assert.strictEqual(db.companyEquipments.length, 1);
  assert.strictEqual(db.companyMaintenances.length, 1);
  assert.strictEqual(db.crmOpportunities.find((o) => o.id === 'opp-s1-linked').activities.length, 1);

  console.log('RELOAD_STAB1_OK');
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-stab1-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir);
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_STAB1_OK')) {
      throw new Error(`Worker Estabilizacao 1 falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`);
    }
    console.log('Stage 1 (Permissoes 401/403/200, inativacao, reativacao e preservacao de vinculos): OK');

    const reload = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reload.code !== 0 || !reload.stdout.includes('RELOAD_STAB1_OK')) {
      throw new Error(`Reload Estabilizacao 1 falhou (code=${reload.code}):\nSTDOUT:\n${reload.stdout}\nSTDERR:\n${reload.stderr}`);
    }
    console.log('Stage 2 (Persistencia apos recarga limpa): OK');
    console.log('ALL_STABILIZATION1_TESTS_PASSED');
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
