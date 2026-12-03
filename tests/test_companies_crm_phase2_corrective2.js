const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const TEST_ADMIN_USERNAME = 'crm_corr2_admin';
const TEST_ADMIN_NAME = 'Auditor Corretivo 2';
const TEST_ADMIN_SECRET = 'CrmCorr2#2026';

function createFictionalPasswordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function makeValidCnpj(base12) {
  const cleanBase = String(base12).toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (cleanBase.length !== 12) throw new Error(`Base CNPJ invalida: ${base12}`);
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
  const outraEmpresaCnpj = makeValidCnpj('112223330001');
  const prospectNumCnpj = makeValidCnpj('556667770001');
  const thirdCompCnpj = makeValidCnpj('667778880001');

  const seeded = {
    users: [
      {
        id: 'usr-corr2-01',
        username: TEST_ADMIN_USERNAME,
        name: TEST_ADMIN_NAME,
        role: 'admin',
        active: true,
        passwordHash: createFictionalPasswordHash(TEST_ADMIN_SECRET),
        permissions: {
          dashboard: true, workOrders: true, workOrdersDelete: true,
          pos: true, quotes: true, inventory: true, services: true,
          customers: true, companies: true, fiscal: true, backup: true, settings: true
        },
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companyPlans: [{ id: 'plan-c2', name: 'PLANO CORR2', monthlyFee: 1500, active: true }],
    companies: [
      {
        id: 'comp-outra-empresa',
        cnpj: outraEmpresaCnpj,
        corporateName: 'OUTRA EMPRESA EXISTENTE LTDA',
        tradeName: 'OUTRA EMPRESA',
        contactName: 'CARLOS',
        planStatus: 'ativo',
        planValue: 1500,
        active: true,
        createdAt: '2026-01-05T10:00:00.000Z'
      },
      {
        id: 'comp-terceira-empresa',
        cnpj: thirdCompCnpj,
        corporateName: 'TERCEIRA EMPRESA LTDA',
        tradeName: 'TERCEIRA EMPRESA',
        contactName: 'DANIELA',
        planStatus: 'ativo',
        planValue: 1200,
        active: true,
        createdAt: '2026-01-06T10:00:00.000Z'
      }
    ],
    customers: [
      {
        id: 'cust-num-pj',
        name: 'ESCRITORIO NUMERICO PJ LTDA',
        document: prospectNumCnpj,
        createdAt: '2026-01-07T10:00:00.000Z'
      }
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
        id: 'opp-conv-num',
        code: 'CRM-0001',
        originType: 'prospecto',
        companyName: 'ESCRITORIO NUMERICO ORIG',
        corporateName: 'ESCRITORIO NUMERICO PJ LTDA',
        cnpj: prospectNumCnpj,
        segment: 'escritorio',
        contactName: 'ROBERTO',
        contactPhone: '(48) 3222-0001',
        contactEmail: 'roberto@numerico.local',
        stage: 'fechado_ganho',
        priority: 'alta',
        estimatedMonthlyValue: 2000,
        activities: [
          {
            id: 'act-num-c2',
            opportunityId: 'opp-conv-num',
            type: 'ligacao',
            date: '2026-12-01T10:00:00',
            summary: 'Fechamento confirmado via ligacao',
            createdAt: '2026-12-01T10:00:00.000Z'
          }
        ],
        createdAt: '2026-11-20T10:00:00.000Z'
      },
      {
        id: 'opp-conv-alpha',
        code: 'CRM-0002',
        originType: 'prospecto',
        companyName: 'CONTABILIDADE ALFA ORIG',
        corporateName: 'CONTABILIDADE ALFA LTDA',
        cnpj: '12.ABC.345/01DE-35',
        segment: 'contabilidade',
        contactName: 'MARINA',
        contactPhone: '(48) 3222-0002',
        contactEmail: 'marina@alfa.local',
        stage: 'fechado_ganho',
        priority: 'media',
        estimatedMonthlyValue: 1800,
        activities: [
          {
            id: 'act-alpha-c2',
            opportunityId: 'opp-conv-alpha',
            type: 'whatsapp',
            date: '2026-12-01T15:00:00',
            summary: 'Proposta aceita no WhatsApp',
            createdAt: '2026-12-01T15:00:00.000Z'
          }
        ],
        createdAt: '2026-11-21T10:00:00.000Z'
      },
      {
        id: 'opp-unconverted-prospect',
        code: 'CRM-0003',
        originType: 'prospecto',
        companyName: 'PROSPECTO NAO CONVERTIDO',
        segment: 'imobiliaria',
        contactName: 'LUCAS',
        stage: 'prospeccao',
        priority: 'media',
        estimatedMonthlyValue: 900,
        activities: [],
        createdAt: '2026-11-22T10:00:00.000Z'
      },
      {
        id: 'opp-linked-existing',
        code: 'CRM-0004',
        originType: 'empresa_existente',
        companyId: 'comp-outra-empresa',
        companyName: 'OUTRA EMPRESA',
        cnpj: outraEmpresaCnpj,
        segment: 'contabilidade',
        contactName: 'CARLOS',
        stage: 'negociacao',
        priority: 'alta',
        estimatedMonthlyValue: 1500,
        activities: [],
        createdAt: '2026-11-23T10:00:00.000Z'
      }
    ],
    settings: { companyName: 'POWER TECH CORR2 TEST' }
  };

  fs.mkdirSync(tempDir, { recursive: true });
  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(seeded, null, 2), 'utf8');
  return { outraEmpresaCnpj, prospectNumCnpj, thirdCompCnpj };
}

