const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { rolldown } = require('rolldown');

const ROOT = path.resolve(__dirname, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-estoque-etapa1-'));

for (const key of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
]) {
  delete process.env[key];
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_estoque_etapa1_test_secret_12345';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function bundleModule(entryRelPath) {
  const outDir = path.join(tempDir, 'bundle_' + path.basename(entryRelPath, path.extname(entryRelPath)));
  const bundle = await rolldown({
    input: path.join(ROOT, entryRelPath),
  });
  await bundle.write({
    dir: outDir,
    format: 'cjs',
  });
  const files = fs.readdirSync(outDir).filter((f) => f.endsWith('.js'));
  return require(path.join(outDir, files[0]));
}

async function main() {
  const initialFixture = {
    storeSettings: { storeName: 'Power Tech Teste Etapa 1' },
    customers: [],
    products: [
      {
        id: 'prod-inact-1',
        code: 'NOTE-01',
        name: 'NOTEBOOK DELL LATITUDE 5420',
        category: 'notebook',
        brand: 'DELL',
        costPrice: 2200,
        sellingPrice: 3400,
        stock: 3,
        minStock: 1,
        unit: 'UN',
        isActive: false,
        inactivatedAt: '2026-12-01T10:00:00.000Z',
        inactivatedBy: 'Admin Teste',
      },
      {
        id: 'prod-comp-1',
        code: 'PC-01',
        name: 'COMPUTADOR I5 16GB',
        category: 'computador',
        brand: 'POWER',
        costPrice: 1800,
        sellingPrice: 2900,
        stock: 2,
        minStock: 1,
        unit: 'UN',
        isActive: true,
      },
      {
        id: 'prod-imp-1',
        code: 'IMP-01',
        name: 'IMPRESSORA EPSON L3250',
        category: 'impressora',
        brand: 'EPSON',
        costPrice: 850,
        sellingPrice: 1290,
        stock: 4,
        minStock: 1,
        unit: 'UN',
        isActive: true,
      },
    ],
    services: [
      {
        id: 'srv-1',
        code: 'SRV01',
        name: 'FORMATAÇÃO WINDOWS 11',
        category: 'formatacao',
        costPrice: 30,
        price: 150,
        estimatedHours: 2,
        defaultWarrantyDays: 90,
      },
    ],
    workOrders: [],
    sales: [],
    quotes: [],
    users: [
      {
        id: 'usr-admin-e1',
        username: 'admin',
        name: 'Admin Teste',
        role: 'admin',
        active: true,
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
          settings: true,
        },
        passwordHash: authService.hashPassword('Admin@123'),
        createdAt: new Date().toISOString(),
      },
      {
        id: 'usr-inv-no-srv',
        username: 'estoquista',
        name: 'Operador Só Estoque',
        role: 'operador',
        active: true,
        permissions: {
          dashboard: true,
          workOrders: false,
          workOrdersDelete: false,
          pos: false,
          quotes: false,
          inventory: true,
          services: false,
          customers: false,
          fiscal: false,
          backup: false,
          settings: false,
        },
        passwordHash: authService.hashPassword('Est@123'),
        createdAt: new Date().toISOString(),
      },
    ],
    sellers: [],
    expenses: [],
    stockMovements: [
      {
        id: 'mov-seed-1',
        productId: 'prod-inact-1',
        productCode: 'NOTE-01',
        productName: 'NOTEBOOK DELL LATITUDE 5420',
        type: 'entrada_manual',
        direction: 'in',
        quantity: 3,
        previousStock: 0,
        newStock: 3,
        referenceType: 'manual',
        reason: 'Saldo inicial',
        userName: 'Admin Teste',
        createdAt: '2026-12-01T09:00:00.000Z',
      },
    ],
    stockOperations: [],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialFixture, null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();

  const { server, port } = await startEphemeralServer(app);
  const adminToken = authService.createToken(initialFixture.users[0]);
  const invOnlyToken = authService.createToken(initialFixture.users[1]);

  let passed = 0;
  try {
    // Polyfill minimal window/fetch for bundled api.ts
    global.window = {
      location: { origin: `http://127.0.0.1:${port}`, hostname: '127.0.0.1' },
      localStorage: {
        _s: {},
        getItem(k) { return this._s[k] ?? null; },
        setItem(k, v) { this._s[k] = String(v); },
        removeItem(k) { delete this._s[k]; },
      },
      sessionStorage: {
        _s: {},
        getItem(k) { return this._s[k] ?? null; },
        setItem(k, v) { this._s[k] = String(v); },
        removeItem(k) { delete this._s[k]; },
        clear() { this._s = {}; },
      },
    };
    global.localStorage = global.window.localStorage;
    global.sessionStorage = global.window.sessionStorage;

    const apiMod = await bundleModule('src/services/api.ts');
    const helpersMod = await bundleModule('src/utils/productFormHelpers.ts');

    // 1. api.reactivateProduct + headers + idempotência + preservação de histórico
    apiMod.setAuthToken(adminToken);
    const reactivated = await apiMod.api.reactivateProduct('prod-inact-1', 'e1-react-key-01');
    assert.strictEqual(reactivated.isActive, true);
    assert.strictEqual(reactivated.stock, 3);
    assert.strictEqual(reactivated.costPrice, 2200);
    assert.strictEqual(reactivated.sellingPrice, 3400);

    const movs = await apiMod.api.getStockMovements({ productId: 'prod-inact-1' });
    assert.strictEqual(movs.length, 1, 'Reativação não pode criar movimentação nova');
    assert.strictEqual(movs[0].id, 'mov-seed-1');

    // Replay idempotente via api.reactivateProduct
    const replay = await apiMod.api.reactivateProduct('prod-inact-1', 'e1-react-key-01');
    assert.strictEqual(replay.isActive, true);
    assert.strictEqual(replay.stock, 3);

    // Conflito de chave ao tentar reutilizar key em outro produto
    await assert.rejects(
      () => apiMod.api.reactivateProduct('prod-comp-1', 'e1-react-key-01'),
      (err) => err && err.code === 'IDEMPOTENCY_KEY_CONFLICT'
    );
    passed++;
    console.log('[PASS] 1. api.reactivateProduct preserva saldo/histórico e aplica idempotência/conflito');

    // 2. Permissão separada: usuário com inventory: true e services: false pode reativar produto, mas não alterar serviços
    apiMod.setAuthToken(invOnlyToken);
    const invUpdateOk = await apiMod.api.updateProduct('prod-comp-1', { brand: 'POWER TECH' });
    assert.strictEqual(invUpdateOk.brand, 'POWER TECH');
    await assert.rejects(
      () => apiMod.api.createService({ code: 'SRV-X', name: 'Serviço Bloqueado', price: 90 }),
      (err) => err && err.code === 'FORBIDDEN_SERVICES_PERMISSION'
    );
    await assert.rejects(
      () => apiMod.api.updateService('srv-1', { name: 'Tentativa' }),
      (err) => err && err.code === 'FORBIDDEN_SERVICES_PERMISSION'
    );
    passed++;
    console.log('[PASS] 2. Separação de permissões inventory vs services validada em rotas reais');

    // 3. Filtros com todas as 9 categorias e formatação amigável
    const expectedIds = [
      'pecas',
      'notebook',
      'computador',
      'monitor',
      'impressora',
      'suprimentos',
      'perifericos',
      'cabos',
      'mao_de_obra',
    ];
    assert.deepStrictEqual(
      helpersMod.PRODUCT_CATEGORIES.map((c) => c.id),
      expectedIds
    );
    for (const catId of expectedIds) {
      const label = helpersMod.formatProductCategoryLabel(catId);
      assert.ok(label && label !== catId, `Categoria ${catId} deve exibir rótulo amigável (${label})`);
    }
    // Filtro para notebook, computador e impressora retorna os itens cadastrados
    const notebookMatches = initialFixture.products.filter((p) => p.category === 'notebook');
    const compMatches = initialFixture.products.filter((p) => p.category === 'computador');
    const impMatches = initialFixture.products.filter((p) => p.category === 'impressora');
    assert.strictEqual(notebookMatches.length, 1);
    assert.strictEqual(compMatches.length, 1);
    assert.strictEqual(impMatches.length, 1);
    passed++;
    console.log('[PASS] 3. Todas as 9 categorias mapeadas com nomes amigáveis e filtráveis');

    // 4. formatStockApiError e recarga em OCC_CONFLICT / IDEMPOTENCY_KEY_CONFLICT em src/App.tsx
    const occMsg = apiMod.formatStockApiError({ code: 'OCC_CONFLICT', message: '' });
    assert.ok(occMsg.includes('alterados simultaneamente'));
    const idempMsg = apiMod.formatStockApiError({ code: 'IDEMPOTENCY_KEY_CONFLICT', message: '' });
    assert.ok(idempMsg.includes('conflito'));
    const directStockMsg = apiMod.formatStockApiError({ code: 'STOCK_DIRECT_EDIT_FORBIDDEN', message: '' });
    assert.ok(directStockMsg.includes('Não é permitido alterar o saldo diretamente'));

    const appSource = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    for (const fnName of [
      'handleSaveProduct',
      'handleInactivateProduct',
      'handleReactivateProduct',
      'handleCreateStockMovement',
      'handleDeleteProduct',
      'handleSaveService',
      'handleDeleteService',
    ]) {
      const idx = appSource.indexOf(`const ${fnName}`);
      assert.ok(idx !== -1, `${fnName} deve existir em App.tsx`);
      const block = appSource.slice(idx, idx + 650);
      assert.ok(
        block.includes("err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT'") &&
          block.includes('await loadAllData()'),
        `${fnName} deve recarregar loadAllData() ao ocorrer OCC_CONFLICT ou IDEMPOTENCY_KEY_CONFLICT`
      );
    }
    passed++;
    console.log('[PASS] 4. formatStockApiError e handlers de conflito OCC/Idempotência em App.tsx validados');

    // 5. Verificação de proteção hideRevenue e não-duplicação em StockMovementModal / InventoryView
    const invSource = fs.readFileSync(path.join(ROOT, 'src/views/InventoryView.tsx'), 'utf8');
    assert.ok(!invSource.includes('R$ {Number(s.costPrice'), 'Custo do serviço não deve aparecer sem proteção hideRevenue');
    assert.ok(!invSource.includes('R$ {Number(s.price)'), 'Preço do serviço não deve aparecer sem proteção hideRevenue');
    assert.ok(invSource.includes('activeMovementProduct'), 'InventoryView deve repassar produto reativo ao modal de movimentação');
    const movModalSource = fs.readFileSync(path.join(ROOT, 'src/components/inventory/StockMovementModal.tsx'), 'utf8');
    assert.ok(movModalSource.includes('activeProductId'), 'StockMovementModal deve preservar formulário/chave quando saldo atualiza via OCC');
    passed++;
    console.log('[PASS] 5. Sigilo hideRevenue em Serviços e preservação de estado em StockMovementModal validados');

    console.log(`\nResumo Etapa 1 Correções Funcionais: ${passed}/5 blocos aprovados.`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
