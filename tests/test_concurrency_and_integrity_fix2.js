const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const ADMIN_USER = 'fix2_conc_admin';
const ADMIN_PASS = 'Fix2Conc#2026';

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
    const payload = body !== null && body !== undefined ? JSON.stringify(body) : null;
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
    req.setTimeout(15000, () => {
      req.destroy(new Error(`Timeout na requisicao ${method} ${routePath}`));
    });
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

const CNPJ_BASE_A = makeValidCnpj('123456780001');
const CNPJ_BASE_B = makeValidCnpj('987654320001');
const CNPJ_CONFLICT_NEW = makeValidCnpj('223344550001');
const CNPJ_CRM_WON = makeValidCnpj('334455660001');

function seedIsolatedDatabase(tempDir) {
  const seeded = {
    users: [
      {
        id: 'usr-fix2-admin',
        username: ADMIN_USER,
        name: 'Admin Fix2',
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
    customers: [
      {
        id: 'cust-fix2-1',
        name: 'CLIENTE BASE CONCORRENCIA',
        tradeName: 'CLIENTE BASE',
        document: CNPJ_BASE_A,
        phone: '11999990001',
        whatsapp: '11999990001',
        email: 'cliente.base@example.com',
        city: 'SAO PAULO',
        state: 'SP',
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companyPlans: [
      {
        id: 'plan-fix2-1',
        name: 'PLANO BASE FIX2',
        monthlyFee: 1200,
        billingCycle: 'mensal',
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companies: [
      {
        id: 'comp-fix2-1',
        cnpj: CNPJ_BASE_A,
        corporateName: 'EMPRESA BASE FIX2 LTDA',
        tradeName: 'EMPRESA BASE FIX2',
        contactName: 'JOAO SILVA',
        contactPhone: '1133330001',
        contactEmail: 'contato@empresabase.com',
        planId: 'plan-fix2-1',
        planName: 'PLANO BASE FIX2',
        planStatus: 'ativo',
        planValue: 1200,
        billingDay: 10,
        customerId: 'cust-fix2-1',
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'comp-fix2-with-contract',
        cnpj: CNPJ_BASE_B,
        corporateName: 'EMPRESA COM CONTRATO ATIVO LTDA',
        tradeName: 'EMPRESA CONTRATO ATIVO',
        contactName: 'MARIA SOUZA',
        planId: 'plan-fix2-1',
        planName: 'PLANO BASE FIX2',
        planStatus: 'ativo',
        planValue: 1500,
        billingDay: 15,
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companyContracts: [
      {
        id: 'ctr-fix2-active',
        code: 'CTR-0001',
        companyId: 'comp-fix2-with-contract',
        companyNameSnapshot: 'EMPRESA CONTRATO ATIVO',
        title: 'Contrato Ativo Bloqueio Inativacao',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 1500,
        billingDay: 15,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      }
    ],
    companyReceivables: [],
    companyEquipments: [
      {
        id: 'eq-fix2-1',
        companyId: 'comp-fix2-1',
        companyName: 'EMPRESA BASE FIX2',
        type: 'NOTEBOOK',
        brand: 'DELL',
        model: 'LATITUDE 5430',
        patrimonio: 'PAT-001',
        status: 'operacional',
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'eq-fix2-2',
        companyId: 'comp-fix2-1',
        companyName: 'EMPRESA BASE FIX2',
        type: 'DESKTOP',
        brand: 'LENOVO',
        model: 'M70Q',
        patrimonio: 'PAT-002',
        status: 'operacional',
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'eq-fix2-3',
        companyId: 'comp-fix2-1',
        companyName: 'EMPRESA BASE FIX2',
        type: 'DESKTOP',
        brand: 'LENOVO',
        model: 'M70Q',
        patrimonio: 'PAT-003',
        status: 'operacional',
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'eq-fix2-4',
        companyId: 'comp-fix2-1',
        companyName: 'EMPRESA BASE FIX2',
        type: 'ROTEADOR',
        brand: 'MIKROTIK',
        model: 'RB4011',
        patrimonio: 'PAT-004',
        status: 'operacional',
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'eq-fix2-5',
        companyId: 'comp-fix2-1',
        companyName: 'EMPRESA BASE FIX2',
        type: 'SWITCH',
        brand: 'UBIQUITI',
        model: 'USW-24',
        patrimonio: 'PAT-005',
        status: 'operacional',
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'eq-fix2-del',
        companyId: 'comp-fix2-1',
        companyName: 'EMPRESA BASE FIX2',
        type: 'MONITOR',
        brand: 'LG',
        model: '24MP',
        patrimonio: 'PAT-DEL',
        status: 'operacional',
        active: true,
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    companyMaintenances: [],
    crmOpportunities: [
      {
        id: 'crm-fix2-won',
        companyName: 'PROSPECTO GANHO FIX2',
        corporateName: 'PROSPECTO GANHO FIX2 LTDA',
        cnpj: CNPJ_CRM_WON,
        contactName: 'CARLOS LIMA',
        contactEmail: 'carlos@prospecto.com',
        contactPhone: '11988887777',
        stage: 'fechado_ganho',
        originType: 'prospecto',
        estimatedMrr: 2500,
        activities: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'crm-fix2-act',
        companyName: 'PROSPECTO ATIVIDADES PARALELAS',
        corporateName: 'PROSPECTO ATIVIDADES PARALELAS LTDA',
        contactName: 'ANA PAULA',
        stage: 'proposta',
        originType: 'prospecto',
        estimatedMrr: 1800,
        activities: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'crm-fix2-fail-conv',
        companyName: 'PROSPECTO FALHA PERSISTENCIA',
        corporateName: 'PROSPECTO FALHA PERSISTENCIA LTDA',
        cnpj: makeValidCnpj('445566770001'),
        contactName: 'PEDRO ERRO',
        stage: 'fechado_ganho',
        originType: 'prospecto',
        estimatedMrr: 1900,
        activities: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    serviceOrders: [],
    sales: [],
    expenses: [],
    storeSettings: { companyName: 'Power Tech Teste Fix2' }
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
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

async function runConcurrencyWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir, 'TEST_TEMP_DIR obrigatorio');

  const dbModule = require('../server/db');
  let artificialIoDelayMs = 35;
  let forceNextSaveMode = null; // 'THROW_ERR' | 'OCC_CONFLICT'

  const origRunTx = dbModule.runDatabaseTransaction;
  dbModule.runDatabaseTransaction = (fn) => {
    return origRunTx(async (txCtx) => {
      const wrappedSave = async (data, expectedVersionOverride) => {
        if (forceNextSaveMode === 'THROW_ERR') {
          forceNextSaveMode = null;
          await new Promise((r) => setTimeout(r, 15));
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
        return txCtx.saveDatabase(data, expectedVersionOverride);
      };

      return fn({
        ...txCtx,
        saveDatabase: wrappedSave
      });
    });
  };

  const app = require('../server/index');
  await app.ensureAppInitialized();

  const server = await new Promise((resolve, reject) => {
    const srv = http.createServer(app);
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Login administrativo
    const loginRes = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: ADMIN_USER,
      password: ADMIN_PASS
    });
    assert.strictEqual(loginRes.status, 200);
    const token = loginRes.body.token;
    const headers = { Authorization: `Bearer ${token}` };

    // -------------------------------------------------------------------------
    // CENARIO 1: Duas atualizacoes simultaneas no mesmo registro (sem lost update)
    // -------------------------------------------------------------------------
    const [putCustA, putCustB] = await Promise.all([
      httpRequest(
        baseUrl,
        'PUT',
        '/api/customers/cust-fix2-1',
        { phone: '11911112222' },
        headers
      ),
      httpRequest(
        baseUrl,
        'PUT',
        '/api/customers/cust-fix2-1',
        { notes: 'OBSERVACAO_CONCORRENTE_B' },
        headers
      )
    ]);
    assert.strictEqual(putCustA.status, 200);
    assert.strictEqual(putCustB.status, 200);
    const custAfterParallel = await httpRequest(baseUrl, 'GET', '/api/customers', null, headers);
    const reloadedCust = custAfterParallel.body.find((c) => c.id === 'cust-fix2-1');
    assert.strictEqual(reloadedCust.phone, '11911112222', 'Campo phone atualizado pelo PUT A devia persistir');
    assert.strictEqual(
      reloadedCust.notes,
      'OBSERVACAO_CONCORRENTE_B',
      'Campo notes atualizado pelo PUT B nao pode sofrer lost update'
    );
    console.log('[PASS] Cenario 1: Duas atualizacoes simultaneas no mesmo registro serializadas sem lost update');

    // -------------------------------------------------------------------------
    // CENARIO 2: Duas operacoes simultaneas em registros diferentes
    // -------------------------------------------------------------------------
    const [diffCustRes, diffPlanRes, diffEqRes] = await Promise.all([
      httpRequest(
        baseUrl,
        'POST',
        '/api/customers',
        { name: 'CLIENTE PARALELO NOVO', phone: '11977776666' },
        headers
      ),
      httpRequest(
        baseUrl,
        'POST',
        '/api/company-plans',
        { name: 'PLANO PARALELO PRO', monthlyFee: 2200, billingCycle: 'mensal' },
        headers
      ),
      httpRequest(
        baseUrl,
        'POST',
        '/api/company-equipments',
        {
          companyId: 'comp-fix2-1',
          type: 'SERVIDOR',
          brand: 'HP',
          model: 'PROLIANT DL380',
          patrimonio: 'PAT-PARALELO'
        },
        headers
      )
    ]);
    assert.strictEqual(diffCustRes.status, 201);
    assert.strictEqual(diffPlanRes.status, 201);
    assert.strictEqual(diffEqRes.status, 201);

    const [allCust2, allPlans2, allEq2] = await Promise.all([
      httpRequest(baseUrl, 'GET', '/api/customers', null, headers),
      httpRequest(baseUrl, 'GET', '/api/company-plans', null, headers),
      httpRequest(baseUrl, 'GET', '/api/company-equipments', null, headers)
    ]);
    assert.ok(allCust2.body.some((c) => c.id === diffCustRes.body.id));
    assert.ok(allPlans2.body.some((p) => p.id === diffPlanRes.body.id));
    assert.ok(allEq2.body.some((e) => e.id === diffEqRes.body.id));
    console.log('[PASS] Cenario 2: Operacoes simultaneas em registros diferentes persistidas integralmente');

    // -------------------------------------------------------------------------
    // CENARIO 3: Dois cadastros simultaneos com o mesmo CNPJ (201 + 409)
    // -------------------------------------------------------------------------
    const [dupComp1, dupComp2] = await Promise.all([
      httpRequest(
        baseUrl,
        'POST',
        '/api/companies',
        {
          cnpj: CNPJ_CONFLICT_NEW,
          corporateName: 'EMPRESA DUPLICADA A LTDA',
          tradeName: 'EMPRESA DUPLICADA A',
          contactName: 'CONTATO A'
        },
        headers
      ),
      httpRequest(
        baseUrl,
        'POST',
        '/api/companies',
        {
          cnpj: CNPJ_CONFLICT_NEW,
          corporateName: 'EMPRESA DUPLICADA B LTDA',
          tradeName: 'EMPRESA DUPLICADA B',
          contactName: 'CONTATO B'
        },
        headers
      )
    ]);
    assert.deepStrictEqual([dupComp1.status, dupComp2.status].sort((a, b) => a - b), [201, 409]);
    const dupFail = dupComp1.status === 409 ? dupComp1 : dupComp2;
    assert.strictEqual(dupFail.body.code, 'DUPLICATE_CNPJ');
    const compsAfterDup = await httpRequest(baseUrl, 'GET', '/api/companies', null, headers);
    const sameCnpjComps = compsAfterDup.body.filter((c) => c.cnpj === CNPJ_CONFLICT_NEW);
    assert.strictEqual(sameCnpjComps.length, 1, 'Nao pode existir duplicidade de CNPJ no banco');
    console.log('[PASS] Cenario 3: Dois cadastros simultaneos com mesmo CNPJ bloqueados (201 + 409 DUPLICATE_CNPJ)');

    // -------------------------------------------------------------------------
    // CENARIO 4: Duas conversoes simultaneas da mesma oportunidade CRM
    // -------------------------------------------------------------------------
    const [conv1, conv2] = await Promise.all([
      httpRequest(
        baseUrl,
        'POST',
        '/api/crm/opportunities/crm-fix2-won/convert',
        { conversionRequestId: 'req-conv-simultaneo-1' },
        headers
      ),
      httpRequest(
        baseUrl,
        'POST',
        '/api/crm/opportunities/crm-fix2-won/convert',
        { conversionRequestId: 'req-conv-simultaneo-2' },
        headers
      )
    ]);
    assert.deepStrictEqual([conv1.status, conv2.status].sort((a, b) => a - b), [200, 201]);
    const firstConv = conv1.status === 201 ? conv1.body : conv2.body;
    const secondConv = conv1.status === 200 ? conv1.body : conv2.body;
    assert.strictEqual(firstConv.alreadyConverted, false);
    assert.strictEqual(secondConv.alreadyConverted, true);
    assert.strictEqual(firstConv.company.id, secondConv.company.id);

    const compsAfterConv = await httpRequest(baseUrl, 'GET', '/api/companies', null, headers);
    const crmWonComps = compsAfterConv.body.filter((c) => c.cnpj === CNPJ_CRM_WON);
    assert.strictEqual(crmWonComps.length, 1, 'Dupla conversao nao pode criar duas empresas');
    console.log('[PASS] Cenario 4: Duas conversoes simultaneas da mesma oportunidade geram apenas uma empresa (201 + 200)');

    // -------------------------------------------------------------------------
    // CENARIO 5: Atualizacao simultanea de Empresa e Cliente relacionados
    // (propagacao atomica para equipamentos + atualizacao simultanea do cliente)
    // -------------------------------------------------------------------------
    const [relCompPut, relCustPut] = await Promise.all([
      httpRequest(
        baseUrl,
        'PUT',
        '/api/companies/comp-fix2-1',
        { tradeName: 'EMPRESA BASE RENOMEADA SYNC' },
        headers
      ),
      httpRequest(
        baseUrl,
        'PUT',
        '/api/customers/cust-fix2-1',
        { name: 'CLIENTE BASE RENOMEADO SYNC', whatsapp: '11955554444' },
        headers
      )
    ]);
    assert.strictEqual(relCompPut.status, 200);
    assert.strictEqual(relCustPut.status, 200);

    const [compsRel, custsRel, eqsRel] = await Promise.all([
      httpRequest(baseUrl, 'GET', '/api/companies', null, headers),
      httpRequest(baseUrl, 'GET', '/api/customers', null, headers),
      httpRequest(baseUrl, 'GET', '/api/company-equipments?companyId=comp-fix2-1', null, headers)
    ]);
    const syncedComp = compsRel.body.find((c) => c.id === 'comp-fix2-1');
    const syncedCust = custsRel.body.find((c) => c.id === 'cust-fix2-1');
    assert.strictEqual(syncedComp.tradeName, 'EMPRESA BASE RENOMEADA SYNC');
    assert.strictEqual(syncedComp.customerId, 'cust-fix2-1');
    assert.strictEqual(syncedCust.name, 'CLIENTE BASE RENOMEADO SYNC');
    assert.strictEqual(syncedCust.whatsapp, '11955554444');
    assert.ok(eqsRel.body.length >= 6);
    for (const eq of eqsRel.body) {
      assert.strictEqual(
        eq.companyName,
        'EMPRESA BASE RENOMEADA SYNC',
        'Nome da empresa propagado atomicamente em todos os equipamentos vinculados'
      );
    }
    console.log('[PASS] Cenario 5: Atualizacao simultanea de Empresa + Equipamentos + Cliente relacionados consistente');

    // -------------------------------------------------------------------------
    // CENARIO 6: Operacao concorrente com falha simulada de persistencia (503)
    // Garante ausencia de mutacao fantasma em memoria e em disco
    // -------------------------------------------------------------------------
    forceNextSaveMode = 'THROW_ERR';
    const failCompPut = await httpRequest(
      baseUrl,
      'PUT',
      '/api/companies/comp-fix2-1',
      { tradeName: 'NOME FANTASMA NAO PERSISTIDO' },
      headers
    );
    assert.strictEqual(failCompPut.status, 503);
    assert.strictEqual(failCompPut.body.code, 'PERSISTENCE_FAILED');

    forceNextSaveMode = 'THROW_ERR';
    const failConv = await httpRequest(
      baseUrl,
      'POST',
      '/api/crm/opportunities/crm-fix2-fail-conv/convert',
      { conversionRequestId: 'req-fail-conv-1' },
      headers
    );
    assert.strictEqual(failConv.status, 503);

    const [compAfterFail, eqAfterFail, crmAfterFail] = await Promise.all([
      httpRequest(baseUrl, 'GET', '/api/companies', null, headers),
      httpRequest(baseUrl, 'GET', '/api/company-equipments?companyId=comp-fix2-1', null, headers),
      httpRequest(baseUrl, 'GET', '/api/crm/opportunities', null, headers)
    ]);
    assert.strictEqual(
      compAfterFail.body.find((c) => c.id === 'comp-fix2-1').tradeName,
      'EMPRESA BASE RENOMEADA SYNC',
      'Cache em memoria nao pode reter nome nao persistido'
    );
    assert.ok(
      eqAfterFail.body.every((e) => e.companyName === 'EMPRESA BASE RENOMEADA SYNC'),
      'Equipamentos em memoria nao podem reter nome fantasma'
    );
    const crmFailRecord = crmAfterFail.body.find((o) => o.id === 'crm-fix2-fail-conv');
    assert.ok(!crmFailRecord.convertedCompanyId, 'Oportunidade nao pode aparecer convertida apos falha de persistencia');

    const diskAfterFail = JSON.parse(fs.readFileSync(path.join(tempDir, 'database.json'), 'utf8'));
    assert.strictEqual(
      diskAfterFail.companies.find((c) => c.id === 'comp-fix2-1').tradeName,
      'EMPRESA BASE RENOMEADA SYNC'
    );
    console.log('[PASS] Cenario 6: Falha de persistencia retorna 503 e mantem RAM e disco livres de mutacoes parciais');

    // -------------------------------------------------------------------------
    // CENARIO 7: Simulacao de OCC_CONFLICT (409) e recuperacao limpa do cache
    // -------------------------------------------------------------------------
    forceNextSaveMode = 'OCC_CONFLICT';
    const occCustPut = await httpRequest(
      baseUrl,
      'PUT',
      '/api/customers/cust-fix2-1',
      { city: 'CURITIBA OCC REJECTED' },
      headers
    );
    assert.strictEqual(occCustPut.status, 409);
    assert.strictEqual(occCustPut.body.code, 'OCC_CONFLICT');

    const custAfterOcc = await httpRequest(baseUrl, 'GET', '/api/customers', null, headers);
    assert.strictEqual(
      custAfterOcc.body.find((c) => c.id === 'cust-fix2-1').city,
      'SAO PAULO',
      'Apos OCC_CONFLICT o cache invalida e recarrega o estado persistido original'
    );
    console.log('[PASS] Cenario 7: OCC_CONFLICT retorna 409, invalida cache e rejeita gravacao divergente');

    // -------------------------------------------------------------------------
    // CENARIO 8: Liberacao do lock apos excecoes (zero deadlock)
    // -------------------------------------------------------------------------
    const recoveryWrite = await httpRequest(
      baseUrl,
      'PUT',
      '/api/company-plans/plan-fix2-1',
      { description: 'RECOVERED_AFTER_LOCK_RELEASE' },
      headers
    );
    assert.strictEqual(recoveryWrite.status, 200);
    assert.strictEqual(recoveryWrite.body.description, 'RECOVERED_AFTER_LOCK_RELEASE');

    const delEqRes = await httpRequest(
      baseUrl,
      'DELETE',
      '/api/company-equipments/eq-fix2-del',
      { adminPassword: ADMIN_PASS },
      headers
    );
    assert.strictEqual(delEqRes.status, 200);
    console.log('[PASS] Cenario 8: Lock transacional liberado normalmente apos excecoes (sem deadlock)');

    // -------------------------------------------------------------------------
    // CENARIO 9: Preservacao integral de dados quando uma operacao retorna 409
    // -------------------------------------------------------------------------
    const [delCustDep, delCompDep, delPlanDep, inactCompCtr] = await Promise.all([
      httpRequest(
        baseUrl,
        'DELETE',
        '/api/customers/cust-fix2-1',
        { adminPassword: ADMIN_PASS },
        headers
      ),
      httpRequest(
        baseUrl,
        'DELETE',
        '/api/companies/comp-fix2-1',
        { adminPassword: ADMIN_PASS },
        headers
      ),
      httpRequest(
        baseUrl,
        'DELETE',
        '/api/company-plans/plan-fix2-1',
        { adminPassword: ADMIN_PASS },
        headers
      ),
      httpRequest(
        baseUrl,
        'PUT',
        '/api/companies/comp-fix2-with-contract',
        { active: false },
        headers
      )
    ]);
    assert.strictEqual(delCustDep.status, 409);
    assert.strictEqual(delCustDep.body.code, 'HAS_DEPENDENCIES');
    assert.strictEqual(delCompDep.status, 409);
    assert.strictEqual(delCompDep.body.code, 'HAS_DEPENDENCIES');
    assert.strictEqual(delPlanDep.status, 409);
    assert.strictEqual(delPlanDep.body.code, 'HAS_DEPENDENCIES');
    assert.strictEqual(inactCompCtr.status, 409);
    assert.strictEqual(inactCompCtr.body.code, 'HAS_ACTIVE_CONTRACTS');

    const [custPreserved, compPreserved, planPreserved] = await Promise.all([
      httpRequest(baseUrl, 'GET', '/api/customers', null, headers),
      httpRequest(baseUrl, 'GET', '/api/companies', null, headers),
      httpRequest(baseUrl, 'GET', '/api/company-plans', null, headers)
    ]);
    assert.ok(custPreserved.body.some((c) => c.id === 'cust-fix2-1'));
    assert.ok(compPreserved.body.some((c) => c.id === 'comp-fix2-1'));
    assert.ok(planPreserved.body.some((p) => p.id === 'plan-fix2-1'));
    assert.strictEqual(
      compPreserved.body.find((c) => c.id === 'comp-fix2-with-contract').active,
      true
    );
    console.log('[PASS] Cenario 9: Dados preservados integralmente apos rejeicoes 409');

    // -------------------------------------------------------------------------
    // CENARIO 10: Ausencia de perda de dados em multiplas requisicoes paralelas
    // -------------------------------------------------------------------------
    artificialIoDelayMs = 15;

    // 10a. 5 manutencoes paralelas em 5 equipamentos -> orderNumber 1..5 sem duplicidade + status em_manutencao
    const maintResults = await Promise.all(
      ['eq-fix2-1', 'eq-fix2-2', 'eq-fix2-3', 'eq-fix2-4', 'eq-fix2-5'].map((equipmentId, idx) =>
        httpRequest(
          baseUrl,
          'POST',
          '/api/company-maintenances',
          {
            companyId: 'comp-fix2-1',
            equipmentId,
            serviceType: 'preventiva',
            description: `MANUTENCAO PARALELA ${idx + 1}`,
            technician: 'TECNICO FIX2'
          },
          headers
        )
      )
    );
    for (const r of maintResults) {
      assert.strictEqual(r.status, 201);
    }
    const orderNumbers = maintResults.map((r) => r.body.orderNumber).sort((a, b) => a - b);
    assert.deepStrictEqual(orderNumbers, [1, 2, 3, 4, 5], 'Numeracao sequencial das OSs de manutencao deve ser unica');

    const eqAfterMaint = await httpRequest(
      baseUrl,
      'GET',
      '/api/company-equipments?companyId=comp-fix2-1',
      null,
      headers
    );
    for (const eqId of ['eq-fix2-1', 'eq-fix2-2', 'eq-fix2-3', 'eq-fix2-4', 'eq-fix2-5']) {
      assert.strictEqual(
        eqAfterMaint.body.find((e) => e.id === eqId).status,
        'em_manutencao'
      );
    }

    // 10b. 5 atividades paralelas na mesma oportunidade CRM -> todas as 5 preservadas
    const actResults = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        httpRequest(
          baseUrl,
          'POST',
          '/api/crm/opportunities/crm-fix2-act/activities',
          {
            type: 'observacao',
            summary: `Atividade paralela ${n}`,
            clientRequestId: `req-act-parallel-${n}`
          },
          headers
        )
      )
    );
    for (const r of actResults) {
      assert.strictEqual(r.status, 201);
    }
    const oppAfterActs = await httpRequest(baseUrl, 'GET', '/api/crm/opportunities', null, headers);
    const targetOppActs = oppAfterActs.body.find((o) => o.id === 'crm-fix2-act');
    assert.strictEqual(targetOppActs.activities.length, 5, 'Todas as 5 atividades paralelas devem estar salvas');

    // 10c. 5 cadastros paralelos de clientes -> 5 IDs unicos persistidos em disco
    const custParallelRes = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        httpRequest(
          baseUrl,
          'POST',
          '/api/customers',
          { name: `CLIENTE LOTE PARALELO ${n}`, phone: `1198000000${n}` },
          headers
        )
      )
    );
    const createdCustIds = new Set();
    for (const r of custParallelRes) {
      assert.strictEqual(r.status, 201);
      createdCustIds.add(r.body.id);
    }
    assert.strictEqual(createdCustIds.size, 5, '5 clientes paralelos devem ter 5 IDs unicos');

    const diskFinal = JSON.parse(fs.readFileSync(path.join(tempDir, 'database.json'), 'utf8'));
    for (const id of createdCustIds) {
      assert.ok(diskFinal.customers.some((c) => c.id === id), `Cliente ${id} deve estar gravado em disco`);
    }

    console.log('[PASS] Cenario 10: 15 requisicoes paralelas (manutencoes, atividades CRM, clientes) sem perda de dados');
    console.log('WORKER_CONCURRENCY_FIX2_OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-fix2-conc-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedIsolatedDatabase(tempDir);
    const res = await runWorkerSubprocess('--isolated-worker', tempDir);
    if (res.code !== 0 || !res.stdout.includes('WORKER_CONCURRENCY_FIX2_OK')) {
      throw new Error(
        `Worker Fix2 Concorrencia falhou (code=${res.code}):\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`
      );
    }
    console.log(res.stdout.trim());
    console.log('ALL_CONCURRENCY_AND_INTEGRITY_FIX2_TESTS_PASSED');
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
