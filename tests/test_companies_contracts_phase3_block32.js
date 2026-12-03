const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const ADMIN_USER = 'contracts_admin';
const ADMIN_PASS = 'Contracts#2026';
const DENY_USER = 'contracts_denied';
const DENY_PASS = 'Denied#2026';
const OP_USER = 'contracts_operator';
const OP_PASS = 'Operator#2026';

function createPasswordHash(password) {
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
        id: 'usr-ctr-admin',
        username: ADMIN_USER,
        name: 'Admin Contratos',
        role: 'admin',
        active: true,
        passwordHash: createPasswordHash(ADMIN_PASS),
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
      },
      {
        id: 'usr-ctr-op',
        username: OP_USER,
        name: 'Operador Contratos',
        role: 'operador',
        active: true,
        passwordHash: createPasswordHash(OP_PASS),
        createdAt: '2026-01-02T10:00:00.000Z'
      },
      {
        id: 'usr-ctr-denied',
        username: DENY_USER,
        name: 'Sem Permissao Empresas',
        role: 'operador',
        active: true,
        passwordHash: createPasswordHash(DENY_PASS),
        permissions: {
          dashboard: true,
          workOrders: true,
          companies: false
        },
        createdAt: '2026-01-03T10:00:00.000Z'
      }
    ],
    companyPlans: [
      {
        id: 'plan-ctr-1',
        name: 'PLANO OURO B2B',
        monthlyFee: 1800,
        billingCycle: 'mensal',
        slaHours: 8,
        equipmentLimit: 25,
        preventiveVisitsPerMonth: 2,
        includesRemoteSupport: true,
        includesParts: true,
        coverageDetails: 'Suporte completo e preventiva',
        active: true
      },
      {
        id: 'plan-ctr-del',
        name: 'PLANO TEMPORARIO',
        monthlyFee: 500,
        billingCycle: 'mensal',
        active: true
      }
    ],
    companies: [
      {
        id: 'comp-ctr-1',
        cnpj: makeValidCnpj('112233440001'),
        corporateName: 'ALFA COMERCIO E SERVICOS LTDA',
        tradeName: 'ALFA TECH',
        planStatus: 'ativo',
        planValue: 1800,
        active: true,
        createdAt: '2026-01-10T10:00:00.000Z'
      },
      {
        id: 'comp-ctr-inactive',
        cnpj: makeValidCnpj('556677880001'),
        corporateName: 'BETA INATIVA LTDA',
        tradeName: 'BETA INATIVA',
        planStatus: 'cancelado',
        planValue: 0,
        active: false,
        createdAt: '2026-01-11T10:00:00.000Z'
      }
    ],
    customers: [],
    companyEquipments: [],
    companyMaintenances: [
      {
        id: 'maint-ctr-dep',
        companyId: 'comp-ctr-1',
        equipmentId: 'eq-dummy',
        contractId: 'ctr-draft-with-maint',
        type: 'preventiva',
        status: 'aberta',
        createdAt: '2026-02-01T10:00:00.000Z'
      }
    ],
    crmOpportunities: [],
    companyContracts: [
      {
        id: 'ctr-draft-with-maint',
        code: 'CTR-0001',
        companyId: 'comp-ctr-1',
        companyNameSnapshot: 'ALFA TECH',
        title: 'Contrato Rascunho com Manutenção',
        status: 'em_negociacao',
        billingCycle: 'mensal',
        billingAmount: 450,
        billingDay: 10,
        startDate: '2026-02-01',
        includedServicesSnapshot: [],
        createdAt: '2026-02-01T10:00:00.000Z',
        updatedAt: '2026-02-01T10:00:00.000Z',
        history: [
          {
            id: 'cevt-seed-1',
            type: 'criacao',
            timestamp: '2026-02-01T10:00:00.000Z',
            changedBy: 'seed',
            newStatus: 'em_negociacao',
            newBillingAmount: 450,
            newBillingCycle: 'mensal'
          }
        ]
      }
    ],
    receivables: [
      {
        id: 'rec-ctr-dep',
        contractId: 'ctr-draft-with-fin',
        amount: 300
      }
    ],
    workOrders: [],
    sales: [],
    expenses: [],
    products: [],
    services: [],
    quotes: []
  };

  seeded.companyContracts.push({
    id: 'ctr-draft-with-fin',
    code: 'CTR-0002',
    companyId: 'comp-ctr-1',
    companyNameSnapshot: 'ALFA TECH',
    title: 'Contrato Rascunho com Financeiro',
    status: 'em_negociacao',
    billingCycle: 'mensal',
    billingAmount: 300,
    billingDay: 15,
    startDate: '2026-02-01',
    includedServicesSnapshot: [],
    createdAt: '2026-02-01T10:05:00.000Z',
    updatedAt: '2026-02-01T10:05:00.000Z',
    history: [
      {
        id: 'cevt-seed-2',
        type: 'criacao',
        timestamp: '2026-02-01T10:05:00.000Z',
        changedBy: 'seed',
        newStatus: 'em_negociacao',
        newBillingAmount: 300,
        newBillingCycle: 'mensal'
      }
    ]
  });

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

