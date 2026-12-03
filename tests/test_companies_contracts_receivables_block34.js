const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createServer } = require('vite');

const WORKSPACE_DIR = path.resolve(__dirname, '..');
const ADMIN_USER = 'rcv_admin';
const ADMIN_PASS = 'Receivables#2026';
const COMMERCIAL_ONLY_USER = 'rcv_commercial_only';
const COMMERCIAL_ONLY_PASS = 'Commercial#2026';
const FINANCIAL_ONLY_USER = 'rcv_financial_only';
const FINANCIAL_ONLY_PASS = 'Financial#2026';
const LEGACY_OP_USER = 'rcv_legacy_op';
const LEGACY_OP_PASS = 'LegacyOp#2026';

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
        id: 'usr-rcv-admin',
        username: ADMIN_USER,
        name: 'Admin Recebiveis',
        role: 'admin',
        active: true,
        passwordHash: hashPass(ADMIN_PASS),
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
          expenses: true,
          reports: true,
          fiscal: true,
          backup: true,
          settings: true
        },
        createdAt: '2026-01-01T10:00:00.000Z'
      },
      {
        id: 'usr-rcv-commercial',
        username: COMMERCIAL_ONLY_USER,
        name: 'Comercial Apenas Empresas',
        role: 'operador',
        active: true,
        passwordHash: hashPass(COMMERCIAL_ONLY_PASS),
        permissions: {
          dashboard: true,
          companies: true,
          expenses: false,
          reports: false
        },
        createdAt: '2026-01-02T10:00:00.000Z'
      },
      {
        id: 'usr-rcv-financial',
        username: FINANCIAL_ONLY_USER,
        name: 'Financeiro Apenas Receber',
        role: 'operador',
        active: true,
        passwordHash: hashPass(FINANCIAL_ONLY_PASS),
        permissions: {
          dashboard: true,
          companies: false,
          expenses: true,
          reports: true
        },
        createdAt: '2026-01-03T10:00:00.000Z'
      },
      {
        id: 'usr-rcv-legacy',
        username: LEGACY_OP_USER,
        name: 'Operador Legado SemObjeto',
        role: 'operador',
        active: true,
        passwordHash: hashPass(LEGACY_OP_PASS),
        createdAt: '2025-11-01T10:00:00.000Z'
      }
    ],
    companyPlans: [
      {
        id: 'plan-rcv-1',
        name: 'PLANO CORPORATIVO PADRAO',
        monthlyFee: 1000,
        billingCycle: 'mensal',
        active: true
      }
    ],
    companies: [
      {
        id: 'comp-rcv-alfa',
        cnpj: makeValidCnpj('123456780001'),
        corporateName: 'ALFA SISTEMAS LTDA',
        tradeName: 'ALFA SISTEMAS',
        planId: 'plan-rcv-1',
        planName: 'PLANO CORPORATIVO PADRAO',
        planStatus: 'ativo',
        planValue: 1000,
        active: true,
        createdAt: '2026-01-05T10:00:00.000Z'
      },
      {
        id: 'comp-rcv-beta',
        cnpj: makeValidCnpj('987654320001'),
        corporateName: 'BETA SERVICOS LTDA',
        tradeName: 'BETA SERVICOS',
        planStatus: 'ativo',
        planValue: 500,
        active: true,
        createdAt: '2026-01-06T10:00:00.000Z'
      }
    ],
    companyContracts: [
      {
        id: 'ctr-mensal-d31',
        code: 'CTR-0001',
        companyId: 'comp-rcv-alfa',
        companyNameSnapshot: 'ALFA SISTEMAS',
        planId: 'plan-rcv-1',
        planNameSnapshot: 'PLANO CORPORATIVO PADRAO',
        title: 'Mensal Dia 31 (Cents 1000.00)',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 1000,
        billingDay: 31,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-mensal-500',
        code: 'CTR-0002',
        companyId: 'comp-rcv-alfa',
        companyNameSnapshot: 'ALFA SISTEMAS',
        title: 'Mensal Secundário 500.00 (Mesma Empresa)',
        status: 'ativo',
        billingCycle: 'mensal',
        billingAmount: 500,
        billingDay: 30,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-trimestral',
        code: 'CTR-0003',
        companyId: 'comp-rcv-beta',
        companyNameSnapshot: 'BETA SERVICOS',
        title: 'Trimestral Jan/Abr/Jul',
        status: 'ativo',
        billingCycle: 'trimestral',
        billingAmount: 1500,
        billingDay: 29,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-custom-5m',
        code: 'CTR-0004',
        companyId: 'comp-rcv-beta',
        companyNameSnapshot: 'BETA SERVICOS',
        title: 'Ciclo Personalizado 5 Meses',
        status: 'ativo',
        billingCycle: 'personalizado',
        customCycleMonths: 5,
        billingAmount: 2500,
        billingDay: 15,
        startDate: '2026-01-01',
        endDate: '2026-10-31',
        activatedAt: '2026-01-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-negociacao',
        code: 'CTR-0005',
        companyId: 'comp-rcv-beta',
        companyNameSnapshot: 'BETA SERVICOS',
        title: 'Contrato Em Negociacao',
        status: 'em_negociacao',
        billingCycle: 'mensal',
        billingAmount: 700,
        billingDay: 10,
        startDate: '2026-01-01',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-suspenso',
        code: 'CTR-0006',
        companyId: 'comp-rcv-beta',
        companyNameSnapshot: 'BETA SERVICOS',
        title: 'Contrato Suspenso',
        status: 'suspenso',
        billingCycle: 'mensal',
        billingAmount: 700,
        billingDay: 10,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        suspendedAt: '2026-02-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-02-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-cancelado',
        code: 'CTR-0007',
        companyId: 'comp-rcv-beta',
        companyNameSnapshot: 'BETA SERVICOS',
        title: 'Contrato Cancelado',
        status: 'cancelado',
        billingCycle: 'mensal',
        billingAmount: 700,
        billingDay: 10,
        startDate: '2026-01-01',
        canceledAt: '2026-02-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-02-01T10:00:00.000Z',
        history: []
      },
      {
        id: 'ctr-encerrado',
        code: 'CTR-0008',
        companyId: 'comp-rcv-beta',
        companyNameSnapshot: 'BETA SERVICOS',
        title: 'Contrato Encerrado',
        status: 'encerrado',
        billingCycle: 'mensal',
        billingAmount: 700,
        billingDay: 10,
        startDate: '2026-01-01',
        activatedAt: '2026-01-01T10:00:00.000Z',
        endedAt: '2026-02-01T10:00:00.000Z',
        includedServicesSnapshot: [],
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-02-01T10:00:00.000Z',
        history: []
      }
    ],
    customers: [],
    companyEquipments: [],
    companyMaintenances: [],
    crmOpportunities: [],
    workOrders: [],
    sales: [],
    expenses: [],
    products: [],
    services: [],
    quotes: []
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
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function testPureHelpersBothCjsAndTs() {
  const cjs = require('../server/receivableHelpers');
  const viteServer = await createServer({
    root: WORKSPACE_DIR,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent'
  });

  try {
    const ts = await viteServer.ssrLoadModule('/src/utils/receivableHelpers.ts');

    for (const h of [cjs, ts]) {
      // Precisao em centavos
      assert.strictEqual(h.toCents(333.33) + h.toCents(333.33) + h.toCents(333.34), 100000);
      assert.strictEqual(h.fromCents(100000), 1000);

      // Vencimentos seguros 29, 30, 31 em fevereiro comum, bissexto e meses de 30 dias
      const ctrDay31 = { startDate: '2024-01-01', billingCycle: 'mensal', billingDay: 31 };
      assert.strictEqual(
        h.resolveAnchoredContractOccurrenceForMonth(ctrDay31, '2024-02').dueDate,
        '2024-02-29'
      );
      assert.strictEqual(
        h.resolveAnchoredContractOccurrenceForMonth(ctrDay31, '2025-02').dueDate,
        '2025-02-28'
      );
      assert.strictEqual(
        h.resolveAnchoredContractOccurrenceForMonth(ctrDay31, '2026-04').dueDate,
        '2026-04-30'
      );
      assert.strictEqual(
        h.resolveAnchoredContractOccurrenceForMonth(ctrDay31, '2026-03').dueDate,
        '2026-03-31'
      );

      // Periodicidade trimestral, semestral, anual e personalizada ancorada em startDate
      const tri = { startDate: '2026-02-01', billingCycle: 'trimestral', billingDay: 30 };
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(tri, '2026-02').eligible, true);
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(tri, '2026-03').eligible, false);
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(tri, '2026-05').eligible, true);

      const sem = { startDate: '2026-03-01', billingCycle: 'semestral', billingDay: 29 };
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(sem, '2026-03').eligible, true);
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(sem, '2026-08').eligible, false);
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(sem, '2026-09').eligible, true);

      const anu = { startDate: '2024-02-01', billingCycle: 'anual', billingDay: 29 };
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(anu, '2024-02').dueDate, '2024-02-29');
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(anu, '2025-02').dueDate, '2025-02-28');
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(anu, '2025-05').eligible, false);

      const cust5 = {
        startDate: '2026-01-01',
        endDate: '2026-10-31',
        billingCycle: 'personalizado',
        customCycleMonths: 5,
        billingDay: 15
      };
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(cust5, '2026-01').eligible, true);
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(cust5, '2026-06').eligible, true);
      assert.strictEqual(h.resolveAnchoredContractOccurrenceForMonth(cust5, '2026-07').eligible, false);
      // Novembro ultrapassa endDate (2026-10-31)
      const nov = h.resolveAnchoredContractOccurrenceForMonth(cust5, '2026-11');
      assert.strictEqual(nov.eligible, false);
      assert.strictEqual(nov.reasonCode, 'AFTER_END_DATE');
    }
  } finally {
    await viteServer.close();
  }
}

