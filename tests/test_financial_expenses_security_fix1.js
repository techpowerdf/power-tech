const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE_DIR = path.resolve(__dirname, '..');

function hashPass(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function httpRequest(baseUrl, method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(reqPath, baseUrl);
    const payload = body !== null && body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      urlObj,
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
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            parsed = raw;
          }
          resolve({ status: res.statusCode, body: parsed });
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
        id: 'u-fin-admin',
        username: 'fin_admin',
        name: 'Admin Financeiro',
        role: 'admin',
        active: true,
        passwordHash: hashPass('Admin#2026'),
        permissions: {
          dashboard: true,
          expenses: true,
          reports: true,
          companies: true
        }
      },
      {
        id: 'u-fin-allowed',
        username: 'fin_allowed',
        name: 'Operador Com Financeiro',
        role: 'operador',
        active: true,
        passwordHash: hashPass('Allow#2026'),
        permissions: {
          dashboard: true,
          expenses: true,
          companies: false
        }
      },
      {
        id: 'u-fin-denied',
        username: 'fin_denied',
        name: 'Operador Sem Financeiro',
        role: 'operador',
        active: true,
        passwordHash: hashPass('Deny#2026'),
        permissions: {
          dashboard: true,
          expenses: false,
          companies: true,
          reports: true
        }
      },
      {
        id: 'u-fin-legacy',
        username: 'fin_legacy',
        name: 'Operador Legado Sem Permissions',
        role: 'operador',
        active: true,
        passwordHash: hashPass('Legacy#2026')
      }
    ],
    expenses: [
      {
        id: 'exp-seed-1',
        description: 'DESPESA SEED 1',
        amount: 120.5,
        category: 'energia',
        date: '2026-12-01',
        dueDate: '2026-12-10',
        status: 'pendente',
        createdAt: '2026-12-01T10:00:00.000Z'
      }
    ],
    storeSettings: {
      storeName: 'Power Tech Security Test',
      recurringExpenses: [
        {
          id: 'rec-rule-1',
          description: 'INTERNET FIBRA',
          amount: 199.9,
          category: 'internet',
          dueDay: 15,
          active: true
        }
      ]
    },
    customers: [],
    products: [],
    services: [],
    workOrders: [],
    sales: [],
    quotes: [],
    sellers: [],
    companies: [],
    companyPlans: [],
    companyContracts: [],
    receivables: [],
    companyEquipments: [],
    companyMaintenances: [],
    crmOpportunities: []
  };

  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(seeded, null, 2), 'utf8');
}

