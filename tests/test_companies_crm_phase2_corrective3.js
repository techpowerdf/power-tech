const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const TEST_ADMIN_USERNAME = 'crm_corr3_admin';
const TEST_ADMIN_NAME = 'Auditor Corretivo 3';
const TEST_ADMIN_SECRET = 'CrmCorr3#2026';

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
  const seeded = {
    users: [
      {
        id: 'usr-corr3-01',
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
    companyPlans: [{ id: 'plan-c3', name: 'PLANO CORR3', monthlyFee: 1400, active: true }],
    companies: [
      {
        id: 'comp-clean',
        cnpj: makeValidCnpj('101010100001'),
        corporateName: 'EMPRESA LIMPA SEM DEPENDENCIAS LTDA',
        tradeName: 'EMPRESA LIMPA',
        contactName: 'ANA',
        planStatus: 'ativo',
        planValue: 1000,
        active: true,
        createdAt: '2026-01-02T10:00:00.000Z'
      },
      {
        id: 'comp-crm-companyid',
        cnpj: makeValidCnpj('202020200001'),
        corporateName: 'EMPRESA VINCULADA COMPANYID LTDA',
        tradeName: 'VINCULADA COMPANYID',
        contactName: 'BRUNO',
        planStatus: 'ativo',
        planValue: 1200,
        active: true,
        createdAt: '2026-01-03T10:00:00.000Z'
      },
      {
        id: 'comp-only-eq',
        cnpj: makeValidCnpj('303030300001'),
        corporateName: 'EMPRESA APENAS EQUIPAMENTO LTDA',
        tradeName: 'APENAS EQUIPAMENTO',
        contactName: 'CARLA',
        planStatus: 'ativo',
        planValue: 1100,
        active: true,
        createdAt: '2026-01-04T10:00:00.000Z'
      },
      {
        id: 'comp-only-maint',
        cnpj: makeValidCnpj('404040400001'),
        corporateName: 'EMPRESA APENAS MANUTENCAO LTDA',
        tradeName: 'APENAS MANUTENCAO',
        contactName: 'DIEGO',
        planStatus: 'ativo',
        planValue: 1100,
        active: true,
        createdAt: '2026-01-05T10:00:00.000Z'
      },
      {
        id: 'comp-multi-deps',
        cnpj: makeValidCnpj('505050500001'),
        corporateName: 'EMPRESA MULTIPLAS DEPENDENCIAS LTDA',
        tradeName: 'MULTIPLAS DEPS',
        contactName: 'EDUARDO',
        planStatus: 'ativo',
        planValue: 2200,
        active: true,
        createdAt: '2026-01-06T10:00:00.000Z'
      }
    ],
    customers: [],
    companyEquipments: [
      {
        id: 'eq-only-1',
        companyId: 'comp-only-eq',
        patrimonio: 'PAT-C3-ONLY',
        type: 'Desktop',
        status: 'operacional',
        active: true,
        createdAt: '2026-02-01T10:00:00.000Z'
      },
      {
        id: 'eq-multi-1',
        companyId: 'comp-multi-deps',
        patrimonio: 'PAT-C3-MULTI-1',
        type: 'Servidor',
        status: 'operacional',
        active: true,
        createdAt: '2026-02-02T10:00:00.000Z'
      },
      {
        id: 'eq-multi-2',
        companyId: 'comp-multi-deps',
        patrimonio: 'PAT-C3-MULTI-2',
        type: 'Impressora',
        status: 'baixado',
        active: false,
        createdAt: '2026-02-03T10:00:00.000Z'
      }
    ],
    companyMaintenances: [
      {
        id: 'maint-only-1',
        companyId: 'comp-only-maint',
        type: 'preventiva',
        description: 'Revisao preventiva mensal',
        scheduledDate: '2026-03-01',
        status: 'concluida',
        createdAt: '2026-02-04T10:00:00.000Z'
      },
      {
        id: 'maint-multi-1',
        companyId: 'comp-multi-deps',
        type: 'corretiva',
        description: 'Troca de fonte',
        scheduledDate: '2026-03-02',
        status: 'concluida',
        createdAt: '2026-02-05T10:00:00.000Z'
      }
    ],
    workOrders: [],
    sales: [],
    expenses: [],
    products: [],
    services: [],
    quotes: [],
    crmOpportunities: [
      {
        id: 'opp-link-companyid',
        code: 'CRM-0001',
        originType: 'empresa_existente',
        companyId: 'comp-crm-companyid',
        companyName: 'VINCULADA COMPANYID',
        cnpj: makeValidCnpj('202020200001'),
        segment: 'escritorio',
        contactName: 'BRUNO',
        stage: 'negociacao',
        priority: 'alta',
        estimatedMonthlyValue: 1200,
        activities: [
          {
            id: 'act-cid-1',
            opportunityId: 'opp-link-companyid',
            type: 'ligacao',
            date: '2026-11-10T09:30:00',
            summary: 'Alinhamento inicial de escopo',
            createdAt: '2026-11-10T09:30:00.000Z'
          }
        ],
        createdAt: '2026-11-01T10:00:00.000Z'
      },
      {
        id: 'opp-to-convert',
        code: 'CRM-0002',
        originType: 'prospecto',
        companyName: 'PROSPECTO CONVERTIDO LTDA',
        corporateName: 'PROSPECTO CONVERTIDO LTDA',
        cnpj: makeValidCnpj('606060600001'),
        segment: 'contabilidade',
        contactName: 'FERNANDA',
        contactPhone: '(48) 3333-4444',
        stage: 'fechado_ganho',
        priority: 'alta',
        estimatedMonthlyValue: 1900,
        activities: [
          {
            id: 'act-conv-1',
            opportunityId: 'opp-to-convert',
            type: 'proposta',
            date: '2026-11-15T14:00:00',
            summary: 'Proposta aprovada pelo cliente',
            createdAt: '2026-11-15T14:00:00.000Z'
          }
        ],
        createdAt: '2026-11-02T10:00:00.000Z'
      },
      {
        id: 'opp-multi-same',
        code: 'CRM-0003',
        originType: 'empresa_existente',
        companyId: 'comp-multi-deps',
        convertedCompanyId: 'comp-multi-deps',
        companyName: 'MULTIPLAS DEPS',
        cnpj: makeValidCnpj('505050500001'),
        segment: 'imobiliaria',
        contactName: 'EDUARDO',
        stage: 'fechado_ganho',
        priority: 'media',
        estimatedMonthlyValue: 2200,
        activities: [
          {
            id: 'act-multi-1',
            opportunityId: 'opp-multi-same',
            type: 'reuniao',
            date: '2026-11-18T11:00:00',
            summary: 'Reuniao de fechamento',
            createdAt: '2026-11-18T11:00:00.000Z'
          }
        ],
        createdAt: '2026-11-03T10:00:00.000Z'
      },
      {
        id: 'opp-multi-converted',
        code: 'CRM-0004',
        originType: 'prospecto',
        convertedCompanyId: 'comp-multi-deps',
        companyName: 'MULTIPLAS DEPS EXPANSAO',
        segment: 'outro',
        contactName: 'EDUARDO',
        stage: 'fechado_ganho',
        priority: 'baixa',
        estimatedMonthlyValue: 800,
        activities: [],
        createdAt: '2026-11-04T10:00:00.000Z'
      }
    ],
    settings: { companyName: 'POWER TECH CORR3 TEST' }
  };

  fs.mkdirSync(tempDir, { recursive: true });
  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(seeded, null, 2), 'utf8');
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
      username: TEST_ADMIN_USERNAME,
      password: TEST_ADMIN_SECRET
    });
    assert.strictEqual(loginRes.status, 200);
    const authHeaders = { Authorization: `Bearer ${loginRes.body.token}` };
    const adminHeaders = {
      ...authHeaders,
      'x-admin-password': encodeURIComponent(TEST_ADMIN_SECRET)
    };
    const wrongAdminHeaders = {
      ...authHeaders,
      'x-admin-password': encodeURIComponent('SenhaErrada999')
    };

    // 1. Autenticacao e validacao de senha administrativa continuam estritas
    const unauthDel = await httpRequest(baseUrl, 'DELETE', '/api/companies/comp-clean');
    assert.strictEqual(unauthDel.status, 401);

    const noPwdDel = await httpRequest(baseUrl, 'DELETE', '/api/companies/comp-clean', null, authHeaders);
    assert.strictEqual(noPwdDel.status, 403);

    const wrongPwdDel = await httpRequest(baseUrl, 'DELETE', '/api/companies/comp-clean', null, wrongAdminHeaders);
    assert.strictEqual(wrongPwdDel.status, 403);

    // 2. Excluir empresa sem dependencias -> comportamento atual preservado (200)
    const delClean = await httpRequest(baseUrl, 'DELETE', '/api/companies/comp-clean', null, adminHeaders);
    assert.strictEqual(delClean.status, 200);
    assert.strictEqual(delClean.body.success, true);

    const companiesAfterCleanDel = await httpRequest(baseUrl, 'GET', '/api/companies', null, authHeaders);
    assert.strictEqual(companiesAfterCleanDel.status, 200);
    assert.strictEqual(companiesAfterCleanDel.body.some((c) => c.id === 'comp-clean'), false);

    // 3. Tentar excluir empresa vinculada por companyId -> bloqueio HTTP 409 HAS_DEPENDENCIES
    const delCompanyId = await httpRequest(baseUrl, 'DELETE', '/api/companies/comp-crm-companyid', null, adminHeaders);
    assert.strictEqual(delCompanyId.status, 409);
    assert.strictEqual(delCompanyId.body.code, 'HAS_DEPENDENCIES');
    assert.deepStrictEqual(delCompanyId.body.dependencies, {
      equipments: 0,
      maintenances: 0,
      crmOpportunities: 1
    });
    assert.match(delCompanyId.body.error, /CRM/i);
    assert.match(delCompanyId.body.error, /Inativar/i);

    // 4. Converter prospecto criando nova empresa e tentar excluir via convertedCompanyId -> bloqueio HTTP 409
    const convRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-to-convert/convert',
      { mode: 'create_new', conversionRequestId: 'c3-req-conv-1' },
      authHeaders
    );
    assert.strictEqual(convRes.status, 201);
    const convertedCompanyId = convRes.body.company.id;
    assert.ok(convertedCompanyId);

    const delConverted = await httpRequest(baseUrl, 'DELETE', `/api/companies/${convertedCompanyId}`, null, adminHeaders);
    assert.strictEqual(delConverted.status, 409);
    assert.strictEqual(delConverted.body.code, 'HAS_DEPENDENCIES');
    assert.deepStrictEqual(delConverted.body.dependencies, {
      equipments: 0,
      maintenances: 0,
      crmOpportunities: 1
    });
    assert.match(delConverted.body.error, /CRM/i);
    assert.match(delConverted.body.error, /Inativar/i);

    // 5. Protecoes anteriores preservadas: empresa apenas com equipamentos e empresa apenas com manutencoes
    const delOnlyEq = await httpRequest(baseUrl, 'DELETE', '/api/companies/comp-only-eq', null, adminHeaders);
    assert.strictEqual(delOnlyEq.status, 409);
    assert.strictEqual(delOnlyEq.body.code, 'HAS_DEPENDENCIES');
    assert.deepStrictEqual(delOnlyEq.body.dependencies, {
      equipments: 1,
      maintenances: 0,
      crmOpportunities: 0
    });
    assert.match(delOnlyEq.body.error, /Inativar/i);

    const delOnlyMaint = await httpRequest(baseUrl, 'DELETE', '/api/companies/comp-only-maint', null, adminHeaders);
    assert.strictEqual(delOnlyMaint.status, 409);
    assert.strictEqual(delOnlyMaint.body.code, 'HAS_DEPENDENCIES');
    assert.deepStrictEqual(delOnlyMaint.body.dependencies, {
      equipments: 0,
      maintenances: 1,
      crmOpportunities: 0
    });
    assert.match(delOnlyMaint.body.error, /Inativar/i);

    // 6. Empresa com mais de uma dependencia (2 equipamentos + 1 manutencao + 2 oportunidades CRM sem duplicar opp com ambos campos)
    const delMulti = await httpRequest(baseUrl, 'DELETE', '/api/companies/comp-multi-deps', null, adminHeaders);
    assert.strictEqual(delMulti.status, 409);
    assert.strictEqual(delMulti.body.code, 'HAS_DEPENDENCIES');
    assert.deepStrictEqual(delMulti.body.dependencies, {
      equipments: 2,
      maintenances: 1,
      crmOpportunities: 2
    });
    assert.match(delMulti.body.error, /equipamento/i);
    assert.match(delMulti.body.error, /manuten/i);
    assert.match(delMulti.body.error, /CRM/i);
    assert.match(delMulti.body.error, /Inativar/i);

    // 7. Inativacao de empresa vinculada ao CRM continua funcionando e preserva oportunidades e historico
    const inactivateCid = await httpRequest(
      baseUrl,
      'PUT',
      '/api/companies/comp-crm-companyid',
      { active: false },
      authHeaders
    );
    assert.strictEqual(inactivateCid.status, 200);
    assert.strictEqual(inactivateCid.body.active, false);

    const inactivateConv = await httpRequest(
      baseUrl,
      'PUT',
      `/api/companies/${convertedCompanyId}`,
      { active: false },
      authHeaders
    );
    assert.strictEqual(inactivateConv.status, 200);
    assert.strictEqual(inactivateConv.body.active, false);

    // Mesmo inativada, empresa vinculada ao CRM continua protegida contra DELETE
    const delInactiveConv = await httpRequest(baseUrl, 'DELETE', `/api/companies/${convertedCompanyId}`, null, adminHeaders);
    assert.strictEqual(delInactiveConv.status, 409);
    assert.strictEqual(delInactiveConv.body.code, 'HAS_DEPENDENCIES');

    // 8. Verificar que nenhuma oportunidade ou atividade foi removida ou alterada
    const crmRes = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities', null, authHeaders);
    assert.strictEqual(crmRes.status, 200);
    assert.strictEqual(crmRes.body.length, 4);

    const oppCid = crmRes.body.find((o) => o.id === 'opp-link-companyid');
    assert.ok(oppCid);
    assert.strictEqual(oppCid.companyId, 'comp-crm-companyid');
    assert.strictEqual(oppCid.activities.length, 1);
    assert.strictEqual(oppCid.activities[0].id, 'act-cid-1');

    const oppConv = crmRes.body.find((o) => o.id === 'opp-to-convert');
    assert.ok(oppConv);
    assert.strictEqual(oppConv.convertedCompanyId, convertedCompanyId);
    assert.strictEqual(oppConv.activities.length, 1);
    assert.strictEqual(oppConv.activities[0].id, 'act-conv-1');

    const oppMulti = crmRes.body.find((o) => o.id === 'opp-multi-same');
    assert.ok(oppMulti);
    assert.strictEqual(oppMulti.companyId, 'comp-multi-deps');
    assert.strictEqual(oppMulti.convertedCompanyId, 'comp-multi-deps');
    assert.strictEqual(oppMulti.activities.length, 1);
    assert.strictEqual(oppMulti.activities[0].id, 'act-multi-1');

    fs.writeFileSync(path.join(tempDir, 'converted-id.txt'), convertedCompanyId, 'utf8');
    console.log('WORKER_CORR3_OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runReloadWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir);
  const convertedCompanyId = fs.readFileSync(path.join(tempDir, 'converted-id.txt'), 'utf8').trim();

  const dbModule = require('../server/db');
  await dbModule.ensureDatabaseLoaded();
  const db = dbModule.getDatabase();

  // Empresa sem dependencias foi excluida; as 4 restantes com dependencias + 1 convertida permanecem (total 5)
  assert.strictEqual(db.companies.some((c) => c.id === 'comp-clean'), false);
  assert.strictEqual(db.companies.length, 5);

  const compCid = db.companies.find((c) => c.id === 'comp-crm-companyid');
  const compConv = db.companies.find((c) => c.id === convertedCompanyId);
  const compOnlyEq = db.companies.find((c) => c.id === 'comp-only-eq');
  const compOnlyMaint = db.companies.find((c) => c.id === 'comp-only-maint');
  const compMulti = db.companies.find((c) => c.id === 'comp-multi-deps');

  assert.ok(compCid && compCid.active === false);
  assert.ok(compConv && compConv.active === false);
  assert.ok(compOnlyEq && compOnlyEq.active === true);
  assert.ok(compOnlyMaint && compOnlyMaint.active === true);
  assert.ok(compMulti && compMulti.active === true);

  assert.strictEqual(db.crmOpportunities.length, 4);
  assert.strictEqual(db.crmOpportunities.find((o) => o.id === 'opp-link-companyid').activities.length, 1);
  assert.strictEqual(db.crmOpportunities.find((o) => o.id === 'opp-to-convert').convertedCompanyId, convertedCompanyId);
  assert.strictEqual(db.crmOpportunities.find((o) => o.id === 'opp-to-convert').activities.length, 1);
  assert.strictEqual(db.crmOpportunities.find((o) => o.id === 'opp-multi-same').activities.length, 1);

  console.log('RELOAD_CORR3_OK');
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-crm-corr3-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir);
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_CORR3_OK')) {
      throw new Error(`Worker Corretivo 3 falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`);
    }
    console.log('Stage 1 (Auth/admin, DELETE limpa, 409 companyId/convertedCompanyId/eq/maint/multi, inativacao e integridade): OK');

    const reload = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reload.code !== 0 || !reload.stdout.includes('RELOAD_CORR3_OK')) {
      throw new Error(`Reload Corretivo 3 falhou (code=${reload.code}):\nSTDOUT:\n${reload.stdout}\nSTDERR:\n${reload.stderr}`);
    }
    console.log('Stage 2 (Persistencia apos recarga limpa): OK');
    console.log('ALL_CRM_PHASE2_CORRECTIVE3_TESTS_PASSED');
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
