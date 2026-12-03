const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const TEST_ADMIN_USERNAME = 'crm_test_admin';
const TEST_ADMIN_SECRET = 'CrmTest#2026';

function createFictionalPasswordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function makeValidCnpj(base12) {
  const cleanBase = String(base12).toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (cleanBase.length !== 12) {
    throw new Error(`Base de CNPJ invalida: ${base12}`);
  }
  const calcDigit = (values, weights) => {
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) {
      sum += values[i] * weights[i];
    }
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
  const existingCompanyCnpj = makeValidCnpj('112223330001');
  const seeded = {
    // Intencionalmente SEM a propriedade crmOpportunities para validar inicializacao segura em banco existente
    users: [
      {
        id: 'usr-crm-admin-01',
        username: TEST_ADMIN_USERNAME,
        name: 'Administrador CRM Teste',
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
          fiscal: true,
          backup: true,
          settings: true
        },
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companyPlans: [
      {
        id: 'plan-bronze-01',
        name: 'PLANO BRONZE TESTE',
        description: 'Plano de suporte mensal sintetico para testes',
        monthlyPrice: 1200,
        equipmentLimit: 10,
        active: true,
        createdAt: '2026-01-02T10:00:00.000Z'
      }
    ],
    companies: [
      {
        id: 'comp-existente-01',
        corporateName: 'ACME CONTABILIDADE TESTE LTDA',
        tradeName: 'ACME CONTABIL',
        cnpj: existingCompanyCnpj,
        contactName: 'Joao Ficticio',
        phone: '(48) 99999-0001',
        email: 'contato@acme-teste.local',
        planId: 'plan-bronze-01',
        planName: 'PLANO BRONZE TESTE',
        monthlyValue: 1200,
        contractStatus: 'ATIVO',
        equipmentCount: 5,
        createdAt: '2026-01-05T10:00:00.000Z'
      }
    ],
    companyEquipments: [],
    companyMaintenances: [],
    customers: [{ id: 'cust-01', name: 'Cliente Varejo Teste' }],
    workOrders: [{ id: 'os-01', code: 'OS-0001', status: 'ABERTA' }],
    sales: [{ id: 'sale-01', total: 150 }],
    expenses: [{ id: 'exp-01', description: 'Despesa Teste', amount: 80 }],
    products: [],
    services: [],
    quotes: [],
    settings: { companyName: 'POWER TECH AMBIENTE TESTE' }
  };

  fs.mkdirSync(tempDir, { recursive: true });
  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(seeded, null, 2), 'utf8');
  return { existingCompanyCnpj };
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
  const existingCompanyCnpj = process.env.TEST_EXISTING_COMPANY_CNPJ;
  assert.ok(tempDir, 'TEST_TEMP_DIR obrigatorio no worker');

  const supabaseService = require('../server/supabaseService');
  assert.strictEqual(supabaseService.isSupabaseConfigured(), false, 'Supabase deve estar desabilitado no worker isolado');
  assert.strictEqual(supabaseService.getPgPool(), null, 'Postgres pool deve ser null no worker isolado');
  assert.strictEqual(supabaseService.getSupabaseClient(), null, 'Supabase client deve ser null no worker isolado');

  const dbModule = require('../server/db');
  assert.strictEqual(
    path.resolve(dbModule.DATA_DIR).toLowerCase(),
    path.resolve(tempDir).toLowerCase(),
    'DATA_DIR deve apontar para tempDir'
  );
  assert.strictEqual(
    path.resolve(dbModule.DB_FILE).toLowerCase(),
    path.resolve(path.join(tempDir, 'database.json')).toLowerCase(),
    'DB_FILE deve apontar para database.json dentro de tempDir'
  );

  await dbModule.ensureDatabaseLoaded();
  const initialDb = dbModule.getDatabase();
  assert.ok(Array.isArray(initialDb.crmOpportunities), 'crmOpportunities deve ser inicializado como array');
  assert.strictEqual(initialDb.crmOpportunities.length, 0, 'crmOpportunities deve iniciar vazio em banco legado');
  assert.strictEqual(initialDb.companies.length, 1, 'Empresas pre-existentes nao podem ser apagadas');
  assert.strictEqual(initialDb.companyPlans.length, 1, 'Planos pre-existentes nao podem ser apagados');
  assert.strictEqual(initialDb.customers.length, 1, 'Clientes pre-existentes nao podem ser apagados');
  assert.strictEqual(initialDb.workOrders.length, 1, 'OS pre-existentes nao podem ser apagadas');
  assert.strictEqual(initialDb.sales.length, 1, 'Vendas pre-existentes nao podem ser apagadas');
  assert.strictEqual(initialDb.expenses.length, 1, 'Despesas pre-existentes nao podem ser apagadas');

  const app = require('../server/index');
  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Autenticacao obrigatoria
    const unauthGet = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities');
    assert.strictEqual(unauthGet.status, 401, 'GET CRM sem token deve retornar 401');

    const unauthPost = await httpRequest(baseUrl, 'POST', '/api/crm/opportunities', {
      companyName: 'Sem Auth',
      contactName: 'Fulano',
      segment: 'escritorio'
    });
    assert.strictEqual(unauthPost.status, 401, 'POST CRM sem token deve retornar 401');

    const loginRes = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: TEST_ADMIN_USERNAME,
      password: TEST_ADMIN_SECRET
    });
    assert.strictEqual(loginRes.status, 200, `Login teste deve retornar 200: ${JSON.stringify(loginRes.body)}`);
    const token = loginRes.body.token;
    assert.ok(token, 'Token JWT deve ser emitido no login');
    const authHeaders = { Authorization: `Bearer ${token}` };

    // 2. Cadastro de oportunidades prospecto (sem CNPJ, CNPJ alfanumerico, CNPJ numerico)
    const opp1Res = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities',
      {
        companyName: 'Escritorio Horizonte Advocacia',
        corporateName: 'Horizonte Advogados Associados',
        segment: 'escritorio',
        contactName: 'Marina Souza',
        contactRole: 'Socia',
        contactPhone: '(48) 98888-1111',
        contactEmail: 'marina@horizonte-teste.local',
        stage: 'prospeccao',
        priority: 'alta',
        leadSource: 'indicacao',
        interestedPlanId: 'plan-bronze-01',
        estimatedMonthlyValue: 1850.5,
        estimatedOneTimeValue: 400,
        estimatedEquipmentsCount: 8,
        probability: 65,
        nextAction: 'Confirmar inventario de estacoes',
        nextActionDate: '2026-12-10',
        nextActionType: 'ligacao',
        notes: 'Indicacao de cliente parceiro'
      },
      authHeaders
    );
    assert.strictEqual(opp1Res.status, 201, `Criacao opp1 falhou: ${JSON.stringify(opp1Res.body)}`);
    const opp1 = opp1Res.body;
    assert.strictEqual(opp1.code, 'CRM-0001');
    assert.strictEqual(opp1.originType, 'prospecto');
    assert.strictEqual(opp1.companyId, undefined);
    assert.deepStrictEqual(opp1.activities, []);
    assert.ok(opp1.createdAt && opp1.updatedAt, 'Timestamps createdAt/updatedAt sao obrigatorios');
    assert.strictEqual(dbModule.getDatabase().companies.length, 1, 'Prospecto nao deve ser cadastrado em db.companies');

    const alphaCnpj = '12.ABC.345/01DE-35';
    const opp2Res = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities',
      {
        companyName: 'Contabilidade Alfa Sul',
        cnpj: alphaCnpj,
        segment: 'contabilidade',
        contactName: 'Carlos Mendes',
        stage: 'contato_inicial',
        priority: 'media',
        leadSource: 'whatsapp'
      },
      authHeaders
    );
    assert.strictEqual(opp2Res.status, 201, `Criacao opp2 (CNPJ alfanumerico) falhou: ${JSON.stringify(opp2Res.body)}`);
    const opp2 = opp2Res.body;
    assert.strictEqual(opp2.code, 'CRM-0002');
    assert.strictEqual(opp2.cnpj, '12ABC34501DE35');
    assert.strictEqual(opp2.originType, 'prospecto');

    const numericProspectCnpj = makeValidCnpj('223334440001');
    const opp3Res = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities',
      {
        companyName: 'Imobiliaria Costa Verde',
        cnpj: numericProspectCnpj,
        segment: 'imobiliaria',
        contactName: 'Fernanda Lima',
        stage: 'levantamento_tecnico'
      },
      authHeaders
    );
    assert.strictEqual(opp3Res.status, 201, `Criacao opp3 falhou: ${JSON.stringify(opp3Res.body)}`);
    const opp3 = opp3Res.body;
    assert.strictEqual(opp3.code, 'CRM-0003');

    // 3. Listagem, filtros e consulta por ID
    const listAll = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities', null, authHeaders);
    assert.strictEqual(listAll.status, 200);
    assert.strictEqual(listAll.body.length, 3);

    const filterSeg = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities?segment=contabilidade', null, authHeaders);
    assert.strictEqual(filterSeg.status, 200);
    assert.strictEqual(filterSeg.body.length, 1);
    assert.strictEqual(filterSeg.body[0].code, 'CRM-0002');

    const filterStage = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities?stage=prospeccao', null, authHeaders);
    assert.strictEqual(filterStage.status, 200);
    assert.strictEqual(filterStage.body.length, 1);
    assert.strictEqual(filterStage.body[0].code, 'CRM-0001');

    const searchAlphaCnpj = await httpRequest(
      baseUrl,
      'GET',
      `/api/crm/opportunities?search=${encodeURIComponent(alphaCnpj)}`,
      null,
      authHeaders
    );
    assert.strictEqual(searchAlphaCnpj.status, 200);
    assert.strictEqual(searchAlphaCnpj.body.length, 1);
    assert.strictEqual(searchAlphaCnpj.body[0].id, opp2.id);

    const getById = await httpRequest(baseUrl, 'GET', `/api/crm/opportunities/${opp1.id}`, null, authHeaders);
    assert.strictEqual(getById.status, 200);
    assert.strictEqual(getById.body.companyName, 'ESCRITORIO HORIZONTE ADVOCACIA');

    const getMissing = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities/crm-inexistente', null, authHeaders);
    assert.strictEqual(getMissing.status, 404);

    // 4. Validacoes de campos obrigatorios, formatos e CNPJ invalido
    const invalidCases = [
      [{ companyName: '', contactName: 'A', segment: 'escritorio' }, 400, 'MISSING_COMPANY_NAME'],
      [{ companyName: 'Empresa X', contactName: '', segment: 'escritorio' }, 400, 'MISSING_CONTACT_NAME'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'varejo' }, 400, 'INVALID_CRM_SEGMENT'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', stage: 'invalido' }, 400, 'INVALID_CRM_STAGE'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', priority: 'urgente' }, 400, 'INVALID_CRM_PRIORITY'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', leadSource: 'outdoor' }, 400, 'INVALID_CRM_LEAD_SOURCE'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', nextActionType: 'fax' }, 400, 'INVALID_CRM_NEXT_ACTION_TYPE'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', nextActionDate: '2026-02-31' }, 400, 'INVALID_DATE'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', contactEmail: 'email-invalido' }, 400, 'INVALID_EMAIL'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', estimatedMonthlyValue: -10 }, 400, 'INVALID_NUMERIC_VALUE'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', probability: 120 }, 400, 'INVALID_NUMERIC_VALUE'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', cnpj: '11222333000100' }, 400, 'INVALID_CNPJ'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', cnpj: '12.ABC.345/01DE-00' }, 400, 'INVALID_CNPJ'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', companyId: 'comp-nao-existe' }, 404, 'LINKED_COMPANY_NOT_FOUND'],
      [{ companyName: 'Empresa X', contactName: 'A', segment: 'escritorio', interestedPlanId: 'plan-nao-existe' }, 404, 'PLAN_NOT_FOUND']
    ];

    for (const [payload, expectedStatus, expectedCode] of invalidCases) {
      const res = await httpRequest(baseUrl, 'POST', '/api/crm/opportunities', payload, authHeaders);
      assert.strictEqual(
        res.status,
        expectedStatus,
        `Esperado status ${expectedStatus} para ${expectedCode}, recebido ${res.status}: ${JSON.stringify(res.body)}`
      );
      assert.strictEqual(
        res.body && res.body.code,
        expectedCode,
        `Esperado code ${expectedCode}, recebido ${JSON.stringify(res.body)}`
      );
    }

    // 5. Duplicidade de CNPJ (empresa existente vs oportunidade aberta) e vinculo por companyId
    const dupCompanyRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities',
      {
        companyName: 'ACME CONTABILIDADE DUPLICADA',
        cnpj: existingCompanyCnpj,
        segment: 'contabilidade',
        contactName: 'Joao Ficticio'
      },
      authHeaders
    );
    assert.strictEqual(dupCompanyRes.status, 409, 'CNPJ de empresa existente sem companyId deve retornar 409');
    assert.strictEqual(dupCompanyRes.body.code, 'DUPLICATE_COMPANY_CNPJ');
    assert.strictEqual(dupCompanyRes.body.existingCompanyId, 'comp-existente-01');

    // Vinculando explicitamente via companyId deve permitir e nao duplicar db.companies
    const linkedRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities',
      {
        companyId: 'comp-existente-01',
        companyName: 'ACME CONTABIL',
        cnpj: existingCompanyCnpj,
        segment: 'contabilidade',
        contactName: 'Joao Ficticio',
        stage: 'proposta_enviada',
        notes: 'Upgrade de plano mensal'
      },
      authHeaders
    );
    assert.strictEqual(linkedRes.status, 201, `Vinculo com empresa existente falhou: ${JSON.stringify(linkedRes.body)}`);
    const opp4 = linkedRes.body;
    assert.strictEqual(opp4.code, 'CRM-0004');
    assert.strictEqual(opp4.companyId, 'comp-existente-01');
    assert.strictEqual(opp4.originType, 'empresa_existente');
    assert.strictEqual(dbModule.getDatabase().companies.length, 1, 'Vinculo nao deve duplicar empresa em db.companies');

    // Duplicidade entre oportunidades abertas
    const dupOpenRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities',
      {
        companyName: 'Outro Nome Mesmo CNPJ',
        cnpj: alphaCnpj,
        segment: 'contabilidade',
        contactName: 'Carlos Mendes'
      },
      authHeaders
    );
    assert.strictEqual(dupOpenRes.status, 409, 'CNPJ igual a oportunidade aberta deve retornar 409');
    assert.strictEqual(dupOpenRes.body.code, 'DUPLICATE_OPPORTUNITY_CNPJ');
    assert.strictEqual(dupOpenRes.body.existingOpportunityCode, 'CRM-0002');

    // Fechando opp2 (fechado_perdido) deve liberar o mesmo CNPJ para nova prospeccao
    const closeOpp2Res = await httpRequest(
      baseUrl,
      'PUT',
      `/api/crm/opportunities/${opp2.id}`,
      {
        stage: 'fechado_perdido',
        lostReason: 'Aguardando fim de contrato atual'
      },
      authHeaders
    );
    assert.strictEqual(closeOpp2Res.status, 200);
    assert.strictEqual(closeOpp2Res.body.stage, 'fechado_perdido');
    assert.ok(closeOpp2Res.body.closedAt, 'closedAt deve ser preenchido ao fechar oportunidade');

    const openOnlyRes = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities?openOnly=true', null, authHeaders);
    assert.strictEqual(openOnlyRes.status, 200);
    assert.strictEqual(openOnlyRes.body.some((o) => o.id === opp2.id), false, 'openOnly=true deve omitir oportunidades fechadas');

    const reopenNewWithSameCnpj = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities',
      {
        companyName: 'Contabilidade Alfa Sul - Nova Rodada',
        cnpj: alphaCnpj,
        segment: 'contabilidade',
        contactName: 'Carlos Mendes',
        stage: 'prospeccao'
      },
      authHeaders
    );
    assert.strictEqual(reopenNewWithSameCnpj.status, 201, 'CNPJ de oportunidade ja fechada nao deve bloquear nova oportunidade aberta');
    assert.strictEqual(reopenNewWithSameCnpj.body.code, 'CRM-0005');

    // 6. Edicao preservando activities existentes + campos imutaveis + DELETE com senha admin
    const liveDb = dbModule.getDatabase();
    const storedOpp1 = liveDb.crmOpportunities.find((o) => o.id === opp1.id);
    assert.ok(storedOpp1, 'opp1 deve existir no db em memoria');
    const preservedActivity = {
      id: 'crm-act-preservada-01',
      type: 'ligacao',
      summary: 'Primeiro contato telefonico realizado com sucesso',
      createdAt: '2026-12-01T14:00:00.000Z',
      createdBy: TEST_ADMIN_USERNAME
    };
    storedOpp1.activities = [preservedActivity];
    dbModule.saveDatabase(liveDb);

    // Pequeno intervalo para garantir diferenca de timestamp updatedAt
    await new Promise((r) => setTimeout(r, 15));

    const editOpp1Res = await httpRequest(
      baseUrl,
      'PUT',
      `/api/crm/opportunities/${opp1.id}`,
      {
        id: 'id-forjado',
        code: 'CRM-9999',
        createdAt: '1999-01-01T00:00:00.000Z',
        activities: [],
        stage: 'proposta_enviada',
        estimatedMonthlyValue: 2500,
        probability: 80,
        notes: 'Proposta enviada por email'
      },
      authHeaders
    );
    assert.strictEqual(editOpp1Res.status, 200, `Edicao opp1 falhou: ${JSON.stringify(editOpp1Res.body)}`);
    const editedOpp1 = editOpp1Res.body;
    assert.strictEqual(editedOpp1.id, opp1.id, 'id nao pode ser alterado via PUT');
    assert.strictEqual(editedOpp1.code, 'CRM-0001', 'code nao pode ser alterado via PUT');
    assert.strictEqual(editedOpp1.createdAt, opp1.createdAt, 'createdAt deve permanecer imutavel');
    assert.notStrictEqual(editedOpp1.updatedAt, opp1.updatedAt, 'updatedAt deve ser atualizado no PUT');
    assert.strictEqual(editedOpp1.stage, 'proposta_enviada');
    assert.strictEqual(editedOpp1.estimatedMonthlyValue, 2500);
    assert.strictEqual(editedOpp1.activities.length, 1, 'activities existentes nao podem ser sobrescritas pelo PUT');
    assert.strictEqual(editedOpp1.activities[0].id, preservedActivity.id);

    // DELETE exige senha administrativa
    const delNoPass = await httpRequest(baseUrl, 'DELETE', `/api/crm/opportunities/${opp3.id}`, null, authHeaders);
    assert.strictEqual(delNoPass.status, 403);
    assert.strictEqual(delNoPass.body.code, 'ADMIN_PASSWORD_REQUIRED');

    const delWrongPass = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/crm/opportunities/${opp3.id}`,
      null,
      { ...authHeaders, 'x-admin-password': encodeURIComponent('senha-errada') }
    );
    assert.strictEqual(delWrongPass.status, 403);

    const delOk = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/crm/opportunities/${opp3.id}`,
      null,
      { ...authHeaders, 'x-admin-password': encodeURIComponent(TEST_ADMIN_SECRET) }
    );
    assert.strictEqual(delOk.status, 200);
    assert.strictEqual(delOk.body.success, true);

    const getDeleted = await httpRequest(baseUrl, 'GET', `/api/crm/opportunities/${opp3.id}`, null, authHeaders);
    assert.strictEqual(getDeleted.status, 404);

    console.log('WORKER_STAGE1_OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runReloadWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir, 'TEST_TEMP_DIR obrigatorio no reload worker');

  const supabaseService = require('../server/supabaseService');
  assert.strictEqual(supabaseService.isSupabaseConfigured(), false);

  const dbModule = require('../server/db');
  await dbModule.ensureDatabaseLoaded();
  const db = dbModule.getDatabase();

  // Confirma que dados anteriores continuam intactos apos persistencia e recarga
  assert.strictEqual(db.companies.length, 1);
  assert.strictEqual(db.companyPlans.length, 1);
  assert.strictEqual(db.customers.length, 1);
  assert.strictEqual(db.workOrders.length, 1);
  assert.strictEqual(db.sales.length, 1);
  assert.strictEqual(db.expenses.length, 1);
  assert.strictEqual(db.crmOpportunities.length, 4, 'Deve recarregar exatamente as 4 oportunidades persistidas (1 excluida)');

  const app = require('../server/index');
  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    const loginRes = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: TEST_ADMIN_USERNAME,
      password: TEST_ADMIN_SECRET
    });
    assert.strictEqual(loginRes.status, 200);
    const authHeaders = { Authorization: `Bearer ${loginRes.body.token}` };

    const listRes = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities', null, authHeaders);
    assert.strictEqual(listRes.status, 200);
    assert.strictEqual(listRes.body.length, 4);

    const codes = listRes.body.map((o) => o.code).sort();
    assert.deepStrictEqual(codes, ['CRM-0001', 'CRM-0002', 'CRM-0004', 'CRM-0005']);

    const opp1Reloaded = listRes.body.find((o) => o.code === 'CRM-0001');
    assert.ok(opp1Reloaded, 'CRM-0001 deve existir apos recarga');
    assert.strictEqual(opp1Reloaded.stage, 'proposta_enviada');
    assert.strictEqual(opp1Reloaded.estimatedMonthlyValue, 2500);
    assert.strictEqual(opp1Reloaded.activities.length, 1, 'activities preservadas devem sobreviver a recarga');
    assert.strictEqual(opp1Reloaded.activities[0].id, 'crm-act-preservada-01');

    const opp4Reloaded = listRes.body.find((o) => o.code === 'CRM-0004');
    assert.ok(opp4Reloaded, 'CRM-0004 vinculada a empresa existente deve persistir apos recarga');
    assert.strictEqual(opp4Reloaded.companyId, 'comp-existente-01');
    assert.strictEqual(opp4Reloaded.originType, 'empresa_existente');

    console.log('RELOAD_WORKER_OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-crm-phase2-b1-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    const { existingCompanyCnpj } = seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir, {
      TEST_EXISTING_COMPANY_CNPJ: existingCompanyCnpj
    });
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_STAGE1_OK')) {
      throw new Error(`Stage 1 falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`);
    }
    console.log('Stage 1 (CRUD, validacoes, CNPJ, vinculo, protecao activities/registros): OK');

    const reloadStage = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reloadStage.code !== 0 || !reloadStage.stdout.includes('RELOAD_WORKER_OK')) {
      throw new Error(`Reload stage falhou (code=${reloadStage.code}):\nSTDOUT:\n${reloadStage.stdout}\nSTDERR:\n${reloadStage.stderr}`);
    }
    console.log('Stage 2 (Persistencia e recarga em processo isolado limpo): OK');
    console.log('ALL_CRM_PHASE2_BLOCK1_TESTS_PASSED');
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