async function runIsolatedTests(tempDir) {
  seedIsolatedDatabase(tempDir);
  process.env.DATA_DIR = tempDir;
  process.env.DISABLE_AUTO_LISTEN = 'true';
  process.env.DISABLE_BACKGROUND_JOBS = 'true';

  const app = require(path.join(WORKSPACE_DIR, 'server', 'index.js'));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const login = async (username, password) => {
      const r = await httpRequest(baseUrl, 'POST', '/api/auth/login', { username, password });
      assert.strictEqual(r.status, 200, `Login falhou para ${username}`);
      return { Authorization: `Bearer ${r.body.token}` };
    };

    const adminHeaders = await login('fin_admin', 'Admin#2026');
    const allowedHeaders = await login('fin_allowed', 'Allow#2026');
    const deniedHeaders = await login('fin_denied', 'Deny#2026');
    const legacyHeaders = await login('fin_legacy', 'Legacy#2026');
    const adminPassHeader = { 'x-admin-password': encodeURIComponent('Admin#2026') };

    // 1. Não autenticado -> HTTP 401 em TODAS as rotas /api/expenses*
    const unauthChecks = [
      ['GET', '/api/expenses', null],
      ['POST', '/api/expenses', { description: 'X', amount: 10 }],
      ['PUT', '/api/expenses/exp-seed-1', { description: 'Y', amount: 10 }],
      ['PUT', '/api/expenses/exp-seed-1/pay', { paidAmount: 10 }],
      ['POST', '/api/expenses/installments', { description: 'Z', totalAmount: 100, installmentsCount: 2, firstDueDate: '2026-12-10' }],
      ['POST', '/api/expenses/recurring/generate', { targetMonth: '2026-12' }],
      ['POST', '/api/expenses/upload-receipt', { filename: 'a.jpg', base64: 'QQ==' }],
      ['GET', '/api/expenses/receipts/inexistente.jpg', null],
      ['DELETE', '/api/expenses/exp-seed-1', null],
      ['DELETE', '/api/expenses/installments-group/grp-1', null]
    ];
    for (const [m, p, b] of unauthChecks) {
      const res = await httpRequest(baseUrl, m, p, b);
      assert.strictEqual(res.status, 401, `Esperado 401 sem token em ${m} ${p}, obtido ${res.status}`);
    }
    console.log('[PASS] 1. Usuário não autenticado bloqueado com HTTP 401 em todas as 10 rotas /api/expenses*');

    // 2. Usuário com permissions.expenses === false -> HTTP 403 em TODAS as rotas (mesmo enviando senha admin no DELETE)
    for (const [m, p, b] of unauthChecks) {
      const hdrs = m === 'DELETE' ? { ...deniedHeaders, ...adminPassHeader } : deniedHeaders;
      const res = await httpRequest(baseUrl, m, p, b, hdrs);
      assert.strictEqual(
        res.status,
        403,
        `Esperado 403 para expenses:false em ${m} ${p}, obtido ${res.status}`
      );
      assert.strictEqual(
        res.body && res.body.code,
        'FORBIDDEN_EXPENSES_PERMISSION',
        `Esperado code FORBIDDEN_EXPENSES_PERMISSION em ${m} ${p}`
      );
    }
    // Confirma que a despesa seed não foi modificada nem excluída pelas tentativas bloqueadas
    const verifySeedIntact = await httpRequest(baseUrl, 'GET', '/api/expenses', null, adminHeaders);
    assert.strictEqual(verifySeedIntact.status, 200);
    assert.strictEqual(verifySeedIntact.body.length, 1);
    assert.strictEqual(verifySeedIntact.body[0].id, 'exp-seed-1');
    console.log('[PASS] 2. Usuário com expenses:false bloqueado com HTTP 403 em leitura, cadastro, edição, pagamento, parcelamento, recorrência, comprovantes e exclusões');

    // 3. Usuário com permissions.expenses === true -> acesso completo e requireAdminPassword preservado nas exclusões
    const listAllowed = await httpRequest(baseUrl, 'GET', '/api/expenses', null, allowedHeaders);
    assert.strictEqual(listAllowed.status, 200);
    assert.strictEqual(listAllowed.body.length, 1);

    const createAllowed = await httpRequest(
      baseUrl,
      'POST',
      '/api/expenses',
      { description: 'COMPRA CABO DE REDE', amount: 85.0, category: 'compra_mercadoria' },
      allowedHeaders
    );
    assert.strictEqual(createAllowed.status, 201);
    const createdId = createAllowed.body.id;

    const editAllowed = await httpRequest(
      baseUrl,
      'PUT',
      `/api/expenses/${createdId}`,
      { description: 'COMPRA CABO CAT6', amount: 90.0 },
      allowedHeaders
    );
    assert.strictEqual(editAllowed.status, 200);
    assert.strictEqual(editAllowed.body.description, 'COMPRA CABO CAT6');

    const payAllowed = await httpRequest(
      baseUrl,
      'PUT',
      `/api/expenses/${createdId}/pay`,
      { paidAmount: 90.0, paidDate: '2026-12-03', paymentMethod: 'PIX' },
      allowedHeaders
    );
    assert.strictEqual(payAllowed.status, 200);
    assert.strictEqual(payAllowed.body.status, 'pago');

    const instAllowed = await httpRequest(
      baseUrl,
      'POST',
      '/api/expenses/installments',
      {
        description: 'NOTEBOOK PARCELADO',
        totalAmount: 300.0,
        installmentsCount: 3,
        firstDueDate: '2026-12-15'
      },
      allowedHeaders
    );
    assert.strictEqual(instAllowed.status, 201);
    const instGroupId = instAllowed.body.installmentGroupId;
    assert.ok(instGroupId);

    const recAllowed = await httpRequest(
      baseUrl,
      'POST',
      '/api/expenses/recurring/generate',
      { targetMonth: '2026-12' },
      allowedHeaders
    );
    assert.strictEqual(recAllowed.status, 200);
    assert.strictEqual(recAllowed.body.generatedCount, 1);

    // Tentativa de exclusão sem senha administrativa continua bloqueada (403 ADMIN_PASSWORD_REQUIRED)
    const delNoPass = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/expenses/${createdId}`,
      null,
      allowedHeaders
    );
    assert.strictEqual(delNoPass.status, 403);
    assert.strictEqual(delNoPass.body.code, 'ADMIN_PASSWORD_REQUIRED');

    const delGroupNoPass = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/expenses/installments-group/${instGroupId}`,
      null,
      allowedHeaders
    );
    assert.strictEqual(delGroupNoPass.status, 403);
    assert.strictEqual(delGroupNoPass.body.code, 'ADMIN_PASSWORD_REQUIRED');

    // Com senha administrativa válida -> permitido
    const delWithPass = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/expenses/${createdId}`,
      null,
      { ...allowedHeaders, ...adminPassHeader }
    );
    assert.strictEqual(delWithPass.status, 200);

    const delGroupWithPass = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/expenses/installments-group/${instGroupId}`,
      null,
      { ...allowedHeaders, ...adminPassHeader }
    );
    assert.strictEqual(delGroupWithPass.status, 200);
    assert.strictEqual(delGroupWithPass.body.deletedCount, 3);
    console.log('[PASS] 3. Usuário com expenses:true possui acesso ao Financeiro e exclusões mantêm requireAdminPassword');

    // 4. Usuário Administrador -> acesso completo em leitura, escrita e exclusão
    const adminCreate = await httpRequest(
      baseUrl,
      'POST',
      '/api/expenses',
      { description: 'DESPESA ADMIN', amount: 50.0 },
      adminHeaders
    );
    assert.strictEqual(adminCreate.status, 201);
    const adminDel = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/expenses/${adminCreate.body.id}`,
      null,
      { ...adminHeaders, ...adminPassHeader }
    );
    assert.strictEqual(adminDel.status, 200);
    console.log('[PASS] 4. Administrador mantém acesso total');

    // 5. Usuário legado sem propriedade `permissions` -> compatibilidade preservada
    const legList = await httpRequest(baseUrl, 'GET', '/api/expenses', null, legacyHeaders);
    assert.strictEqual(legList.status, 200);
    const legCreate = await httpRequest(
      baseUrl,
      'POST',
      '/api/expenses',
      { description: 'DESPESA LEGADO', amount: 75.0 },
      legacyHeaders
    );
    assert.strictEqual(legCreate.status, 201);
    const legPay = await httpRequest(
      baseUrl,
      'PUT',
      `/api/expenses/${legCreate.body.id}/pay`,
      { paidAmount: 75.0 },
      legacyHeaders
    );
    assert.strictEqual(legPay.status, 200);
    const legRec = await httpRequest(
      baseUrl,
      'POST',
      '/api/expenses/recurring/generate',
      { targetMonth: '2027-01' },
      legacyHeaders
    );
    assert.strictEqual(legRec.status, 200);
    const legDel = await httpRequest(
      baseUrl,
      'DELETE',
      `/api/expenses/${legCreate.body.id}`,
      null,
      { ...legacyHeaders, ...adminPassHeader }
    );
    assert.strictEqual(legDel.status, 200);
    console.log('[PASS] 5. Usuário legado sem objeto permissions mantém compatibilidade integral');

    console.log('ALL_FINANCIAL_EXPENSES_SECURITY_FIX1_TESTS_PASSED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function main() {
  if (process.argv[2] === '--worker') {
    await runIsolatedTests(process.env.TEST_TEMP_DIR);
    return;
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-fin-sec1-'));
  console.log(`Diretorio isolado de teste: ${tempDir}`);
  try {
    const child = spawn(process.execPath, [__filename, '--worker'], {
      cwd: WORKSPACE_DIR,
      env: { ...createIsolatedEnv(tempDir), TEST_TEMP_DIR: tempDir }
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    const code = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    });
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
    assert.strictEqual(code, 0, `Worker saiu com codigo ${code}`);
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error('FALHA EM test_financial_expenses_security_fix1:', err);
  process.exit(1);
});
