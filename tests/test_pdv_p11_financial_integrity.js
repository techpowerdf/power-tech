const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const { rolldown } = require('rolldown');

const ROOT = path.resolve(__dirname, '..');
const rootRequire = createRequire(path.join(ROOT, 'package.json'));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-pdv-p11-'));

for (const key of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
  'PGHOST',
  'PGUSER',
  'PGDATABASE',
  'PGPASSWORD',
]) {
  delete process.env[key];
}

process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_pdv_p11_financial_secret_13579';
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

function apiRequest(port, method, reqPath, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = raw;
          try {
            parsed = JSON.parse(raw);
          } catch {}
          resolve({ status: res.statusCode, json: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function bundleEntry(entryRelPath) {
  const outDir = path.join(tempDir, 'bundle_' + path.basename(entryRelPath, path.extname(entryRelPath)));
  const bundle = await rolldown({
    input: path.join(ROOT, entryRelPath),
  });
  await bundle.write({
    dir: outDir,
    format: 'cjs',
  });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const code = fs.readFileSync(filePath, 'utf8');
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: rootRequire,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: { location: { origin: 'http://127.0.0.1' } },
    URLSearchParams,
    __filename: filePath,
    __dirname: outDir,
    console,
    process,
    Buffer,
    setTimeout,
    clearTimeout,
  });
  return mod.exports;
}

async function main() {
  const adminPasswordHash = authService.hashPassword('admin123');
  const initialDb = {
    storeSettings: {
      storeName: 'Power Tech Teste P1.1',
      tradeName: 'Power Tech',
      adminPasswordHash,
    },
    users: [
      {
        id: 'user-admin-1',
        username: 'admin',
        name: 'Administrador Teste',
        role: 'admin',
        active: true,
        passwordHash: adminPasswordHash,
        permissions: {
          dashboard: true,
          pos: true,
          inventory: true,
          services: true,
          financial: true,
        },
        createdAt: new Date().toISOString(),
      },
    ],
    sellers: [
      { id: 'seller-1', name: 'Carlos Vendedor', active: true },
    ],
    customers: [
      { id: 'cust-1', name: 'CLIENTE BALCAO BASE', phone: '61999990000' },
    ],
    products: [
      {
        id: 'prod-ssd',
        code: 'SSD-480',
        name: 'SSD 480GB SATA',
        category: 'pecas',
        brand: 'KINGSTON',
        costPrice: 140,
        sellingPrice: 19.99,
        stock: 20,
        minStock: 2,
        unit: 'UN',
        isActive: true,
      },
      {
        id: 'prod-cabo',
        code: 'CABO-01',
        name: 'CABO ADAPTADOR P2',
        category: 'cabos',
        brand: 'GENERICO',
        costPrice: 1,
        sellingPrice: 3.33,
        stock: 20,
        minStock: 2,
        unit: 'UN',
        isActive: true,
      },
    ],
    services: [
      {
        id: 'srv-1',
        code: 'SRV-001',
        name: 'FORMATACAO EXPRESS',
        category: 'formatacao',
        costPrice: 20,
        price: 120,
        estimatedHours: 1,
        defaultWarrantyDays: 90,
      },
    ],
    workOrders: [],
    quotes: [],
    sales: [
      {
        id: 'sale-legado-1',
        number: 99,
        customerName: 'VENDA LEGADA PRESERVADA',
        items: [{ id: 'leg-1', productId: 'prod-ssd', productName: 'SSD 480GB SATA', quantity: 1, unitPrice: 100, total: 100 }],
        subtotal: 100,
        discount: 0,
        total: 100,
        paymentMethod: 'dinheiro',
        status: 'concluida',
        createdAt: '2025-01-01T12:00:00.000Z',
      },
    ],
    stockMovements: [],
    stockOperations: [],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialDb, null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();

  const adminToken = authService.createToken(initialDb.users[0]);
  const { server, port } = await startEphemeralServer(app);
  const apiMod = await bundleEntry('src/services/api.ts');
  const posSrc = fs.readFileSync(path.join(ROOT, 'src/views/PosView.tsx'), 'utf8');

  const results = [];
  async function runCase(name, fn) {
    try {
      await fn();
      results.push({ name, passed: true });
      console.log(`PASS - ${name}`);
    } catch (err) {
      results.push({ name, passed: false, error: err?.stack || String(err) });
      console.error(`FAIL - ${name}:`, err);
    }
  }

  function snapshotState() {
    const db = dbModule.getDatabase();
    return {
      version: dbModule.getCurrentDbVersion(),
      salesLen: db.sales.length,
      movsLen: db.stockMovements.length,
      opsLen: db.stockOperations.length,
      custLen: db.customers.length,
      ssdStock: db.products.find((p) => p.id === 'prod-ssd').stock,
      caboStock: db.products.find((p) => p.id === 'prod-cabo').stock,
    };
  }

  try {
    await runCase('1. Rejeita carrinho vazio com 400 EMPTY_SALE_CART sem mutar estado', async () => {
      const before = snapshotState();
      const res = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-empty-cart-1',
          customerName: 'NOVO CLIENTE QUE NAO PODE SER CRIADO',
          items: [],
          subtotal: 0,
          total: 0,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.json.code, 'EMPTY_SALE_CART');
      assert.deepStrictEqual(snapshotState(), before);
    });

    await runCase('2. Rejeita quantidades invalidas (0, negativa, NaN, booleano, string vazia)', async () => {
      const before = snapshotState();
      for (const badQty of [0, -2, 'NaN', true, '', null]) {
        const res = await apiRequest(port, 'POST', '/api/sales', {
          token: adminToken,
          body: {
            clientRequestId: `p11-bad-qty-${String(badQty)}`,
            items: [{ id: 'i1', productId: 'prod-ssd', quantity: badQty, unitPrice: 10, total: 10 }],
            subtotal: 10,
            total: 10,
          },
        });
        assert.strictEqual(res.status, 400);
        assert.strictEqual(res.json.code, 'INVALID_QUANTITY');
      }
      assert.deepStrictEqual(snapshotState(), before);
    });

    await runCase('3. Rejeita preco unitario negativo ou invalido e aceita unitPrice === 0', async () => {
      const before = snapshotState();
      for (const badPrice of [-10, -0.01, undefined, null, '', true, {}, 'abc']) {
        const res = await apiRequest(port, 'POST', '/api/sales', {
          token: adminToken,
          body: {
            clientRequestId: 'p11-bad-price-1',
            items: [{ id: 'i1', productId: 'prod-ssd', quantity: 1, unitPrice: badPrice }],
            paymentMethod: 'pix',
          },
        });
        assert.strictEqual(res.status, 400);
        assert.strictEqual(res.json.code, 'INVALID_ITEM_PRICE');
      }
      assert.deepStrictEqual(snapshotState(), before);

      // Preço 0 (brinde/cortesia) continua permitido
      const zeroRes = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-zero-price-ok',
          customerId: 'cust-1',
          items: [{ id: 'i0', isCustom: true, productId: '', productName: 'CORTESIA BRINDE', quantity: 1, unitPrice: 0, total: 0 }],
          subtotal: 0,
          discount: 0,
          total: 0,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(zeroRes.status, 201);
      assert.strictEqual(zeroRes.json.total, 0);
    });

    await runCase('4. Rejeita total de item adulterado (400 INVALID_ITEM_TOTAL)', async () => {
      const before = snapshotState();
      const res = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-tamper-item-total',
          items: [{ id: 'i1', productId: 'prod-ssd', quantity: 3, unitPrice: 100, total: 10 }],
          subtotal: 10,
          total: 10,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.json.code, 'INVALID_ITEM_TOTAL');
      assert.deepStrictEqual(snapshotState(), before);
    });

    await runCase('5. Rejeita subtotal adulterado (400 SALE_SUBTOTAL_MISMATCH)', async () => {
      const before = snapshotState();
      const res = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-tamper-subtotal',
          items: [{ id: 'i1', productId: 'prod-ssd', quantity: 2, unitPrice: 100, total: 200 }],
          subtotal: 150,
          discount: 0,
          total: 150,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.json.code, 'SALE_SUBTOTAL_MISMATCH');
      assert.deepStrictEqual(snapshotState(), before);
    });

    await runCase('6 e 7. Rejeita desconto negativo/invalido (INVALID_DISCOUNT) e maior que subtotal (DISCOUNT_EXCEEDS_SUBTOTAL)', async () => {
      const before = snapshotState();
      const negDisc = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-neg-discount',
          items: [{ id: 'i1', productId: 'prod-ssd', quantity: 1, unitPrice: 100, total: 100 }],
          subtotal: 100,
          discount: -5,
          total: 105,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(negDisc.status, 400);
      assert.strictEqual(negDisc.json.code, 'INVALID_DISCOUNT');

      const overDisc = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-over-discount',
          items: [{ id: 'i1', productId: 'prod-ssd', quantity: 1, unitPrice: 100, total: 100 }],
          subtotal: 100,
          discount: 120,
          total: 0,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(overDisc.status, 400);
      assert.strictEqual(overDisc.json.code, 'DISCOUNT_EXCEEDS_SUBTOTAL');
      assert.deepStrictEqual(snapshotState(), before);
    });

    await runCase('8. Rejeita total final adulterado (400 SALE_TOTAL_MISMATCH)', async () => {
      const before = snapshotState();
      const res = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-tamper-total',
          items: [{ id: 'i1', productId: 'prod-ssd', quantity: 2, unitPrice: 100, total: 200 }],
          subtotal: 200,
          discount: 20,
          total: 100,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.json.code, 'SALE_TOTAL_MISMATCH');
      assert.deepStrictEqual(snapshotState(), before);
    });

    await runCase('9. Precisao em centavos, dizimas IEEE-754 e tolerancia maxima de R$ 0,01', async () => {
      // 3 * 19.99 + 3 * 0.10 - 0.30 = 59.97 + 0.30 - 0.30 = 59.97 (evita 0.30000000000000004)
      const okRes = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-cents-precision-1',
          customerId: 'cust-1',
          items: [
            { id: 'cp1', productId: 'prod-ssd', quantity: 3, unitPrice: 19.99, total: 59.97 },
            { id: 'cp2', productId: 'prod-cabo', quantity: 3, unitPrice: 0.1 },
          ],
          subtotal: 60.27,
          discount: 0.3,
          total: 59.97,
          paymentMethod: 'dinheiro',
          receivedAmount: 60,
          changeAmount: 0.03,
        },
      });
      assert.strictEqual(okRes.status, 201);
      assert.strictEqual(okRes.json.subtotal, 60.27);
      assert.strictEqual(okRes.json.discount, 0.3);
      assert.strictEqual(okRes.json.total, 59.97);
      assert.strictEqual(okRes.json.receivedAmount, 60);
      assert.strictEqual(okRes.json.changeAmount, 0.03);
      assert.strictEqual(okRes.json.items[1].total, 0.3);

      // Quantidade fracionaria 1.5 * 3.33 = 4.995 -> servidor calcula 5.00; tolera 4.99 enviado mas grava 5.00
      const roundingOk = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-cents-rounding-1cent',
          customerId: 'cust-1',
          items: [
            { id: 'r1', productId: 'prod-cabo', quantity: 1.5, unitPrice: 3.33, total: 4.99 },
          ],
          subtotal: 4.99,
          discount: 0,
          total: 4.99,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(roundingOk.status, 201);
      assert.strictEqual(roundingOk.json.subtotal, 5);
      assert.strictEqual(roundingOk.json.total, 5);
      assert.strictEqual(roundingOk.json.items[0].total, 5);

      // Divergencia de R$ 0,02 ja deve ser rejeitada
      const beforeReject = snapshotState();
      const rejectTwoCents = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-cents-reject-2cents',
          items: [{ id: 'r2', productId: 'prod-cabo', quantity: 1, unitPrice: 10, total: 10 }],
          subtotal: 10,
          discount: 0,
          total: 9.98,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(rejectTwoCents.status, 400);
      assert.strictEqual(rejectTwoCents.json.code, 'SALE_TOTAL_MISMATCH');
      assert.deepStrictEqual(snapshotState(), beforeReject);
    });

    await runCase('10 e 11. Dinheiro com recebimento insuficiente (inclusive 0) e troco incorreto', async () => {
      const before = snapshotState();

      const lowCash = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-low-cash',
          items: [{ id: 'c1', productId: 'prod-ssd', quantity: 1, unitPrice: 50, total: 50 }],
          subtotal: 50,
          total: 50,
          paymentMethod: 'dinheiro',
          receivedAmount: 40,
          changeAmount: 0,
        },
      });
      assert.strictEqual(lowCash.status, 400);
      assert.strictEqual(lowCash.json.code, 'INSUFFICIENT_RECEIVED_AMOUNT');

      // Bug antigo (0 || total): receivedAmount=0 explicito com total=50 deve rejeitar!
      const zeroCash = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-zero-cash',
          items: [{ id: 'c1', productId: 'prod-ssd', quantity: 1, unitPrice: 50, total: 50 }],
          subtotal: 50,
          total: 50,
          paymentMethod: 'dinheiro',
          receivedAmount: 0,
        },
      });
      assert.strictEqual(zeroCash.status, 400);
      assert.strictEqual(zeroCash.json.code, 'INSUFFICIENT_RECEIVED_AMOUNT');

      const wrongChange = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-wrong-change',
          items: [{ id: 'c1', productId: 'prod-ssd', quantity: 1, unitPrice: 50, total: 50 }],
          subtotal: 50,
          total: 50,
          paymentMethod: 'dinheiro',
          receivedAmount: 100,
          changeAmount: 20,
        },
      });
      assert.strictEqual(wrongChange.status, 400);
      assert.strictEqual(wrongChange.json.code, 'INVALID_CHANGE_AMOUNT');

      const nonCashChange = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-pix-change',
          items: [{ id: 'c1', productId: 'prod-ssd', quantity: 1, unitPrice: 50, total: 50 }],
          subtotal: 50,
          total: 50,
          paymentMethod: 'pix',
          receivedAmount: 50,
          changeAmount: 5,
        },
      });
      assert.strictEqual(nonCashChange.status, 400);
      assert.strictEqual(nonCashChange.json.code, 'INVALID_CHANGE_AMOUNT');
      assert.deepStrictEqual(snapshotState(), before);
    });

    await runCase('12. Parcelamento credito > 12 rejeitado (INVALID_INSTALLMENTS), forma invalida e demais meios mantem 1x', async () => {
      const before = snapshotState();
      const over12 = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-inst-13',
          items: [{ id: 'i1', productId: 'prod-ssd', quantity: 1, unitPrice: 120, total: 120 }],
          subtotal: 120,
          total: 120,
          paymentMethod: 'credito',
          installments: 13,
        },
      });
      assert.strictEqual(over12.status, 400);
      assert.strictEqual(over12.json.code, 'INVALID_INSTALLMENTS');

      const badMethod = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-bad-method',
          items: [{ id: 'i1', productId: 'prod-ssd', quantity: 1, unitPrice: 120, total: 120 }],
          subtotal: 120,
          total: 120,
          paymentMethod: 'criptomoeda',
        },
      });
      assert.strictEqual(badMethod.status, 400);
      assert.strictEqual(badMethod.json.code, 'INVALID_PAYMENT_METHOD');
      assert.deepStrictEqual(snapshotState(), before);

      // Debito com installments informado normaliza para 1x sem quebrar compatibilidade
      const debitOk = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-debit-1x',
          customerId: 'cust-1',
          items: [{ id: 'i1', productId: 'prod-ssd', quantity: 1, unitPrice: 100, total: 100 }],
          subtotal: 100,
          total: 100,
          paymentMethod: 'debito',
          installments: 3,
        },
      });
      assert.strictEqual(debitOk.status, 201);
      assert.strictEqual(debitOk.json.installments, 1);
    });

    await runCase('13. Item personalizado e servico validados financeiramente sem movimentacao fisica', async () => {
      const movsBefore = dbModule.getDatabase().stockMovements.length;
      const ssdBefore = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock;

      // Adulterado deve rejeitar
      const tamperedService = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-service-tamper',
          items: [
            { id: 's1', productId: '', serviceId: 'srv-1', productName: 'FORMATACAO EXPRESS', quantity: 1, unitPrice: 120, total: 120 },
          ],
          subtotal: 120,
          discount: 10,
          total: 50,
          paymentMethod: 'pix',
        },
      });
      assert.strictEqual(tamperedService.status, 400);
      assert.strictEqual(tamperedService.json.code, 'SALE_TOTAL_MISMATCH');

      // Valido cria venda e nao gera movimentacao
      const validCustomAndService = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: {
          clientRequestId: 'p11-service-custom-ok',
          customerId: 'cust-1',
          items: [
            { id: 's1', productId: '', serviceId: 'srv-1', productName: 'FORMATACAO EXPRESS', code: 'SRV-001', quantity: 1, unitPrice: 120, total: 120 },
            { id: 'a1', productId: '', isCustom: true, productName: 'PASTA TERMICA AVULSO', code: 'AV-1', quantity: 2, unitPrice: 15.5, total: 31 },
          ],
          subtotal: 151,
          discount: 1,
          total: 150,
          paymentMethod: 'faturado',
        },
      });
      assert.strictEqual(validCustomAndService.status, 201);
      assert.strictEqual(validCustomAndService.json.total, 150);
      assert.strictEqual(dbModule.getDatabase().stockMovements.length, movsBefore);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdBefore);
    });

    await runCase('14 e 15. Idempotencia com mesma chave/conteudo e conflito 409 em conteudo diferente', async () => {
      const payload = {
        clientRequestId: 'p11-idem-sale-1',
        customerId: 'cust-1',
        items: [{ id: 'id1', productId: 'prod-ssd', quantity: 1, unitPrice: 199.9, total: 199.9 }],
        subtotal: 199.9,
        discount: 9.9,
        total: 190,
        paymentMethod: 'pix',
      };
      const first = await apiRequest(port, 'POST', '/api/sales', { token: adminToken, body: payload });
      assert.strictEqual(first.status, 201);
      const ssdAfterFirst = dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock;
      const movsAfterFirst = dbModule.getDatabase().stockMovements.length;

      // Replay identico (mesmo omitindo receivedAmount/changeAmount explicitos)
      const replay = await apiRequest(port, 'POST', '/api/sales', { token: adminToken, body: payload });
      assert.strictEqual(replay.status, 200);
      assert.strictEqual(replay.json.id, first.json.id);
      assert.strictEqual(dbModule.getDatabase().products.find((p) => p.id === 'prod-ssd').stock, ssdAfterFirst);
      assert.strictEqual(dbModule.getDatabase().stockMovements.length, movsAfterFirst);

      // Mesma chave com valores financeiros diferentes -> 409 IDEMPOTENCY_KEY_CONFLICT
      const conflict = await apiRequest(port, 'POST', '/api/sales', {
        token: adminToken,
        body: { ...payload, discount: 19.9, total: 180 },
      });
      assert.strictEqual(conflict.status, 409);
      assert.strictEqual(conflict.json.code, 'IDEMPOTENCY_KEY_CONFLICT');
    });

    await runCase('16. Frontend PosView.tsx e api.ts mapeiam erros P1.1, centavos e travas de desconto/dinheiro', async () => {
      for (const code of [
        'EMPTY_SALE_CART',
        'INVALID_ITEM_PRICE',
        'INVALID_ITEM_TOTAL',
        'SALE_SUBTOTAL_MISMATCH',
        'INVALID_DISCOUNT',
        'DISCOUNT_EXCEEDS_SUBTOTAL',
        'SALE_TOTAL_MISMATCH',
        'INVALID_PAYMENT_METHOD',
        'INVALID_INSTALLMENTS',
        'INSUFFICIENT_RECEIVED_AMOUNT',
        'INVALID_CHANGE_AMOUNT',
      ]) {
        const msg = apiMod.formatStockApiError({ code });
        assert.ok(msg && msg.length > 10 && msg !== 'Não foi possível concluir a operação.');
      }
      assert.ok(posSrc.includes("from '../utils/receivableHelpers'"));
      assert.ok(posSrc.includes('isCashInsufficient'));
      assert.ok(posSrc.includes('effectiveDiscountCents'));
      assert.ok(posSrc.includes('toCents(discount) > subtotalCents'));
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\nResumo PDV P1.1 (Integridade Financeira): ${passedCount}/${results.length} cenários aprovados.`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
