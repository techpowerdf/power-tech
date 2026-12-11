const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

// ISOLAMENTO OBRIGATÓRIO ANTES DE QUALQUER require('../server/...')
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-cust-test-'));
for (const key of [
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
]) {
  delete process.env[key];
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_customers_test_secret_12345';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const ADMIN_USER = 'cust_audit_admin';
const ADMIN_PASS = 'CustAuditAdmin#2026';

function createFictionalPasswordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function makeValidCpf(base9) {
  const digits = String(base9).replace(/\D/g, '').slice(0, 9);
  assert.strictEqual(digits.length, 9);
  let sum = 0;
  for (let i = 0; i < 9; i += 1) sum += Number(digits[i]) * (10 - i);
  let d1 = (sum * 10) % 11;
  if (d1 >= 10) d1 = 0;

  sum = 0;
  for (let i = 0; i < 9; i += 1) sum += Number(digits[i]) * (11 - i);
  sum += d1 * 2;
  let d2 = (sum * 10) % 11;
  if (d2 >= 10) d2 = 0;

  return `${digits}${d1}${d2}`;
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
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload)
              }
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

function seedIsolatedDatabase(targetDir, cnpjAlnum) {
  const seeded = {
    users: [
      {
        id: 'usr-cust-admin',
        username: ADMIN_USER,
        name: 'Admin Clientes Teste',
        role: 'admin',
        active: true,
        passwordHash: createFictionalPasswordHash(ADMIN_PASS),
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
          settings: true,
          reports: true,
          expenses: true
        },
        createdAt: '2026-01-01T10:00:00.000Z'
      }
    ],
    customers: [
      {
        id: 'cust-legacy-nodoc',
        name: 'JOSE LEGADO SEM DOCUMENTO',
        document: '',
        phone: '61988881111',
        whatsapp: '61988881111',
        email: '',
        city: 'BRASILIA',
        state: 'DF',
        notes: 'CLIENTE ANTIGO PRESERVADO',
        createdAt: '2025-05-10T10:00:00.000Z'
      },
      {
        id: 'cust-pj-alnum',
        personType: 'pj',
        name: 'ALPHA TECH ALFANUMERICA LTDA',
        tradeName: 'ALPHA TECH',
        document: cnpjAlnum,
        phone: '6133334444',
        whatsapp: '61999990000',
        email: 'contato@alphatech.com.br',
        city: 'BRASILIA',
        state: 'DF',
        createdAt: '2026-01-05T10:00:00.000Z'
      }
    ],
    workOrders: [
      {
        id: 'os-cust-1',
        number: 2001,
        customerId: 'cust-legacy-nodoc',
        customerName: 'JOSE LEGADO SEM DOCUMENTO',
        customerPhone: '61988881111',
        equipmentType: 'notebook',
        brand: 'DELL',
        model: 'LATITUDE 5420',
        reportedIssue: 'NAO LIGA',
        status: 'entregue',
        items: [],
        partsTotal: 0,
        servicesTotal: 250,
        discount: 0,
        total: 250,
        warrantyDays: 90,
        entryDate: '2026-02-01T10:00:00.000Z',
        deliveredDate: '2026-02-02T16:00:00.000Z',
        technicianName: 'TECNICO'
      }
    ],
    sales: [
      {
        id: 'sale-cust-1',
        number: 5001,
        customerId: 'cust-pj-alnum',
        customerName: 'ALPHA TECH ALFANUMERICA LTDA',
        customerCpf: cnpjAlnum,
        items: [{ productId: 'p1', productName: 'SSD 480GB', code: 'SSD1', quantity: 1, unitPrice: 300, total: 300 }],
        subtotal: 300,
        discount: 0,
        total: 300,
        paymentMethod: 'pix',
        createdAt: '2026-02-10T14:00:00.000Z',
        status: 'concluida'
      }
    ],
    quotes: [
      {
        id: 'quote-cust-1',
        number: 3001,
        customerId: 'cust-pj-alnum',
        customerName: 'ALPHA TECH ALFANUMERICA LTDA',
        customerPhone: '61999990000',
        equipmentDesc: 'SERVIDOR HP PROLIANT',
        reportedIssue: 'UPGRADE DE MEMORIA',
        items: [],
        subtotal: 1200,
        discount: 0,
        total: 1200,
        validDays: 10,
        validUntil: '2026-03-01',
        status: 'pendente',
        createdAt: '2026-02-12T11:00:00.000Z'
      }
    ],
    products: [],
    services: [],
    sellers: [],
    companies: [
      {
        id: 'comp-cust-link',
        cnpj: cnpjAlnum,
        corporateName: 'ALPHA TECH ALFANUMERICA LTDA',
        tradeName: 'ALPHA TECH',
        customerId: 'cust-pj-alnum',
        planStatus: 'ativo',
        planValue: 1500,
        active: true,
        createdAt: '2026-01-06T10:00:00.000Z'
      }
    ],
    crmOpportunities: []
  };

  fs.writeFileSync(path.join(targetDir, 'database.json'), JSON.stringify(seeded, null, 2));
}

