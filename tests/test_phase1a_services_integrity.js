const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { stripTypeScriptTypes } = require('module');

// Isolamento estrito antes de importar módulos do servidor
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-phase1a-'));
for (const key of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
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
  'PORT',
  'VERCEL',
  'VERCEL_ENV',
]) {
  delete process.env[key];
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_phase1a_test_secret_12345';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const stockService = require('../server/stockService.js');
const app = require('../server/index.js');

assert.ok(
  path.resolve(dbModule.DB_FILE).startsWith(path.resolve(tempDir)),
  `DB_FILE precisa estar isolado em tempDir, recebido: ${dbModule.DB_FILE}`
);

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function apiRequest(port, method, reqPath, { token, body, adminPassword, headers: extraHeaders } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json', ...(extraHeaders || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (adminPassword) headers['x-admin-password'] = encodeURIComponent(adminPassword);
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {}
          resolve({ status: res.statusCode, json, raw });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const results = [];
async function runCase(name, fn) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`[PASS] ${name}`);
  } catch (err) {
    results.push({ name, passed: false, error: err?.stack || String(err) });
    console.error(`[FAIL] ${name}:`, err);
  }
}

async function main() {
  const initialFixture = {
    storeSettings: { storeName: 'Power Tech Phase 1A Test' },
    customers: [],
    products: [],
    services: [
      {
        id: 'srv-os-ref',
        code: 'SRV-OS',
        name: 'SERVICO USADO EM OS',
        category: 'formatacao',
        costPrice: 30,
        price: 140,
        estimatedHours: 2,
        defaultWarrantyDays: 90,
      },
      {
        id: 'srv-sale-ref',
        code: 'SRV-SALE',
        name: 'SERVICO USADO EM VENDA',
        category: 'limpeza',
        costPrice: 20,
        price: 110,
        estimatedHours: 1.5,
        defaultWarrantyDays: 90,
      },
      {
        id: 'srv-quote-ref',
        code: 'SRV-QTE',
        name: 'SERVICO USADO EM ORCAMENTO',
        category: 'hardware',
        costPrice: 50,
        price: 260,
        estimatedHours: 3,
        defaultWarrantyDays: 90,
      },
      {
        id: 'srv-plan-ref',
        code: 'SRV-PLN',
        name: 'SERVICO USADO EM PLANO',
        category: 'outro',
        costPrice: 15,
        price: 90,
        estimatedHours: 1,
        defaultWarrantyDays: 30,
      },
      {
        id: 'srv-contract-ref',
        code: 'SRV-CTR',
        name: 'SERVICO USADO EM CONTRATO',
        category: 'outro',
        costPrice: 25,
        price: 180,
        estimatedHours: 2,
        defaultWarrantyDays: 60,
      },
    ],
    workOrders: [
      {
        id: 'os-1',
        number: 1001,
        status: 'entregue',
        items: [{ id: 'i1', type: 'servico', serviceId: 'srv-os-ref', description: 'SERVICO USADO EM OS', quantity: 1, unitPrice: 140, total: 140 }],
      },
    ],
    sales: [
      {
        id: 'sale-1',
        number: 1,
        items: [{ id: 'si1', productId: '', serviceId: 'srv-sale-ref', productName: 'SERVICO USADO EM VENDA', quantity: 1, unitPrice: 110, total: 110 }],
      },
    ],
    quotes: [
      {
        id: 'orc-1',
        number: 501,
        customerName: 'CLIENTE TESTE',
        status: 'pendente',
        items: [{ id: 'qi1', type: 'servico', serviceId: 'srv-quote-ref', description: 'SERVICO USADO EM ORCAMENTO', quantity: 1, unitPrice: 260, total: 260 }],
        subtotal: 260,
        discount: 0,
        total: 260,
      },
    ],
    companyPlans: [
      {
        id: 'plan-1',
        name: 'PLANO BASE',
        services: [{ id: 'srv-plan-ref', name: 'SERVICO USADO EM PLANO', quantity: 1 }],
      },
    ],
    companyContracts: [
      {
        id: 'ctr-1',
        title: 'CONTRATO BASE',
        services: [{ id: 'snap-1', serviceId: 'srv-contract-ref', name: 'SERVICO USADO EM CONTRATO', quantity: 1 }],
      },
    ],
    users: [
      {
        id: 'usr-admin-1a',
        username: 'admin',
        name: 'Admin 1A',
        role: 'admin',
        active: true,
        permissions: {
          dashboard: true,
          workOrders: true,
          pos: true,
          quotes: true,
          inventory: true,
          services: true,
          customers: true,
          reports: true,
        },
        passwordHash: authService.hashPassword('Admin@123'),
        createdAt: new Date().toISOString(),
      },
      {
        id: 'usr-no-reports-1a',
        username: 'tech_srv',
        name: 'Tecnico Servicos',
        role: 'operator',
        active: true,
        permissions: {
          dashboard: true,
          workOrders: true,
          pos: true,
          quotes: true,
          inventory: false,
          services: true,
          customers: true,
          reports: false,
        },
        passwordHash: authService.hashPassword('Tech@123'),
        createdAt: new Date().toISOString(),
      },
    ],
    stockMovements: [],
    stockOperations: [],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialFixture, null, 2));
  dbModule.invalidateDatabaseCache();
  await dbModule.ensureDatabaseLoaded();

  const adminToken = authService.createToken(initialFixture.users[0]);
  const techNoReportsToken = authService.createToken(initialFixture.users[1]);
  const { server, port } = await startEphemeralServer(app);

  try {
    await runCase('1. Validações de campos em POST /api/services (nome, negativos, horas, ISS, garantia, categoria)', async () => {
      const emptyName = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: { name: '   ', price: 100 },
      });
      assert.strictEqual(emptyName.status, 400);
      assert.strictEqual(emptyName.json.code, 'SERVICE_NAME_REQUIRED');

      const negPrice = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: { name: 'SERVICO NEGATIVO', price: -10 },
      });
      assert.strictEqual(negPrice.status, 400);
      assert.strictEqual(negPrice.json.code, 'INVALID_NUMBER');

      const nanPrice = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: { name: 'SERVICO NAN', price: 'nao-numero' },
      });
      assert.strictEqual(nanPrice.status, 400);

      const zeroHours = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: { name: 'HORAS ZERO', price: 50, estimatedHours: 0 },
      });
      assert.strictEqual(zeroHours.status, 400);
      assert.strictEqual(zeroHours.json.code, 'INVALID_ESTIMATED_HOURS');

      const badIss = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: { name: 'ISS ALTO', price: 50, issRate: 150 },
      });
      assert.strictEqual(badIss.status, 400);
      assert.strictEqual(badIss.json.code, 'INVALID_ISS_RATE');

      const badCat = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: { name: 'CAT INVALIDA', price: 50, category: 'categoria_inexistente' },
      });
      assert.strictEqual(badCat.status, 400);
      assert.strictEqual(badCat.json.code, 'INVALID_SERVICE_CATEGORY');
    });

    let courtesyServiceId = null;
    await runCase('2. Preço zero permitido para cortesia legítima no POST e PUT', async () => {
      const createCourtesy = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: {
          code: 'SRV-CORTESIA',
          name: 'DIAGNOSTICO CORTESIA INICIAL',
          category: 'outro',
          costPrice: 12.5,
          price: 0,
          estimatedHours: 0.5,
          defaultWarrantyDays: 0,
          clientRequestId: 'srv-cortesia-01',
        },
      });
      assert.strictEqual(createCourtesy.status, 201);
      assert.strictEqual(createCourtesy.json.price, 0);
      assert.strictEqual(createCourtesy.json.costPrice, 12.5);
      assert.strictEqual(createCourtesy.json.defaultWarrantyDays, 0);
      courtesyServiceId = createCourtesy.json.id;

      // Edita para R$ 80 e depois retorna para R$ 0 (cortesia explícita no PUT)
      const upPaid = await apiRequest(port, 'PUT', `/api/services/${courtesyServiceId}`, {
        token: adminToken,
        body: { price: 80 },
      });
      assert.strictEqual(upPaid.status, 200);
      assert.strictEqual(upPaid.json.price, 80);

      const upCourtesy = await apiRequest(port, 'PUT', `/api/services/${courtesyServiceId}`, {
        token: adminToken,
        body: { price: 0 },
      });
      assert.strictEqual(upCourtesy.status, 200);
      assert.strictEqual(upCourtesy.json.price, 0);
      assert.strictEqual(upCourtesy.json.costPrice, 12.5);
    });

    await runCase('3. Idempotência opcional em POST /api/services (replay, pós-poda e conflito 409)', async () => {
      const payload = {
        code: 'SRV-IDEMP',
        name: 'TROCA DE PASTA TERMICA SILVER',
        category: 'limpeza',
        costPrice: 18,
        price: 135,
        estimatedHours: 1.5,
        defaultWarrantyDays: 90,
        clientRequestId: 'srv-create-idemp-01',
      };
      const first = await apiRequest(port, 'POST', '/api/services', { token: adminToken, body: payload });
      assert.strictEqual(first.status, 201);

      const replay = await apiRequest(port, 'POST', '/api/services', { token: adminToken, body: payload });
      assert.strictEqual(replay.status, 200);
      assert.strictEqual(replay.json.id, first.json.id);

      const conflict = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: { ...payload, price: 199 },
      });
      assert.strictEqual(conflict.status, 409);
      assert.strictEqual(conflict.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Simula poda de stockOperations mantendo replay persistente via createdClientRequestId
      const rawDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawDb.stockOperations = [];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      const postPruneReplay = await apiRequest(port, 'POST', '/api/services', { token: adminToken, body: payload });
      assert.strictEqual(postPruneReplay.status, 200);
      assert.strictEqual(postPruneReplay.json.id, first.json.id);

      const countWithCode = dbModule.getDatabase().services.filter((s) => s.code === 'SRV-IDEMP').length;
      assert.strictEqual(countWithCode, 1);
    });

    await runCase('4. Proteção de ID imutável, preservação de preço/custo em hideRevenue e sem reports', async () => {
      const tamperId = await apiRequest(port, 'PUT', `/api/services/${courtesyServiceId}`, {
        token: adminToken,
        body: { id: 'srv-hacked-id', name: 'TENTATIVA ALTERAR ID' },
      });
      assert.strictEqual(tamperId.status, 400);
      assert.strictEqual(tamperId.json.code, 'SERVICE_ID_IMMUTABLE');

      // Coloca preço 190 e custo 45 no serviço antes de editar com hideRevenue/sem reports
      const setPrice = await apiRequest(port, 'PUT', `/api/services/${courtesyServiceId}`, {
        token: adminToken,
        body: { price: 190, costPrice: 45 },
      });
      assert.strictEqual(setPrice.status, 200);

      // Edita via hideRevenue=true omitindo price e costPrice (inclusive via ServicesView/buildServiceSavePayload)
      const hideRes = await apiRequest(port, 'PUT', `/api/services/${courtesyServiceId}`, {
        token: adminToken,
        body: { name: 'SERVICO COM PRECO PRESERVADO', hideRevenue: true },
      });
      assert.strictEqual(hideRes.status, 200);
      assert.strictEqual(hideRes.json.price, 190);
      assert.strictEqual(hideRes.json.costPrice, 45);

      // Operador sem reports envia costPrice: 0 e novo preço 210 -> preserva costPrice 45 no DB e não retorna costPrice
      const noRepRes = await apiRequest(port, 'PUT', `/api/services/${courtesyServiceId}`, {
        token: techNoReportsToken,
        body: { price: 210, costPrice: 0 },
      });
      assert.strictEqual(noRepRes.status, 200);
      assert.strictEqual('costPrice' in noRepRes.json, false);
      assert.strictEqual(noRepRes.json.price, 210);
      const inDb = dbModule.getDatabase().services.find((s) => s.id === courtesyServiceId);
      assert.strictEqual(inDb.costPrice, 45);

      // Blank string para price no PUT não zera acidentalmente o preço
      const blankPrice = await apiRequest(port, 'PUT', `/api/services/${courtesyServiceId}`, {
        token: adminToken,
        body: { price: '' },
      });
      assert.strictEqual(blankPrice.status, 400);
      assert.strictEqual(dbModule.getDatabase().services.find((s) => s.id === courtesyServiceId).price, 210);
    });

    await runCase('5. Transações OCC em /api/services (versionamento monotônico, 409 OCC_CONFLICT e fail-closed em RAM)', async () => {
      const v0 = dbModule.getCurrentDbVersion();
      const postRes = await apiRequest(port, 'POST', '/api/services', {
        token: adminToken,
        body: { name: 'SERVICO OCC TESTE', price: 100 },
      });
      assert.strictEqual(postRes.status, 201);
      const occSrvId = postRes.json.id;
      const v1 = dbModule.getCurrentDbVersion();
      assert.strictEqual(v1, v0 + 1, 'POST /api/services deve incrementar expectedVersion via commitTransactionalDb');

      const staleSnapshot = JSON.parse(JSON.stringify(dbModule.getDatabase()));
      const putRes = await apiRequest(port, 'PUT', `/api/services/${occSrvId}`, {
        token: adminToken,
        body: { name: 'SERVICO OCC ATUALIZADO', price: 120 },
      });
      assert.strictEqual(putRes.status, 200);
      const v2 = dbModule.getCurrentDbVersion();
      assert.strictEqual(v2, v1 + 1, 'PUT /api/services/:id deve incrementar expectedVersion via commitTransactionalDb');

      // Tentativa atrasada com expectedVersion obsoleta -> OCC_CONFLICT e RAM intacta
      const staleUpdate = stockService.updateServiceTransactional(staleSnapshot, occSrvId, { name: 'SOBRESCRITA STALE' });
      await assert.rejects(
        () => dbModule.saveDatabase(staleUpdate.nextDb, v1),
        (err) => err && err.code === 'OCC_CONFLICT'
      );
      assert.strictEqual(
        dbModule.getDatabase().services.find((s) => s.id === occSrvId).name,
        'SERVICO OCC ATUALIZADO'
      );

      // Simulação de falha OCC dentro de runDatabaseTransaction mantém RAM e disco intactos
      const diskBefore = fs.readFileSync(dbModule.DB_FILE, 'utf-8');
      await assert.rejects(
        () =>
          dbModule.runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVer, saveDatabase: txSaveDb }) => {
            const res = stockService.updateServiceTransactional(txGetDb(), occSrvId, { price: 999 });
            await txSaveDb(res.nextDb, txGetVer() + 99);
          }),
        (err) => err && err.code === 'OCC_CONFLICT'
      );
      assert.strictEqual(fs.readFileSync(dbModule.DB_FILE, 'utf-8'), diskBefore);
      assert.strictEqual(dbModule.getDatabase().services.find((s) => s.id === occSrvId).price, 120);

      const delRes = await apiRequest(port, 'DELETE', `/api/services/${occSrvId}`, {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(delRes.status, 200);
      assert.strictEqual(dbModule.getCurrentDbVersion(), v2 + 1, 'DELETE /api/services/:id deve usar commitTransactionalDb');
    });

    await runCase('6. Exclusão de serviços: 404 para inexistente, 409 para referenciados e 200 sem vínculos', async () => {
      const notFoundDel = await apiRequest(port, 'DELETE', '/api/services/srv-nao-existe', {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(notFoundDel.status, 404);
      assert.strictEqual(notFoundDel.json.code, 'SERVICE_NOT_FOUND');

      for (const refId of ['srv-os-ref', 'srv-sale-ref', 'srv-quote-ref', 'srv-plan-ref', 'srv-contract-ref']) {
        const blockedDel = await apiRequest(port, 'DELETE', `/api/services/${refId}`, {
          token: adminToken,
          adminPassword: 'Admin@123',
        });
        assert.strictEqual(blockedDel.status, 409, `${refId} deveria retornar 409`);
        assert.strictEqual(blockedDel.json.code, 'SERVICE_HAS_REFERENCES');
        assert.ok(dbModule.getDatabase().services.find((s) => s.id === refId));
      }

      const freeDel = await apiRequest(port, 'DELETE', `/api/services/${courtesyServiceId}`, {
        token: adminToken,
        adminPassword: 'Admin@123',
      });
      assert.strictEqual(freeDel.status, 200);
      assert.strictEqual(Boolean(dbModule.getDatabase().services.find((s) => s.id === courtesyServiceId)), false);
    });

    await runCase('7. Helper buildServiceSavePayload e Views protegem hideRevenue e enviam clientRequestId', async () => {
      const helperSource = fs.readFileSync('src/utils/productFormHelpers.ts', 'utf8');
      const stripped = stripTypeScriptTypes(helperSource, { mode: 'transform' })
        .replace(/\bexport\s+function\s+(\w+)/g, 'exports.$1 = function $1')
        .replace(/\bexport\s+const\s+(\w+)\s*=/g, 'const $1 = exports.$1 =');
      const mod = { exports: {} };
      vm.runInNewContext(stripped, { module: mod, exports: mod.exports });

      const srvHidden = mod.exports.buildServiceSavePayload({
        editingService: { id: 'srv-x', code: 'S1', name: 'X', category: 'outro', price: 250, costPrice: 40, estimatedHours: 1, defaultWarrantyDays: 90 },
        hideRevenue: true,
        canViewCost: true,
        clientRequestId: 'req-srv-1',
        draft: {
          code: 'S1',
          name: 'X Editado',
          description: 'Desc',
          category: 'outro',
          costPrice: 0,
          price: 0,
          estimatedHours: 2,
          defaultWarrantyDays: 90,
          serviceCode: '14.01',
          cnae: '9511-8/00',
          issRate: 3.5,
          issRetention: false,
          municipalTaxCode: '',
        },
      });
      assert.strictEqual('costPrice' in srvHidden, false);
      assert.strictEqual(srvHidden.price, 0);
      assert.strictEqual(srvHidden.clientRequestId, 'req-srv-1');

      const servicesViewSource = fs.readFileSync('src/views/ServicesView.tsx', 'utf8');
      assert.ok(servicesViewSource.includes('generateClientRequestId'));
      assert.ok(servicesViewSource.includes('buildServiceSavePayload'));
      assert.ok(servicesViewSource.includes('canManageCost'));
      assert.ok(servicesViewSource.includes('price: Number(price)'));
      assert.ok(servicesViewSource.includes('Number(price) < 0'));
      assert.strictEqual(servicesViewSource.includes('price <= 0'), false);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\nResumo Fase 1A (Serviços): ${passedCount}/${results.length} cenários aprovados.`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
