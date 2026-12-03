const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const TEST_ADMIN_USERNAME = 'crm_b5a_admin';
const TEST_ADMIN_NAME = 'Gestor Conversao B5A';
const TEST_ADMIN_SECRET = 'CrmB5aTest#2026';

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
  for (const key of cloudVars) delete childEnv[key];
  childEnv.NODE_ENV = 'test';
  childEnv.DOTENV_CONFIG_PATH = '';
  childEnv.DATA_DIR = tempDir;
  childEnv.DISABLE_AUTO_LISTEN = 'true';
  childEnv.DISABLE_BACKGROUND_JOBS = 'true';
  return childEnv;
}

function seedIsolatedDatabase(tempDir) {
  const existingCompCnpj = makeValidCnpj('112223330001');
  const numericWonCnpj = makeValidCnpj('445556660001');
  const alphaOtherCnpj = makeValidCnpj('12ZZZ34501DE');

  const seeded = {
    users: [
      {
        id: 'usr-b5a-01',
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
    companyPlans: [
      { id: 'plan-b5a-01', name: 'PLANO OURO B5A', monthlyFee: 1800, active: true }
    ],
    companies: [
      {
        id: 'comp-existente-01',
        cnpj: existingCompCnpj,
        corporateName: 'CONTABILIDADE EXISTENTE LTDA',
        tradeName: 'CONTABILIDADE EXISTENTE',
        contactName: 'CARLOS EXISTENTE',
        planId: 'plan-b5a-01',
        planName: 'PLANO OURO B5A',
        planStatus: 'ativo',
        planValue: 1800,
        billingDay: 15,
        active: true,
        createdAt: '2026-01-05T10:00:00.000Z'
      }
    ],
    customers: [
      {
        id: 'cust-pj-alpha-match',
        name: 'ALPHA TECH ALFANUMERICA LTDA',
        tradeName: 'ALPHA TECH',
        document: '12.ABC.345/01DE-35',
        phone: '(48) 3333-4444',
        whatsapp: '(48) 99999-4444',
        createdAt: '2026-02-01T10:00:00.000Z'
      },
      {
        id: 'cust-pj-alpha-mismatch',
        name: 'OUTRA ALFANUMERICA LTDA',
        document: alphaOtherCnpj,
        phone: '(48) 3333-5555',
        whatsapp: '(48) 99999-5555',
        createdAt: '2026-02-02T10:00:00.000Z'
      }
    ],
    companyEquipments: [],
    companyMaintenances: [],
    workOrders: [{ id: 'os-b5a-01', number: 1001, total: 350 }],
    sales: [{ id: 'sale-b5a-01', total: 499 }],
    expenses: [{ id: 'exp-b5a-01', amount: 120 }],
    products: [],
    services: [],
    quotes: [],
    crmOpportunities: [
      {
        id: 'opp-not-won',
        code: 'CRM-0001',
        originType: 'prospecto',
        companyName: 'EMPRESA EM NEGOCIACAO',
        segment: 'escritorio',
        contactName: 'ANA PAULA',
        stage: 'negociacao',
        priority: 'alta',
        estimatedMonthlyValue: 1500,
        activities: [],
        createdAt: '2026-11-01T10:00:00.000Z'
      },
      {
        id: 'opp-won-num',
        code: 'CRM-0002',
        originType: 'prospecto',
        companyName: 'ESCRITORIO NUMERICO GANHO',
        corporateName: 'ESCRITORIO NUMERICO ADVOGADOS LTDA',
        cnpj: numericWonCnpj,
        segment: 'escritorio',
        cnae: '6911-7/01',
        porte: 'ME',
        city: 'Florianopolis',
        state: 'SC',
        contactName: 'ROBERTO SILVA',
        contactRole: 'Socio',
        contactPhone: '(48) 3222-1010',
        contactWhatsapp: '(48) 98888-1010',
        contactEmail: 'roberto@numerico.local',
        stage: 'fechado_ganho',
        priority: 'alta',
        interestedPlanId: 'plan-b5a-01',
        interestedPlanName: 'PLANO OURO B5A',
        estimatedMonthlyValue: 2200,
        nextAction: 'Agendar implantacao',
        nextActionDate: '2026-12-10',
        nextActionType: 'reuniao',
        lastContactAt: '2026-12-01T15:00:00',
        lastContactSummary: 'Contrato fechado por ligacao',
        notes: 'Observacao importante com acentuacao e detalhes Preservados!',
        activities: [
          {
            id: 'act-num-01',
            opportunityId: 'opp-won-num',
            type: 'ligacao',
            date: '2026-12-01T15:00:00',
            summary: 'Contrato fechado por ligacao',
            createdBy: 'Vendedor Original',
            createdAt: '2026-12-01T15:00:00.000Z'
          }
        ],
        closedAt: '2026-12-01T15:05:00.000Z',
        createdAt: '2026-11-10T10:00:00.000Z'
      },
      {
        id: 'opp-won-alpha',
        code: 'CRM-0003',
        originType: 'prospecto',
        companyName: 'ALPHA TECH ALFA GANHA',
        corporateName: 'ALPHA TECH ALFANUMERICA LTDA',
        cnpj: '12.ABC.345/01DE-35',
        segment: 'contabilidade',
        contactName: 'JULIANA MENDES',
        stage: 'fechado_ganho',
        priority: 'media',
        estimatedMonthlyValue: 1900,
        activities: [
          {
            id: 'act-alpha-01',
            opportunityId: 'opp-won-alpha',
            type: 'whatsapp',
            date: '2026-12-02T09:30:00',
            summary: 'Aprovacao recebida via WhatsApp',
            createdAt: '2026-12-02T09:30:00.000Z'
          }
        ],
        createdAt: '2026-11-15T10:00:00.000Z'
      },
      {
        id: 'opp-won-nocnpj',
        code: 'CRM-0004',
        originType: 'prospecto',
        companyName: 'IMOBILIARIA SEM CNPJ GANHA',
        segment: 'imobiliaria',
        contactName: 'MARCOS DIAS',
        stage: 'fechado_ganho',
        priority: 'baixa',
        estimatedMonthlyValue: 950,
        notes: 'Sem CNPJ no fechamento inicial',
        activities: [],
        createdAt: '2026-11-18T10:00:00.000Z'
      },
      {
        id: 'opp-won-existing-comp',
        code: 'CRM-0005',
        originType: 'empresa_existente',
        companyId: 'comp-existente-01',
        companyName: 'CONTABILIDADE EXISTENTE',
        cnpj: existingCompCnpj,
        segment: 'contabilidade',
        contactName: 'CARLOS EXISTENTE',
        stage: 'fechado_ganho',
        priority: 'alta',
        estimatedMonthlyValue: 2500,
        activities: [
          {
            id: 'act-exist-01',
            opportunityId: 'opp-won-existing-comp',
            type: 'reuniao',
            date: '2026-12-02T11:00:00',
            summary: 'Expansao aprovada para empresa ja cliente',
            createdAt: '2026-12-02T11:00:00.000Z'
          }
        ],
        createdAt: '2026-11-20T10:00:00.000Z'
      },
      {
        id: 'opp-won-dup-cnpj',
        code: 'CRM-0006',
        originType: 'prospecto',
        companyName: 'TENTATIVA DUPLICADA',
        cnpj: existingCompCnpj,
        segment: 'contabilidade',
        contactName: 'OUTRO CONTATO',
        stage: 'fechado_ganho',
        priority: 'media',
        estimatedMonthlyValue: 1200,
        activities: [],
        createdAt: '2026-11-22T10:00:00.000Z'
      },
      {
        id: 'opp-converted-missing-comp',
        code: 'CRM-0007',
        originType: 'prospecto',
        companyName: 'EMPRESA EXCLUIDA ANTES',
        convertedCompanyId: 'comp-que-foi-excluida',
        convertedAt: '2026-11-25T10:00:00.000Z',
        stage: 'fechado_ganho',
        contactName: 'FELIPE',
        segment: 'outro',
        priority: 'baixa',
        estimatedMonthlyValue: 500,
        activities: [],
        createdAt: '2026-11-20T10:00:00.000Z'
      }
    ],
    settings: { companyName: 'POWER TECH B5A TEST' }
  };

  fs.mkdirSync(tempDir, { recursive: true });
  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(seeded, null, 2), 'utf8');
  return { numericWonCnpj };
}

function runWorkerSubprocess(modeFlag, tempDir, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, modeFlag], {
      cwd: WORKSPACE_DIR,
      env: {
        ...createIsolatedEnv(tempDir),
        TEST_TEMP_DIR: tempDir,
        ...extraEnv
      },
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
  const numericWonCnpj = process.env.TEST_NUMERIC_WON_CNPJ;
  assert.ok(tempDir && numericWonCnpj);

  const supabaseService = require('../server/supabaseService');
  assert.strictEqual(supabaseService.isSupabaseConfigured(), false);

  const dbModule = require('../server/db');
  await dbModule.ensureDatabaseLoaded();
  const app = require('../server/index');
  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Sem autenticacao -> 401
    const unauth = await httpRequest(baseUrl, 'POST', '/api/crm/opportunities/opp-won-num/convert', {});
    assert.strictEqual(unauth.status, 401);

    const loginRes = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: TEST_ADMIN_USERNAME,
      password: TEST_ADMIN_SECRET
    });
    assert.strictEqual(loginRes.status, 200);
    const authHeaders = { Authorization: `Bearer ${loginRes.body.token}` };

    // 2. Oportunidade inexistente -> 404
    const missingOpp = await httpRequest(baseUrl, 'POST', '/api/crm/opportunities/inexistente/convert', {}, authHeaders);
    assert.strictEqual(missingOpp.status, 404);
    assert.strictEqual(missingOpp.body.code, 'OPPORTUNITY_NOT_FOUND');

    // 3. Oportunidade fora de fechado_ganho -> 400
    const notWon = await httpRequest(baseUrl, 'POST', '/api/crm/opportunities/opp-not-won/convert', {}, authHeaders);
    assert.strictEqual(notWon.status, 400);
    assert.strictEqual(notWon.body.code, 'CRM_STAGE_NOT_WON');

    // Validacao de requestId invalido e cliente/empresa inexistentes
    const badReqId = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-num/convert',
      { conversionRequestId: '   ' },
      authHeaders
    );
    assert.strictEqual(badReqId.status, 400);
    assert.strictEqual(badReqId.body.code, 'INVALID_CONVERSION_REQUEST_ID');

    const missingCust = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-num/convert',
      { customerId: 'cust-nao-existe' },
      authHeaders
    );
    assert.strictEqual(missingCust.status, 404);
    assert.strictEqual(missingCust.body.code, 'CUSTOMER_NOT_FOUND');

    const missingTargetComp = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-num/convert',
      { mode: 'link_existing', companyId: 'comp-nao-existe' },
      authHeaders
    );
    assert.strictEqual(missingTargetComp.status, 404);
    assert.strictEqual(missingTargetComp.body.code, 'LINKED_COMPANY_NOT_FOUND');

    // 4 & 7 & 14. Conversao com CNPJ numerico, identidade JWT para convertedBy e preservacao total
    const convNum = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-num/convert',
      {
        mode: 'create_new',
        conversionRequestId: 'conv-req-num-01',
        convertedBy: 'Usuario Forjado Pelo Cliente' // deve ser ignorado!
      },
      authHeaders
    );
    assert.strictEqual(convNum.status, 201, `Conversao numerica falhou: ${JSON.stringify(convNum.body)}`);
    assert.strictEqual(convNum.body.alreadyConverted, false);
    const compNum = convNum.body.company;
    const oppNumAfter = convNum.body.opportunity;

    assert.strictEqual(compNum.cnpj, numericWonCnpj);
    assert.strictEqual(compNum.corporateName, 'ESCRITORIO NUMERICO ADVOGADOS LTDA');
    assert.strictEqual(compNum.tradeName, 'ESCRITORIO NUMERICO GANHO');
    assert.strictEqual(compNum.active, true);
    assert.strictEqual(compNum.planStatus, 'em_negociacao');
    assert.strictEqual(compNum.planValue, 0);
    assert.strictEqual(compNum.planId, undefined);
    assert.strictEqual(compNum.notes, 'Observacao importante com acentuacao e detalhes Preservados!');

    assert.strictEqual(oppNumAfter.convertedCompanyId, compNum.id);
    assert.strictEqual(oppNumAfter.convertedBy, TEST_ADMIN_NAME);
    assert.strictEqual(oppNumAfter.conversionRequestId, 'conv-req-num-01');
    assert.ok(oppNumAfter.convertedAt);
    assert.strictEqual(oppNumAfter.originType, 'prospecto', 'originType historico deve ser preservado');
    assert.strictEqual(oppNumAfter.activities.length, 1);
    assert.strictEqual(oppNumAfter.activities[0].id, 'act-num-01');
    assert.strictEqual(oppNumAfter.nextAction, 'Agendar implantacao');
    assert.strictEqual(oppNumAfter.lastContactSummary, 'Contrato fechado por ligacao');

    // 12. Repeticao idempotente (mesmo requestId e novo requestId) nao cria outra empresa
    const companiesCountAfterNum = dbModule.getDatabase().companies.length;
    const repeatSameReq = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-num/convert',
      { conversionRequestId: 'conv-req-num-01' },
      authHeaders
    );
    assert.strictEqual(repeatSameReq.status, 200);
    assert.strictEqual(repeatSameReq.body.alreadyConverted, true);
    assert.strictEqual(repeatSameReq.body.company.id, compNum.id);

    const repeatNewReq = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-num/convert',
      { conversionRequestId: 'conv-req-num-02' },
      authHeaders
    );
    assert.strictEqual(repeatNewReq.status, 200);
    assert.strictEqual(repeatNewReq.body.alreadyConverted, true);
    assert.strictEqual(repeatNewReq.body.company.id, compNum.id);
    assert.strictEqual(dbModule.getDatabase().companies.length, companiesCountAfterNum);

    // 9 & 10. Comparacao alfanumerica de cliente PJ (rejeita incompativel e aceita compativel)
    const custMismatch = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-alpha/convert',
      { customerId: 'cust-pj-alpha-mismatch', conversionRequestId: 'conv-alpha-fail' },
      authHeaders
    );
    assert.strictEqual(custMismatch.status, 409);
    assert.strictEqual(custMismatch.body.code, 'CUSTOMER_CNPJ_MISMATCH');
    assert.strictEqual(dbModule.getDatabase().companies.length, companiesCountAfterNum, 'Erro nao pode criar empresa');

    // 5. Conversao com CNPJ alfanumerico 12.ABC.345/01DE-35 + vinculo com cliente PJ alfanumerico compativel
    const convAlpha = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-alpha/convert',
      {
        customerId: 'cust-pj-alpha-match',
        conversionRequestId: 'conv-req-alpha-01'
      },
      authHeaders
    );
    assert.strictEqual(convAlpha.status, 201, `Conversao alfanumerica falhou: ${JSON.stringify(convAlpha.body)}`);
    assert.strictEqual(convAlpha.body.company.cnpj, '12ABC34501DE35');
    assert.strictEqual(convAlpha.body.company.customerId, 'cust-pj-alpha-match');
    assert.strictEqual(convAlpha.body.company.planStatus, 'em_negociacao');
    assert.strictEqual(convAlpha.body.company.planValue, 0);
    assert.strictEqual(convAlpha.body.opportunity.convertedCustomerId, 'cust-pj-alpha-match');
    assert.strictEqual(convAlpha.body.opportunity.activities.length, 1);

    // 6. Conversao sem CNPJ
    const convNoCnpj = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-nocnpj/convert',
      {
        tradeName: 'IMOBILIARIA SEM CNPJ ATUALIZADA',
        conversionRequestId: 'conv-req-nocnpj-01'
      },
      authHeaders
    );
    assert.strictEqual(convNoCnpj.status, 201);
    assert.strictEqual(convNoCnpj.body.company.cnpj, '');
    assert.strictEqual(convNoCnpj.body.company.tradeName, 'IMOBILIARIA SEM CNPJ ATUALIZADA');
    assert.strictEqual(convNoCnpj.body.company.planStatus, 'em_negociacao');
    assert.strictEqual(convNoCnpj.body.company.planValue, 0);

    // 8. Vinculo com empresa existente sem sobrescrever plano/contrato
    const companiesCountBeforeExistingLink = dbModule.getDatabase().companies.length;
    const convExisting = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-existing-comp/convert',
      { conversionRequestId: 'conv-req-exist-01' },
      authHeaders
    );
    assert.strictEqual(convExisting.status, 201);
    assert.strictEqual(convExisting.body.company.id, 'comp-existente-01');
    assert.strictEqual(convExisting.body.company.planStatus, 'ativo', 'Plano existente nao pode ser sobrescrito');
    assert.strictEqual(convExisting.body.company.planValue, 1800, 'Valor existente nao pode ser sobrescrito');
    assert.strictEqual(dbModule.getDatabase().companies.length, companiesCountBeforeExistingLink);
    assert.strictEqual(convExisting.body.opportunity.convertedCompanyId, 'comp-existente-01');
    assert.strictEqual(convExisting.body.opportunity.originType, 'empresa_existente');
    assert.strictEqual(convExisting.body.opportunity.activities.length, 1);

    // 11. Bloqueio de CNPJ duplicado em modo create_new
    const dupCnpj = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-won-dup-cnpj/convert',
      { mode: 'create_new', conversionRequestId: 'conv-req-dup-01' },
      authHeaders
    );
    assert.strictEqual(dupCnpj.status, 409);
    assert.strictEqual(dupCnpj.body.code, 'DUPLICATE_CNPJ');
    assert.strictEqual(dupCnpj.body.existingCompanyId, 'comp-existente-01');

    // 13. Empresa vinculada previamente excluida -> erro explicito sem recriar
    const missingConverted = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/opp-converted-missing-comp/convert',
      {},
      authHeaders
    );
    assert.strictEqual(missingConverted.status, 409);
    assert.strictEqual(missingConverted.body.code, 'CONVERTED_COMPANY_MISSING');
    assert.strictEqual(dbModule.getDatabase().companies.length, companiesCountBeforeExistingLink);

    // 15. Nenhuma alteracao em planos, despesas, vendas, OS ou criacao automatica de clientes
    const db = dbModule.getDatabase();
    assert.strictEqual(db.companyPlans.length, 1);
    assert.strictEqual(db.customers.length, 2);
    assert.strictEqual(db.workOrders.length, 1);
    assert.strictEqual(db.sales.length, 1);
    assert.strictEqual(db.expenses.length, 1);

    console.log('WORKER_B5A_OK');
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

  // 16. Persistencia simultanea apos recarga limpa do processo
  assert.strictEqual(db.companies.length, 4, '1 original + 3 convertidas criadas');
  assert.strictEqual(db.companyPlans.length, 1);
  assert.strictEqual(db.customers.length, 2);
  assert.strictEqual(db.workOrders.length, 1);
  assert.strictEqual(db.sales.length, 1);
  assert.strictEqual(db.expenses.length, 1);

  const oppNum = db.crmOpportunities.find((o) => o.id === 'opp-won-num');
  const compNum = db.companies.find((c) => c.id === oppNum.convertedCompanyId);
  assert.ok(oppNum && compNum);
  assert.strictEqual(compNum.planStatus, 'em_negociacao');
  assert.strictEqual(oppNum.activities.length, 1);

  const oppAlpha = db.crmOpportunities.find((o) => o.id === 'opp-won-alpha');
  const compAlpha = db.companies.find((c) => c.id === oppAlpha.convertedCompanyId);
  assert.ok(oppAlpha && compAlpha);
  assert.strictEqual(compAlpha.cnpj, '12ABC34501DE35');
  assert.strictEqual(compAlpha.customerId, 'cust-pj-alpha-match');
  assert.strictEqual(oppAlpha.convertedCustomerId, 'cust-pj-alpha-match');

  console.log('RELOAD_B5A_OK');
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-crm-phase2-b5a-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    const { numericWonCnpj } = seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir, {
      TEST_NUMERIC_WON_CNPJ: numericWonCnpj
    });
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_B5A_OK')) {
      throw new Error(`Worker B5A falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`);
    }
    console.log('Stage 1 (Validacoes, modos create/link, customer PJ alfanumerico, idempotencia, empresa excluida): OK');

    const reload = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reload.code !== 0 || !reload.stdout.includes('RELOAD_B5A_OK')) {
      throw new Error(`Reload B5A falhou (code=${reload.code}):\nSTDOUT:\n${reload.stdout}\nSTDERR:\n${reload.stderr}`);
    }
    console.log('Stage 2 (Persistencia simultanea em recarga limpa): OK');
    console.log('ALL_CRM_PHASE2_BLOCK5A_TESTS_PASSED');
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