function testPureContractHelpers() {
  const helpers = require('../server/contractHelpers');

  assert.strictEqual(helpers.calculateMonthlyEquivalentValue(1500, 'mensal'), 1500);
  assert.strictEqual(helpers.calculateMonthlyEquivalentValue(3000, 'trimestral'), 1000);
  assert.strictEqual(helpers.calculateMonthlyEquivalentValue(6000, 'semestral'), 1000);
  assert.strictEqual(helpers.calculateMonthlyEquivalentValue(12000, 'anual'), 1000);
  assert.strictEqual(helpers.calculateMonthlyEquivalentValue(5000, 'personalizado', 5), 1000);

  // Dia 31 ajustado ao ultimo dia do mes (bissexto e nao bissexto)
  assert.strictEqual(helpers.computeSafeDueDateIso(2026, 2, 31), '2026-02-28');
  assert.strictEqual(helpers.computeSafeDueDateIso(2024, 2, 31), '2024-02-29');
  assert.strictEqual(helpers.computeSafeDueDateIso(2026, 4, 31), '2026-04-30');
  assert.strictEqual(helpers.computeSafeDueDateIso(2026, 12, 31), '2026-12-31');

  assert.strictEqual(helpers.calculateContractBillingPeriodKey('2026-05-10', 'mensal'), '2026-05');
  assert.strictEqual(helpers.calculateContractBillingPeriodKey('2026-05-10', 'trimestral'), '2026-Q2');
  assert.strictEqual(helpers.calculateContractBillingPeriodKey('2026-08-10', 'semestral'), '2026-S2');
  assert.strictEqual(helpers.calculateContractBillingPeriodKey('2026-08-10', 'anual'), '2026');
  assert.strictEqual(
    helpers.calculateContractBillingPeriodKey('2026-08-10', 'personalizado', 4),
    '2026-08-C4M'
  );

  assert.strictEqual(
    helpers.calculateNextDueDate({
      startDate: '2026-01-15',
      billingCycle: 'mensal',
      billingDay: 31,
      referenceDateIso: '2026-02-10'
    }),
    '2026-02-28'
  );
  assert.strictEqual(
    helpers.calculateNextDueDate({
      startDate: '2026-01-15',
      billingCycle: 'mensal',
      billingDay: 15,
      referenceDateIso: '2026-01-01',
      lastBilledPeriodKey: '2026-01'
    }),
    '2026-02-15'
  );

  assert.strictEqual(helpers.canTransitionContractStatus('em_negociacao', 'ativo'), true);
  assert.strictEqual(helpers.canTransitionContractStatus('em_negociacao', 'suspenso'), false);
  assert.strictEqual(helpers.canTransitionContractStatus('ativo', 'suspenso'), true);
  assert.strictEqual(helpers.canTransitionContractStatus('suspenso', 'ativo'), true);
  assert.strictEqual(helpers.canTransitionContractStatus('cancelado', 'ativo'), false);
  assert.strictEqual(helpers.canTransitionContractStatus('encerrado', 'ativo'), false);

  const sortedAsc = helpers.sortContractHistoryChronological(
    [
      { id: '2', timestamp: '2026-02-02T10:00:00Z' },
      { id: '1', timestamp: '2026-01-01T10:00:00Z' }
    ],
    'asc'
  );
  assert.deepStrictEqual(sortedAsc.map((e) => e.id), ['1', '2']);
}

