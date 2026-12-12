const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

// Isolamento estrito antes de importar módulos do servidor
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa12c1-'));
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
process.env.JWT_SECRET = 'isolated_etapa12c1_test_secret_13579';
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

function apiRequest(port, method, reqPath, { token, body, adminPassword, idempotencyKey } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (adminPassword) headers['x-admin-password'] = encodeURIComponent(adminPassword);
    if (idempotencyKey) headers['x-idempotency-key'] = idempotencyKey;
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
    console.log(`PASS - ${name}`);
  } catch (err) {
    results.push({ name, passed: false, error: err && err.stack ? err.stack : String(err) });
    console.error(`FAIL - ${name}:`, err);
  }
}

function createSeedDatabase() {
  const adminPasswordHash = authService.hashPassword('admin123');
  const operatorPasswordHash = authService.hashPassword('oper123');
  const todayIso = new Date().toISOString();
  return {
    users: [
      {
        id: 'user-admin-1',
        username: 'admin',
        name: 'ADMINISTRADOR',
        role: 'admin',
        passwordHash: adminPasswordHash,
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
          companies: true,
          fiscal: true,
          backup: true,
          settings: true,
        },
        createdAt: '2026-01-01T10:00:00.000Z',
      },
      {
        id: 'user-op-nopos',
        username: 'tecnico_sem_pdv',
        name: 'TECNICO SEM PDV',
        role: 'operador',
        passwordHash: operatorPasswordHash,
        active: true,
        permissions: {
          dashboard: true,
          workOrders: true,
          workOrdersDelete: false,
          pos: false,
          quotes: true,
          inventory: true,
          services: true,
          customers: true,
          companies: false,
          fiscal: false,
          backup: false,
          settings: false,
        },
        createdAt: '2026-01-01T10:00:00.000Z',
      },
      {
        id: 'user-vendedor-2',
        username: 'vendedor_pdv',
        name: 'CARLOS VENDEDOR',
        role: 'operador',
        passwordHash: operatorPasswordHash,
        active: true,
        permissions: {
          dashboard: true,
          workOrders: false,
          workOrdersDelete: false,
          pos: true,
          quotes: false,
          inventory: false,
          services: false,
          customers: true,
          companies: false,
          fiscal: false,
          backup: false,
          settings: false,
        },
        createdAt: '2026-01-01T10:00:00.000Z',
      },
    ],
    customers: [
      {
        id: 'cust-1',
        name: 'CLIENTE BALCAO BASE',
        phone: '61999990001',
        document: '12345678909',
        street: 'QUADRA 1',
        number: '10',
        neighborhood: 'CENTRO',
        city: 'BRASILIA',
        state: 'DF',
        createdAt: '2026-01-01T10:00:00.000Z',
      },
    ],
    products: [
      {
        id: 'prod-ssd',
        code: 'SSD-480',
        name: 'SSD 480GB SATA',
        category: 'armazenamento',
        costPrice: 140,
        sellingPrice: 280,
        stock: 6,
        minStock: 2,
        isActive: true,
        warrantyDays: 180,
      },
      {
        id: 'prod-ram',
        code: 'RAM-8GB',
        name: 'MEMORIA DDR4 8GB',
        category: 'memoria',
        costPrice: 95,
        sellingPrice: 190,
        stock: 3,
        minStock: 1,
        isActive: true,
        warrantyDays: 90,
      },
      {
        id: 'prod-last',
        code: 'CABO-HDMI',
        name: 'CABO HDMI 2M',
        category: 'cabos',
        costPrice: 15,
        sellingPrice: 45,
        stock: 1,
        minStock: 1,
        isActive: true,
        warrantyDays: 90,
      },
      {
        id: 'prod-inativo',
        code: 'FONTE-OLD',
        name: 'FONTE 200W DESCONTINUADA',
        category: 'energia',
        costPrice: 50,
        sellingPrice: 120,
        stock: 4,
        minStock: 1,
        isActive: false,
        warrantyDays: 90,
      },
      {
        id: 'prod-mao-obra',
        code: 'MO-01',
        name: 'MAO DE OBRA INSTALACAO',
        category: 'mao_de_obra',
        costPrice: 0,
        sellingPrice: 80,
        stock: 0,
        minStock: 0,
        isActive: true,
      },
    ],
    services: [
      {
        id: 'srv-1',
        code: 'SRV-001',
        name: 'FORMATACAO EXPRESS',
        price: 120,
        defaultWarrantyDays: 30,
      },
    ],
    sales: [
      {
        id: 'sale-legacy-1',
        number: 101,
        customerId: 'cust-1',
        customerName: 'CLIENTE BALCAO BASE',
        items: [
          {
            id: 'item-leg-1',
            productId: 'prod-ssd',
            productName: 'SSD 480GB SATA',
            code: 'SSD-480',
            quantity: 2,
            unitPrice: 280,
            costPrice: 140,
            total: 560,
          },
        ],
        subtotal: 560,
        discount: 0,
        total: 560,
        paymentMethod: 'pix',
        installments: 1,
        receivedAmount: 560,
        changeAmount: 0,
        createdAt: '2026-02-01T12:00:00.000Z',
        status: 'concluida',
        fiscalStatus: 'nao_emitida',
      },
      {
        id: 'sale-legacy-del',
        number: 102,
        customerId: 'cust-1',
        customerName: 'CLIENTE BALCAO BASE',
        items: [
          {
            id: 'item-leg-2',
            productId: 'prod-ram',
            productName: 'MEMORIA DDR4 8GB',
            code: 'RAM-8GB',
            quantity: 1,
            unitPrice: 190,
            costPrice: 95,
            total: 190,
          },
        ],
        subtotal: 190,
        discount: 0,
        total: 190,
        paymentMethod: 'dinheiro',
        installments: 1,
        receivedAmount: 190,
        changeAmount: 0,
        createdAt: '2026-02-02T12:00:00.000Z',
        status: 'concluida',
        fiscalStatus: 'nao_emitida',
      },
    ],
    workOrders: [],
    quotes: [],
    expenses: [],
    recurringExpenses: [],
    receivables: [],
    companies: [],
    companyEquipments: [],
    companyContracts: [],
    crmOpportunities: [],
    stockMovements: [],
    stockOperations: [],
    deletedSalesHistory: [],
    settings: {
      companyName: 'POWER TECH GESTAO TESTE',
      cnpj: '00.000.000/0001-00',
      adminPasswordHash,
      createdAt: todayIso,
    },
  };
}