function runWorkerSubprocess(modeFlag, tempDir, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, modeFlag], {
      cwd: WORKSPACE_DIR,
      env: { ...createIsolatedEnv(tempDir), TEST_TEMP_DIR: tempDir, ...extraEnv },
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

async function runIsolatedWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  const outraEmpresaCnpj = process.env.TEST_OUTRA_CNPJ;
  const thirdCompCnpj = process.env.TEST_THIRD_CNPJ;
  assert.ok(tempDir && outraEmpresaCnpj && thirdCompCnpj);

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
      username: TEST_ADMIN_USERNAME,
      password: TEST_ADMIN_SECRET
    });
    assert.strictEqual(loginRes.status, 200);
    const authHeaders = { Authorization: `Bearer ${loginRes.body.token}` };

    // 1. Converter oportunidade com CNPJ numerico criando nova empresa + vinculo customer PJ
    const convNum = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-conv-num/convert',
      { mode: 'create_new', customerId: 'cust-num-pj', conversionRequestId: 'c2-req-num' },
      authHeaders
    );
    assert.strictEqual(convNum.status, 201);
    const convertedNumCompanyId = convNum.body.company.id;
    const origNumConvertedAt = convNum.body.opportunity.convertedAt;

    // 2. Converter oportunidade com CNPJ alfanumerico 12.ABC.345/01DE-35 criando nova empresa
    const convAlpha = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-conv-alpha/convert',
      { mode: 'create_new', conversionRequestId: 'c2-req-alpha' },
      authHeaders
    );
    assert.strictEqual(convAlpha.status, 201);
    const convertedAlphaCompanyId = convAlpha.body.company.id;
    const origAlphaConvertedAt = convAlpha.body.opportunity.convertedAt;

    // 3. Editar nome, telefone, email e observacoes das oportunidades JA convertidas (incluindo companyId: '' como o modal UI envia)
    const editNumRes = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-conv-num',
      {
        companyId: '',
        companyName: 'ESCRITORIO NUMERICO EDITADO POS CONVERSAO',
        contactPhone: '(48) 3222-9999',
        contactWhatsapp: '(48) 99999-8888',
        contactEmail: 'novo.roberto@numerico.local',
        notes: 'Atualizado sem erro 409'
      },
      authHeaders
    );
    assert.strictEqual(editNumRes.status, 200, `PUT pos-conversao numerica falhou: ${JSON.stringify(editNumRes.body)}`);
    assert.strictEqual(editNumRes.body.companyName, 'ESCRITORIO NUMERICO EDITADO POS CONVERSAO');
    assert.strictEqual(editNumRes.body.contactPhone, '(48) 3222-9999');
    assert.strictEqual(editNumRes.body.contactEmail, 'novo.roberto@numerico.local');
    assert.strictEqual(editNumRes.body.originType, 'prospecto');
    assert.strictEqual(editNumRes.body.stage, 'fechado_ganho');
    assert.strictEqual(editNumRes.body.convertedCompanyId, convertedNumCompanyId);
    assert.strictEqual(editNumRes.body.convertedCustomerId, 'cust-num-pj');
    assert.strictEqual(editNumRes.body.convertedBy, TEST_ADMIN_NAME);
    assert.strictEqual(editNumRes.body.conversionRequestId, 'c2-req-num');
    assert.strictEqual(editNumRes.body.convertedAt, origNumConvertedAt);
    assert.strictEqual(editNumRes.body.activities.length, 1);
    assert.strictEqual(editNumRes.body.activities[0].id, 'act-num-c2');

    // Confirma que a empresa convertida em db.companies NAO foi alterada pela edicao da oportunidade
    const compNumAfterEdit = dbModule.getDatabase().companies.find((c) => c.id === convertedNumCompanyId);
    assert.strictEqual(compNumAfterEdit.tradeName, 'ESCRITORIO NUMERICO ORIG');

    const editAlphaRes = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-conv-alpha',
      {
        companyName: 'CONTABILIDADE ALFA EDITADA',
        cnpj: '12.ABC.345/01DE-35',
        contactPhone: '(48) 3333-7777',
        contactEmail: 'novo.marina@alfa.local'
      },
      authHeaders
    );
    assert.strictEqual(editAlphaRes.status, 200, `PUT pos-conversao alfanumerica falhou: ${JSON.stringify(editAlphaRes.body)}`);
    assert.strictEqual(editAlphaRes.body.convertedCompanyId, convertedAlphaCompanyId);
    assert.strictEqual(editAlphaRes.body.convertedBy, TEST_ADMIN_NAME);
    assert.strictEqual(editAlphaRes.body.conversionRequestId, 'c2-req-alpha');
    assert.strictEqual(editAlphaRes.body.convertedAt, origAlphaConvertedAt);
    assert.strictEqual(editAlphaRes.body.activities.length, 1);
    assert.strictEqual(editAlphaRes.body.activities[0].id, 'act-alpha-c2');

    // 4. Tentar editar oportunidade convertida alterando CNPJ para OUTRA empresa -> deve continuar bloqueando com 409!
    const hijackCnpjRes = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-conv-alpha',
      { cnpj: outraEmpresaCnpj },
      authHeaders
    );
    assert.strictEqual(hijackCnpjRes.status, 409);
    assert.strictEqual(hijackCnpjRes.body.code, 'DUPLICATE_COMPANY_CNPJ');
    assert.strictEqual(hijackCnpjRes.body.existingCompanyId, 'comp-outra-empresa');

    // Validacao matematica de CNPJ continua estrita para numerico e alfanumerico
    const invalidAlpha = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-conv-alpha',
      { cnpj: '12.ABC.345/01DE-00' },
      authHeaders
    );
    assert.strictEqual(invalidAlpha.status, 400);
    assert.strictEqual(invalidAlpha.body.code, 'INVALID_CNPJ');

    const invalidNum = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-conv-num',
      { cnpj: '11.222.333/0001-00' },
      authHeaders
    );
    assert.strictEqual(invalidNum.status, 400);
    assert.strictEqual(invalidNum.body.code, 'INVALID_CNPJ');

    // 5. Regressao: prospecto NAO convertido continua bloqueando CNPJ pertencente a empresa existente
    const unconvertedConflict = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-unconverted-prospect',
      { cnpj: outraEmpresaCnpj },
      authHeaders
    );
    assert.strictEqual(unconvertedConflict.status, 409);
    assert.strictEqual(unconvertedConflict.body.code, 'DUPLICATE_COMPANY_CNPJ');

    // 6. Regressao: oportunidade vinculada a empresa existente continua permitindo edicao do proprio registro e bloqueando CNPJ de terceira
    const linkedOwnEdit = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-linked-existing',
      { companyName: 'OUTRA EMPRESA CONTABIL', contactEmail: 'carlos@outra.local' },
      authHeaders
    );
    assert.strictEqual(linkedOwnEdit.status, 200);
    assert.strictEqual(linkedOwnEdit.body.companyId, 'comp-outra-empresa');

    const linkedThirdConflict = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-linked-existing',
      { cnpj: thirdCompCnpj },
      authHeaders
    );
    assert.strictEqual(linkedThirdConflict.status, 409);
    assert.strictEqual(linkedThirdConflict.body.code, 'DUPLICATE_COMPANY_CNPJ');
    assert.strictEqual(linkedThirdConflict.body.existingCompanyId, 'comp-terceira-empresa');

    console.log('WORKER_CORR2_OK');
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

  const oppNum = db.crmOpportunities.find((o) => o.id === 'opp-conv-num');
  const oppAlpha = db.crmOpportunities.find((o) => o.id === 'opp-conv-alpha');
  assert.strictEqual(oppNum.companyName, 'ESCRITORIO NUMERICO EDITADO POS CONVERSAO');
  assert.strictEqual(oppNum.contactEmail, 'novo.roberto@numerico.local');
  assert.strictEqual(oppNum.convertedCustomerId, 'cust-num-pj');
  assert.strictEqual(oppNum.activities.length, 1);

  assert.strictEqual(oppAlpha.companyName, 'CONTABILIDADE ALFA EDITADA');
  assert.strictEqual(oppAlpha.cnpj, '12ABC34501DE35');
  assert.strictEqual(oppAlpha.activities.length, 1);

  assert.strictEqual(db.companies.length, 4);
  console.log('RELOAD_CORR2_OK');
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-crm-corr2-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    const { outraEmpresaCnpj, thirdCompCnpj } = seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir, {
      TEST_OUTRA_CNPJ: outraEmpresaCnpj,
      TEST_THIRD_CNPJ: thirdCompCnpj
    });
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_CORR2_OK')) {
      throw new Error(`Worker Corretivo 2 falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`);
    }
    console.log('Stage 1 (PUT pos-conversao numerico/alfanumerico, 409 terceira empresa, regressoes): OK');

    const reload = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reload.code !== 0 || !reload.stdout.includes('RELOAD_CORR2_OK')) {
      throw new Error(`Reload Corretivo 2 falhou (code=${reload.code}):\nSTDOUT:\n${reload.stdout}\nSTDERR:\n${reload.stderr}`);
    }
    console.log('Stage 2 (Persistencia apos recarga limpa): OK');
    console.log('ALL_CRM_PHASE2_CORRECTIVE2_TESTS_PASSED');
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
