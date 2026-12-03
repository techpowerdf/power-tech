const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createServer } = require('vite');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const TEST_ADMIN_USERNAME = 'crm_b4a_admin';
const TEST_ADMIN_NAME = 'Administrador Bloco4A';
const TEST_ADMIN_SECRET = 'CrmB4aTest#2026';

function createFictionalPasswordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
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
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch (e) {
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
  for (const key of cloudVars) {
    delete childEnv[key];
  }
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
        id: 'usr-crm-b4a-01',
        username: TEST_ADMIN_USERNAME,
        name: TEST_ADMIN_NAME,
        role: 'admin',
        active: true,
        passwordHash: createFictionalPasswordHash(TEST_ADMIN_SECRET),
        permissions: {
          dashboard: true,
          workOrders: true,
          workOrdersDelete: true,
          pos: true,
          quotes: true,
          inventory: true,
          services: true,
          customers: true,
          companies: true,
          fiscal: true,
          backup: true,
          settings: true
        },
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companyPlans: [{ id: 'plan-b4a-01', name: 'PLANO PRATA', monthlyFee: 1500, active: true }],
    companies: [
      {
        id: 'comp-b4a-01',
        corporateName: 'EMPRESA CLIENTE MANTIDA LTDA',
        tradeName: 'EMPRESA CLIENTE MANTIDA',
        cnpj: '11222333000181',
        createdAt: '2026-01-05T10:00:00.000Z'
      }
    ],
    companyEquipments: [],
    companyMaintenances: [],
    crmOpportunities: [
      {
        id: 'opp-b4a-01',
        code: 'CRM-0001',
        originType: 'prospecto',
        companyName: 'ESCRITORIO HORIZONTE ADVOCACIA',
        segment: 'escritorio',
        contactName: 'MARINA SOUZA',
        stage: 'contato_inicial',
        priority: 'alta',
        estimatedMonthlyValue: 1800,
        nextAction: 'Ligar inicialmente',
        nextActionType: 'ligacao',
        nextActionDate: '2026-12-01',
        lastContactAt: '2026-11-28T10:00:00',
        lastContactSummary: 'Contato previo existente antes do Bloco 4A',
        activities: [
          {
            id: 'act-existente-01',
            opportunityId: 'opp-b4a-01',
            type: 'observacao',
            date: '2026-11-28T10:00:00',
            summary: 'Contato previo existente antes do Bloco 4A',
            createdBy: 'Usuario Anterior',
            createdAt: '2026-11-28T10:00:00.000Z'
          }
        ],
        createdAt: '2026-11-28T10:00:00.000Z',
        updatedAt: '2026-11-28T10:00:00.000Z'
      }
    ],
    customers: [{ id: 'cust-01', name: 'Cliente Varejo' }],
    workOrders: [{ id: 'os-01', code: 'OS-0001' }],
    sales: [{ id: 'sale-01', total: 200 }],
    expenses: [{ id: 'exp-01', amount: 50 }],
    products: [],
    services: [],
    quotes: [],
    settings: { companyName: 'POWER TECH B4A TEST' }
  };

  fs.mkdirSync(tempDir, { recursive: true });
  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(seeded, null, 2), 'utf8');
}

function runWorkerSubprocess(modeFlag, tempDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, modeFlag], {
      cwd: WORKSPACE_DIR,
      env: {
        ...createIsolatedEnv(tempDir),
        TEST_TEMP_DIR: tempDir
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
    child.on('error', reject);
  });
}

