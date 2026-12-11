const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Isolamento estrito antes de qualquer import de server/*
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-stock-etapa11-'));
process.env.DATA_DIR = tempDir;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.SUPABASE_ANON_KEY;
delete process.env.SUPABASE_KEY;
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.PGHOST;
delete process.env.PGDATABASE;
delete process.env.PGUSER;
delete process.env.PGPASSWORD;

const dbModule = require('../server/db.js');
const stockService = require('../server/stockService.js');

const {
  StockServiceError,
  isStockTrackedProduct,
  validatePositiveQuantity,
  applyStockMovement,
  reconcileWorkOrderStock,
  getWorkOrderProvenNetQuantities,
} = stockService;

assert.ok(
  path.resolve(dbModule.DB_FILE).startsWith(path.resolve(tempDir)),
  `DB_FILE precisa apontar para diretório temporário isolado, recebido: ${dbModule.DB_FILE}`
);

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

function createBaseFixtureDb() {
  return {
    products: [
      {
        id: 'prod-ssd',
        code: 'P001',
        name: 'SSD NVMe 500GB',
        category: 'pecas',
        brand: 'Kingston',
        costPrice: 180,
        sellingPrice: 320,
        stock: 10,
        minStock: 2,
        unit: 'un',
        isActive: true,
      },
      {
        id: 'prod-ram',
        code: 'P002',
        name: 'Memória DDR4 8GB',
        category: 'pecas',
        brand: 'Crucial',
        costPrice: 95,
        sellingPrice: 190,
        stock: 3,
        minStock: 2,
        unit: 'un',
        isActive: true,
      },
      {
        id: 'prod-zero',
        code: 'P003',
        name: 'Tela Notebook 15.6 FHD',
        category: 'pecas',
        brand: 'BOE',
        costPrice: 350,
        sellingPrice: 590,
        stock: 0,
        minStock: 1,
        unit: 'un',
        isActive: true,
      },
      {
        id: 'prod-labor',
        code: 'MO01',
        name: 'Formatação Completa',
        category: 'mao_de_obra',
        brand: 'Power Tech',
        costPrice: 0,
        sellingPrice: 150,
        stock: 0,
        minStock: 0,
        unit: 'sv',
        isActive: true,
      },
      {
        id: 'prod-inactive',
        code: 'P004',
        name: 'Fonte ATX Legada',
        category: 'pecas',
        brand: 'Corsair',
        costPrice: 120,
        sellingPrice: 240,
        stock: 4,
        minStock: 1,
        unit: 'un',
        isActive: false,
      },
    ],
    workOrders: [],
    sales: [],
    quotes: [],
    stockMovements: [],
    stockOperations: [],
  };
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
try {
  await runCase('1. Inicialização aditiva no db.js preserva registros antigos e cria coleções vazias', async () => {
    const legacyDbPayload = {
      customers: [{ id: 'c1', name: 'Cliente Legado' }],
      products: [
        { id: 'p-leg-1', code: 'L01', name: 'Cabo HDMI', category: 'cabos', brand: 'Gen', costPrice: 10, sellingPrice: 30, stock: 7, minStock: 1, unit: 'un', isActive: true },
      ],
      workOrders: [{ id: 'os-leg-1', number: '101', customerId: 'c1', status: 'concluida', items: [] }],
      sales: [],
      quotes: [],
    };
    fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(legacyDbPayload, null, 2));
    dbModule.invalidateDatabaseCache();

    const loaded = await dbModule.getDatabase();
    assert.strictEqual(loaded.products.length, 1);
    assert.strictEqual(loaded.products[0].stock, 7);
    assert.strictEqual(loaded.workOrders[0].id, 'os-leg-1');
    assert.ok(Array.isArray(loaded.stockMovements), 'stockMovements deve existir como array');
    assert.strictEqual(loaded.stockMovements.length, 0);
    assert.ok(Array.isArray(loaded.stockOperations), 'stockOperations deve existir como array');
    assert.strictEqual(loaded.stockOperations.length, 0);
  });

  await runCase('2. Classificação isStockTrackedProduct diferencia físico vs mão de obra', () => {
    assert.strictEqual(isStockTrackedProduct({ id: '1', category: 'pecas' }), true);
    assert.strictEqual(isStockTrackedProduct({ id: '2', category: 'notebook' }), true);
    assert.strictEqual(isStockTrackedProduct({ id: '3', category: 'mao_de_obra' }), false);
    assert.strictEqual(isStockTrackedProduct(null), false);
    assert.strictEqual(isStockTrackedProduct(undefined), false);
  });

  await runCase('3. Entrada e saída de estoque com rastreabilidade completa', () => {
    const db = deepFreeze(createBaseFixtureDb());
    const user = { id: 'u1', name: 'Técnico Carlos' };

    const entry = applyStockMovement(db, {
      productId: 'prod-ssd',
      type: 'entrada_manual',
      quantity: 5,
      reason: 'Compra fornecedor NF 123',
      user,
    });
    assert.strictEqual(entry.product.stock, 15);
    assert.strictEqual(entry.movement.previousStock, 10);
    assert.strictEqual(entry.movement.newStock, 15);
    assert.strictEqual(entry.movement.direction, 'in');
    assert.strictEqual(entry.movement.userName, 'Técnico Carlos');
    assert.strictEqual(entry.nextDb.stockMovements.length, 1);

    const exit = applyStockMovement(entry.nextDb, {
      productId: 'prod-ssd',
      type: 'ajuste_negativo',
      quantity: 4,
      reason: 'Conferência de inventário',
      user,
    });
    assert.strictEqual(exit.product.stock, 11);
    assert.strictEqual(exit.movement.previousStock, 15);
    assert.strictEqual(exit.movement.newStock, 11);
    assert.strictEqual(exit.movement.direction, 'out');
    assert.strictEqual(exit.nextDb.stockMovements.length, 2);
    assert.notStrictEqual(entry.movement.id, exit.movement.id);
  });

  await runCase('4. Bloqueio de saldo insuficiente e impossibilidade de saldo negativo', () => {
    const db = deepFreeze(createBaseFixtureDb());

    assert.throws(
      () =>
        applyStockMovement(db, {
          productId: 'prod-ram',
          type: 'saida_venda',
          quantity: 4, // disponível: 3
          referenceType: 'sale',
          referenceId: 'sale-1',
        }),
      (err) => err instanceof StockServiceError && err.code === 'INSUFFICIENT_STOCK' && err.statusCode === 409 && err.details.availableStock === 3
    );

    assert.throws(
      () =>
        applyStockMovement(db, {
          productId: 'prod-zero',
          type: 'perda_avaria',
          quantity: 1,
          reason: 'Teste saldo zero',
        }),
      (err) => err instanceof StockServiceError && err.code === 'INSUFFICIENT_STOCK' && err.details.availableStock === 0
    );
  });

  await runCase('5. Rejeição de quantidades inválidas e direções inconsistentes', () => {
    const db = deepFreeze(createBaseFixtureDb());
    for (const badQty of [0, -1, -0.5, '', '   ', null, undefined, true, false, {}, NaN, Infinity]) {
      assert.throws(
        () => validatePositiveQuantity(badQty),
        (err) => err instanceof StockServiceError && err.code === 'INVALID_QUANTITY' && err.statusCode === 400
      );
    }

    assert.throws(
      () =>
        applyStockMovement(db, {
          productId: 'prod-ssd',
          type: 'ajuste_edicao_cadastro',
          quantity: 2,
          reason: 'Sem direção',
        }),
      (err) => err instanceof StockServiceError && err.code === 'INVALID_MOVEMENT_DIRECTION'
    );
  });

  await runCase('6. Produto de mão de obra não sofre controle físico de estoque', () => {
    const db = deepFreeze(createBaseFixtureDb());
    const res = applyStockMovement(db, {
      productId: 'prod-labor',
      type: 'saida_os',
      quantity: 2,
      referenceType: 'work_order',
      referenceId: 'os-mo-1',
    });
    assert.strictEqual(res.skippedNonPhysical, true);
    assert.strictEqual(res.movement, null);
    assert.strictEqual(res.product.stock, 0);
    assert.strictEqual(res.nextDb.stockMovements.length, 0);
  });

  await runCase('7. Item avulso sem produto vinculado é ignorado sem gerar movimentação física', () => {
    const db = deepFreeze(createBaseFixtureDb());
    const res = reconcileWorkOrderStock(db, {
      workOrderId: 'os-avulso-1',
      workOrderNumber: '500',
      nextStatus: 'em_andamento',
      nextItems: [
        { id: 'i1', type: 'peca', description: 'Parafuso avulso', quantity: 5, unitPrice: 2, total: 10, isCustom: true },
        { id: 'i2', type: 'servico', description: 'Limpeza interna', quantity: 1, unitPrice: 120, total: 120, productId: 'prod-labor' },
        { id: 'i3', type: 'peca', description: 'SSD NVMe 500GB', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
      ],
    });
    assert.strictEqual(res.movements.length, 1);
    assert.strictEqual(res.movements[0].productId, 'prod-ssd');
    assert.strictEqual(res.movements[0].quantity, 2);
    assert.strictEqual(res.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 8);
    assert.strictEqual(res.stockAudit.skippedNonPhysicalItems, 1);
  });

  await runCase('8. Imutabilidade rigorosa do banco original', () => {
    const db = deepFreeze(createBaseFixtureDb());
    const snapBefore = JSON.stringify(db);

    const res = applyStockMovement(db, {
      productId: 'prod-ssd',
      type: 'saida_venda',
      quantity: 3,
      referenceType: 'sale',
      referenceId: 'sale-immut',
      clientRequestId: 'req-immut-001',
    });

    assert.strictEqual(JSON.stringify(db), snapBefore, 'O objeto db original nunca pode ser mutado');
    assert.strictEqual(db.products[0].stock, 10);
    assert.strictEqual(res.nextDb.products[0].stock, 7);
    assert.notStrictEqual(res.nextDb, db);
    assert.notStrictEqual(res.nextDb.products, db.products);
  });

  await runCase('9. Idempotência garante ausência de baixa duplicada em requisições repetidas', () => {
    const db = deepFreeze(createBaseFixtureDb());
    const params = {
      productId: 'prod-ssd',
      type: 'saida_venda',
      quantity: 2,
      referenceType: 'sale',
      referenceId: 'sale-idem-1',
      clientRequestId: 'sale-req-idem-001',
    };

    const first = applyStockMovement(db, params);
    assert.strictEqual(first.idempotentReplay, false);
    assert.strictEqual(first.nextDb.products[0].stock, 8);
    assert.strictEqual(first.nextDb.stockMovements.length, 1);
    assert.strictEqual(first.nextDb.stockOperations.length, 1);

    const frozenAfterFirst = deepFreeze(first.nextDb);
    const second = applyStockMovement(frozenAfterFirst, params);
    assert.strictEqual(second.idempotentReplay, true);
    assert.strictEqual(second.nextDb.products[0].stock, 8);
    assert.strictEqual(second.nextDb.stockMovements.length, 1);
    assert.strictEqual(second.movement.id, first.movement.id);

    // Idempotência também na reconciliação de OS
    const osParams = {
      workOrderId: 'os-idem-1',
      workOrderNumber: '701',
      nextStatus: 'em_andamento',
      nextItems: [{ id: 'i1', type: 'peca', description: 'Memória', quantity: 1, unitPrice: 190, total: 190, productId: 'prod-ram' }],
      clientRequestId: 'os-req-idem-001',
    };
    const osFirst = reconcileWorkOrderStock(frozenAfterFirst, osParams);
    assert.strictEqual(osFirst.idempotentReplay, false);
    assert.strictEqual(osFirst.nextDb.products[1].stock, 2);

    const osSecond = reconcileWorkOrderStock(deepFreeze(osFirst.nextDb), osParams);
    assert.strictEqual(osSecond.idempotentReplay, true);
    assert.strictEqual(osSecond.nextDb.products[1].stock, 2);
    assert.strictEqual(osSecond.nextDb.stockMovements.length, osFirst.nextDb.stockMovements.length);
  });

  await runCase('10. Rejeição de reutilização indevida de chave clientRequestId', () => {
    const db = deepFreeze(createBaseFixtureDb());
    const first = applyStockMovement(db, {
      productId: 'prod-ssd',
      type: 'saida_venda',
      quantity: 2,
      referenceType: 'sale',
      referenceId: 'sale-conflict-1',
      clientRequestId: 'shared-key-conflict-01',
    });

    // Mesmo key com quantidade diferente -> conflito 409
    assert.throws(
      () =>
        applyStockMovement(deepFreeze(first.nextDb), {
          productId: 'prod-ssd',
          type: 'saida_venda',
          quantity: 3,
          referenceType: 'sale',
          referenceId: 'sale-conflict-1',
          clientRequestId: 'shared-key-conflict-01',
        }),
      (err) => err instanceof StockServiceError && err.code === 'IDEMPOTENCY_KEY_CONFLICT' && err.statusCode === 409
    );

    // Mesmo key em outro produto / escopo -> conflito 409
    assert.throws(
      () =>
        applyStockMovement(deepFreeze(first.nextDb), {
          productId: 'prod-ram',
          type: 'saida_venda',
          quantity: 2,
          referenceType: 'sale',
          referenceId: 'sale-conflict-2',
          clientRequestId: 'shared-key-conflict-01',
        }),
      (err) => err instanceof StockServiceError && err.code === 'IDEMPOTENCY_KEY_CONFLICT' && err.statusCode === 409
    );
  });

  await runCase('11. Reconciliação de OS com movimentações comprovadas (criação, edição e cancelamento)', () => {
    const db = deepFreeze(createBaseFixtureDb());

    // Criação de OS com 3 SSD e 2 RAM
    const step1 = reconcileWorkOrderStock(db, {
      workOrderId: 'os-track-1',
      workOrderNumber: '900',
      nextStatus: 'em_andamento',
      nextItems: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 3, unitPrice: 320, total: 960, productId: 'prod-ssd' },
        { id: '2', type: 'peca', description: 'RAM', quantity: 2, unitPrice: 190, total: 380, productId: 'prod-ram' },
      ],
    });
    assert.strictEqual(step1.stockTrackingVersion, 1);
    assert.strictEqual(step1.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 7);
    assert.strictEqual(step1.nextDb.products.find((p) => p.id === 'prod-ram').stock, 1);

    const existingOS = {
      id: 'os-track-1',
      number: '900',
      status: 'em_andamento',
      stockTrackingVersion: step1.stockTrackingVersion,
      legacyUntrackedQuantities: step1.legacyUntrackedQuantities,
      items: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 3, unitPrice: 320, total: 960, productId: 'prod-ssd' },
        { id: '2', type: 'peca', description: 'RAM', quantity: 2, unitPrice: 190, total: 380, productId: 'prod-ram' },
      ],
    };

    // Edição: SSD sobe de 3 -> 5 (baixa 2) e RAM cai de 2 -> 1 (estorna 1)
    const step2 = reconcileWorkOrderStock(deepFreeze(step1.nextDb), {
      workOrderId: 'os-track-1',
      workOrderNumber: '900',
      existingWorkOrder: existingOS,
      nextStatus: 'em_andamento',
      nextItems: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 5, unitPrice: 320, total: 1600, productId: 'prod-ssd' },
        { id: '2', type: 'peca', description: 'RAM', quantity: 1, unitPrice: 190, total: 190, productId: 'prod-ram' },
      ],
    });
    assert.strictEqual(step2.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 5);
    assert.strictEqual(step2.nextDb.products.find((p) => p.id === 'prod-ram').stock, 2);

    const provenMid = getWorkOrderProvenNetQuantities(step2.nextDb.stockMovements, 'os-track-1');
    assert.deepStrictEqual(provenMid.byProduct, { 'prod-ssd': 5, 'prod-ram': 1 });

    // Cancelamento devolve exatamente 5 SSD e 1 RAM -> saldos originais 10 e 3
    const step3 = reconcileWorkOrderStock(deepFreeze(step2.nextDb), {
      workOrderId: 'os-track-1',
      workOrderNumber: '900',
      existingWorkOrder: { ...existingOS, items: [] },
      nextStatus: 'cancelada',
      nextItems: [],
    });
    assert.strictEqual(step3.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.strictEqual(step3.nextDb.products.find((p) => p.id === 'prod-ram').stock, 3);
    const provenEnd = getWorkOrderProvenNetQuantities(step3.nextDb.stockMovements, 'os-track-1');
    assert.deepStrictEqual(provenEnd.byProduct, {});
  });

  await runCase('12. OS antiga sem baixa comprovada não gera estorno automático ao cancelar/editar', () => {
    const legacyOS = {
      id: 'os-legacy-77',
      number: '77',
      status: 'em_andamento',
      items: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
      ],
    };
    const db = deepFreeze({
      ...createBaseFixtureDb(),
      workOrders: [legacyOS],
    });

    // Cancelar OS antiga sem baixa comprovada -> zero movimentação, saldo permanece 10!
    const cancelRes = reconcileWorkOrderStock(db, {
      workOrderId: 'os-legacy-77',
      workOrderNumber: '77',
      existingWorkOrder: legacyOS,
      nextStatus: 'cancelada',
      nextItems: legacyOS.items,
    });
    assert.strictEqual(cancelRes.movements.length, 0);
    assert.strictEqual(cancelRes.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.strictEqual(cancelRes.stockAudit.isLegacyUntracked, true);
    assert.strictEqual(cancelRes.stockAudit.legacyUntrackedSkipped, 2);

    // Editar OS antiga aumentando de 2 -> 3 SSD: baixa apenas +1 comprovado, mantendo 2 em legacyUntrackedQuantities
    const editRes = reconcileWorkOrderStock(db, {
      workOrderId: 'os-legacy-77',
      workOrderNumber: '77',
      existingWorkOrder: legacyOS,
      nextStatus: 'em_andamento',
      nextItems: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 3, unitPrice: 320, total: 960, productId: 'prod-ssd' },
      ],
    });
    assert.strictEqual(editRes.movements.length, 1);
    assert.strictEqual(editRes.movements[0].type, 'saida_os');
    assert.strictEqual(editRes.movements[0].quantity, 1);
    assert.strictEqual(editRes.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 9);
    assert.deepStrictEqual(editRes.legacyUntrackedQuantities, { 'prod-ssd': 2 });

    // Se depois cancelar essa OS legada já editada: estorna APENAS o +1 comprovado (volta para 10, nunca 12!)
    const cancelAfterEdit = reconcileWorkOrderStock(deepFreeze(editRes.nextDb), {
      workOrderId: 'os-legacy-77',
      workOrderNumber: '77',
      existingWorkOrder: {
        ...legacyOS,
        stockTrackingVersion: editRes.stockTrackingVersion,
        legacyUntrackedQuantities: editRes.legacyUntrackedQuantities,
        items: [{ id: '1', type: 'peca', description: 'SSD', quantity: 3, unitPrice: 320, total: 960, productId: 'prod-ssd' }],
      },
      nextStatus: 'cancelada',
      nextItems: [],
    });
    assert.strictEqual(cancelAfterEdit.movements.length, 1);
    assert.strictEqual(cancelAfterEdit.movements[0].type, 'estorno_os');
    assert.strictEqual(cancelAfterEdit.movements[0].quantity, 1);
    assert.strictEqual(cancelAfterEdit.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.strictEqual(cancelAfterEdit.stockAudit.legacyUntrackedSkipped, 2);
  });

  await runCase('13. Falha no segundo item não produz alteração parcial de estado (atomicidade)', () => {
    const db = deepFreeze(createBaseFixtureDb());
    const beforeSnapshot = JSON.stringify(db);

    assert.throws(
      () =>
        reconcileWorkOrderStock(db, {
          workOrderId: 'os-atomic-fail',
          workOrderNumber: '888',
          nextStatus: 'em_andamento',
          nextItems: [
            { id: '1', type: 'peca', description: 'SSD disponível', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
            { id: '2', type: 'peca', description: 'RAM insuficiente', quantity: 9, unitPrice: 190, total: 1710, productId: 'prod-ram' },
          ],
        }),
      (err) => err instanceof StockServiceError && err.code === 'INSUFFICIENT_STOCK'
    );

    assert.strictEqual(JSON.stringify(db), beforeSnapshot);
    assert.strictEqual(db.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.strictEqual(db.stockMovements.length, 0);
  });

  await runCase('14. Estorno de produto inativo continua permitido, enquanto nova baixa é bloqueada', () => {
    const db = deepFreeze(createBaseFixtureDb());

    assert.throws(
      () =>
        applyStockMovement(db, {
          productId: 'prod-inactive',
          type: 'saida_os',
          quantity: 1,
          referenceType: 'work_order',
          referenceId: 'os-inact-1',
        }),
      (err) => err instanceof StockServiceError && err.code === 'INACTIVE_PRODUCT' && err.statusCode === 409
    );

    const refund = applyStockMovement(db, {
      productId: 'prod-inactive',
      type: 'estorno_os',
      quantity: 1,
      referenceType: 'work_order',
      referenceId: 'os-inact-prev',
      allowInactive: true,
    });
    assert.strictEqual(refund.product.stock, 5);
  });

  await runCase('15. OS antiga: redução parcial, zeragem e replay idempotente preservando mapa legado', () => {
    const legacyOS = {
      id: 'os-legacy-reduce-1',
      number: '78',
      status: 'em_andamento',
      items: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
      ],
    };
    const db = deepFreeze({
      ...createBaseFixtureDb(),
      workOrders: [legacyOS],
    });

    // Redução parcial 2 -> 1 sem cancelar: zero estorno, legacyUntrackedQuantities cai para 1
    const reducePartial = reconcileWorkOrderStock(db, {
      workOrderId: 'os-legacy-reduce-1',
      workOrderNumber: '78',
      existingWorkOrder: legacyOS,
      nextStatus: 'em_andamento',
      nextItems: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 1, unitPrice: 320, total: 320, productId: 'prod-ssd' },
      ],
      clientRequestId: 'legacy-reduce-req-01',
    });
    assert.strictEqual(reducePartial.movements.length, 0);
    assert.strictEqual(reducePartial.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.deepStrictEqual(reducePartial.legacyUntrackedQuantities, { 'prod-ssd': 1 });
    assert.strictEqual(reducePartial.stockAudit.legacyUntrackedSkipped, 1);

    // Replay idempotente após JSON roundtrip e passando existingWorkOrder antigo ainda deve retornar { 'prod-ssd': 1 }
    const serializedDb = deepFreeze(JSON.parse(JSON.stringify(reducePartial.nextDb)));
    const replayPartial = reconcileWorkOrderStock(serializedDb, {
      workOrderId: 'os-legacy-reduce-1',
      workOrderNumber: '78',
      existingWorkOrder: legacyOS,
      nextStatus: 'em_andamento',
      nextItems: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 1, unitPrice: 320, total: 320, productId: 'prod-ssd' },
      ],
      clientRequestId: 'legacy-reduce-req-01',
    });
    assert.strictEqual(replayPartial.idempotentReplay, true);
    assert.deepStrictEqual(replayPartial.legacyUntrackedQuantities, { 'prod-ssd': 1 });

    // Zeragem total 1 -> 0 sem cancelar: zero estorno e legacyUntrackedQuantities undefined (mesmo após replay JSON)
    const osAfterPartial = {
      ...legacyOS,
      stockTrackingVersion: reducePartial.stockTrackingVersion,
      legacyUntrackedQuantities: reducePartial.legacyUntrackedQuantities,
      items: [{ id: '1', type: 'peca', description: 'SSD', quantity: 1, unitPrice: 320, total: 320, productId: 'prod-ssd' }],
    };
    const clearAll = reconcileWorkOrderStock(serializedDb, {
      workOrderId: 'os-legacy-reduce-1',
      workOrderNumber: '78',
      existingWorkOrder: osAfterPartial,
      nextStatus: 'em_andamento',
      nextItems: [],
      clientRequestId: 'legacy-zero-req-02',
    });
    assert.strictEqual(clearAll.movements.length, 0);
    assert.strictEqual(clearAll.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.strictEqual(clearAll.legacyUntrackedQuantities, undefined);

    const replayZero = reconcileWorkOrderStock(deepFreeze(JSON.parse(JSON.stringify(clearAll.nextDb))), {
      workOrderId: 'os-legacy-reduce-1',
      workOrderNumber: '78',
      existingWorkOrder: osAfterPartial,
      nextStatus: 'em_andamento',
      nextItems: [],
      clientRequestId: 'legacy-zero-req-02',
    });
    assert.strictEqual(replayZero.idempotentReplay, true);
    assert.strictEqual(replayZero.legacyUntrackedQuantities, undefined);
  });

  await runCase('16. Exclusão explícita (isDeletion: true) de OS antiga vs OS rastreada', () => {
    // 16a) Exclusão de OS antiga sem baixa comprovada -> zero estorno
    const legacyOS = {
      id: 'os-legacy-del-1',
      number: '79',
      status: 'concluida',
      items: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
      ],
    };
    const dbLegacy = deepFreeze({
      ...createBaseFixtureDb(),
      workOrders: [legacyOS],
    });
    const delLegacy = reconcileWorkOrderStock(dbLegacy, {
      workOrderId: 'os-legacy-del-1',
      workOrderNumber: '79',
      existingWorkOrder: legacyOS,
      isDeletion: true,
      clientRequestId: 'os-del-legacy-01',
    });
    assert.strictEqual(delLegacy.movements.length, 0);
    assert.strictEqual(delLegacy.operationRecord.operationType, 'os_delete');
    assert.strictEqual(delLegacy.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.strictEqual(delLegacy.stockAudit.legacyUntrackedSkipped, 2);

    // 16b) Exclusão de OS rastreada -> estorno integral com motivo de exclusão
    const trackedCreate = reconcileWorkOrderStock(deepFreeze(createBaseFixtureDb()), {
      workOrderId: 'os-track-del-1',
      workOrderNumber: '901',
      nextStatus: 'em_andamento',
      nextItems: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
      ],
    });
    assert.strictEqual(trackedCreate.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 8);

    const delTracked = reconcileWorkOrderStock(deepFreeze(trackedCreate.nextDb), {
      workOrderId: 'os-track-del-1',
      workOrderNumber: '901',
      existingWorkOrder: {
        id: 'os-track-del-1',
        number: '901',
        status: 'em_andamento',
        stockTrackingVersion: 1,
        items: [{ id: '1', type: 'peca', description: 'SSD', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' }],
      },
      isDeletion: true,
      clientRequestId: 'os-del-tracked-01',
    });
    assert.strictEqual(delTracked.movements.length, 1);
    assert.strictEqual(delTracked.movements[0].type, 'estorno_os');
    assert.strictEqual(delTracked.movements[0].quantity, 2);
    assert.ok(delTracked.movements[0].reason.includes('exclusão'));
    assert.strictEqual(delTracked.operationRecord.operationType, 'os_delete');
    assert.strictEqual(delTracked.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
  });

  await runCase('17. OS antiga com edição mista (mantém peça antiga e adiciona peça nova)', () => {
    const legacyOS = {
      id: 'os-legacy-mix-1',
      number: '80',
      status: 'em_andamento',
      items: [
        { id: '1', type: 'peca', description: 'SSD legado', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
      ],
    };
    const db = deepFreeze({
      ...createBaseFixtureDb(),
      workOrders: [legacyOS],
    });

    // Mantém 2 SSDs legados e adiciona 1 RAM nova
    const mixedEdit = reconcileWorkOrderStock(db, {
      workOrderId: 'os-legacy-mix-1',
      workOrderNumber: '80',
      existingWorkOrder: legacyOS,
      nextStatus: 'em_andamento',
      nextItems: [
        { id: '1', type: 'peca', description: 'SSD legado', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
        { id: '2', type: 'peca', description: 'RAM nova', quantity: 1, unitPrice: 190, total: 190, productId: 'prod-ram' },
      ],
    });
    assert.strictEqual(mixedEdit.movements.length, 1);
    assert.strictEqual(mixedEdit.movements[0].productId, 'prod-ram');
    assert.strictEqual(mixedEdit.movements[0].type, 'saida_os');
    assert.strictEqual(mixedEdit.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.strictEqual(mixedEdit.nextDb.products.find((p) => p.id === 'prod-ram').stock, 2);
    assert.deepStrictEqual(mixedEdit.legacyUntrackedQuantities, { 'prod-ssd': 2 });

    // Ao cancelar depois: estorna apenas a RAM nova, preservando o saldo do SSD
    const cancelMixed = reconcileWorkOrderStock(deepFreeze(mixedEdit.nextDb), {
      workOrderId: 'os-legacy-mix-1',
      workOrderNumber: '80',
      existingWorkOrder: {
        ...legacyOS,
        stockTrackingVersion: mixedEdit.stockTrackingVersion,
        legacyUntrackedQuantities: mixedEdit.legacyUntrackedQuantities,
        items: [
          { id: '1', type: 'peca', description: 'SSD legado', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
          { id: '2', type: 'peca', description: 'RAM nova', quantity: 1, unitPrice: 190, total: 190, productId: 'prod-ram' },
        ],
      },
      nextStatus: 'cancelada',
      nextItems: [],
    });
    assert.strictEqual(cancelMixed.movements.length, 1);
    assert.strictEqual(cancelMixed.movements[0].productId, 'prod-ram');
    assert.strictEqual(cancelMixed.movements[0].type, 'estorno_os');
    assert.strictEqual(cancelMixed.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.strictEqual(cancelMixed.nextDb.products.find((p) => p.id === 'prod-ram').stock, 3);
    assert.strictEqual(cancelMixed.stockAudit.legacyUntrackedSkipped, 2);
  });

  await runCase('18. Conversão de orçamento em OS (quote_conversion) e idempotência', () => {
    const db = deepFreeze(createBaseFixtureDb());
    const params = {
      workOrderId: 'os-from-quote-1',
      workOrderNumber: '910',
      referenceType: 'quote_conversion',
      nextStatus: 'orcamento',
      nextItems: [
        { id: '1', type: 'peca', description: 'SSD', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' },
        { id: '2', type: 'peca', description: 'Peça avulsa orçamento', quantity: 3, unitPrice: 15, total: 45, isCustom: true },
      ],
      clientRequestId: 'quote-conv-001',
    };

    const conv = reconcileWorkOrderStock(db, params);
    assert.strictEqual(conv.operationRecord.operationType, 'quote_to_os');
    assert.strictEqual(conv.movements.length, 1);
    assert.strictEqual(conv.movements[0].type, 'saida_os');
    assert.ok(conv.movements[0].reason.includes('conversão de orçamento'));
    assert.strictEqual(conv.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 8);

    const replay = reconcileWorkOrderStock(deepFreeze(conv.nextDb), params);
    assert.strictEqual(replay.idempotentReplay, true);
    assert.strictEqual(replay.nextDb.products.find((p) => p.id === 'prod-ssd').stock, 8);
    assert.strictEqual(replay.nextDb.stockMovements.length, 1);
  });

  await runCase('19. Conflito de idempotência diretamente em reconcileWorkOrderStock', () => {
    const db = deepFreeze(createBaseFixtureDb());
    const created = reconcileWorkOrderStock(db, {
      workOrderId: 'os-conf-1',
      workOrderNumber: '920',
      nextStatus: 'em_andamento',
      nextItems: [{ id: '1', type: 'peca', description: 'SSD', quantity: 1, unitPrice: 320, total: 320, productId: 'prod-ssd' }],
      clientRequestId: 'os-shared-key-01',
    });

    // Mesmo clientRequestId com quantidade diferente na mesma OS -> 409 IDEMPOTENCY_KEY_CONFLICT
    assert.throws(
      () =>
        reconcileWorkOrderStock(deepFreeze(created.nextDb), {
          workOrderId: 'os-conf-1',
          workOrderNumber: '920',
          nextStatus: 'em_andamento',
          nextItems: [{ id: '1', type: 'peca', description: 'SSD', quantity: 2, unitPrice: 320, total: 640, productId: 'prod-ssd' }],
          clientRequestId: 'os-shared-key-01',
        }),
      (err) => err instanceof StockServiceError && err.code === 'IDEMPOTENCY_KEY_CONFLICT' && err.statusCode === 409
    );

    // Mesmo clientRequestId em outra OS -> 409 IDEMPOTENCY_KEY_CONFLICT
    assert.throws(
      () =>
        reconcileWorkOrderStock(deepFreeze(created.nextDb), {
          workOrderId: 'os-conf-2',
          workOrderNumber: '921',
          nextStatus: 'em_andamento',
          nextItems: [{ id: '1', type: 'peca', description: 'SSD', quantity: 1, unitPrice: 320, total: 320, productId: 'prod-ssd' }],
          clientRequestId: 'os-shared-key-01',
        }),
      (err) => err instanceof StockServiceError && err.code === 'IDEMPOTENCY_KEY_CONFLICT' && err.statusCode === 409
    );

    // Mesmo clientRequestId tentando exclusão -> 409 IDEMPOTENCY_KEY_CONFLICT
    assert.throws(
      () =>
        reconcileWorkOrderStock(deepFreeze(created.nextDb), {
          workOrderId: 'os-conf-1',
          workOrderNumber: '920',
          existingWorkOrder: { id: 'os-conf-1', stockTrackingVersion: 1, items: [] },
          isDeletion: true,
          clientRequestId: 'os-shared-key-01',
        }),
      (err) => err instanceof StockServiceError && err.code === 'IDEMPOTENCY_KEY_CONFLICT' && err.statusCode === 409
    );
  });

  await runCase('20. Política de retenção de stockOperations (<30d preserva tudo; >30d e >500 poda antigas)', () => {
    let workingDb = createBaseFixtureDb();
    const baseTime = Date.parse('2026-10-01T10:00:00.000Z');

    // Grava operação antiga em t = 0
    const first = applyStockMovement(deepFreeze(workingDb), {
      productId: 'prod-ssd',
      type: 'entrada_manual',
      quantity: 1,
      reason: 'Operação inicial antiga',
      clientRequestId: 'ret-old-key-0000',
      now: new Date(baseTime).toISOString(),
    });
    workingDb = first.nextDb;

    // Adiciona 505 operações dentro de 10 dias (<30d): chave inicial ainda dentro da janela de 30 dias deve ser mantida
    const day10 = baseTime + 10 * 24 * 60 * 60 * 1000;
    for (let i = 1; i <= 505; i += 1) {
      const res = applyStockMovement(workingDb, {
        productId: 'prod-ssd',
        type: 'entrada_manual',
        quantity: 1,
        reason: `Lote ${i}`,
        clientRequestId: `ret-batch-${i}`,
        now: new Date(day10 + i * 1000).toISOString(),
      });
      workingDb = res.nextDb;
    }
    assert.ok(
      workingDb.stockOperations.some((op) => op.key === 'ret-old-key-0000'),
      'Chaves dentro da janela de 30 dias devem permanecer mesmo com >500 operações'
    );

    // Após 35 dias (>30d) e com >500 operações mais novas, operação expirada do dia 0 é podada preservando as 500 mais recentes
    const day35 = baseTime + 35 * 24 * 60 * 60 * 1000;
    const lateOp = applyStockMovement(workingDb, {
      productId: 'prod-ssd',
      type: 'entrada_manual',
      quantity: 1,
      reason: 'Operação após 35 dias',
      clientRequestId: 'ret-late-key-9999',
      now: new Date(day35).toISOString(),
    });
    assert.strictEqual(lateOp.nextDb.stockOperations.length, 506);
    assert.strictEqual(
      lateOp.nextDb.stockOperations.some((op) => op.key === 'ret-old-key-0000'),
      false,
      'Chave com >30 dias e fora das 500 mais recentes deve ser podada'
    );
    assert.ok(lateOp.nextDb.stockOperations.some((op) => op.key === 'ret-batch-1'));
    assert.ok(lateOp.nextDb.stockOperations.some((op) => op.key === 'ret-late-key-9999'));
  });

  await runCase('21. Quantidades fracionárias válidas e bloqueio de subprecisão que arredonda para zero', () => {
    const db = deepFreeze(createBaseFixtureDb());

    const fracIn = applyStockMovement(db, {
      productId: 'prod-ssd',
      type: 'entrada_manual',
      quantity: 0.5,
      reason: 'Medida fracionária válida',
    });
    assert.strictEqual(fracIn.product.stock, 10.5);

    const fracOut = applyStockMovement(deepFreeze(fracIn.nextDb), {
      productId: 'prod-ssd',
      type: 'ajuste_negativo',
      quantity: 0.25,
      reason: 'Saída fracionária válida',
    });
    assert.strictEqual(fracOut.product.stock, 10.25);

    for (const subPrecision of [0.00001, 0.00004, '0.00001', -0.00001]) {
      assert.throws(
        () => validatePositiveQuantity(subPrecision),
        (err) => err instanceof StockServiceError && err.code === 'INVALID_QUANTITY' && err.statusCode === 400
      );
    }
  });

  await runCase('22. Recuperação de saldo legado negativo por entrada sem liberar nova saída negativa', () => {
    const base = createBaseFixtureDb();
    base.products.push({
      id: 'prod-neg-legacy',
      code: 'PNEG',
      name: 'Adaptador Legado Negativo',
      category: 'pecas',
      brand: 'Gen',
      costPrice: 10,
      sellingPrice: 25,
      stock: -3,
      minStock: 1,
      unit: 'un',
      isActive: true,
    });
    const db = deepFreeze(base);

    // Nova saída em saldo legado negativo continua estritamente bloqueada
    assert.throws(
      () =>
        applyStockMovement(db, {
          productId: 'prod-neg-legacy',
          type: 'saida_venda',
          quantity: 1,
          referenceType: 'sale',
          referenceId: 'sale-neg-block',
        }),
      (err) => err instanceof StockServiceError && err.code === 'INSUFFICIENT_STOCK' && err.statusCode === 409
    );

    // Entrada parcial (-3 + 1 = -2) reduz o déficit legado sem falhar
    const partialEntry = applyStockMovement(db, {
      productId: 'prod-neg-legacy',
      type: 'entrada_manual',
      quantity: 1,
      reason: 'Ajuste gradual de inventário legado',
    });
    assert.strictEqual(partialEntry.product.stock, -2);
    assert.strictEqual(partialEntry.movement.previousStock, -3);
    assert.strictEqual(partialEntry.movement.newStock, -2);

    // Nova entrada (-2 + 5 = 3) regulariza saldo positivo
    const fullRecovery = applyStockMovement(deepFreeze(partialEntry.nextDb), {
      productId: 'prod-neg-legacy',
      type: 'entrada_manual',
      quantity: 5,
      reason: 'Reposição completa de inventário',
    });
    assert.strictEqual(fullRecovery.product.stock, 3);
  });

  await runCase('23. Falha de persistência em runDatabaseTransaction mantém RAM e disco intactos', async () => {
    const fixture = createBaseFixtureDb();
    fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(fixture, null, 2));
    dbModule.invalidateDatabaseCache();

    const diskBefore = fs.readFileSync(dbModule.DB_FILE, 'utf-8');

    // Simula falha de persistência OCC_CONFLICT após computar nextDb imutável
    await assert.rejects(
      () =>
        dbModule.runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
          const current = txGetDb();
          const currentVer = txGetVersion();
          const res = applyStockMovement(current, {
            productId: 'prod-ssd',
            type: 'saida_venda',
            quantity: 4,
            referenceType: 'sale',
            referenceId: 'sale-persist-fail',
            clientRequestId: 'persist-fail-req-01',
          });
          assert.strictEqual(res.product.stock, 6);
          await txSaveDb(res.nextDb, currentVer + 999);
        }),
      (err) => err && err.code === 'OCC_CONFLICT'
    );

    // Nem RAM nem disco podem refletir a baixa abortada, e o lock transacional deve estar liberado
    assert.strictEqual(fs.readFileSync(dbModule.DB_FILE, 'utf-8'), diskBefore);
    const afterFailureDb = await dbModule.runDatabaseTransaction(async ({ getDatabase: txGetDb }) => txGetDb());
    assert.strictEqual(afterFailureDb.products.find((p) => p.id === 'prod-ssd').stock, 10);
    assert.strictEqual(afterFailureDb.stockMovements.length, 0);
    assert.strictEqual(afterFailureDb.stockOperations.length, 0);
  });
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

const passedCount = results.filter((r) => r.passed).length;
console.log(`\nResumo Etapa 1.1: ${passedCount}/${results.length} cenários aprovados.`);
if (passedCount !== results.length) {
  process.exit(1);
}
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
