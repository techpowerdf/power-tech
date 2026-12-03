const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const ADMIN_USER = 'post_audit_admin';
const ADMIN_PASS = 'PostAudit#2026';
const OP_NO_PERMS_USER = 'post_audit_op_legacy';
const OP_NO_PERMS_PASS = 'LegacyOp#2026';
const OP_CUSTOM_DENIED_USER = 'post_audit_op_denied';
const OP_CUSTOM_DENIED_PASS = 'DeniedOp#2026';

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
        id: 'usr-pa-admin',
        username: ADMIN_USER,
        name: 'Admin Post Audit',
        role: 'admin',
        active: true,
        passwordHash: createFictionalPasswordHash(ADMIN_PASS),
        permissions: {
          dashboard: true, workOrders: true, workOrdersDelete: true,
          pos: true, quotes: true, inventory: true, services: true,
          customers: true, companies: true, fiscal: true, backup: true, settings: true
        },
        createdAt: '2026-01-01T10:00:00.000Z'
      },
      {
        // Usuario legado sem objeto permissions gravado no JSON
        id: 'usr-pa-legacy-no-obj',
        username: OP_NO_PERMS_USER,
        name: 'Operador Legado SemObjeto',
        role: 'operador',
        active: true,
        passwordHash: createFictionalPasswordHash(OP_NO_PERMS_PASS),
        createdAt: '2025-10-01T10:00:00.000Z'
      },
      {
        // Usuario legado COM objeto permissions personalizado porem sem chave companies
        id: 'usr-pa-legacy-partial',
        username: 'post_audit_partial',
        name: 'Operador Legado Parcial',
        role: 'operador',
        active: true,
        passwordHash: createFictionalPasswordHash('Partial#2026'),
        permissions: { dashboard: true, workOrders: true, customers: true },
        createdAt: '2025-10-02T10:00:00.000Z'
      },
      {
        // Usuario com permissao personalizada companies: false
        id: 'usr-pa-denied',
        username: OP_CUSTOM_DENIED_USER,
        name: 'Operador Sem Companies',
        role: 'operador',
        active: true,
        passwordHash: createFictionalPasswordHash(OP_CUSTOM_DENIED_PASS),
        permissions: {
          dashboard: true, workOrders: true, customers: true, companies: false, fiscal: true
        },
        createdAt: '2026-01-02T10:00:00.000Z'
      }
    ],
    companyPlans: [{ id: 'plan-pa-1', name: 'PLANO PA', monthlyFee: 1400, active: true }],
    companies: [
      {
        id: 'comp-pa-1',
        cnpj: makeValidCnpj('123456780001'),
        corporateName: 'EMPRESA PA PRINCIPAL LTDA',
        tradeName: 'EMPRESA PA',
        planStatus: 'ativo',
        planValue: 1400,
        active: true,
        createdAt: '2026-01-05T10:00:00.000Z'
      }
    ],
    customers: [
      {
        id: 'cust-pa-1',
        name: 'PROSPECTO CONVERTER PA LTDA',
        document: makeValidCnpj('876543210001'),
        createdAt: '2026-01-04T10:00:00.000Z'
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
        id: 'opp-pa-unconverted',
        code: 'CRM-0001',
        originType: 'prospecto',
        companyName: 'PROSPECTO ABERTO PA',
        segment: 'escritorio',
        contactName: 'JOANA',
        stage: 'prospeccao',
        priority: 'media',
        estimatedMonthlyValue: 900,
        activities: [],
        createdAt: '2026-11-01T10:00:00.000Z'
      },
      {
        id: 'opp-pa-to-convert',
        code: 'CRM-0002',
        originType: 'prospecto',
        companyName: 'PROSPECTO CONVERTER PA',
        corporateName: 'PROSPECTO CONVERTER PA LTDA',
        cnpj: makeValidCnpj('876543210001'),
        segment: 'contabilidade',
        contactName: 'MARCOS',
        contactPhone: '(48) 3222-1234',
        stage: 'fechado_ganho',
        priority: 'alta',
        estimatedMonthlyValue: 1600,
        activities: [
          {
            id: 'act-pa-1',
            opportunityId: 'opp-pa-to-convert',
            type: 'ligacao',
            date: '2026-11-28T10:00:00',
            summary: 'Proposta aceita por telefone',
            createdAt: '2026-11-28T10:00:00.000Z'
          }
        ],
        createdAt: '2026-11-02T10:00:00.000Z'
      },
      {
        id: 'opp-pa-orphan',
        code: 'CRM-0003',
        originType: 'prospecto',
        convertedCompanyId: 'comp-pa-inexistente',
        convertedAt: '2026-11-20T10:00:00.000Z',
        companyName: 'ORFA PRESERVADA PA',
        segment: 'imobiliaria',
        contactName: 'CLARA',
        stage: 'fechado_ganho',
        priority: 'baixa',
        estimatedMonthlyValue: 750,
        activities: [
          {
            id: 'act-pa-orphan-1',
            opportunityId: 'opp-pa-orphan',
            type: 'observacao',
            date: '2026-11-19T09:00:00',
            summary: 'Historico orfa preservado',
            createdAt: '2026-11-19T09:00:00.000Z'
          }
        ],
        createdAt: '2026-11-03T10:00:00.000Z'
      }
    ],
    settings: { companyName: 'POWER TECH PA' }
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
  return res.body;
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
    const adminLogin = await loginAs(baseUrl, ADMIN_USER, ADMIN_PASS);
    const adminHeaders = { Authorization: `Bearer ${adminLogin.token}` };

    // =========================================================================
    // 1. PERMISSOES & PERMISSOES PADRAO EXPLICITAS
    // =========================================================================
    // Usuario sem companies continua bloqueado (403)
    const deniedLogin = await loginAs(baseUrl, OP_CUSTOM_DENIED_USER, OP_CUSTOM_DENIED_PASS);
    assert.strictEqual(deniedLogin.user.permissions.companies, false);
    assert.strictEqual(deniedLogin.user.permissions.fiscal, true, 'Permissao personalizada nao deve ser sobrescrita');
    assert.strictEqual(
      (await httpRequest(baseUrl, 'GET', '/api/companies', null, { Authorization: `Bearer ${deniedLogin.token}` })).status,
      403
    );

    // Usuario legado sem objeto permissions recebe companies: true no login e tem acesso
    const legacyNoObjLogin = await loginAs(baseUrl, OP_NO_PERMS_USER, OP_NO_PERMS_PASS);
    assert.strictEqual(legacyNoObjLogin.user.permissions.companies, true);
    assert.strictEqual(
      (await httpRequest(baseUrl, 'GET', '/api/companies', null, { Authorization: `Bearer ${legacyNoObjLogin.token}` })).status,
      200
    );

    // Usuario legado com objeto parcial sem companies mantem acesso e suas propriedades originais no GET /api/users
    const legacyPartialLogin = await loginAs(baseUrl, 'post_audit_partial', 'Partial#2026');
    assert.strictEqual(
      (await httpRequest(baseUrl, 'GET', '/api/companies', null, { Authorization: `Bearer ${legacyPartialLogin.token}` })).status,
      200
    );

    // GET /api/users expoe fallback companies: true sem alterar registros gravados no DB
    const usersListRes = await httpRequest(baseUrl, 'GET', '/api/users', null, adminHeaders);
    assert.strictEqual(usersListRes.status, 200);
    const listedLegacyNoObj = usersListRes.body.users.find((u) => u.id === 'usr-pa-legacy-no-obj');
    const listedDenied = usersListRes.body.users.find((u) => u.id === 'usr-pa-denied');
    assert.strictEqual(listedLegacyNoObj.permissions.companies, true);
    assert.strictEqual(listedDenied.permissions.companies, false);
    assert.strictEqual(listedDenied.permissions.fiscal, true);

    // POST /api/users: novo operador sem enviar permissions recebe companies: true
    const newDefaultOpRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/users',
      { name: 'Novo Operador Padrao', username: 'pa_new_default', password: 'NewUser#2026', role: 'operador' },
      adminHeaders
    );
    assert.strictEqual(newDefaultOpRes.status, 201);
    assert.strictEqual(newDefaultOpRes.body.user.permissions.companies, true);

    // POST /api/users: novo admin sem enviar permissions recebe companies: true
    const newDefaultAdminRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/users',
      { name: 'Novo Admin Padrao', username: 'pa_new_admin', password: 'NewAdmin#2026', role: 'admin' },
      adminHeaders
    );
    assert.strictEqual(newDefaultAdminRes.status, 201);
    assert.strictEqual(newDefaultAdminRes.body.user.permissions.companies, true);

    // POST /api/users: novo operador com permissions.companies = false nao eh sobrescrito
    const newCustomDeniedRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/users',
      {
        name: 'Novo Operador Restrito',
        username: 'pa_new_denied',
        password: 'NewDenied#2026',
        role: 'operador',
        permissions: { companies: false, workOrders: true }
      },
      adminHeaders
    );
    assert.strictEqual(newCustomDeniedRes.status, 201);
    assert.strictEqual(newCustomDeniedRes.body.user.permissions.companies, false);
    const newDeniedLogin = await loginAs(baseUrl, 'pa_new_denied', 'NewDenied#2026');
    assert.strictEqual(
      (await httpRequest(baseUrl, 'GET', '/api/companies', null, { Authorization: `Bearer ${newDeniedLogin.token}` })).status,
      403
    );

    // =========================================================================
    // 2. CRM — TRAVA DE ESTAGIO APOS CONVERSAO E INTEGRIDADE
    // =========================================================================
    // 7. Oportunidade nao convertida pode mudar de estagio normalmente
    const moveUnconverted = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-pa-unconverted',
      { stage: 'negociacao' },
      adminHeaders
    );
    assert.strictEqual(moveUnconverted.status, 200);
    assert.strictEqual(moveUnconverted.body.stage, 'negociacao');

    // 12. Conversao + idempotencia continuam funcionando
    const convRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-pa-to-convert/convert',
      { mode: 'create_new', customerId: 'cust-pa-1', conversionRequestId: 'pa-conv-req-1' },
      adminHeaders
    );
    assert.strictEqual(convRes.status, 201);
    const convertedCompId = convRes.body.company.id;
    const origConvertedAt = convRes.body.opportunity.convertedAt;

    const convIdempotentRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-pa-to-convert/convert',
      { mode: 'create_new', conversionRequestId: 'pa-conv-req-1' },
      adminHeaders
    );
    assert.strictEqual(convIdempotentRes.status, 200);
    assert.strictEqual(convIdempotentRes.body.alreadyConverted, true);
    assert.strictEqual(convIdempotentRes.body.company.id, convertedCompId);

    // 8 & 9. Oportunidade convertida com empresa valida NAO pode sair de fechado_ganho via PUT direto
    for (const badStage of ['prospeccao', 'contato_inicial', 'levantamento_tecnico', 'proposta_enviada', 'negociacao', 'fechado_perdido']) {
      const rejectStageRes = await httpRequest(
        baseUrl,
        'PUT',
        '/api/crm/opportunities/opp-pa-to-convert',
        { stage: badStage, notes: 'Tentativa indevida' },
        adminHeaders
      );
      assert.strictEqual(
        rejectStageRes.status,
        409,
        `Deveria bloquear mudanca de estagio para ${badStage}, recebeu ${rejectStageRes.status}`
      );
      assert.strictEqual(rejectStageRes.body.code, 'CRM_CONVERTED_STAGE_LOCKED');
    }

    // 10 & 11. Outros campos da oportunidade convertida continuam editaveis preservando atividades e vinculos
    const editAllowedRes = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-pa-to-convert',
      {
        stage: 'fechado_ganho',
        contactPhone: '(48) 3222-9999',
        notes: 'Observacao atualizada pos-conversao',
        priority: 'media',
        estimatedMonthlyValue: 1850
      },
      adminHeaders
    );
    assert.strictEqual(editAllowedRes.status, 200);
    assert.strictEqual(editAllowedRes.body.stage, 'fechado_ganho');
    assert.strictEqual(editAllowedRes.body.contactPhone, '(48) 3222-9999');
    assert.strictEqual(editAllowedRes.body.notes, 'Observacao atualizada pos-conversao');
    assert.strictEqual(editAllowedRes.body.priority, 'media');
    assert.strictEqual(editAllowedRes.body.estimatedMonthlyValue, 1850);
    assert.strictEqual(editAllowedRes.body.convertedCompanyId, convertedCompId);
    assert.strictEqual(editAllowedRes.body.convertedCustomerId, 'cust-pa-1');
    assert.strictEqual(editAllowedRes.body.convertedAt, origConvertedAt);
    assert.strictEqual(editAllowedRes.body.activities.length, 1);
    assert.strictEqual(editAllowedRes.body.activities[0].id, 'act-pa-1');

    // Editar omitindo stage tambem funciona e mantem fechado_ganho
    const editWithoutStageRes = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-pa-to-convert',
      { contactEmail: 'marcos@converter.local' },
      adminHeaders
    );
    assert.strictEqual(editWithoutStageRes.status, 200);
    assert.strictEqual(editWithoutStageRes.body.stage, 'fechado_ganho');
    assert.strictEqual(editWithoutStageRes.body.contactEmail, 'marcos@converter.local');

    // Vinculo orfao: nao inventa empresa nem exclui convertedCompanyId/activities ao editar outros campos
    const editOrphanRes = await httpRequest(
      baseUrl,
      'PUT',
      '/api/crm/opportunities/opp-pa-orphan',
      { notes: 'Nota preservando vinculo orfao' },
      adminHeaders
    );
    assert.strictEqual(editOrphanRes.status, 200);
    assert.strictEqual(editOrphanRes.body.convertedCompanyId, 'comp-pa-inexistente');
    assert.strictEqual(editOrphanRes.body.activities.length, 1);
    assert.strictEqual(editOrphanRes.body.activities[0].id, 'act-pa-orphan-1');

    fs.writeFileSync(path.join(tempDir, 'converted-id.txt'), convertedCompId, 'utf8');
    console.log('WORKER_POST_AUDIT_OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runReloadWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir);
  const convertedCompId = fs.readFileSync(path.join(tempDir, 'converted-id.txt'), 'utf8').trim();

  const dbModule = require('../server/db');
  await dbModule.ensureDatabaseLoaded();
  const db = dbModule.getDatabase();

  // Usuarios legados no DB nao foram sobrescritos automaticamente
  const rawLegacyNoObj = db.users.find((u) => u.id === 'usr-pa-legacy-no-obj');
  const rawLegacyPartial = db.users.find((u) => u.id === 'usr-pa-legacy-partial');
  const rawDenied = db.users.find((u) => u.id === 'usr-pa-denied');
  assert.strictEqual(rawLegacyNoObj.permissions, undefined);
  assert.strictEqual(rawLegacyPartial.permissions.companies, undefined);
  assert.strictEqual(rawDenied.permissions.companies, false);

  const oppConverted = db.crmOpportunities.find((o) => o.id === 'opp-pa-to-convert');
  assert.strictEqual(oppConverted.stage, 'fechado_ganho');
  assert.strictEqual(oppConverted.convertedCompanyId, convertedCompId);
  assert.strictEqual(oppConverted.convertedCustomerId, 'cust-pa-1');
  assert.strictEqual(oppConverted.contactPhone, '(48) 3222-9999');
  assert.strictEqual(oppConverted.contactEmail, 'marcos@converter.local');
  assert.strictEqual(oppConverted.activities.length, 1);

  const oppOrphan = db.crmOpportunities.find((o) => o.id === 'opp-pa-orphan');
  assert.strictEqual(oppOrphan.convertedCompanyId, 'comp-pa-inexistente');
  assert.strictEqual(oppOrphan.activities.length, 1);

  console.log('RELOAD_POST_AUDIT_OK');
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-post-audit-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir);
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_POST_AUDIT_OK')) {
      throw new Error(`Worker Post Audit falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`);
    }
    console.log('Stage 1 (Permissoes padrao/legadas/restritas + trava de estagio CRM pos-conversao): OK');

    const reload = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reload.code !== 0 || !reload.stdout.includes('RELOAD_POST_AUDIT_OK')) {
      throw new Error(`Reload Post Audit falhou (code=${reload.code}):\nSTDOUT:\n${reload.stdout}\nSTDERR:\n${reload.stderr}`);
    }
    console.log('Stage 2 (Persistencia e nao-mutacao de legados apos recarga): OK');
    console.log('ALL_POST_AUDIT_FIXES_TESTS_PASSED');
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