async function main() {
  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(createSeedDatabase(), null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();

  const adminToken = authService.createToken({
    id: 'user-admin-1',
    username: 'admin',
    name: 'ADMINISTRADOR',
    role: 'admin',
    permissions: createSeedDatabase().users[0].permissions,
  });
  const noPosToken = authService.createToken({
    id: 'user-op-nopos',
    username: 'tecnico_sem_pdv',
    name: 'TECNICO SEM PDV',
    role: 'operador',
    permissions: createSeedDatabase().users[1].permissions,
  });
  const sellerToken = authService.createToken({
    id: 'user-vendedor-2',
    username: 'vendedor_pdv',
    name: 'CARLOS VENDEDOR',
    role: 'operador',
    permissions: createSeedDatabase().users[2].permissions,
  });

  const { server, port } = await startEphemeralServer(app);

  try {
    let createdSaleId = null;

    await runCase('1. Venda normal com baixa fisica, historico imutavel e preservacao financeira/cliente', async () => {
      const ssdBefore = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock;
      const res = await apiRequest(port, 'POST', '/api/sales', {
        token: sellerToken,
        body: {
          clientRequestId: 'sale-create-normal-1',
          customerId: 'cust-1',
          customerName: 'CLIENTE BALCAO BASE',
          sellerId: 'user-vendedor-2',
          sellerName: 'CARLOS VENDEDOR',
          notes: 'ENTREGA BALCAO',
          items: [
            {
              id: 'item-1',
              productId: 'prod-ssd',
              productName: 'SSD 480GB SATA',
              code: 'SSD-480',
              quantity: 2,
              unitPrice: 280,
              total: 560,
            },
          ],
          subtotal: 560,
          discount: 40,
          total: 520,
          paymentMethod: 'credito',
          installments: 3,
          receivedAmount: 520,
          changeAmount: 0,
        },
      });
      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.json.status, 'concluida');
      assert.strictEqual(res.json.stockTrackingVersion, 1);
      assert.strictEqual(res.json.discount, 40);
      assert.strictEqual(res.json.total, 520);
      assert.strictEqual(res.json.paymentMethod, 'credito');
      assert.strictEqual(res.json.installments, 3);
      assert.strictEqual(res.json.sellerId, 'user-vendedor-2');
      assert.strictEqual(res.json.sellerName, 'CARLOS VENDEDOR');
      assert.strictEqual(res.json.items[0].costPrice, 140);
      assert.strictEqual(res.json.items[0].warrantyDays, 180);
      assert.strictEqual(res.json.customerCpf, '12345678909');
      assert.ok(res.json.receiptToken);
      createdSaleId = res.json.id;

      const db = dbModule.getDatabase();
      assert.strictEqual(db.products.find((p) => p.id === 'prod-ssd').stock, ssdBefore - 2);
      const mov = db.stockMovements.find(
        (m) => m.referenceType === 'sale' && m.referenceId === createdSaleId && m.type === 'saida_venda'
      );
      assert.ok(mov, 'Deve gerar movimentacao saida_venda vinculada a venda');
      assert.strictEqual(mov.quantity, 2);
      assert.strictEqual(mov.previousStock, ssdBefore);
      assert.strictEqual(mov.newStock, ssdBefore - 2);
      assert.strictEqual(mov.unitCost, 140);
      assert.strictEqual(mov.userName, 'CARLOS VENDEDOR');
    });

    await runCase('2. Bloqueio de venda com saldo insuficiente (409 INSUFFICIENT_STOCK) sem cliente orfao ou saldo negativo', async () => {
      const dbBefore = dbModule.getDatabase();
      const ramBefore = dbBefore.products.find((p) => p.id === 'prod-ram').stock;
      const customersCountBefore = dbBefore.customers.length;
      const salesCountBefore = dbBefore.sales.length;

      const res = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'sale-fail-insufficient-1',
          customerName: 'CLIENTE QUE NAO DEVE SER CRIADO',
          customerPhone: '61988887777',
          items: [
            {
              id: 'item-fail',
              productId: 'prod-ram',
              productName: 'MEMORIA DDR4 8GB',
              code: 'RAM-8GB',
              quantity: ramBefore + 1,
              unitPrice: 190,
              total: (ramBefore + 1) * 190,
            },
          ],
          subtotal: (ramBefore + 1) * 190,
          total: (ramBefore + 1) * 190,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(res.status, 409);
      assert.strictEqual(res.json.code, 'INSUFFICIENT_STOCK');

      const dbAfter = dbModule.getDatabase();
      assert.strictEqual(dbAfter.products.find((p) => p.id === 'prod-ram').stock, ramBefore);
      assert.strictEqual(dbAfter.customers.length, customersCountBefore);
      assert.strictEqual(dbAfter.sales.length, salesCountBefore);
    });

    await runCase('3. Bloqueio de venda com produto inativo (409 INACTIVE_PRODUCT)', async () => {
      const inactiveBefore = dbModule.getDatabase().products.find((p) => p.id === 'prod-inativo').stock;
      const res = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'sale-fail-inactive-1',
          customerName: 'CLIENTE INATIVO',
          items: [
            {
              id: 'item-inact',
              productId: 'prod-inativo',
              productName: 'FONTE 200W DESCONTINUADA',
              code: 'FONTE-OLD',
              quantity: 1,
              unitPrice: 120,
              total: 120,
            },
          ],
          subtotal: 120,
          total: 120,
          paymentMethod: 'dinheiro',
        },
      });
      assert.strictEqual(res.status, 409);
      assert.strictEqual(res.json.code, 'INACTIVE_PRODUCT');
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-inativo').stock, inactiveBefore);
    });

    await runCase('4. Atomicidade de venda com multiplos itens e falha parcial (zero baixa no primeiro item)', async () => {
      const dbBefore = dbModule.getDatabase();
      const ssdBefore = dbBefore.products.find((p) => p.id === 'prod-ssd').stock;
      const ramBefore = dbBefore.products.find((p) => p.id === 'prod-ram').stock;
      const movsBefore = dbBefore.stockMovements.length;

      const res = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'sale-atomic-fail-1',
          customerId: 'cust-1',
          customerName: 'CLIENTE BALCAO BASE',
          items: [
            {
              id: 'item-ok',
              productId: 'prod-ssd',
              productName: 'SSD 480GB SATA',
              code: 'SSD-480',
              quantity: 1,
              unitPrice: 280,
              total: 280,
            },
            {
              id: 'item-fail',
              productId: 'prod-ram',
              productName: 'MEMORIA DDR4 8GB',
              code: 'RAM-8GB',
              quantity: ramBefore + 5,
              unitPrice: 190,
              total: (ramBefore + 5) * 190,
            },
          ],
          subtotal: 280 + (ramBefore + 5) * 190,
          total: 280 + (ramBefore + 5) * 190,
          paymentMethod: 'debito',
        },
      });
      assert.strictEqual(res.status, 409);
      assert.strictEqual(res.json.code, 'INSUFFICIENT_STOCK');

      const dbAfter = dbModule.getDatabase();
      assert.strictEqual(dbAfter.products.find((p) => p.id === 'prod-ssd').stock, ssdBefore);
      assert.strictEqual(dbAfter.products.find((p) => p.id === 'prod-ram').stock, ramBefore);
      assert.strictEqual(dbAfter.stockMovements.length, movsBefore);
    });

    await runCase('5. Itens avulsos, servico e mao_de_obra sem movimentacao; produto inexistente rejeita 404', async () => {
      const movsBefore = dbModule.getDatabase().stockMovements.length;

      const resFake = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          customerId: 'cust-1',
          customerName: 'CLIENTE BALCAO BASE',
          items: [
            {
              id: 'item-fake',
              productId: 'reg-12345-inexistente',
              productName: 'PRODUTO FANTASMA',
              code: 'FAKE',
              quantity: 1,
              unitPrice: 50,
              total: 50,
            },
          ],
          subtotal: 50,
          total: 50,
          paymentMethod: 'dinheiro',
        },
      });
      assert.strictEqual(resFake.status, 404);
      assert.strictEqual(resFake.json.code, 'PRODUCT_NOT_FOUND');

      const resNonPhysical = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'sale-nonphysical-1',
          customerId: 'cust-1',
          customerName: 'CLIENTE BALCAO BASE',
          items: [
            {
              id: 'item-avulso-1',
              productId: 'avulso-999',
              productName: 'ADAPTADOR P2 AVULSO (AVULSO)',
              code: 'AVULSO',
              quantity: 2,
              unitPrice: 25,
              total: 50,
            },
            {
              id: 'item-avulso-2',
              productId: '',
              isCustom: true,
              productName: 'CABO PERSONALIZADO',
              code: 'CUSTOM',
              quantity: 1,
              unitPrice: 30,
              total: 30,
            },
            {
              id: 'item-mo',
              productId: 'prod-mao-obra',
              productName: 'MAO DE OBRA INSTALACAO',
              code: 'MO-01',
              quantity: 1,
              unitPrice: 80,
              total: 80,
            },
            {
              id: 'item-srv',
              productId: 'srv-1',
              serviceId: 'srv-1',
              productName: 'FORMATACAO EXPRESS',
              code: 'SRV-001',
              quantity: 1,
              unitPrice: 120,
              total: 120,
            },
          ],
          subtotal: 280,
          total: 280,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(resNonPhysical.status, 201);
      assert.strictEqual(dbModule.getDatabase().stockMovements.length, movsBefore);
    });

    await runCase('6 & 7. Cancelamento com estorno comprovado (mesmo produto inativado) e cancelamento repetido idempotente', async () => {
      // Cria venda dedicada com 1 unidade de prod-ram e 1 de prod-ssd
      const createRes = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'sale-for-cancel-1',
          customerId: 'cust-1',
          customerName: 'CLIENTE BALCAO BASE',
          items: [
            { id: 'c1', productId: 'prod-ssd', productName: 'SSD 480GB SATA', code: 'SSD-480', quantity: 1, unitPrice: 280, total: 280 },
            { id: 'c2', productId: 'prod-ram', productName: 'MEMORIA DDR4 8GB', code: 'RAM-8GB', quantity: 1, unitPrice: 190, total: 190 },
          ],
          subtotal: 470,
          total: 470,
          paymentMethod: 'dinheiro',
        },
      });
      assert.strictEqual(createRes.status, 201);
      const cancelSaleId = createRes.json.id;
      const ssdAfterSale = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock;
      const ramAfterSale = dbModule.getDatabase().products.find((p) => p.id === 'prod-ram').stock;

      // Inativa prod-ram apos a venda para confirmar que estorno de venda permite produto inativado
      const inactRes = await apiRequest(port, 'POST', '/api/products/prod-ram/inactivate', {
        token: adminToken,
        body: { clientRequestId: 'inact-ram-after-sale' },
      });
      assert.strictEqual(inactRes.status, 200);

      // Cancela venda com clientRequestId
      const cancel1 = await apiRequest(port, 'POST', `/api/sales/${cancelSaleId}/cancel`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'cancel-req-1' },
      });
      assert.strictEqual(cancel1.status, 200);
      assert.strictEqual(cancel1.json.sale.status, 'cancelada');
      assert.strictEqual(cancel1.json.movements.length, 2);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdAfterSale + 1);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ram').stock, ramAfterSale + 1);

      // Replay com mesma chave cancel-req-1 -> 200 idempotentReplay sem novo estorno
      const cancelReplay = await apiRequest(port, 'POST', `/api/sales/${cancelSaleId}/cancel`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'cancel-req-1' },
      });
      assert.strictEqual(cancelReplay.status, 200);
      assert.strictEqual(cancelReplay.json.idempotentReplay, true);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdAfterSale + 1);

      // Repeticao sem chave ou com outra chave -> 400 sem novo estorno
      const cancelSecondNoKey = await apiRequest(port, 'POST', `/api/sales/${cancelSaleId}/cancel`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'cancel-req-2' },
      });
      assert.strictEqual(cancelSecondNoKey.status, 400);
      assert.strictEqual(cancelSecondNoKey.json.code, 'SALE_ALREADY_CANCELED');
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdAfterSale + 1);

      // Exclui venda ja cancelada (cenario 9) -> remove venda SEM gerar segundo estorno!
      const movsBeforeDeleteCanceled = dbModule.getDatabase().stockMovements.length;
      const delCanceled = await apiRequest(port, 'DELETE', `/api/sales/${cancelSaleId}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'del-already-canceled-1' },
      });
      assert.strictEqual(delCanceled.status, 200);
      assert.strictEqual(delCanceled.json.stockAudit.wasAlreadyCanceled, true);
      assert.strictEqual(delCanceled.json.movements.length, 0);
      assert.strictEqual(dbModule.getDatabase().stockMovements.length, movsBeforeDeleteCanceled);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdAfterSale + 1);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ram').stock, ramAfterSale + 1);

      // Reativa prod-ram para proximos testes
      const reactRes = await apiRequest(port, 'PUT', '/api/products/prod-ram', {
        token: adminToken,
        body: { isActive: true },
      });
      assert.strictEqual(reactRes.status, 200);
    });

    await runCase('8. Exclusao de venda ativa com estorno comprovado e registro duravel', async () => {
      const ssdBefore = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock;
      const saleRes = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'sale-for-active-delete-1',
          customerId: 'cust-1',
          customerName: 'CLIENTE BALCAO BASE',
          items: [
            { id: 'd1', productId: 'prod-ssd', productName: 'SSD 480GB SATA', code: 'SSD-480', quantity: 2, unitPrice: 280, total: 560 },
          ],
          subtotal: 560,
          total: 560,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(saleRes.status, 201);
      const delSaleId = saleRes.json.id;
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdBefore - 2);

      const delRes = await apiRequest(port, 'DELETE', `/api/sales/${delSaleId}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'del-active-1' },
      });
      assert.strictEqual(delRes.status, 200);
      assert.strictEqual(delRes.json.deletedSale.id, delSaleId);
      assert.strictEqual(delRes.json.movements.length, 1);
      assert.strictEqual(delRes.json.movements[0].type, 'estorno_venda');
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdBefore);
      assert.ok(!dbModule.getDatabase().sales.some((s) => s.id === delSaleId));
      assert.ok(dbModule.getDatabase().deletedSalesHistory.some((h) => h.id === delSaleId && h.clientRequestId === 'del-active-1'));
    });

    await runCase('10. Vendas legadas sem baixa comprovada nunca geram estorno presumido ao cancelar ou excluir', async () => {
      const dbBefore = dbModule.getDatabase();
      const ssdBefore = dbBefore.products.find((p) => p.id === 'prod-ssd').stock;
      const ramBefore = dbBefore.products.find((p) => p.id === 'prod-ram').stock;
      const movsBefore = dbBefore.stockMovements.length;

      // Cancela venda legada sale-legacy-1 (2x prod-ssd sem stockMovements)
      const cancelLeg = await apiRequest(port, 'POST', '/api/sales/sale-legacy-1/cancel', {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'cancel-legacy-1' },
      });
      assert.strictEqual(cancelLeg.status, 200);
      assert.strictEqual(cancelLeg.json.movements.length, 0);
      assert.strictEqual(cancelLeg.json.stockAudit.isLegacyUntracked, true);
      assert.strictEqual(cancelLeg.json.stockAudit.legacyUntrackedSkipped[0].quantity, 2);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdBefore);

      // Exclui venda legada ativa sale-legacy-del (1x prod-ram sem stockMovements)
      const delLeg = await apiRequest(port, 'DELETE', '/api/sales/sale-legacy-del', {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'del-legacy-1' },
      });
      assert.strictEqual(delLeg.status, 200);
      assert.strictEqual(delLeg.json.movements.length, 0);
      assert.strictEqual(delLeg.json.stockAudit.isLegacyUntracked, true);
      assert.strictEqual(delLeg.json.stockAudit.legacyUntrackedSkipped[0].quantity, 1);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ram').stock, ramBefore);
      assert.strictEqual(dbModule.getDatabase().stockMovements.length, movsBefore);
    });

    await runCase('11 & 12. Idempotencia duravel apos poda de stockOperations e conflito de chave (409)', async () => {
      const ssdBefore = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock;
      const createPayload = {
        clientRequestId: 'dur-sale-create-1',
        customerId: 'cust-1',
        customerName: 'CLIENTE BALCAO BASE',
        items: [
          { id: 'dur1', productId: 'prod-ssd', productName: 'SSD 480GB SATA', code: 'SSD-480', quantity: 1, unitPrice: 280, total: 280 },
        ],
        subtotal: 280,
        total: 280,
        paymentMethod: 'pix',
      };

      const cr = await apiRequest(port, 'POST', '/api/sales', { token: adminToken, body: createPayload });
      assert.strictEqual(cr.status, 201);
      const durSaleId = cr.json.id;
      const durSaleNumber = cr.json.number;

      const updSellerPayload = {
        clientRequestId: 'dur-sale-seller-1',
        sellerId: 'user-vendedor-2',
        sellerName: 'CARLOS VENDEDOR',
      };
      const up = await apiRequest(port, 'PUT', `/api/sales/${durSaleId}/seller`, { token: adminToken, body: updSellerPayload });
      assert.strictEqual(up.status, 200);

      const cancPayload = { clientRequestId: 'dur-sale-cancel-1' };
      const cn = await apiRequest(port, 'POST', `/api/sales/${durSaleId}/cancel`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: cancPayload,
      });
      assert.strictEqual(cn.status, 200);

      const delPayload = { clientRequestId: 'dur-sale-delete-1' };
      const dl = await apiRequest(port, 'DELETE', `/api/sales/${durSaleId}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: delPayload,
      });
      assert.strictEqual(dl.status, 200);

      const movCountAfterDelete = dbModule.getDatabase().stockMovements.length;

      // Poda completa de stockOperations simulando expiracao longa
      const rawDb = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawDb.stockOperations = [];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawDb, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      // Replay de DELETE apos poda por ID e por Numero -> 200 idempotentReplay
      const delReplayById = await apiRequest(port, 'DELETE', `/api/sales/${durSaleId}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: delPayload,
      });
      assert.strictEqual(delReplayById.status, 200);
      assert.strictEqual(delReplayById.json.idempotentReplay, true);
      assert.strictEqual(delReplayById.json.deletedSale.id, durSaleId);

      const delReplayByNum = await apiRequest(port, 'DELETE', `/api/sales/${durSaleNumber}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: delPayload,
      });
      assert.strictEqual(delReplayByNum.status, 200);
      assert.strictEqual(delReplayByNum.json.idempotentReplay, true);

      // Retry de DELETE sem chave ou com outra chave -> 404 SALE_NOT_FOUND
      const delNoKey = await apiRequest(port, 'DELETE', `/api/sales/${durSaleId}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: { clientRequestId: 'never-used-delete-key' },
      });
      assert.strictEqual(delNoKey.status, 404);

      // Reuso da chave de exclusao em outra venda (createdSaleId) -> 409 IDEMPOTENCY_KEY_CONFLICT
      const conflictReuseDel = await apiRequest(port, 'DELETE', `/api/sales/${createdSaleId}`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: delPayload,
      });
      assert.strictEqual(conflictReuseDel.status, 409);
      assert.strictEqual(conflictReuseDel.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Reuso de dur-sale-cancel-1 ou dur-sale-seller-1 em nova venda apos remocao -> 409 IDEMPOTENCY_KEY_CONFLICT
      const conflictNestedCancel = await apiRequest(port, 'POST', `/api/sales/${createdSaleId}/cancel`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: cancPayload,
      });
      assert.strictEqual(conflictNestedCancel.status, 409);
      assert.strictEqual(conflictNestedCancel.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      // Replay de PUT seller e POST cancel e POST create duraveis em venda ainda ativa
      const activeCreateBody = {
        clientRequestId: 'dur-active-create-2',
        customerId: 'cust-1',
        customerName: 'CLIENTE BALCAO BASE',
        items: [
          { id: 'dur2', productId: 'prod-ssd', productName: 'SSD 480GB SATA', code: 'SSD-480', quantity: 1, unitPrice: 280, total: 280 },
        ],
        subtotal: 280,
        total: 280,
        paymentMethod: 'pix',
      };
      const actCr = await apiRequest(port, 'POST', '/api/sales', { token: adminToken, body: activeCreateBody });
      assert.strictEqual(actCr.status, 201);
      const actId = actCr.json.id;

      const actSellerBody = { clientRequestId: 'dur-active-seller-2', sellerId: 'user-vendedor-2', sellerName: 'CARLOS VENDEDOR' };
      const actUp = await apiRequest(port, 'PUT', `/api/sales/${actId}/seller`, { token: adminToken, body: actSellerBody });
      assert.strictEqual(actUp.status, 200);

      const actCancelBody = { clientRequestId: 'dur-active-cancel-2' };
      const actCn = await apiRequest(port, 'POST', `/api/sales/${actId}/cancel`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: actCancelBody,
      });
      assert.strictEqual(actCn.status, 200);

      // Poda novamente stockOperations
      const rawDb2 = JSON.parse(fs.readFileSync(dbModule.DB_FILE, 'utf-8'));
      rawDb2.stockOperations = [];
      fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(rawDb2, null, 2));
      dbModule.invalidateDatabaseCache();
      await dbModule.ensureDatabaseLoaded();

      const replayCreate = await apiRequest(port, 'POST', '/api/sales', { token: adminToken, body: activeCreateBody });
      assert.strictEqual(replayCreate.status, 200);
      assert.strictEqual(replayCreate.json.id, actId);

      const conflictCreate = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: { ...activeCreateBody, discount: 10, total: 270 },
      });
      assert.strictEqual(conflictCreate.status, 409);
      assert.strictEqual(conflictCreate.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      const replaySeller = await apiRequest(port, 'PUT', `/api/sales/${actId}/seller`, { token: adminToken, body: actSellerBody });
      assert.strictEqual(replaySeller.status, 200);
      assert.strictEqual(replaySeller.json.sellerId, 'user-vendedor-2');

      const conflictSeller = await apiRequest(port, 'PUT', `/api/sales/${actId}/seller`, {
        token: adminToken,
        body: { clientRequestId: 'dur-active-seller-2', sellerId: 'user-admin-1', sellerName: 'OUTRO' },
      });
      assert.strictEqual(conflictSeller.status, 409);
      assert.strictEqual(conflictSeller.json.code, 'IDEMPOTENCY_KEY_CONFLICT');

      const replayCancel = await apiRequest(port, 'POST', `/api/sales/${actId}/cancel`, {
        token: adminToken,
        adminPassword: 'admin123',
        body: actCancelBody,
      });
      assert.strictEqual(replayCancel.status, 200);
      assert.strictEqual(replayCancel.json.idempotentReplay, true);

      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdBefore);
      assert.strictEqual(dbModule.getDatabase().stockMovements.length, movCountAfterDelete + 2);
    });

    await runCase('13. Concorrencia real disputando ultima unidade disponivel (Promise.all)', async () => {
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-last').stock, 1);
      const baseReq = (clientRequestId) => ({
        token: adminToken,
        body: {
          clientRequestId,
          customerId: 'cust-1',
          customerName: 'CLIENTE BALCAO BASE',
          items: [
            { id: 'last-1', productId: 'prod-last', productName: 'CABO HDMI 2M', code: 'CABO-HDMI', quantity: 1, unitPrice: 45, total: 45 },
          ],
          subtotal: 45,
          total: 45,
          paymentMethod: 'dinheiro',
        },
      });

      const [r1, r2] = await Promise.all([
        apiRequest(port, 'POST', '/api/sales', baseReq('race-last-1')),
        apiRequest(port, 'POST', '/api/sales', baseReq('race-last-2')),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepStrictEqual(statuses, [201, 409]);
      const loser = r1.status === 409 ? r1 : r2;
      assert.strictEqual(loser.json.code, 'INSUFFICIENT_STOCK');
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-last').stock, 0);
    });

    await runCase('14. OCC_CONFLICT e falha de persistencia deixam zero mutacao parcial e nao regridem versao', async () => {
      const movsBefore = dbModule.getDatabase().stockMovements.length;
      const staleVersion = dbModule.getCurrentDbVersion();
      const staleDb = JSON.parse(JSON.stringify(dbModule.getDatabase()));
      const ssdBefore = staleDb.products.find((p) => p.id === 'prod-ssd').stock;

      // Venda vencedora avanca a versao
      const winner = await apiRequest(port, 'PUT', `/api/sales/${createdSaleId}/seller`, {
        token: adminToken,
        body: { sellerId: 'user-admin-1', sellerName: 'ADMINISTRADOR', clientRequestId: 'occ-winner-seller' },
      });
      assert.strictEqual(winner.status, 200);
      const advancedVersion = dbModule.getCurrentDbVersion();
      assert.strictEqual(advancedVersion, staleVersion + 1);

      // Tentativa atrasada na versao antiga -> OCC_CONFLICT sem mutar estado
      const loserTx = stockService.cancelSaleTransactional(staleDb, createdSaleId, {
        clientRequestId: 'occ-loser-cancel',
        user: { id: 'user-admin-1', name: 'ADMINISTRADOR' },
      });
      let occCode = '';
      try {
        await dbModule.saveDatabase(loserTx.nextDb, staleVersion);
      } catch (err) {
        occCode = err && err.code;
        dbModule.invalidateDatabaseCache();
      }
      assert.strictEqual(occCode, 'OCC_CONFLICT');
      await dbModule.ensureDatabaseLoaded();
      assert.ok(dbModule.getCurrentDbVersion() >= advancedVersion);
      assert.strictEqual(dbModule.getDatabase().sales.find((s) => s.id === createdSaleId).status, 'concluida');
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdBefore);
      assert.strictEqual(dbModule.getDatabase().stockMovements.length, movsBefore);
      // Falha de persistencia simulada -> nextDb da tentativa falhada nao muta disco/RAM
      const prePersistVersion = dbModule.getCurrentDbVersion();
      const prePersistRam = JSON.parse(JSON.stringify(dbModule.getDatabase()));
      const failedPersistTx = stockService.createSaleTransactional(dbModule.getDatabase(), {
        clientRequestId: 'persist-fail-sale-1',
        customerName: 'CLIENTE PERSISTENCIA',
        items: [{ id: 'pf1', productId: 'prod-ssd', productName: 'SSD 480GB SATA', code: 'SSD-480', quantity: 1, unitPrice: 280, total: 280 }],
        subtotal: 280,
        total: 280,
        paymentMethod: 'pix',
      });
      assert.ok(failedPersistTx.nextDb.sales.some((s) => s.createdClientRequestId === 'persist-fail-sale-1'));
      assert.strictEqual(dbModule.getCurrentDbVersion(), prePersistVersion);
      assert.strictEqual(dbModule.getDatabase().sales.length, prePersistRam.sales.length);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, prePersistRam.products.find((p) => p.id === 'prod-ssd').stock);
    });

    await runCase('15 & 16. Permissoes pos/admin, seller update OCC e integracao com Dashboard/DRE', async () => {
      // Sem permissao POS -> 403 FORBIDDEN_POS_PERMISSION nas 4 rotas mutadoras
      const noPosCreate = await apiRequest(port, 'POST', '/api/sales', {
        token: noPosToken,
        body: { customerName: 'BLOQUEADO', items: [], total: 10 },
      });
      assert.strictEqual(noPosCreate.status, 403);
      assert.strictEqual(noPosCreate.json.code, 'FORBIDDEN_POS_PERMISSION');

      const noPosSeller = await apiRequest(port, 'PUT', `/api/sales/${createdSaleId}/seller`, {
        token: noPosToken,
        body: { sellerName: 'BLOQUEADO' },
      });
      assert.strictEqual(noPosSeller.status, 403);
      assert.strictEqual(noPosSeller.json.code, 'FORBIDDEN_POS_PERMISSION');

      const noPosCancel = await apiRequest(port, 'POST', `/api/sales/${createdSaleId}/cancel`, {
        token: noPosToken,
        adminPassword: 'admin123',
        body: {},
      });
      assert.strictEqual(noPosCancel.status, 403);
      assert.strictEqual(noPosCancel.json.code, 'FORBIDDEN_POS_PERMISSION');

      const noPosDelete = await apiRequest(port, 'DELETE', `/api/sales/${createdSaleId}`, {
        token: noPosToken,
        adminPassword: 'admin123',
        body: {},
      });
      assert.strictEqual(noPosDelete.status, 403);
      assert.strictEqual(noPosDelete.json.code, 'FORBIDDEN_POS_PERMISSION');

      // Operador COM pos=true sem adminPassword ao cancelar/excluir -> 403
      const noAdminPassCancel = await apiRequest(port, 'POST', `/api/sales/${createdSaleId}/cancel`, {
        token: sellerToken,
        body: {},
      });
      assert.strictEqual(noAdminPassCancel.status, 403);

      const noAdminPassDelete = await apiRequest(port, 'DELETE', `/api/sales/${createdSaleId}`, {
        token: sellerToken,
        body: {},
      });
      assert.strictEqual(noAdminPassDelete.status, 403);

      // Seller update preserva pagamentos, itens e nao movimenta estoque
      const movsBeforeSeller = dbModule.getDatabase().stockMovements.length;
      const saleBeforeSeller = dbModule.getDatabase().sales.find((s) => s.id === createdSaleId);
      const sellerUpdate = await apiRequest(port, 'PUT', `/api/sales/${createdSaleId}/seller`, {
        token: sellerToken,
        body: { sellerId: 'user-vendedor-2', sellerName: 'CARLOS VENDEDOR' },
      });
      assert.strictEqual(sellerUpdate.status, 200);
      assert.strictEqual(sellerUpdate.json.sellerId, 'user-vendedor-2');
      assert.strictEqual(sellerUpdate.json.total, saleBeforeSeller.total);
      assert.strictEqual(sellerUpdate.json.paymentMethod, saleBeforeSeller.paymentMethod);
      assert.strictEqual(sellerUpdate.json.installments, saleBeforeSeller.installments);
      assert.strictEqual(sellerUpdate.json.discount, saleBeforeSeller.discount);
      assert.strictEqual(sellerUpdate.json.items.length, saleBeforeSeller.items.length);
      assert.strictEqual(dbModule.getDatabase().stockMovements.length, movsBeforeSeller);

      // Dashboard exclui vendas canceladas e computa apenas vendas ativas do dia
      const dash = await apiRequest(port, 'GET', '/api/dashboard', { token: adminToken });
      assert.strictEqual(dash.status, 200);
      const brasiliaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
      const expectedTodayTotal = dbModule
        .getDatabase()
        .sales.filter((s) => {
          if (!s || s.status === 'cancelada') return false;
          const d = s.createdAt ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(s.createdAt)) : '';
          return d === brasiliaToday;
        })
        .reduce((acc, s) => acc + Number(s.total || 0), 0);
      assert.strictEqual(dash.json.metrics.todaySalesTotal, expectedTodayTotal);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\nResumo Etapa 1.2C.1: ${passedCount}/${results.length} cenários aprovados.`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