async function runIsolatedWorker() {
  await testPureHelpersBothCjsAndTs();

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

  // Garantir inicializacao de receivables em memoria mesmo quando nao estava no JSON seedado
  assert.ok(Array.isArray(dbModule.getDatabase().receivables));

  const server = await new Promise((resolve, reject) => {
    const srv = http.createServer(app);
    srv.listen(0, '127.0.0.1', () => resolve(srv));
    srv.on('error', reject);
  });

  try {
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Login dos perfis
    const adminLogin = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: ADMIN_USER,
      password: ADMIN_PASS
    });
    assert.strictEqual(adminLogin.status, 200);
    const adminHeaders = { Authorization: `Bearer ${adminLogin.body.token}` };

    const commLogin = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: COMMERCIAL_ONLY_USER,
      password: COMMERCIAL_ONLY_PASS
    });
    const commHeaders = { Authorization: `Bearer ${commLogin.body.token}` };

    const finLogin = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: FINANCIAL_ONLY_USER,
      password: FINANCIAL_ONLY_PASS
    });
    const finHeaders = { Authorization: `Bearer ${finLogin.body.token}` };

    const legacyLogin = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: LEGACY_OP_USER,
      password: LEGACY_OP_PASS
    });
    const legacyHeaders = { Authorization: `Bearer ${legacyLogin.body.token}` };

    // 1. Matriz de permissoes (sem auth -> 401; companies vs expenses; legado permitido)
    assert.strictEqual((await httpRequest(baseUrl, 'GET', '/api/receivables')).status, 401);
    assert.strictEqual(
      (await httpRequest(baseUrl, 'POST', '/api/receivables/preview', { targetMonth: '2026-02' })).status,
      401
    );

    // Financeiro sem companies NAO pre-visualiza nem gera cobranca (403)
    const finPreview = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/preview',
      { targetMonth: '2026-02' },
      finHeaders
    );
    assert.strictEqual(finPreview.status, 403);
    assert.strictEqual(finPreview.body.code, 'FORBIDDEN_COMPANIES_PERMISSION');

    const finGen = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/generate',
      { targetMonth: '2026-02', contractId: 'ctr-mensal-d31' },
      finHeaders
    );
    assert.strictEqual(finGen.status, 403);

    // Comercial sem expenses NAO consulta Contas a Receber (403)
    const commList = await httpRequest(baseUrl, 'GET', '/api/receivables', null, commHeaders);
    assert.strictEqual(commList.status, 403);
    assert.strictEqual(commList.body.code, 'FORBIDDEN_EXPENSES_PERMISSION');

    // Comercial COM companies=true PODE pre-visualizar contratos (fevereiro 2026 -> dias 31/30 viram 28/02!)
    const commPreviewFeb = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/preview',
      { targetMonth: '2026-02' },
      commHeaders
    );
    assert.strictEqual(commPreviewFeb.status, 200);
    // Elegiveis em fev/2026: ctr-mensal-d31 (due 2026-02-28) e ctr-mensal-500 (due 2026-02-28)
    assert.strictEqual(commPreviewFeb.body.summary.eligibleCount, 2);
    assert.strictEqual(commPreviewFeb.body.summary.skippedCount, 6);
    assert.strictEqual(commPreviewFeb.body.summary.totalAmount, 1500);
    assert.ok(
      commPreviewFeb.body.eligibleItems.every((it) => it.dueDate === '2026-02-28')
    );

    // Verificar skipped reasons: trimestral/personalizado fora do mes + 4 status nao-ativos
    const skippedMap = Object.fromEntries(
      commPreviewFeb.body.skippedItems.map((s) => [s.contractId, s.reasonCode])
    );
    assert.strictEqual(skippedMap['ctr-trimestral'], 'OUT_OF_CYCLE_MONTH');
    assert.strictEqual(skippedMap['ctr-custom-5m'], 'OUT_OF_CYCLE_MONTH');
    assert.strictEqual(skippedMap['ctr-negociacao'], 'CONTRACT_NOT_ACTIVE');
    assert.strictEqual(skippedMap['ctr-suspenso'], 'CONTRACT_NOT_ACTIVE');
    assert.strictEqual(skippedMap['ctr-cancelado'], 'CONTRACT_NOT_ACTIVE');
    assert.strictEqual(skippedMap['ctr-encerrado'], 'CONTRACT_NOT_ACTIVE');

    // 2. Geracao em lote por usuario comercial + idempotencia + bloqueio de duplicidade
    const batchReqId = 'batch-feb-2026';
    const batchGenRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/generate',
      {
        targetMonth: '2026-02',
        issueDate: '2026-02-01',
        items: [
          { contractId: 'ctr-mensal-d31', billingPeriodKey: '2026-02' },
          { contractId: 'ctr-mensal-500', billingPeriodKey: '2026-02' }
        ],
        clientRequestId: batchReqId
      },
      commHeaders
    );
    assert.strictEqual(batchGenRes.status, 201, JSON.stringify(batchGenRes.body));
    assert.strictEqual(batchGenRes.body.createdCount, 2);
    const cob1 = batchGenRes.body.receivables.find((r) => r.contractId === 'ctr-mensal-d31');
    const cob2 = batchGenRes.body.receivables.find((r) => r.contractId === 'ctr-mensal-500');
    assert.ok(cob1 && cob2);
    assert.strictEqual(cob1.code, 'COB-00001');
    assert.strictEqual(cob2.code, 'COB-00002');
    assert.strictEqual(cob1.dueDate, '2026-02-28');
    assert.strictEqual(cob1.originalAmount, 1000);
    assert.strictEqual(cob1.paidAmount, 0);
    assert.strictEqual(cob1.remainingBalance, 1000);
    assert.strictEqual(cob1.status, 'em_aberto');

    // Replay idempotente retorna mesmas cobrancas sem duplicar
    const batchReplay = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/generate',
      {
        targetMonth: '2026-02',
        items: [
          { contractId: 'ctr-mensal-d31' },
          { contractId: 'ctr-mensal-500' }
        ],
        clientRequestId: batchReqId
      },
      commHeaders
    );
    assert.strictEqual(batchReplay.status, 200);
    assert.strictEqual(batchReplay.body.deduplicated, true);
    assert.strictEqual(batchReplay.body.createdCount, 2);

    // Novo generate sem o mesmo clientRequestId deve bloquear duplicidade (409 ALREADY_BILLED)
    const dupRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/generate',
      {
        targetMonth: '2026-02',
        contractId: 'ctr-mensal-d31'
      },
      commHeaders
    );
    assert.strictEqual(dupRes.status, 409);
    assert.strictEqual(dupRes.body.code, 'ALREADY_BILLED');

    // Tentativa individual em contratos em negociacao/suspenso/cancelado/encerrado -> 409 CONTRACT_NOT_ACTIVE
    for (const blockedCtrId of ['ctr-negociacao', 'ctr-suspenso', 'ctr-cancelado', 'ctr-encerrado']) {
      const blockedRes = await httpRequest(
        baseUrl,
        'POST',
        '/api/receivables/generate',
        { targetMonth: '2026-02', contractId: blockedCtrId },
        adminHeaders
      );
      assert.strictEqual(blockedRes.status, 409);
      assert.strictEqual(blockedRes.body.code, 'CONTRACT_NOT_ACTIVE');
    }

    // Reajuste posterior no contrato ctr-mensal-d31 NAO altera cob1.originalAmount (1000.00)!
    const adjustRes = await httpRequest(
      baseUrl,
      'POST',
      '/api/company-contracts/ctr-mensal-d31/adjust',
      {
        billingAmount: 1350,
        effectiveDate: '2026-02-15',
        reason: 'Reajuste apos emissao da cobranca'
      },
      adminHeaders
    );
    assert.strictEqual(adjustRes.status, 200);

    // Financeiro consulta Contas a Receber e confirma que cob1 permanece R$ 1.000,00
    const cob1Check = await httpRequest(baseUrl, 'GET', `/api/receivables/${cob1.id}`, null, finHeaders);
    assert.strictEqual(cob1Check.status, 200);
    assert.strictEqual(cob1Check.body.originalAmount, 1000);

    // Comercial nao pode registrar pagamento (403)
    const commPay = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob1.id}/payments`,
      { amount: 100, paymentMethod: 'pix' },
      commHeaders
    );
    assert.strictEqual(commPay.status, 403);
    assert.strictEqual(commPay.body.code, 'FORBIDDEN_EXPENSES_PERMISSION');

    // 3. Pagamentos parciais e precisao em centavos em cob1 (333.33 + 333.33 + 333.34 = 1000.00)
    const pay1 = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob1.id}/payments`,
      {
        amount: 333.33,
        paymentDate: '2026-02-10',
        paymentMethod: 'pix',
        referenceCode: 'PIX-1',
        clientRequestId: 'pay-req-1'
      },
      finHeaders
    );
    assert.strictEqual(pay1.status, 200);
    assert.strictEqual(pay1.body.status, 'pago_parcial');
    assert.strictEqual(pay1.body.paidAmount, 333.33);
    assert.strictEqual(pay1.body.remainingBalance, 666.67);

    // Replay idempotente do pagamento
    const pay1Replay = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob1.id}/payments`,
      {
        amount: 333.33,
        paymentDate: '2026-02-10',
        paymentMethod: 'pix',
        clientRequestId: 'pay-req-1'
      },
      finHeaders
    );
    assert.strictEqual(pay1Replay.status, 200);
    assert.strictEqual(pay1Replay.body.payments.length, 1);

    // Bloqueio de pagamento maior que o saldo pendente (666.68 > 666.67)
    const overPay = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob1.id}/payments`,
      { amount: 666.68, paymentDate: '2026-02-11', paymentMethod: 'pix' },
      finHeaders
    );
    assert.strictEqual(overPay.status, 400);
    assert.strictEqual(overPay.body.code, 'AMOUNT_EXCEEDS_BALANCE');

    // Segundo pagamento parcial pelo operador legado (compatibilidade)
    const pay2 = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob1.id}/payments`,
      { amount: 333.33, paymentDate: '2026-02-15', paymentMethod: 'boleto' },
      legacyHeaders
    );
    assert.strictEqual(pay2.status, 200);
    assert.strictEqual(pay2.body.status, 'pago_parcial');
    assert.strictEqual(pay2.body.paidAmount, 666.66);
    assert.strictEqual(pay2.body.remainingBalance, 333.34);

    // Quitacao final
    const pay3 = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob1.id}/payments`,
      { amount: 333.34, paymentDate: '2026-02-20', paymentMethod: 'transferencia' },
      finHeaders
    );
    assert.strictEqual(pay3.status, 200);
    assert.strictEqual(pay3.body.status, 'pago');
    assert.strictEqual(pay3.body.paidAmount, 1000);
    assert.strictEqual(pay3.body.remainingBalance, 0);
    assert.ok(pay3.body.paidAt);

    // 4. Regra de estorno e eventos financeiros imutaveis (Exemplo exato 05/12 +500 e 10/12 -500!)
    const payCob2 = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob2.id}/payments`,
      {
        amount: 500,
        paymentDate: '2026-12-05',
        paymentMethod: 'pix',
        clientRequestId: 'pay-cob2-dec05'
      },
      finHeaders
    );
    assert.strictEqual(payCob2.status, 200);
    assert.strictEqual(payCob2.body.status, 'pago');
    const cob2PaymentId = payCob2.body.payments[0].id;

    // Bloqueia cancelamento direto quando ha pagamento liquido confirmado (409)
    const cancelPaid = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob2.id}/cancel`,
      { reason: 'Tentativa com pagamento ativo' },
      { ...adminHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(cancelPaid.status, 409);
    assert.strictEqual(cancelPaid.body.code, 'RECEIVABLE_HAS_PAYMENTS');

    // Estorno exige expenses + adminPassword (operador financeiro sem senha -> 403; comercial com senha -> 403)
    const revNoAdminPass = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob2.id}/payments/${cob2PaymentId}/reverse`,
      { reason: 'Sem senha', reversalDate: '2026-12-10' },
      finHeaders
    );
    assert.strictEqual(revNoAdminPass.status, 403);

    const revCommDenied = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob2.id}/payments/${cob2PaymentId}/reverse`,
      { reason: 'Sem expenses', reversalDate: '2026-12-10' },
      { ...commHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(revCommDenied.status, 403);
    assert.strictEqual(revCommDenied.body.code, 'FORBIDDEN_EXPENSES_PERMISSION');

    // Estorno valido em 10/12
    const revOk = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob2.id}/payments/${cob2PaymentId}/reverse`,
      {
        reason: 'Estorno bancario devolvido em 10/12',
        reversalDate: '2026-12-10',
        clientRequestId: 'rev-cob2-dec10'
      },
      { ...finHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(revOk.status, 200, JSON.stringify(revOk.body));
    assert.strictEqual(revOk.body.status, 'em_aberto');
    assert.strictEqual(revOk.body.paidAmount, 0);
    assert.strictEqual(revOk.body.remainingBalance, 500);
    // Pagamento original preservado com status estornado!
    assert.strictEqual(revOk.body.payments.length, 1);
    assert.strictEqual(revOk.body.payments[0].status, 'estornado');
    assert.strictEqual(revOk.body.payments[0].paymentDate, '2026-12-05');
    assert.strictEqual(revOk.body.payments[0].reversalDate, '2026-12-10');
    // Eventos financeiros preservam +500 em 05/12 e -500 em 10/12
    assert.strictEqual(revOk.body.financialEvents.length, 2);
    assert.strictEqual(revOk.body.financialEvents[0].type, 'recebimento');
    assert.strictEqual(revOk.body.financialEvents[0].effectiveDate, '2026-12-05');
    assert.strictEqual(revOk.body.financialEvents[0].amount, 500);
    assert.strictEqual(revOk.body.financialEvents[1].type, 'estorno');
    assert.strictEqual(revOk.body.financialEvents[1].effectiveDate, '2026-12-10');
    assert.strictEqual(revOk.body.financialEvents[1].amount, -500);

    // Conferir contabilizacao temporal no helper de DRE sem dupla contagem nem reescrita
    const rcvHelpers = require('../server/receivableHelpers');
    const summaryDec05 = rcvHelpers.calculateRealizedReceivablesSummary([revOk.body], {
      startDate: '2026-12-01',
      endDate: '2026-12-09'
    });
    assert.strictEqual(summaryDec05.receiptsTotal, 500);
    assert.strictEqual(summaryDec05.reversalsTotal, 0);
    assert.strictEqual(summaryDec05.netRealizedTotal, 500);

    const summaryDec10Only = rcvHelpers.calculateRealizedReceivablesSummary([revOk.body], {
      startDate: '2026-12-10',
      endDate: '2026-12-10'
    });
    assert.strictEqual(summaryDec10Only.receiptsTotal, 0);
    assert.strictEqual(summaryDec10Only.reversalsTotal, 500);
    assert.strictEqual(summaryDec10Only.netRealizedTotal, -500);

    const summaryFullDec = rcvHelpers.calculateRealizedReceivablesSummary([revOk.body], {
      startDate: '2026-12-01',
      endDate: '2026-12-31'
    });
    assert.strictEqual(summaryFullDec.receiptsTotal, 500);
    assert.strictEqual(summaryFullDec.reversalsTotal, 500);
    assert.strictEqual(summaryFullDec.netRealizedTotal, 0);

    // 5. Cancelamento de cobranca estornada + bloqueio DELETE fisico + reemissao permitida
    const delForbidden = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/receivables/${cob2.id}`,
      null,
      { ...adminHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(delForbidden.status, 409);
    assert.strictEqual(delForbidden.body.code, 'RECEIVABLE_DELETE_FORBIDDEN');

    const cancelOk = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cob2.id}/cancel`,
      { reason: 'Cancelamento apos estorno integral' },
      { ...finHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(cancelOk.status, 200);
    assert.strictEqual(cancelOk.body.status, 'cancelado');

    // Reemissao para 2026-02 em ctr-mensal-500 apos cancelamento deve ser permitida e preservar cob2!
    const reissuePreview = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/preview',
      { targetMonth: '2026-02', contractIds: ['ctr-mensal-500'] },
      commHeaders
    );
    assert.strictEqual(reissuePreview.status, 200);
    assert.strictEqual(reissuePreview.body.eligibleItems.length, 1);
    assert.strictEqual(reissuePreview.body.eligibleItems[0].isReissueAfterCancel, true);
    assert.strictEqual(reissuePreview.body.eligibleItems[0].previousCanceledReceivableId, cob2.id);

    const reissueGen = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/generate',
      { targetMonth: '2026-02', contractId: 'ctr-mensal-500', issueDate: '2026-02-22' },
      commHeaders
    );
    assert.strictEqual(reissueGen.status, 201);
    const cobReissued = reissueGen.body.receivables[0];
    assert.strictEqual(cobReissued.code, 'COB-00003');
    assert.strictEqual(cobReissued.reissuedFromReceivableId, cob2.id);

    // Bloqueio de exclusao fisica do contrato pai que possui cobrancas (409 CONTRACT_HAS_HISTORY)
    const delContractWithRcv = await httpRequest(
      baseUrl,
      'DELETE',
      '/api/company-contracts/ctr-mensal-500',
      null,
      { ...adminHeaders, 'x-admin-password': ADMIN_PASS }
    );
    assert.strictEqual(delContractWithRcv.status, 409);

    // 6. Geracao em Junho/2026 para contrato personalizado de 5 meses (start 2026-01 -> Jan, Jun, Nov)
    const previewJun = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/preview',
      { targetMonth: '2026-06', companyId: 'comp-rcv-beta' },
      commHeaders
    );
    assert.strictEqual(previewJun.status, 200);
    assert.strictEqual(previewJun.body.eligibleItems.length, 1);
    assert.strictEqual(previewJun.body.eligibleItems[0].contractId, 'ctr-custom-5m');

    const genJun = await httpRequest(
      baseUrl,
      'POST',
      '/api/receivables/generate',
      { targetMonth: '2026-06', contractId: 'ctr-custom-5m', issueDate: '2026-06-01' },
      commHeaders
    );
    assert.strictEqual(genJun.status, 201);
    const cobCustom = genJun.body.receivables[0];
    assert.strictEqual(cobCustom.dueDate, '2026-06-15');
    assert.strictEqual(cobCustom.billingPeriodKey, '2026-06-C5M');

    // Filtro ?status=vencido usando asOfDate='2026-06-20'
    const overdueList = await httpRequest(
      baseUrl,
      'GET',
      '/api/receivables?status=vencido&asOfDate=2026-06-20',
      null,
      finHeaders
    );
    assert.strictEqual(overdueList.status, 200);
    assert.ok(overdueList.body.some((r) => r.id === cobCustom.id && r.isOverdue === true));

    // 7. Isolamento de OCC_CONFLICT sem contaminar memoria
    const dbFile = path.join(tempDir, 'database.json');
    const diskBeforeOcc = fs.readFileSync(dbFile, 'utf8');
    simulateOccNextSave = true;
    const occPayRes = await httpRequest(
      baseUrl,
      'POST',
      `/api/receivables/${cobCustom.id}/payments`,
      { amount: 1000, paymentDate: '2026-06-16', paymentMethod: 'pix' },
      finHeaders
    );
    assert.strictEqual(occPayRes.status, 409);
    assert.strictEqual(occPayRes.body.code, 'OCC_CONFLICT');
    assert.strictEqual(fs.readFileSync(dbFile, 'utf8'), diskBeforeOcc);

    await dbModule.ensureDatabaseLoaded();
    const afterOccGet = await httpRequest(
      baseUrl,
      'GET',
      `/api/receivables/${cobCustom.id}`,
      null,
      finHeaders
    );
    assert.strictEqual(afterOccGet.status, 200);
    assert.strictEqual(afterOccGet.body.paidAmount, 0);
    assert.strictEqual(afterOccGet.body.status, 'em_aberto');

    fs.writeFileSync(
      path.join(tempDir, 'verify-b34-ids.json'),
      JSON.stringify({
        cob1Id: cob1.id,
        cob2Id: cob2.id,
        cobReissuedId: cobReissued.id,
        cobCustomId: cobCustom.id
      }),
      'utf8'
    );

    console.log('WORKER_RECEIVABLES_BLOCK34_OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runReloadWorker() {
  const tempDir = process.env.TEST_TEMP_DIR;
  assert.ok(tempDir);
  const { cob1Id, cob2Id, cobReissuedId, cobCustomId } = JSON.parse(
    fs.readFileSync(path.join(tempDir, 'verify-b34-ids.json'), 'utf8')
  );

  const dbModule = require('../server/db');
  await dbModule.ensureDatabaseLoaded();
  const db = dbModule.getDatabase();

  assert.ok(Array.isArray(db.receivables));
  assert.strictEqual(db.receivables.length, 4);

  const r1 = db.receivables.find((r) => r.id === cob1Id);
  const r2 = db.receivables.find((r) => r.id === cob2Id);
  const r3 = db.receivables.find((r) => r.id === cobReissuedId);
  const r4 = db.receivables.find((r) => r.id === cobCustomId);

  assert.ok(r1 && r2 && r3 && r4);
  assert.strictEqual(r1.originalAmount, 1000);
  assert.strictEqual(r1.paidAmount, 1000);
  assert.strictEqual(r1.status, 'pago');
  assert.strictEqual(r1.payments.length, 3);

  assert.strictEqual(r2.status, 'cancelado');
  assert.strictEqual(r2.payments[0].status, 'estornado');
  assert.strictEqual(r2.financialEvents.length, 2);

  assert.strictEqual(r3.reissuedFromReceivableId, cob2Id);
  assert.strictEqual(r3.status, 'em_aberto');

  assert.strictEqual(r4.paidAmount, 0);
  assert.strictEqual(r4.status, 'em_aberto');

  console.log('RELOAD_RECEIVABLES_BLOCK34_OK');
}

async function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-receivables-34-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);

  try {
    seedIsolatedDatabase(tempDir);

    const stage1 = await runWorkerSubprocess('--isolated-worker', tempDir);
    if (stage1.code !== 0 || !stage1.stdout.includes('WORKER_RECEIVABLES_BLOCK34_OK')) {
      throw new Error(
        `Worker Recebiveis 3.4 falhou (code=${stage1.code}):\nSTDOUT:\n${stage1.stdout}\nSTDERR:\n${stage1.stderr}`
      );
    }
    console.log('Stage 1 (Helpers, Permissoes, Preview, Batch, Parcial/Total, Estorno, Reemissao, OCC): OK');

    const reload = await runWorkerSubprocess('--reload-worker', tempDir);
    if (reload.code !== 0 || !reload.stdout.includes('RELOAD_RECEIVABLES_BLOCK34_OK')) {
      throw new Error(
        `Reload Recebiveis 3.4 falhou (code=${reload.code}):\nSTDOUT:\n${reload.stdout}\nSTDERR:\n${reload.stderr}`
      );
    }
    console.log('Stage 2 (Persistencia completa apos recarga): OK');
    console.log('ALL_RECEIVABLES_BLOCK34_TESTS_PASSED');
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