async function runIsolatedWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir, 'TEST_TEMP_DIR obrigatorio');

  const supabaseService = require('../server/supabaseService');
  assert.strictEqual(supabaseService.isSupabaseConfigured(), false);
  assert.strictEqual(supabaseService.getPgPool(), null);

  const dbModule = require('../server/db');
  assert.strictEqual(
    path.resolve(dbModule.DB_FILE).toLowerCase(),
    path.resolve(path.join(tempDir, 'database.json')).toLowerCase()
  );
  await dbModule.ensureDatabaseLoaded();

  const app = require('../server/index');
  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Autenticacao obrigatoria
    const unauthGet = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities/opp-b4a-01/activities');
    assert.strictEqual(unauthGet.status, 401);

    const unauthPost = await httpRequest(baseUrl, 'POST', '/api/crm/opportunities/opp-b4a-01/activities', {
      type: 'ligacao',
      summary: 'Tentativa sem token'
    });
    assert.strictEqual(unauthPost.status, 401);

    const loginRes = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: TEST_ADMIN_USERNAME,
      password: TEST_ADMIN_SECRET
    });
    assert.strictEqual(loginRes.status, 200);
    const token = loginRes.body.token;
    const authHeaders = { Authorization: `Bearer ${token}` };

    // 2. Validacoes de entrada e 404
    const invalidCases = [
      ['/api/crm/opportunities/inexistente/activities', { type: 'ligacao', summary: 'Teste' }, 404, null],
      ['/api/crm/opportunities/opp-b4a-01/activities', { type: 'sinal_fumaca', summary: 'Teste' }, 400, 'INVALID_CRM_ACTIVITY_TYPE'],
      ['/api/crm/opportunities/opp-b4a-01/activities', { type: 'ligacao', summary: '   ' }, 400, 'MISSING_ACTIVITY_SUMMARY'],
      ['/api/crm/opportunities/opp-b4a-01/activities', { type: 'ligacao', summary: 'Ok', date: '2026-02-31T10:00' }, 400, 'INVALID_ACTIVITY_DATE'],
      ['/api/crm/opportunities/opp-b4a-01/activities', { type: 'ligacao', summary: 'Ok', date: '2026-12-02T25:10' }, 400, 'INVALID_ACTIVITY_DATE'],
      ['/api/crm/opportunities/opp-b4a-01/activities', { type: 'whatsapp', summary: 'Ok', nextActionDateScheduled: '2026-02-30' }, 400, 'INVALID_DATE'],
      ['/api/crm/opportunities/opp-b4a-01/activities', { type: 'whatsapp', summary: 'Ok', nextActionTypeScheduled: 'pombo' }, 400, 'INVALID_CRM_NEXT_ACTION_TYPE']
    ];

    for (const [route, payload, expectedStatus, expectedCode] of invalidCases) {
      const res = await httpRequest(baseUrl, 'POST', route, payload, authHeaders);
      assert.strictEqual(res.status, expectedStatus, `Esperado ${expectedStatus} em ${JSON.stringify(payload)}, veio ${res.status}`);
      if (expectedCode) {
        assert.strictEqual(res.body.code, expectedCode);
      }
    }

    // Append-only: nao deve haver rota de edicao ou exclusao de atividades
    const noEdit = await httpRequest(baseUrl, 'PUT', '/api/crm/opportunities/opp-b4a-01/activities/act-existente-01', { summary: 'Hack' }, authHeaders);
    assert.strictEqual(noEdit.status, 404);
    const noDelete = await httpRequest(baseUrl, 'DELETE', '/api/crm/opportunities/opp-b4a-01/activities/act-existente-01', null, authHeaders);
    assert.strictEqual(noDelete.status, 404);

    // 3. Registrar atividade com atualizacao atomica da proxima acao e idempotencia
    const reqId1 = 'req-b4a-unica-001';
    const act1Payload = {
      type: 'whatsapp',
      date: '2026-12-02T14:30',
      summary: 'Envio de apresentacao comercial via WhatsApp',
      outcome: 'Cliente solicitou reuniao para validar inventario',
      updateNextAction: true,
      nextActionScheduled: 'Reuniao de levantamento tecnico',
      nextActionDateScheduled: '2026-12-05',
      nextActionTypeScheduled: 'reuniao',
      clientRequestId: reqId1
    };

    const add1 = await httpRequest(baseUrl, 'POST', '/api/crm/opportunities/opp-b4a-01/activities', act1Payload, authHeaders);
    assert.strictEqual(add1.status, 201, `Esperado 201, veio ${add1.status}: ${JSON.stringify(add1.body)}`);
    assert.strictEqual(add1.body.deduplicated, false);
    assert.strictEqual(add1.body.activity.createdBy, TEST_ADMIN_NAME);
    assert.strictEqual(add1.body.activity.type, 'whatsapp');
    assert.strictEqual(add1.body.activity.date, '2026-12-02T14:30');
    assert.strictEqual(add1.body.opportunity.activities.length, 2, 'Deve preservar atividade anterior + nova');
    assert.strictEqual(add1.body.opportunity.nextAction, 'Reuniao de levantamento tecnico');
    assert.strictEqual(add1.body.opportunity.nextActionDate, '2026-12-05');
    assert.strictEqual(add1.body.opportunity.nextActionType, 'reuniao');
    assert.strictEqual(add1.body.opportunity.lastContactAt, '2026-12-02T14:30');
    assert.strictEqual(add1.body.opportunity.lastContactSummary, 'Envio de apresentacao comercial via WhatsApp');

    // Reenvio idempotente com o mesmo clientRequestId -> HTTP 200 sem duplicar
    const retry1 = await httpRequest(baseUrl, 'POST', '/api/crm/opportunities/opp-b4a-01/activities', act1Payload, authHeaders);
    assert.strictEqual(retry1.status, 200);
    assert.strictEqual(retry1.body.deduplicated, true);
    assert.strictEqual(retry1.body.activity.id, add1.body.activity.id);
    assert.strictEqual(retry1.body.opportunity.activities.length, 2, 'Nao pode duplicar com mesmo clientRequestId');

    // 4. Registrar atividade retroativa (data anterior a 2026-12-02T14:30) nao deve regredir lastContactAt
    const retroRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-b4a-01/activities',
      {
        type: 'email',
        date: '2026-12-01T09:15',
        summary: 'E-mail de boas vindas enviado anteriormente',
        clientRequestId: 'req-b4a-retro-002'
      },
      authHeaders
    );
    assert.strictEqual(retroRes.status, 201);
    assert.strictEqual(retroRes.body.opportunity.activities.length, 3);
    assert.strictEqual(
      retroRes.body.opportunity.lastContactAt,
      '2026-12-02T14:30',
      'Registro retroativo nao pode sobrescrever lastContactAt mais recente'
    );
    assert.strictEqual(
      retroRes.body.opportunity.lastContactSummary,
      'Envio de apresentacao comercial via WhatsApp'
    );

    // 5. Requisicoes concorrentes nao perdem atividades
    const [concA, concB] = await Promise.all([
      httpRequest(
        baseUrl,
        'POST',
        '/api/crm/opportunities/opp-b4a-01/activities',
        {
          type: 'visita',
          date: '2026-12-02T16:00',
          summary: 'Visita tecnica rapida ao escritorio',
          clientRequestId: 'req-conc-a'
        },
        authHeaders
      ),
      httpRequest(
        baseUrl,
        'POST',
        '/api/crm/opportunities/opp-b4a-01/activities',
        {
          type: 'observacao',
          date: '2026-12-02T16:05',
          summary: 'Anotacao interna pos-visita',
          clientRequestId: 'req-conc-b'
        },
        authHeaders
      )
    ]);
    assert.strictEqual(concA.status, 201);
    assert.strictEqual(concB.status, 201);

    const listActs = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities/opp-b4a-01/activities', null, authHeaders);
    assert.strictEqual(listActs.status, 200);
    assert.strictEqual(listActs.body.length, 5, 'Todas as 5 atividades devem coexistir');
    // Ordem cronologica descendente esperada pelo endpoint GET: 16:05 -> 16:00 -> 14:30 -> 01/12 09:15 -> 28/11 10:00
    assert.deepStrictEqual(
      listActs.body.map((a) => a.summary),
      [
        'Anotacao interna pos-visita',
        'Visita tecnica rapida ao escritorio',
        'Envio de apresentacao comercial via WhatsApp',
        'E-mail de boas vindas enviado anteriormente',
        'Contato previo existente antes do Bloco 4A'
      ]
    );

    // 6. Editar oportunidade via PUT (inclusive troca de etapa) nao apaga historico nem lastContact
    const putOpp = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-b4a-01',
      {
        stage: 'negociacao',
        estimatedMonthlyValue: 2200,
        activities: [] // tentativa de sobrescrita deve ser ignorada
      },
      authHeaders
    );
    assert.strictEqual(putOpp.status, 200);
    assert.strictEqual(putOpp.body.stage, 'negociacao');
    assert.strictEqual(putOpp.body.estimatedMonthlyValue, 2200);
    assert.strictEqual(putOpp.body.activities.length, 5, 'PUT de oportunidade nunca pode apagar historico');
    assert.strictEqual(putOpp.body.lastContactAt, '2026-12-02T16:05');

    console.log('WORKER_B4A_OK');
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

  // Preserva colecoes nao relacionadas
  assert.strictEqual(db.companies.length, 1);
  assert.strictEqual(db.companyPlans.length, 1);
  assert.strictEqual(db.customers.length, 1);
  assert.strictEqual(db.workOrders.length, 1);
  assert.strictEqual(db.sales.length, 1);
  assert.strictEqual(db.expenses.length, 1);

  const opp = db.crmOpportunities.find((o) => o.id === 'opp-b4a-01');
  assert.ok(opp);
  assert.strictEqual(opp.stage, 'negociacao');
  assert.strictEqual(opp.nextActionDate, '2026-12-05');
  assert.strictEqual(opp.lastContactAt, '2026-12-02T16:05');
  assert.strictEqual(opp.activities.length, 5);

  console.log('RELOAD_B4A_OK');
}