async function runIsolatedWorker() {
  testPureContractHelpers();

  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir);

  const dbModule = require('../server/db');
  let simulateOccNextSave = false;
  const origSaveDatabase = dbModule.saveDatabase;
  dbModule.saveDatabase = async (data) => {
    if (simulateOccNextSave) {
      simulateOccNextSave = false;
      const occErr = new Error('CONFLITO_CONCORRENCIA: versão desatualizada');
      occErr.code = 'OCC_CONFLICT';
      throw occErr;
    }
    return origSaveDatabase(data);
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

    // 1. Auth & permissoes
    const unauth = await httpRequest(baseUrl, 'GET', '/api/company-contracts');
    assert.strictEqual(unauth.status, 401);

    const loginAdmin = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: ADMIN_USER,
      password: ADMIN_PASS
    });
    assert.strictEqual(loginAdmin.status, 200);
    const adminHeaders = { Authorization: `Bearer ${loginAdmin.body.token}` };

    const loginDenied = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: DENY_USER,
      password: DENY_PASS
    });
    assert.strictEqual(loginDenied.status, 200);
    const deniedHeaders = { Authorization: `Bearer ${loginDenied.body.token}` };

    const loginOp = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: OP_USER,
      password: OP_PASS
    });
    assert.strictEqual(loginOp.status, 200);
    const opHeaders = { Authorization: `Bearer ${loginOp.body.token}` };

    const deniedGet = await httpRequest(baseUrl, 'GET', '/api/company-contracts', null, deniedHeaders);
    assert.strictEqual(deniedGet.status, 403);

    const opGet = await httpRequest(baseUrl, 'GET', '/api/company-contracts', null, opHeaders);
    assert.strictEqual(opGet.status, 200);
    assert.strictEqual(opGet.body.length, 2);

    // 2. Criar multiplos contratos ativos simultaneos na mesma empresa (com e sem plano) + idempotencia
    const reqId1 = 'req-ctr-create-1';
    const c1Res = await httpRequest(
      baseUrl,
      'POST',
      '/api/company-contracts',
      {
        companyId: 'comp-ctr-1',
        planId: 'plan-ctr-1',
        title: 'Contrato Infraestrutura Matriz',
        status: 'ativo',
        billingCycle: 'mensal',
        billingDay: 10,
        startDate: '2026-03-01',
        clientRequestId: reqId1
      },
      adminHeaders
    );
    assert.strictEqual(c1Res.status, 201, JSON.stringify(c1Res.body));
    const ctr1 = c1Res.body;
    assert.strictEqual(ctr1.code, 'CTR-0003');
    assert.strictEqual(ctr1.companyNameSnapshot, 'ALFA TECH');
    assert.strictEqual(ctr1.planNameSnapshot, 'PLANO OURO B2B');
    assert.strictEqual(ctr1.billingAmount, 1800);
    assert.strictEqual(ctr1.monthlyEquivalentValue, 1800);
    assert.ok(ctr1.activatedAt);
    assert.ok(Array.isArray(ctr1.includedServicesSnapshot) && ctr1.includedServicesSnapshot.length >= 2);
    assert.strictEqual(ctr1.history.length, 1);
    assert.strictEqual(ctr1.history[0].type, 'criacao');

    // Replay idempotente nao duplica contrato
    const c1Dup = await httpRequest(
      baseUrl,
      'POST',
      '/api/company-contracts',
      {
        companyId: 'comp-ctr-1',
        planId: 'plan-ctr-1',
        title: 'Contrato Infraestrutura Matriz',
        status: 'ativo',
        billingCycle: 'mensal',
        billingDay: 10,
        startDate: '2026-03-01',
        clientRequestId: reqId1
      },
      adminHeaders
    );
    assert.strictEqual(c1Dup.status, 200);
    assert.strictEqual(c1Dup.body.id, ctr1.id);

    // Contrato 2 simultaneo na mesma empresa (sem planId, trimestral)
    const c2Res = await httpRequest(
      baseUrl,
      'POST',
      '/api/company-contracts',
      {
        companyId: 'comp-ctr-1',
        title: 'Contrato Backup Nuvem Avulso',
        status: 'ativo',
        billingCycle: 'trimestral',
        billingAmount: 900,
        billingDay: 20,
        startDate: '2026-03-15',
        includedServicesSnapshot: [{ id: 's1', name: 'Backup Diário 2TB', quantity: 1, includedInBase: true }]
      },
      adminHeaders
    );
    assert.strictEqual(c2Res.status, 201);
    const ctr2 = c2Res.body;
    assert.strictEqual(ctr2.code, 'CTR-0004');
    assert.strictEqual(ctr2.monthlyEquivalentValue, 300);

    // Verificar que empresa tem 2 contratos ativos simultaneos
    const activeList = await httpRequest(
      baseUrl,
      'GET',
      '/api/company-contracts?companyId=comp-ctr-1&activeOnly=true',
      null,
      adminHeaders
    );
    assert.strictEqual(activeList.status, 200);
    assert.strictEqual(activeList.body.length, 2);

    // Verificar que MRR legado da empresa nao foi alterado
    const companiesBeforePlanEdit = await httpRequest(baseUrl, 'GET', '/api/companies', null, adminHeaders);
    const compBefore = companiesBeforePlanEdit.body.find((c) => c.id === 'comp-ctr-1');
    assert.strictEqual(compBefore.planValue, 1800);

    // 3. Alterar plano original nao modifica snapshot de ctr1
    const updatePlanRes = await httpRequest(
      baseUrl,
      'PUT',
      '/api/company-plans/plan-ctr-1',
      { name: 'PLANO OURO RENOMEADO', monthlyFee: 2500 },
      adminHeaders
    );
    assert.strictEqual(updatePlanRes.status, 200);
    const ctr1AfterPlan = await httpRequest(baseUrl, 'GET', `/api/company-contracts/${ctr1.id}`, null, adminHeaders);
    assert.strictEqual(ctr1AfterPlan.body.planNameSnapshot, 'PLANO OURO B2B');
    assert.strictEqual(ctr1AfterPlan.body.billingAmount, 1800);

    // 4. Alterar nome da empresa preserva companyNameSnapshot e atualiza currentCompanyName na leitura
    const renameCompRes = await httpRequest(
      baseUrl,
      'PUT',
      '/api/companies/comp-ctr-1',
      { corporateName: 'ALFA COMERCIO E SERVICOS LTDA', tradeName: 'ALFA PRIME TECH' },
      adminHeaders
    );
    assert.strictEqual(renameCompRes.status, 200);
    const ctr1AfterRename = await httpRequest(baseUrl, 'GET', `/api/company-contracts/${ctr1.id}`, null, adminHeaders);
    assert.strictEqual(ctr1AfterRename.body.companyNameSnapshot, 'ALFA TECH');
    assert.strictEqual(ctr1AfterRename.body.currentCompanyName, 'ALFA PRIME TECH');

    // 5. Bloquear PUT direto para valor, periodicidade, status ou history
    const directPutBypass = await httpRequest(
      baseUrl,
      'PUT',
      `/api/company-contracts/${ctr1.id}`,
      { billingAmount: 9999 },
      adminHeaders
    );
    assert.strictEqual(directPutBypass.status, 400);
    assert.strictEqual(directPutBypass.body.code, 'USE_DEDICATED_ENDPOINT');

    const directPutStatusBypass = await httpRequest(
      baseUrl,
      'PUT',
      `/api/company-contracts/${ctr1.id}`,
      { status: 'cancelado' },
      adminHeaders
    );
    assert.strictEqual(directPutStatusBypass.status, 400);

    // PUT operacional valido atualiza notas/titulo sem tocar valor/status
    const validPut = await httpRequest(
      baseUrl,
      'PUT',
      `/api/company-contracts/${ctr1.id}`,
      { notes: 'Atendimento prioritário em horário comercial' },
      adminHeaders
    );
    assert.strictEqual(validPut.status, 200);
    assert.strictEqual(validPut.body.notes, 'Atendimento prioritário em horário comercial');

    // 6. Reajuste via /adjust + idempotencia + validacoes
    const adjustNoReason = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr1.id}/adjust`,
      { billingAmount: 2100 },
      adminHeaders
    );
    assert.strictEqual(adjustNoReason.status, 400);

    const adjustReqId = 'req-adjust-1';
    const adjustOk = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr1.id}/adjust`,
      {
        billingAmount: 2100,
        billingCycle: 'anual',
        effectiveDate: '2026-04-01',
        reason: 'Reajuste anual contratual com migração para ciclo anual',
        clientRequestId: adjustReqId
      },
      adminHeaders
    );
    assert.strictEqual(adjustOk.status, 200);
    assert.strictEqual(adjustOk.body.billingAmount, 2100);
    assert.strictEqual(adjustOk.body.billingCycle, 'anual');
    assert.strictEqual(adjustOk.body.monthlyEquivalentValue, 175);
    const reajusteEvt = adjustOk.body.history.find((e) => e.type === 'reajuste');
    assert.ok(reajusteEvt);
    assert.strictEqual(reajusteEvt.previousBillingAmount, 1800);
    assert.strictEqual(reajusteEvt.newBillingAmount, 2100);
    assert.strictEqual(reajusteEvt.previousBillingCycle, 'mensal');
    assert.strictEqual(reajusteEvt.newBillingCycle, 'anual');
    assert.strictEqual(reajusteEvt.changedBy, ADMIN_USER);
    assert.strictEqual(reajusteEvt.effectiveDate, '2026-04-01');

    // Idempotencia do reajuste
    const historyLenBeforeDup = adjustOk.body.history.length;
    const adjustDup = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr1.id}/adjust`,
      {
        billingAmount: 2100,
        billingCycle: 'anual',
        reason: 'Reajuste duplicado',
        clientRequestId: adjustReqId
      },
      adminHeaders
    );
    assert.strictEqual(adjustDup.status, 200);
    assert.strictEqual(adjustDup.body.history.length, historyLenBeforeDup);

    // 7. Bloqueios de integridade referencial
    // 7a. Nao permitir inativar empresa com contrato ativo
    const blockInactivate = await httpRequest(
      baseUrl,
      'PUT',
      '/api/companies/comp-ctr-1',
      { active: false },
      adminHeaders
    );
    assert.strictEqual(blockInactivate.status, 409);
    assert.strictEqual(blockInactivate.body.code, 'HAS_ACTIVE_CONTRACTS');
    assert.strictEqual(blockInactivate.body.dependencies.activeContracts, 2);

    // 7b. Nao permitir excluir empresa vinculada a contrato
    const blockDelCompany = await httpRequest(
      baseUrl,
      'DELETE',
      '/api/companies/comp-ctr-1',
      null,
      { ...adminHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(blockDelCompany.status, 409);
    assert.strictEqual(blockDelCompany.body.code, 'HAS_DEPENDENCIES');
    assert.ok(blockDelCompany.body.dependencies.contracts >= 2);

    // 7c. Nao permitir excluir plano vinculado a contrato
    const blockDelPlan = await httpRequest(
      baseUrl,
      'DELETE',
      '/api/company-plans/plan-ctr-1',
      null,
      { ...adminHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(blockDelPlan.status, 409);
    assert.strictEqual(blockDelPlan.body.code, 'HAS_DEPENDENCIES');
    assert.ok(blockDelPlan.body.dependencies.contracts >= 1);

    // 7d. Nao permitir criar ou ativar contrato para empresa inativa
    const inactiveCreate = await httpRequest(
      baseUrl,
      'POST',
      '/api/company-contracts',
      {
        companyId: 'comp-ctr-inactive',
        title: 'Contrato Empresa Inativa Ativo',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 500,
        billingDay: 5,
        startDate: '2026-03-01'
      },
      adminHeaders
    );
    assert.strictEqual(inactiveCreate.status, 409);
    assert.strictEqual(inactiveCreate.body.code, 'COMPANY_INACTIVE');

    // 8. Transicoes de status & exclusao fisica
    // Criar rascunho em_negociacao limpo e validar exclusao fisica permitida
    const draftCleanRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/company-contracts',
      {
        companyId: 'comp-ctr-1',
        title: 'Rascunho Temporário Excluível',
        status: 'em_negociacao',
        billingCycle: 'personalizado',
        customCycleMonths: 4,
        billingAmount: 1200,
        billingDay: 31,
        startDate: '2026-02-01'
      },
      adminHeaders
    );
    assert.strictEqual(draftCleanRes.status, 201);
    const draftClean = draftCleanRes.body;
    assert.strictEqual(draftClean.canDeletePhysically, true);
    assert.strictEqual(draftClean.monthlyEquivalentValue, 300);

    // Rascunho excluido exige senha admin
    const delNoPass = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/company-contracts/${draftClean.id}`,
      null,
      adminHeaders
    );
    assert.strictEqual(delNoPass.status, 403);

    const delOk = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/company-contracts/${draftClean.id}`,
      null,
      { ...adminHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(delOk.status, 200);

    // Rascunho com dependencia de manutencao ou financeiro nao pode ser excluido
    const delWithMaint = await httpRequest(
      baseUrl,
      'DELETE',
      '/api/company-contracts/ctr-draft-with-maint',
      null,
      { ...adminHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(delWithMaint.status, 409);
    assert.strictEqual(delWithMaint.body.code, 'CONTRACT_HAS_HISTORY');

    const delWithFin = await httpRequest(
      baseUrl,
      'DELETE',
      '/api/company-contracts/ctr-draft-with-fin',
      null,
      { ...adminHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(delWithFin.status, 409);
    assert.strictEqual(delWithFin.body.code, 'CONTRACT_HAS_HISTORY');

    // Suspender ctr1 (ativo -> suspenso -> ativo -> encerrado) e cancelar ctr2 (ativo -> cancelado)
    const suspNoReason = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr1.id}/status`,
      { status: 'suspenso' },
      adminHeaders
    );
    assert.strictEqual(suspNoReason.status, 400);

    const suspOk = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr1.id}/status`,
      { status: 'suspenso', reason: 'Férias coletivas temporárias' },
      adminHeaders
    );
    assert.strictEqual(suspOk.status, 200);
    assert.strictEqual(suspOk.body.status, 'suspenso');
    assert.ok(suspOk.body.activatedAt);

    // Contrato suspenso que ja foi ativado NAO pode ser excluido fisicamente
    const delActivated = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/company-contracts/${ctr1.id}`,
      null,
      { ...adminHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(delActivated.status, 409);

    // Reativar ctr1 (renovacao) e depois encerrar
    const reactivateOk = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr1.id}/status`,
      { status: 'ativo', reason: 'Retomada dos serviços', clientRequestId: 'req-status-reactivate' },
      adminHeaders
    );
    assert.strictEqual(reactivateOk.status, 200);
    assert.strictEqual(reactivateOk.body.status, 'ativo');
    assert.strictEqual(
      reactivateOk.body.history[reactivateOk.body.history.length - 1].type,
      'renovacao'
    );

    const endOk = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr1.id}/status`,
      { status: 'encerrado', reason: 'Fim normal da vigência' },
      adminHeaders
    );
    assert.strictEqual(endOk.status, 200);
    assert.strictEqual(endOk.body.status, 'encerrado');
    assert.strictEqual(endOk.body.nextDueDate, undefined);

    // Contrato encerrado nao aceita novo reajuste ou nova transicao
    const adjustClosed = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr1.id}/adjust`,
      { billingAmount: 2500, reason: 'Tentativa após encerramento' },
      adminHeaders
    );
    assert.strictEqual(adjustClosed.status, 409);

    const transitionClosed = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr1.id}/status`,
      { status: 'ativo' },
      adminHeaders
    );
    assert.strictEqual(transitionClosed.status, 400);

    // Cancelar ctr2 tambem
    const cancelCtr2 = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${ctr2.id}/status`,
      { status: 'cancelado', reason: 'Substituição de escopo' },
      adminHeaders
    );
    assert.strictEqual(cancelCtr2.status, 200);
    assert.strictEqual(cancelCtr2.body.status, 'cancelado');

    // Agora comp-ctr-1 nao tem contratos ativos -> inativacao deve funcionar!
    const inactivateAllowed = await httpRequest(
      baseUrl,
      'PUT',
      '/api/companies/comp-ctr-1',
      { active: false, inactivationReason: 'ENCERRAMENTO DE PARCERIA' },
      adminHeaders
    );
    assert.strictEqual(inactivateAllowed.status, 200);
    assert.strictEqual(inactivateAllowed.body.active, false);

    // Consultar /history em ordem asc e desc
    const histRes = await httpRequest(
      baseUrl,
      'GET',
      `/api/company-contracts/${ctr1.id}/history?order=desc`,
      null,
      adminHeaders
    );
    assert.strictEqual(histRes.status, 200);
    assert.ok(histRes.body.history.length >= 6);
    assert.strictEqual(histRes.body.history[0].newStatus, 'encerrado');

    // 9. Teste de isolamento de OCC_CONFLICT sem corrupcao da memoria
    const currentDbBeforeOcc = dbModule.getDatabase();
    const ctr2AmountBeforeOcc = currentDbBeforeOcc.companyContracts.find((c) => c.id === ctr2.id).billingAmount;
    const ctr1AmountBeforeOcc = currentDbBeforeOcc.companyContracts.find((c) => c.id === ctr1.id).billingAmount;
    assert.strictEqual(ctr2AmountBeforeOcc, 900);
    assert.strictEqual(ctr1AmountBeforeOcc, 2100);

    const occDraft = await httpRequest(
      baseUrl,
      'POST',
      '/api/company-contracts',
      {
        companyId: 'comp-ctr-1',
        title: 'Contrato Para Teste OCC',
        status: 'em_negociacao',
        billingCycle: 'mensal',
        billingAmount: 777,
        billingDay: 5,
        startDate: '2026-03-01'
      },
      adminHeaders
    );
    assert.strictEqual(occDraft.status, 201);
    const occContractId = occDraft.body.id;

    // Simular erro OCC_CONFLICT vindo de saveDatabase sem contaminar inMemoryDb
    const dbFile = path.join(tempDir, 'database.json');
    const diskSnapshotBeforeOcc = fs.readFileSync(dbFile, 'utf8');
    simulateOccNextSave = true;
    const occResponse = await httpRequest(
      baseUrl,
      'POST',
      `/api/company-contracts/${occContractId}/adjust`,
      { billingAmount: 999, reason: 'Teste OCC' },
      adminHeaders
    );

    assert.strictEqual(occResponse.status, 409);
    assert.strictEqual(occResponse.body.code, 'OCC_CONFLICT');
    // Disco nao foi alterado pelo OCC
    assert.strictEqual(fs.readFileSync(dbFile, 'utf8'), diskSnapshotBeforeOcc);
    // Memoria foi invalidada para nao ficar suja e proxima leitura recarrega o estado real (777, nao 999)
    await dbModule.ensureDatabaseLoaded();
    const afterOccGet = await httpRequest(
      baseUrl,
      'GET',
      `/api/company-contracts/${occContractId}`,
      null,
      adminHeaders
    );
    assert.strictEqual(afterOccGet.status, 200);
    assert.strictEqual(afterOccGet.body.billingAmount, 777);

    // Persistir IDs chave para o --reload-worker
    fs.writeFileSync(
      path.join(tempDir, 'verify-ids.json'),
      JSON.stringify({ ctr1Id: ctr1.id, ctr2Id: ctr2.id, occContractId }),
      'utf8'
    );

    console.log('WORKER_CONTRACTS_BLOCK32_OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runReloadWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir);
  const { ctr1Id, ctr2Id, occContractId } = JSON.parse(
    fs.readFileSync(path.join(tempDir, 'verify-ids.json'), 'utf8')
  );

  const dbModule = require('../server/db');
  await dbModule.ensureDatabaseLoaded();
  const db = dbModule.getDatabase();

  assert.ok(Array.isArray(db.companyContracts));
  const ctr1 = db.companyContracts.find((c) => c.id === ctr1Id);
  const ctr2 = db.companyContracts.find((c) => c.id === ctr2Id);
  const occCtr = db.companyContracts.find((c) => c.id === occContractId);

  assert.ok(ctr1 && ctr2 && occCtr);
  assert.strictEqual(ctr1.status, 'encerrado');
  assert.strictEqual(ctr1.billingAmount, 2100);
  assert.strictEqual(ctr1.billingCycle, 'anual');
  assert.strictEqual(ctr1.companyNameSnapshot, 'ALFA TECH');
  assert.strictEqual(ctr1.planNameSnapshot, 'PLANO OURO B2B');
  assert.ok(ctr1.history.length >= 6);

  assert.strictEqual(ctr2.status, 'cancelado');
  assert.strictEqual(ctr2.billingAmount, 900);

  assert.strictEqual(occCtr.billingAmount, 777);

  console.log('RELOAD_CONTRACTS_BLOCK32_OK');
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-contracts-32-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir);
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_CONTRACTS_BLOCK32_OK')) {
      throw new Error(
        `Worker Contratos 3.2 falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`
      );
    }
    console.log('Stage 1 (Helpers, CRUD, Reajuste, Status, Snapshot, Protecoes, Delete, OCC): OK');

    const reload = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reload.code !== 0 || !reload.stdout.includes('RELOAD_CONTRACTS_BLOCK32_OK')) {
      throw new Error(
        `Reload Contratos 3.2 falhou (code=${reload.code}):\nSTDOUT:\n${reload.stdout}\nSTDERR:\n${reload.stderr}`
      );
    }
    console.log('Stage 2 (Persistencia apos recarga completa): OK');
    console.log('ALL_CONTRACTS_BLOCK32_TESTS_PASSED');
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