async function runTests() {
  console.log('=== TESTES DA MODERNIZAÇÃO DE CLIENTES (ISOLADO) ===\n');

  const cnpjAlnum = makeValidCnpj('12AB34CD0001');
  const validCpf = makeValidCpf('529982247');
  const validNumericCnpj = makeValidCnpj('112223330001');
  seedIsolatedDatabase(tempDir, cnpjAlnum);

  // Trava de segurança absoluta antes de qualquer escrita em disco
  const dbModule = require('../server/db');
  assert.ok(
    path.resolve(dbModule.DB_FILE).startsWith(path.resolve(tempDir)),
    `DB_FILE (${dbModule.DB_FILE}) deve apontar para tempDir (${tempDir})`
  );

  const historySvc = require('../server/customerHistoryService');
  const app = require('../server/index');

  const matchedAlnum = historySvc.findMatchingCustomer(
    [{ id: 'c1', name: 'ALPHA', document: cnpjAlnum, phone: '', whatsapp: '' }],
    { name: 'OUTRO NOME', document: cnpjAlnum.toLowerCase(), phone: '' }
  );
  assert.strictEqual(matchedAlnum?.id, 'c1', 'findMatchingCustomer deve localizar CNPJ alfanumérico');
  console.log('[PASS] 1. findMatchingCustomer suporta CNPJ alfanumérico');

  // Testa propagação de idMap sem afetar o banco seeded (usa objeto isolado)
  const syncDbSnapshot = {
    customers: [
      { id: 'cust-orig', name: 'EMPRESA X', document: cnpjAlnum, phone: '61911112222' },
      { id: 'cust-dup', name: 'EMPRESA X', document: cnpjAlnum, phone: '61911112222' }
    ],
    workOrders: [],
    sales: [],
    quotes: [{ id: 'q1', customerId: 'cust-dup' }],
    companies: [{ id: 'co1', customerId: 'cust-dup' }],
    crmOpportunities: [{ id: 'opp1', convertedCustomerId: 'cust-dup' }]
  };
  historySvc.syncCustomersAndHistory(syncDbSnapshot);
  assert.strictEqual(syncDbSnapshot.quotes[0].customerId, 'cust-orig', 'sync deve remapear quote.customerId');
  assert.strictEqual(syncDbSnapshot.companies[0].customerId, 'cust-orig', 'sync deve remapear company.customerId');
  assert.strictEqual(
    syncDbSnapshot.crmOpportunities[0].convertedCustomerId,
    'cust-orig',
    'sync deve remapear crmOpportunity.convertedCustomerId'
  );
  // Restaura o seed limpo no tempDir e reseta cache em memória para testar rotas da API
  seedIsolatedDatabase(tempDir, cnpjAlnum);
  dbModule.invalidateDatabaseCache();
  console.log('[PASS] 2. syncCustomersAndHistory propaga idMap para quotes, companies e CRM');

  await app.ensureAppInitialized();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const loginRes = await httpRequest(baseUrl, 'POST', '/api/auth/login', {
      username: ADMIN_USER,
      password: ADMIN_PASS
    });
    assert.strictEqual(loginRes.status, 200, `Login falhou: ${JSON.stringify(loginRes.body)}`);
    const authHeaders = { Authorization: `Bearer ${loginRes.body.token}` };
    const adminHeaders = { ...authHeaders, 'x-admin-password': ADMIN_PASS };

    // A. Criar cliente PF sem documento (atendimento rápido)
    const pfNoDoc = await httpRequest(
      baseUrl,
      'POST',
      '/api/customers',
      { personType: 'pf', name: 'MARIA RAPIDA', phone: '(61) 98888-7777', document: '' },
      authHeaders
    );
    assert.strictEqual(pfNoDoc.status, 201);
    assert.strictEqual(pfNoDoc.body.document, '');
    assert.strictEqual(pfNoDoc.body.personType, 'pf');
    console.log('[PASS] 3. POST /api/customers permite PF sem documento');

    // B. Rejeitar nome vazio
    const emptyName = await httpRequest(
      baseUrl,
      'POST',
      '/api/customers',
      { name: '   ', phone: '61999999999' },
      authHeaders
    );
    assert.strictEqual(emptyName.status, 400);
    assert.strictEqual(emptyName.body.code, 'CUSTOMER_NAME_REQUIRED');
    console.log('[PASS] 4. POST /api/customers exige identificação nominal');

    // C. Rejeitar CPF inválido e repetido
    const badCpf1 = await httpRequest(
      baseUrl,
      'POST',
      '/api/customers',
      { personType: 'pf', name: 'CPF RUIM', document: '111.111.111-11' },
      authHeaders
    );
    assert.strictEqual(badCpf1.status, 400);
    assert.strictEqual(badCpf1.body.code, 'INVALID_CPF');

    const badCpf2 = await httpRequest(
      baseUrl,
      'POST',
      '/api/customers',
      { personType: 'pf', name: 'CPF DV ERRADO', document: '52998224724' },
      authHeaders
    );
    assert.strictEqual(badCpf2.status, 400);
    assert.strictEqual(badCpf2.body.code, 'INVALID_CPF');
    console.log('[PASS] 5. POST /api/customers rejeita CPF inválido e sequência repetida');

    // D. Criar PF com CPF válido (formatado automaticamente no retorno)
    const okCpf = await httpRequest(
      baseUrl,
      'POST',
      '/api/customers',
      { personType: 'pf', name: 'CARLOS CPF VALIDO', document: validCpf, phone: '61991112222' },
      authHeaders
    );
    assert.strictEqual(okCpf.status, 201);
    assert.ok(okCpf.body.document.includes('.') && okCpf.body.document.includes('-'));
    console.log('[PASS] 6. POST /api/customers aceita e formata CPF válido');

    // E. Rejeitar CNPJ inválido e aceitar CNPJ numérico + alfanumérico válido
    const badCnpj = await httpRequest(
      baseUrl,
      'POST',
      '/api/customers',
      { personType: 'pj', name: 'CNPJ RUIM LTDA', document: '11.222.333/0001-00' },
      authHeaders
    );
    assert.strictEqual(badCnpj.status, 400);
    assert.strictEqual(badCnpj.body.code, 'INVALID_CNPJ');

    const okNumericCnpj = await httpRequest(
      baseUrl,
      'POST',
      '/api/customers',
      { personType: 'pj', name: 'BETA LTDA', document: validNumericCnpj },
      authHeaders
    );
    assert.strictEqual(okNumericCnpj.status, 201);

    const okAlnumCnpj2 = await httpRequest(
      baseUrl,
      'POST',
      '/api/customers',
      { personType: 'pj', name: 'GAMMA ALFA LTDA', document: makeValidCnpj('XY12ZW340001') },
      authHeaders
    );
    assert.strictEqual(okAlnumCnpj2.status, 201);
    assert.ok(/[A-Z]/.test(okAlnumCnpj2.body.document), 'CNPJ alfanumérico deve preservar letras');
    console.log('[PASS] 7. POST /api/customers valida CNPJ numérico e preserva CNPJ alfanumérico');

    // F. Editar cliente legado sem CPF/CNPJ mantendo compatibilidade
    const editLegacy = await httpRequest(
      baseUrl,
      'PUT',
      '/api/customers/cust-legacy-nodoc',
      { notes: 'ATUALIZADO SEM DOCUMENTO' },
      authHeaders
    );
    assert.strictEqual(editLegacy.status, 200);
    assert.strictEqual(editLegacy.body.document, '');
    console.log('[PASS] 8. PUT /api/customers/:id preserva cliente legado sem documento');

    // G. Criação automática via OS sem documento continua funcionando normalmente
    const autoOs = await httpRequest(
      baseUrl,
      'POST',
      '/api/work-orders',
      {
        clientRequestId: `cust-mod-os-${Date.now()}`,
        customerName: 'CLIENTE AUTOMATICO OS',
        customerPhone: '61977778888',
        customerCpf: '',
        equipmentType: 'notebook',
        brand: 'LENOVO',
        model: 'IDEAPAD',
        reportedIssue: 'TECLADO'
      },
      authHeaders
    );
    assert.strictEqual(autoOs.status, 201);
    assert.ok(autoOs.body.customerId, 'OS deve vincular customerId automaticamente');
    console.log('[PASS] 9. POST /api/work-orders mantém criação automática de cliente sem documento');

    // H. Histórico consolidado retorna OS, Vendas e Orçamentos por customerId
    const histPj = await httpRequest(baseUrl, 'GET', '/api/customers/cust-pj-alnum/history', null, authHeaders);
    assert.strictEqual(histPj.status, 200);
    assert.strictEqual(histPj.body.sales.length, 1);
    assert.strictEqual(histPj.body.quotes.length, 1);
    assert.strictEqual(histPj.body.quotes[0].id, 'quote-cust-1');
    console.log('[PASS] 10. GET /api/customers/:id/history retorna vendas e orçamentos vinculados');

    // I. Exclusão bloqueia cliente vinculado a empresa (409) e exige senha admin
    const delProtected = await httpRequest(baseUrl, 'DELETE', '/api/customers/cust-pj-alnum', null, adminHeaders);
    assert.strictEqual(delProtected.status, 409);
    assert.strictEqual(delProtected.body.code, 'HAS_DEPENDENCIES');

    const delNoAdmin = await httpRequest(baseUrl, 'DELETE', `/api/customers/${pfNoDoc.body.id}`, null, authHeaders);
    assert.strictEqual(delNoAdmin.status, 403);

    const delOk = await httpRequest(baseUrl, 'DELETE', `/api/customers/${pfNoDoc.body.id}`, null, adminHeaders);
    assert.strictEqual(delOk.status, 200);
    console.log('[PASS] 11. DELETE /api/customers/:id exige senha admin e bloqueia vínculos');

    console.log('\nRESULTADO FINAL: 11/11 TESTES DE CLIENTES PASSARAM COM SUCESSO.');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('[FAIL]', err);
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
  process.exit(1);
});