async function runHelperTests() {
  const viteServer = await createServer({
    root: WORKSPACE_DIR,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent'
  });

  try {
    const helpers = await viteServer.ssrLoadModule('/src/utils/crmHelpers.ts');

    assert.ok(helpers.CRM_ACTIVITY_TYPE_META.ligacao);
    assert.ok(helpers.CRM_ACTIVITY_TYPE_META.whatsapp);
    assert.ok(helpers.CRM_ACTIVITY_TYPE_META.observacao);

    const sampleActs = [
      { id: 'a1', opportunityId: 'o1', type: 'ligacao', date: '2026-12-01T09:00', summary: 'Primeira', createdAt: '2026-12-01T09:00:00Z' },
      { id: 'a3', opportunityId: 'o1', type: 'visita', date: '2026-12-02T15:30', summary: 'Terceira', createdAt: '2026-12-02T15:30:00Z' },
      { id: 'a2', opportunityId: 'o1', type: 'email', date: '2026-12-02T08:15', summary: 'Segunda', createdAt: '2026-12-02T08:15:00Z' }
    ];

    const desc = helpers.sortCrmActivitiesChronological(sampleActs, 'desc');
    assert.deepStrictEqual(desc.map((a) => a.id), ['a3', 'a2', 'a1']);

    const asc = helpers.sortCrmActivitiesChronological(sampleActs, 'asc');
    assert.deepStrictEqual(asc.map((a) => a.id), ['a1', 'a2', 'a3']);

    assert.strictEqual(helpers.getLatestCrmActivity(sampleActs).id, 'a3');
    assert.deepStrictEqual(helpers.formatIsoDateTimeBr('2026-12-02T14:30'), {
      date: '02/12/2026',
      time: '14:30',
      formatted: '02/12/2026 às 14:30'
    });
    assert.deepStrictEqual(helpers.formatIsoDateTimeBr('2026-12-02'), {
      date: '02/12/2026',
      time: '',
      formatted: '02/12/2026'
    });

    const reqId1 = helpers.generateCrmClientRequestId();
    const reqId2 = helpers.generateCrmClientRequestId();
    assert.ok(reqId1.startsWith('crm-req-'));
    assert.notStrictEqual(reqId1, reqId2);

    console.log('HELPERS_B4A_OK');
  } finally {
    await viteServer.close();
  }
}

async function runCoordinator() {
  await runHelperTests();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-crm-phase2-b4a-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir);
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_B4A_OK')) {
      throw new Error(`Worker B4A falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`);
    }
    console.log('Stage 1 (Auth, validacoes, append-only, idempotencia, concorrencia, preservacao PUT): OK');

    const reload = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reload.code !== 0 || !reload.stdout.includes('RELOAD_B4A_OK')) {
      throw new Error(`Reload B4A falhou (code=${reload.code}):\nSTDOUT:\n${reload.stdout}\nSTDERR:\n${reload.stderr}`);
    }
    console.log('Stage 2 (Persistencia e recarga em processo isolado): OK');
    console.log('ALL_CRM_PHASE2_BLOCK4A_TESTS_PASSED');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv.includes('--isolated-worker')) {
  runIsolatedWorker().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else if (process.argv.includes('--reload-worker')) {
  runReloadWorker().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  runCoordinator().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
