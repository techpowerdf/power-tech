const crypto = require('crypto');
const { calculateSafeSaleFeeSummary } = require('./infinitePayFeeService');

const STOCK_MOVEMENT_TYPES = Object.freeze([
  'entrada_manual',
  'ajuste_positivo',
  'ajuste_negativo',
  'perda_avaria',
  'ajuste_edicao_cadastro',
  'saida_os',
  'estorno_os',
  'saida_venda',
  'estorno_venda',
]);

const FIXED_DIRECTION_BY_TYPE = Object.freeze({
  entrada_manual: 'in',
  ajuste_positivo: 'in',
  estorno_os: 'in',
  estorno_venda: 'in',
  ajuste_negativo: 'out',
  perda_avaria: 'out',
  saida_os: 'out',
  saida_venda: 'out',
  ajuste_edicao_cadastro: null,
});

const MANUAL_STOCK_MOVEMENT_TYPES = Object.freeze([
  'entrada_manual',
  'ajuste_positivo',
  'ajuste_negativo',
]);

const CLIENT_REQUEST_ID_REGEX = /^[a-zA-Z0-9._:-]{4,128}$/;
const OPERATION_RETENTION_MAX = 500;
const OPERATION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

class StockServiceError extends Error {
  constructor(message, code = 'STOCK_ERROR', statusCode = 400, details = {}) {
    super(message);
    this.name = 'StockServiceError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

function roundStockQty(value) {
  return Math.round(Number(value) * 10000) / 10000;
}

function isStockTrackedProduct(product) {
  if (!product || typeof product !== 'object') {
    return false;
  }
  return product.category !== 'mao_de_obra';
}

function validatePositiveQuantity(quantity, fieldLabel = 'quantidade') {
  if (
    quantity === null ||
    quantity === undefined ||
    typeof quantity === 'boolean' ||
    typeof quantity === 'object' ||
    (typeof quantity === 'string' && quantity.trim() === '')
  ) {
    throw new StockServiceError(
      `A ${fieldLabel} deve ser um número positivo maior que zero.`,
      'INVALID_QUANTITY',
      400,
      { fieldLabel, received: quantity }
    );
  }

  const parsed = Number(quantity);
  const rounded = roundStockQty(parsed);
  if (!Number.isFinite(parsed) || !Number.isFinite(rounded) || parsed <= 0 || rounded <= 0) {
    throw new StockServiceError(
      `A ${fieldLabel} deve ser maior que zero.`,
      'INVALID_QUANTITY',
      400,
      { fieldLabel, received: quantity }
    );
  }

  return rounded;
}

function validateNonNegativeStock(stock, fieldLabel = 'estoque') {
  if (
    stock === null ||
    stock === undefined ||
    typeof stock === 'boolean' ||
    typeof stock === 'object' ||
    (typeof stock === 'string' && stock.trim() === '')
  ) {
    throw new StockServiceError(
      `O valor de ${fieldLabel} deve ser um número válido não negativo.`,
      'INVALID_STOCK',
      400,
      { fieldLabel, received: stock }
    );
  }

  const parsed = Number(stock);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new StockServiceError(
      `O valor de ${fieldLabel} não pode ser negativo.`,
      'INVALID_STOCK',
      400,
      { fieldLabel, received: stock }
    );
  }

  return roundStockQty(parsed);
}

function validateClientRequestId(clientRequestId) {
  if (clientRequestId === undefined || clientRequestId === null) {
    return undefined;
  }
  if (typeof clientRequestId !== 'string' || !CLIENT_REQUEST_ID_REGEX.test(clientRequestId.trim())) {
    throw new StockServiceError(
      'Identificador clientRequestId inválido para controle de idempotência.',
      'INVALID_REQUEST_ID',
      400,
      { clientRequestId }
    );
  }
  return clientRequestId.trim();
}

function canonicalizeValue(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) {
        sorted[key] = canonicalizeValue(value[key]);
      }
    }
    return sorted;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return String(value);
  }
  return value;
}

function computeCanonicalPayloadHash(operationType, targetScope, payload) {
  const canonical = JSON.stringify(
    canonicalizeValue({
      operationType: String(operationType || ''),
      targetScope: String(targetScope || ''),
      payload: payload ?? null,
    })
  );
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function normalizeUpper(val, fallback = '') {
  const target = val !== undefined && val !== null ? val : fallback;
  return typeof target === 'string' ? target.trim().toUpperCase() : target;
}

function checkIdempotencyRecord(db, { clientRequestId, operationType, targetScope, payload }) {
  const validKey = validateClientRequestId(clientRequestId);
  if (!validKey) {
    return { validKey: undefined, existingRecord: null, payloadHash: null };
  }

  const normalizedOp = String(operationType || 'stock_operation');
  const normalizedScope = String(targetScope || 'global');
  const payloadHash = computeCanonicalPayloadHash(normalizedOp, normalizedScope, payload);
  const operations = Array.isArray(db?.stockOperations) ? db.stockOperations : [];
  const existingRecord = operations.find((op) => op && op.key === validKey) || null;

  if (existingRecord) {
    if (
      existingRecord.operationType !== normalizedOp ||
      existingRecord.targetScope !== normalizedScope ||
      existingRecord.payloadHash !== payloadHash
    ) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada em outra operação ou com parâmetros divergentes.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: existingRecord.operationType,
          existingTargetScope: existingRecord.targetScope,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return { validKey, existingRecord, payloadHash };
  }

  // Fallback persistente contra expiração/poda de stockOperations:
  // movimentações de estoque e entidades criadas com clientRequestId são persistidas no banco principal.
  const matchedMovements = (Array.isArray(db?.stockMovements) ? db.stockMovements : []).filter(
    (m) => m && m.clientRequestId === validKey
  );
  const matchedProduct = (Array.isArray(db?.products) ? db.products : []).find(
    (p) => p && p.createdClientRequestId === validKey
  ) || null;
  const matchedService = (Array.isArray(db?.services) ? db.services : []).find(
    (s) => s && s.createdClientRequestId === validKey
  ) || null;
  const matchedWorkOrder = (Array.isArray(db?.workOrders) ? db.workOrders : []).find(
    (o) => o && o.createdClientRequestId === validKey
  ) || null;
  const matchedQuoteCreate = (Array.isArray(db?.quotes) ? db.quotes : []).find(
    (q) => q && q.createdClientRequestId === validKey
  ) || null;
  const matchedQuote = (Array.isArray(db?.quotes) ? db.quotes : []).find(
    (q) => q && q.convertedClientRequestId === validKey
  ) || null;
  const matchedSaleCreate = (Array.isArray(db?.sales) ? db.sales : []).find(
    (s) => s && s.createdClientRequestId === validKey
  ) || null;
  const matchedSaleCancel = (Array.isArray(db?.sales) ? db.sales : []).find(
    (s) => s && s.cancelledClientRequestId === validKey
  ) || null;
  const matchedDeletedSale = (Array.isArray(db?.deletedSalesHistory) ? db.deletedSalesHistory : []).find(
    (d) => d && d.clientRequestId === validKey
  ) || null;
  const matchedDeletedSaleNested = (Array.isArray(db?.deletedSalesHistory) ? db.deletedSalesHistory : []).find((d) => {
    const ds = d && d.deletedSale;
    if (!ds) return false;
    if (ds.createdClientRequestId === validKey || ds.cancelledClientRequestId === validKey) {
      return true;
    }
    return Array.isArray(ds.appliedClientRequests) && ds.appliedClientRequests.some(
      (entry) => entry && (entry.key === validKey || entry.clientRequestId === validKey)
    );
  }) || null;
  const matchedDeletedWorkOrder = (Array.isArray(db?.deletedWorkOrdersHistory) ? db.deletedWorkOrdersHistory : []).find(
    (d) => d && d.clientRequestId === validKey
  ) || null;
  const matchedDeletedWorkOrderNested = (Array.isArray(db?.deletedWorkOrdersHistory) ? db.deletedWorkOrdersHistory : []).find((d) => {
    const dwo = d && d.deletedWorkOrder;
    if (!dwo) return false;
    if (dwo.createdClientRequestId === validKey) {
      return true;
    }
    return Array.isArray(dwo.appliedClientRequests) && dwo.appliedClientRequests.some(
      (entry) => entry && (entry.key === validKey || entry.clientRequestId === validKey)
    );
  }) || null;

  if (matchedProduct) {
    const recordedInitialQty = matchedMovements[0] ? roundStockQty(matchedMovements[0].quantity) : 0;
    const matchesCreate =
      normalizedOp === 'product_create' &&
      (matchedProduct.createdPayloadHash
        ? matchedProduct.createdPayloadHash === payloadHash
        : payload &&
          matchedProduct.name === payload.name &&
          matchedProduct.category === payload.category &&
          Number(matchedProduct.sellingPrice) === Number(payload.sellingPrice) &&
          recordedInitialQty === roundStockQty(Number(payload.initialStock ?? 0)));
    if (!matchesCreate) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada no cadastro de outro produto.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: 'product_create',
          existingTargetScope: matchedProduct.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedProduct.id,
        movementIds: matchedMovements.map((m) => m.id),
        recoveredFromCatalog: true,
        createdAt: matchedProduct.createdAt || '',
      },
    };
  }

  if (matchedService) {
    const matchesServiceCreate =
      normalizedOp === 'service_create' &&
      (matchedService.createdPayloadHash ? matchedService.createdPayloadHash === payloadHash : true);
    if (!matchesServiceCreate) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada no cadastro de outro serviço.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: 'service_create',
          existingTargetScope: matchedService.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedService.id,
        movementIds: [],
        recoveredFromServiceCatalog: true,
        createdAt: matchedService.createdAt || '',
      },
    };
  }

  if (matchedQuoteCreate) {
    const matchesQuoteCreate =
      normalizedOp === 'quote_create' &&
      (matchedQuoteCreate.createdPayloadHash ? matchedQuoteCreate.createdPayloadHash === payloadHash : true);
    if (!matchesQuoteCreate) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada na criação de outro orçamento.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: 'quote_create',
          existingTargetScope: matchedQuoteCreate.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedQuoteCreate.id,
        movementIds: [],
        recoveredFromQuoteCreate: true,
        createdAt: matchedQuoteCreate.createdAt || '',
      },
    };
  }

  if (matchedQuote) {
    const matchesQuoteConv =
      normalizedOp === 'quote_to_os' &&
      normalizedScope === matchedQuote.id &&
      (matchedQuote.convertedPayloadHash ? matchedQuote.convertedPayloadHash === payloadHash : true);
    if (!matchesQuoteConv) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada na conversão de outro orçamento.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: 'quote_to_os',
          existingTargetScope: matchedQuote.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedQuote.convertedWorkOrderId,
        movementIds: matchedMovements.map((m) => m.id),
        recoveredFromQuote: true,
        createdAt: matchedQuote.convertedAt || '',
      },
    };
  }

  if (matchedWorkOrder) {
    const matchesOsCreate =
      normalizedOp === 'os_create' &&
      normalizedScope === 'work_orders' &&
      (matchedWorkOrder.createdPayloadHash ? matchedWorkOrder.createdPayloadHash === payloadHash : true);
    if (!matchesOsCreate) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada na criação de outra Ordem de Serviço.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: 'os_create',
          existingTargetScope: matchedWorkOrder.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedWorkOrder.id,
        movementIds: matchedMovements.map((m) => m.id),
        recoveredFromWorkOrder: true,
        createdAt: matchedWorkOrder.createdAt || matchedWorkOrder.entryDate || '',
      },
    };
  }

  let matchedWorkOrderHistoryEntry = null;
  let matchedWorkOrderHistoryOwner = null;
  for (const wo of Array.isArray(db?.workOrders) ? db.workOrders : []) {
    if (!wo || !Array.isArray(wo.appliedClientRequests)) continue;
    const found = wo.appliedClientRequests.find((entry) => entry && entry.key === validKey);
    if (found) {
      matchedWorkOrderHistoryEntry = found;
      matchedWorkOrderHistoryOwner = wo;
      break;
    }
  }

  if (matchedWorkOrderHistoryEntry && matchedWorkOrderHistoryOwner) {
    const matchesHistory =
      matchedWorkOrderHistoryEntry.operationType === normalizedOp &&
      matchedWorkOrderHistoryOwner.id === normalizedScope &&
      matchedWorkOrderHistoryEntry.payloadHash === payloadHash;
    if (!matchesHistory) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada em edição anterior de Ordem de Serviço com parâmetros divergentes.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: matchedWorkOrderHistoryEntry.operationType,
          existingTargetScope: matchedWorkOrderHistoryOwner.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedWorkOrderHistoryOwner.id,
        movementIds: Array.isArray(matchedWorkOrderHistoryEntry.movementIds)
          ? matchedWorkOrderHistoryEntry.movementIds
          : matchedMovements.map((m) => m.id),
        recoveredFromWorkOrderHistory: true,
        createdAt: matchedWorkOrderHistoryEntry.createdAt || '',
      },
    };
  }

  if (matchedSaleCreate) {
    const matchesSaleCreate =
      normalizedOp === 'sale_create' &&
      normalizedScope === 'sales' &&
      (matchedSaleCreate.createdPayloadHash ? matchedSaleCreate.createdPayloadHash === payloadHash : true);
    if (!matchesSaleCreate) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada na criação de outra venda.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: 'sale_create',
          existingTargetScope: matchedSaleCreate.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 201,
        resultRefId: matchedSaleCreate.id,
        movementIds: matchedMovements.map((m) => m.id),
        recoveredFromSale: true,
        createdAt: matchedSaleCreate.createdAt || '',
      },
    };
  }

  if (matchedSaleCancel) {
    const matchesSaleCancel =
      normalizedOp === 'sale_cancel' &&
      normalizedScope === matchedSaleCancel.id &&
      (matchedSaleCancel.cancelledPayloadHash ? matchedSaleCancel.cancelledPayloadHash === payloadHash : true);
    if (!matchesSaleCancel) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada no cancelamento de outra venda.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: 'sale_cancel',
          existingTargetScope: matchedSaleCancel.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedSaleCancel.id,
        movementIds: matchedMovements.map((m) => m.id),
        recoveredFromSaleCancel: true,
        createdAt: matchedSaleCancel.cancelledAt || '',
      },
    };
  }

  let matchedSaleHistoryEntry = null;
  let matchedSaleHistoryOwner = null;
  for (const s of Array.isArray(db?.sales) ? db.sales : []) {
    if (!s || !Array.isArray(s.appliedClientRequests)) continue;
    const found = s.appliedClientRequests.find((entry) => entry && (entry.key === validKey || entry.clientRequestId === validKey));
    if (found) {
      matchedSaleHistoryEntry = found;
      matchedSaleHistoryOwner = s;
      break;
    }
  }

  if (matchedSaleHistoryEntry && matchedSaleHistoryOwner) {
    const matchesSaleHistory =
      matchedSaleHistoryEntry.operationType === normalizedOp &&
      matchedSaleHistoryOwner.id === normalizedScope &&
      matchedSaleHistoryEntry.payloadHash === payloadHash;
    if (!matchesSaleHistory) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada em operação anterior de venda com parâmetros divergentes.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: matchedSaleHistoryEntry.operationType,
          existingTargetScope: matchedSaleHistoryOwner.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedSaleHistoryOwner.id,
        movementIds: Array.isArray(matchedSaleHistoryEntry.movementIds)
          ? matchedSaleHistoryEntry.movementIds
          : matchedMovements.map((m) => m.id),
        recoveredFromSaleHistory: true,
        createdAt: matchedSaleHistoryEntry.createdAt || '',
      },
    };
  }

  if (matchedDeletedSale) {
    const matchesDeleted =
      normalizedOp === 'sale_delete' &&
      normalizedScope === matchedDeletedSale.id &&
      (matchedDeletedSale.payloadHash ? matchedDeletedSale.payloadHash === payloadHash : true);
    if (!matchesDeleted) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada na exclusão de venda anterior.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: 'sale_delete',
          existingTargetScope: matchedDeletedSale.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedDeletedSale.id,
        movementIds: Array.isArray(matchedDeletedSale.movementIds)
          ? matchedDeletedSale.movementIds
          : matchedMovements.map((m) => m.id),
        recoveredFromDeletedSaleHistory: true,
        createdAt: matchedDeletedSale.deletedAt || '',
      },
    };
  }

  if (matchedDeletedSaleNested) {
    throw new StockServiceError(
      'A chave clientRequestId já foi utilizada em uma venda posteriormente removida.',
      'IDEMPOTENCY_KEY_CONFLICT',
      409,
      {
        clientRequestId: validKey,
        existingOperationType: 'sale_archived_deleted',
        existingTargetScope: matchedDeletedSaleNested.id,
        requestedOperationType: normalizedOp,
        requestedTargetScope: normalizedScope,
      }
    );
  }

  if (matchedDeletedWorkOrder) {
    const matchesDeletedOS =
      normalizedOp === 'os_delete' &&
      normalizedScope === matchedDeletedWorkOrder.id &&
      (matchedDeletedWorkOrder.payloadHash ? matchedDeletedWorkOrder.payloadHash === payloadHash : true);
    if (!matchesDeletedOS) {
      throw new StockServiceError(
        'A chave clientRequestId já foi utilizada na exclusão de Ordem de Serviço anterior.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        {
          clientRequestId: validKey,
          existingOperationType: 'os_delete',
          existingTargetScope: matchedDeletedWorkOrder.id,
          requestedOperationType: normalizedOp,
          requestedTargetScope: normalizedScope,
        }
      );
    }
    return {
      validKey,
      payloadHash,
      existingRecord: {
        key: validKey,
        operationType: normalizedOp,
        targetScope: normalizedScope,
        payloadHash,
        statusCode: 200,
        resultRefId: matchedDeletedWorkOrder.id,
        movementIds: Array.isArray(matchedDeletedWorkOrder.movementIds)
          ? matchedDeletedWorkOrder.movementIds
          : matchedMovements.map((m) => m.id),
        recoveredFromDeletedWorkOrderHistory: true,
        createdAt: matchedDeletedWorkOrder.deletedAt || '',
      },
    };
  }

  if (matchedDeletedWorkOrderNested) {
    throw new StockServiceError(
      'A chave clientRequestId já foi utilizada em uma Ordem de Serviço posteriormente removida.',
      'IDEMPOTENCY_KEY_CONFLICT',
      409,
      {
        clientRequestId: validKey,
        existingOperationType: 'os_archived_deleted',
        existingTargetScope: matchedDeletedWorkOrderNested.id,
        requestedOperationType: normalizedOp,
        requestedTargetScope: normalizedScope,
      }
    );
  }

  if (matchedMovements.length > 0) {
    if (normalizedOp.startsWith('stock_movement_') && matchedMovements.length === 1 && payload) {
      const m = matchedMovements[0];
      const matchesMovement =
        m.productId === payload.productId &&
        m.type === payload.type &&
        m.direction === payload.direction &&
        roundStockQty(m.quantity) === roundStockQty(payload.quantity) &&
        (payload.referenceId ?? null) === (m.referenceId ?? null);
      if (matchesMovement) {
        return {
          validKey,
          payloadHash,
          existingRecord: {
            key: validKey,
            operationType: normalizedOp,
            targetScope: normalizedScope,
            payloadHash,
            statusCode: 200,
            resultRefId: m.referenceId ?? m.id,
            movementIds: [m.id],
            recoveredFromMovements: true,
            createdAt: m.createdAt,
          },
        };
      }
    }

    if (
      normalizedOp === 'os_add_items' &&
      matchedMovements.every((m) => m.referenceType === 'work_order' && m.referenceId === normalizedScope && m.type === 'saida_os') &&
      payload &&
      payload.addedPartQuantities
    ) {
      const movSums = {};
      for (const m of matchedMovements) {
        movSums[m.productId] = roundStockQty((movSums[m.productId] || 0) + Number(m.quantity || 0));
      }
      const canonicalMov = JSON.stringify(canonicalizeValue(movSums));
      const canonicalReq = JSON.stringify(canonicalizeValue(payload.addedPartQuantities));
      if (canonicalMov === canonicalReq) {
        return {
          validKey,
          payloadHash,
          existingRecord: {
            key: validKey,
            operationType: normalizedOp,
            targetScope: normalizedScope,
            payloadHash,
            statusCode: 200,
            resultRefId: normalizedScope,
            movementIds: matchedMovements.map((m) => m.id),
            recoveredFromMovements: true,
            createdAt: matchedMovements[0].createdAt,
          },
        };
      }
    }

    if (
      (normalizedOp === 'os_create' || normalizedOp === 'quote_to_os' || normalizedOp === 'os_reconcile' || normalizedOp === 'os_delete') &&
      matchedMovements.every((m) => m.referenceType === 'work_order' && m.referenceId === normalizedScope)
    ) {
      return {
        validKey,
        payloadHash,
        existingRecord: {
          key: validKey,
          operationType: normalizedOp,
          targetScope: normalizedScope,
          payloadHash,
          statusCode: 200,
          resultRefId: normalizedScope,
          movementIds: matchedMovements.map((m) => m.id),
          recoveredFromMovements: true,
          createdAt: matchedMovements[0].createdAt,
        },
      };
    }

    if (
      (normalizedOp === 'sale_create' || normalizedOp === 'sale_cancel' || normalizedOp === 'sale_delete') &&
      matchedMovements.every((m) => m.referenceType === 'sale' && (normalizedOp === 'sale_create' || m.referenceId === normalizedScope))
    ) {
      return {
        validKey,
        payloadHash,
        existingRecord: {
          key: validKey,
          operationType: normalizedOp,
          targetScope: normalizedScope,
          payloadHash,
          statusCode: normalizedOp === 'sale_create' ? 201 : 200,
          resultRefId: matchedMovements[0].referenceId || normalizedScope,
          movementIds: matchedMovements.map((m) => m.id),
          recoveredFromMovements: true,
          createdAt: matchedMovements[0].createdAt,
        },
      };
    }

    throw new StockServiceError(
      'A chave clientRequestId já foi registrada em movimentação de estoque anterior com parâmetros divergentes.',
      'IDEMPOTENCY_KEY_CONFLICT',
      409,
      {
        clientRequestId: validKey,
        existingMovementIds: matchedMovements.map((m) => m.id),
        requestedOperationType: normalizedOp,
        requestedTargetScope: normalizedScope,
      }
    );
  }

  return { validKey, existingRecord: null, payloadHash };
}

function appendStockOperationRecord(stockOperations, record, nowMs = Date.now()) {
  const list = Array.isArray(stockOperations) ? [...stockOperations] : [];
  list.push(record);
  if (list.length <= OPERATION_RETENTION_MAX) {
    return list;
  }
  const cutoffMs = nowMs - OPERATION_RETENTION_MS;
  const recentOrNewest = list.filter((item, idx) => {
    if (idx >= list.length - OPERATION_RETENTION_MAX) {
      return true;
    }
    const createdMs = item?.createdAt ? Date.parse(item.createdAt) : NaN;
    return Number.isFinite(createdMs) && createdMs >= cutoffMs;
  });
  return recentOrNewest;
}

function resolveDirection(type, explicitDirection) {
  if (!Object.prototype.hasOwnProperty.call(FIXED_DIRECTION_BY_TYPE, type)) {
    throw new StockServiceError(
      `Tipo de movimentação de estoque inválido: "${type}".`,
      'INVALID_MOVEMENT_TYPE',
      400,
      { type }
    );
  }
  const fixed = FIXED_DIRECTION_BY_TYPE[type];
  if (fixed) {
    if (explicitDirection && explicitDirection !== fixed) {
      throw new StockServiceError(
        `Direção "${explicitDirection}" incompatível com o tipo "${type}".`,
        'INVALID_MOVEMENT_DIRECTION',
        400,
        { type, expectedDirection: fixed, receivedDirection: explicitDirection }
      );
    }
    return fixed;
  }
  if (explicitDirection !== 'in' && explicitDirection !== 'out') {
    throw new StockServiceError(
      `O tipo "${type}" exige direção explícita "in" ou "out".`,
      'INVALID_MOVEMENT_DIRECTION',
      400,
      { type, receivedDirection: explicitDirection }
    );
  }
  return explicitDirection;
}

function resolveUserMeta(user) {
  if (!user || typeof user !== 'object') {
    return { userId: undefined, userName: 'Sistema' };
  }
  const userId = user.id ? String(user.id) : undefined;
  const userName = String(user.name || user.email || user.username || 'Sistema').trim() || 'Sistema';
  return { userId, userName };
}

function generateMovementId() {
  return `mov-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function applyStockMovement(db, params = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }

  const {
    productId,
    type,
    direction: explicitDirection,
    quantity: rawQuantity,
    referenceType = 'manual',
    referenceId,
    referenceLabel,
    reason: rawReason,
    unitCost: rawUnitCost,
    clientRequestId,
    movementClientRequestId,
    operationType,
    targetScope,
    idempotencyPayload,
    skipIdempotencyRecord = false,
    allowInactive = false,
    user,
    now,
  } = params;

  const direction = resolveDirection(type, explicitDirection);
  const quantity = validatePositiveQuantity(rawQuantity, 'quantidade');

  if (!productId || typeof productId !== 'string') {
    throw new StockServiceError('ID do produto é obrigatório para movimentação de estoque.', 'INVALID_PRODUCT_ID', 400);
  }

  const trimmedReason = typeof rawReason === 'string' ? rawReason.trim() : '';
  const requiresExplicitReason =
    referenceType === 'manual' || referenceType === 'product_edit';
  if (requiresExplicitReason && !trimmedReason) {
    throw new StockServiceError(
      'Motivo da movimentação é obrigatório.',
      'INVALID_REASON',
      400,
      { type, referenceType }
    );
  }
  const reason =
    trimmedReason ||
    `${type}${referenceLabel ? ` (${referenceLabel})` : referenceId ? ` (#${referenceId})` : ''}`;

  const effectiveOpType = operationType || `stock_movement_${type}`;
  const effectiveScope = targetScope || productId;
  const effectivePayload =
    idempotencyPayload || {
      productId,
      type,
      direction,
      quantity,
      referenceType,
      referenceId: referenceId ?? null,
      reason,
    };

  const idempotency = skipIdempotencyRecord
    ? { validKey: validateClientRequestId(movementClientRequestId ?? clientRequestId), existingRecord: null, payloadHash: null }
    : checkIdempotencyRecord(db, {
        clientRequestId,
        operationType: effectiveOpType,
        targetScope: effectiveScope,
        payload: effectivePayload,
      });

  const products = Array.isArray(db.products) ? db.products : [];
  const productIndex = products.findIndex((p) => p && p.id === productId);

  if (idempotency.existingRecord) {
    const existingMovementId = idempotency.existingRecord.movementIds?.[0];
    const existingMovement = existingMovementId
      ? (db.stockMovements || []).find((m) => m && m.id === existingMovementId) || null
      : null;
    const existingProduct = productIndex >= 0 ? products[productIndex] : null;
    return {
      nextDb: db,
      movement: existingMovement,
      product: existingProduct,
      skippedNonPhysical: existingProduct ? !isStockTrackedProduct(existingProduct) : false,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  if (productIndex < 0) {
    throw new StockServiceError(
      `Produto não encontrado para movimentação de estoque (${productId}).`,
      'PRODUCT_NOT_FOUND',
      404,
      { productId }
    );
  }

  const currentProduct = products[productIndex];
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();
  const { userId, userName } = resolveUserMeta(user);

  if (!isStockTrackedProduct(currentProduct)) {
    let nextOperations = db.stockOperations;
    let operationRecord = null;
    if (idempotency.validKey && !skipIdempotencyRecord) {
      operationRecord = {
        key: idempotency.validKey,
        operationType: effectiveOpType,
        targetScope: effectiveScope,
        payloadHash: idempotency.payloadHash,
        statusCode: 200,
        resultRefId: referenceId ?? productId,
        movementIds: [],
        summary: { skippedNonPhysical: true, productId },
        createdAt,
      };
      nextOperations = appendStockOperationRecord(db.stockOperations, operationRecord, operationNowMs);
    }

    const nextDb =
      nextOperations !== db.stockOperations
        ? { ...db, stockOperations: nextOperations }
        : db;

    return {
      nextDb,
      movement: null,
      product: currentProduct,
      skippedNonPhysical: true,
      idempotentReplay: false,
      operationRecord,
    };
  }

  const previousStock = roundStockQty(Number(currentProduct.stock ?? 0));
  if (!Number.isFinite(previousStock)) {
    throw new StockServiceError(
      `Saldo atual inválido para o produto "${currentProduct.name}".`,
      'INVALID_STOCK',
      400,
      { productId, stock: currentProduct.stock }
    );
  }

  if (direction === 'out') {
    if (currentProduct.isActive === false && !allowInactive) {
      throw new StockServiceError(
        `O produto "${currentProduct.name}" está inativo e não pode sofrer baixa de estoque.`,
        'INACTIVE_PRODUCT',
        409,
        { productId, productName: currentProduct.name }
      );
    }
    const candidateStock = roundStockQty(previousStock - quantity);
    if (previousStock < 0 || candidateStock < 0) {
      throw new StockServiceError(
        `Estoque insuficiente para "${currentProduct.name}". Disponível: ${previousStock}, solicitado: ${quantity}.`,
        'INSUFFICIENT_STOCK',
        409,
        {
          productId: currentProduct.id,
          productCode: currentProduct.code || '',
          productName: currentProduct.name || '',
          availableStock: previousStock,
          requestedQuantity: quantity,
          missingQuantity: roundStockQty(Math.max(0, quantity - Math.max(0, previousStock))),
        }
      );
    }
  }

  const newStock =
    direction === 'in'
      ? roundStockQty(previousStock + quantity)
      : roundStockQty(previousStock - quantity);

  if (direction === 'out' && newStock < 0) {
    throw new StockServiceError(
      `Operação resultaria em estoque negativo para "${currentProduct.name}".`,
      'INSUFFICIENT_STOCK',
      409,
      {
        productId: currentProduct.id,
        productName: currentProduct.name || '',
        availableStock: previousStock,
        requestedQuantity: quantity,
      }
    );
  }

  const resolvedUnitCost =
    rawUnitCost !== undefined && rawUnitCost !== null && Number.isFinite(Number(rawUnitCost))
      ? Number(rawUnitCost)
      : Number.isFinite(Number(currentProduct.costPrice))
      ? Number(currentProduct.costPrice)
      : undefined;

  const movement = {
    id: generateMovementId(),
    productId: currentProduct.id,
    productCode: String(currentProduct.code || ''),
    productName: String(currentProduct.name || ''),
    type,
    direction,
    quantity,
    previousStock,
    newStock,
    ...(resolvedUnitCost !== undefined ? { unitCost: resolvedUnitCost } : {}),
    referenceType,
    ...(referenceId !== undefined && referenceId !== null ? { referenceId: String(referenceId) } : {}),
    ...(referenceLabel ? { referenceLabel: String(referenceLabel) } : {}),
    reason,
    ...(idempotency.validKey ? { clientRequestId: idempotency.validKey } : {}),
    ...(userId ? { userId } : {}),
    userName,
    createdAt,
  };

  const updatedProduct = {
    ...currentProduct,
    stock: newStock,
  };

  const nextProducts = [...products];
  nextProducts[productIndex] = updatedProduct;

  const nextMovements = [...(Array.isArray(db.stockMovements) ? db.stockMovements : []), movement];

  let operationRecord = null;
  let nextOperations = Array.isArray(db.stockOperations) ? db.stockOperations : [];
  if (idempotency.validKey && !skipIdempotencyRecord) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: effectiveOpType,
      targetScope: effectiveScope,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: referenceId ?? movement.id,
      movementIds: [movement.id],
      summary: {
        productId: currentProduct.id,
        type,
        direction,
        quantity,
        previousStock,
        newStock,
      },
      createdAt,
    };
    nextOperations = appendStockOperationRecord(nextOperations, operationRecord, operationNowMs);
  }

  const nextDb = {
    ...db,
    products: nextProducts,
    stockMovements: nextMovements,
    stockOperations: nextOperations,
  };

  return {
    nextDb,
    movement,
    product: updatedProduct,
    skippedNonPhysical: false,
    idempotentReplay: false,
    operationRecord,
  };
}

function aggregateWorkOrderPartQuantities(items = [], productsById = new Map(), options = {}) {
  const { validateAllQuantities = true, requireKnownProduct = false } = options;
  const quantities = {};
  const skippedCustomOrService = [];
  const missingProductIds = new Set();

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    if (item.type !== 'peca') {
      continue;
    }
    if (validateAllQuantities) {
      validatePositiveQuantity(item.quantity, `quantidade do item "${item.description || item.productId || 'peça'}"`);
    }
    const qty = roundStockQty(Number(item.quantity));
    if (!Number.isFinite(qty) || qty <= 0) {
      continue;
    }
    if (item.isCustom === true || !item.productId) {
      skippedCustomOrService.push({
        description: item.description || '',
        reason: item.isCustom === true ? 'custom_item' : 'unlinked_item',
        quantity: qty,
      });
      continue;
    }

    const product = productsById.get(item.productId);
    if (!product) {
      missingProductIds.add(item.productId);
      if (requireKnownProduct) {
        throw new StockServiceError(
          `Produto vinculado ao item "${item.description || item.productId}" não encontrado no estoque.`,
          'PRODUCT_NOT_FOUND',
          404,
          { productId: item.productId, itemDescription: item.description || '' }
        );
      }
      continue;
    }

    if (!isStockTrackedProduct(product)) {
      skippedCustomOrService.push({
        productId: product.id,
        description: item.description || product.name || '',
        reason: 'non_physical_category',
        quantity: qty,
      });
      continue;
    }

    quantities[product.id] = roundStockQty((quantities[product.id] || 0) + qty);
  }

  return {
    quantities,
    skippedCustomOrService,
    missingProductIds: Array.from(missingProductIds),
  };
}

function getWorkOrderProvenNetQuantities(stockMovements = [], workOrderId) {
  const byProduct = {};
  let movementCount = 0;

  for (const mov of Array.isArray(stockMovements) ? stockMovements : []) {
    if (!mov || mov.referenceType !== 'work_order' || mov.referenceId !== workOrderId) {
      continue;
    }
    if (mov.type !== 'saida_os' && mov.type !== 'estorno_os') {
      continue;
    }
    movementCount += 1;
    const delta = mov.type === 'saida_os' ? Number(mov.quantity) : -Number(mov.quantity);
    if (!Number.isFinite(delta)) {
      continue;
    }
    const nextVal = roundStockQty((byProduct[mov.productId] || 0) + delta);
    if (Math.abs(nextVal) < 1e-6) {
      delete byProduct[mov.productId];
    } else {
      byProduct[mov.productId] = nextVal;
    }
  }

  return { byProduct, movementCount };
}

function normalizeLegacyMap(mapObj) {
  const clean = {};
  if (!mapObj || typeof mapObj !== 'object') {
    return clean;
  }
  for (const [productId, rawQty] of Object.entries(mapObj)) {
    const qty = roundStockQty(Number(rawQty));
    if (productId && Number.isFinite(qty) && qty > 0) {
      clean[productId] = qty;
    }
  }
  return clean;
}

function reconcileWorkOrderStock(db, params = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }

  const {
    workOrderId,
    workOrderNumber,
    existingWorkOrder = null,
    previousItems,
    nextItems,
    previousStatus,
    nextStatus,
    isDeletion = false,
    referenceType = 'work_order',
    reasonPrefix,
    user,
    clientRequestId,
    movementClientRequestId,
    skipIdempotencyRecord = false,
    targetScope,
    now,
  } = params;

  if (!workOrderId || typeof workOrderId !== 'string') {
    throw new StockServiceError('workOrderId é obrigatório para reconciliar estoque da OS.', 'INVALID_WORK_ORDER_ID', 400);
  }

  const effectivePreviousStatus = previousStatus ?? existingWorkOrder?.status;
  const effectiveNextStatus = isDeletion ? 'cancelada' : nextStatus ?? existingWorkOrder?.status ?? 'orcamento';
  const effectivePreviousItems = previousItems ?? existingWorkOrder?.items ?? [];
  const effectiveNextItems = isDeletion ? [] : nextItems ?? existingWorkOrder?.items ?? [];

  const products = Array.isArray(db.products) ? db.products : [];
  const productsById = new Map(products.filter(Boolean).map((p) => [p.id, p]));

  const desiredAgg =
    isDeletion || effectiveNextStatus === 'cancelada'
      ? { quantities: {}, skippedCustomOrService: [], missingProductIds: [] }
      : aggregateWorkOrderPartQuantities(effectiveNextItems, productsById, {
          validateAllQuantities: true,
          requireKnownProduct: false,
        });

  const operationType = isDeletion
    ? 'os_delete'
    : !existingWorkOrder
    ? referenceType === 'quote_conversion'
      ? 'quote_to_os'
      : 'os_create'
    : 'os_reconcile';
  const effectiveScope = targetScope || workOrderId;
  const idempotencyPayload = {
    workOrderId,
    isDeletion,
    nextStatus: effectiveNextStatus,
    desiredQuantities: desiredAgg.quantities,
  };

  const idempotency = skipIdempotencyRecord
    ? {
        validKey: validateClientRequestId(movementClientRequestId ?? clientRequestId),
        existingRecord: null,
        payloadHash: null,
      }
    : checkIdempotencyRecord(db, {
        clientRequestId,
        operationType,
        targetScope: effectiveScope,
        payload: idempotencyPayload,
      });

  if (idempotency.existingRecord) {
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovements = (db.stockMovements || []).filter((m) => m && movIds.has(m.id));
    const persistedSummary = idempotency.existingRecord.summary || { idempotentReplay: true };
    const hasPersistedLegacy = Object.prototype.hasOwnProperty.call(
      persistedSummary,
      'legacyUntrackedQuantities'
    );
    const persistedLegacyMap = hasPersistedLegacy
      ? persistedSummary.legacyUntrackedQuantities || undefined
      : existingWorkOrder?.legacyUntrackedQuantities;
    const persistedTrackingVersion =
      persistedSummary.stockTrackingVersion ?? existingWorkOrder?.stockTrackingVersion ?? 1;

    return {
      nextDb: db,
      movements: existingMovements,
      stockTrackingVersion: persistedTrackingVersion,
      legacyUntrackedQuantities: persistedLegacyMap,
      stockAudit: persistedSummary,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const proven = getWorkOrderProvenNetQuantities(db.stockMovements || [], workOrderId);
  const hasExistingWorkOrder = Boolean(existingWorkOrder);
  const hasExplicitLegacyTracking = Boolean(existingWorkOrder?.stockTrackingVersion);
  const isUntouchedLegacyOS =
    hasExistingWorkOrder && !hasExplicitLegacyTracking && proven.movementCount === 0;

  let baselineLegacyMap = {};
  if (hasExistingWorkOrder && existingWorkOrder.legacyUntrackedQuantities) {
    baselineLegacyMap = normalizeLegacyMap(existingWorkOrder.legacyUntrackedQuantities);
  } else if (isUntouchedLegacyOS && effectivePreviousStatus !== 'cancelada') {
    const prevAgg = aggregateWorkOrderPartQuantities(effectivePreviousItems, productsById, {
      validateAllQuantities: false,
      requireKnownProduct: false,
    });
    baselineLegacyMap = normalizeLegacyMap(prevAgg.quantities);
  }

  const allProductIds = new Set([
    ...Object.keys(desiredAgg.quantities),
    ...Object.keys(proven.byProduct),
    ...Object.keys(baselineLegacyMap),
    ...desiredAgg.missingProductIds,
  ]);

  const sortedProductIds = Array.from(allProductIds).sort();
  const nextLegacyMap = {};
  const movements = [];
  let workingDb = db;
  let legacyUntrackedSkipped = 0;

  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();
  const label = workOrderNumber ? `OS #${workOrderNumber}` : `OS ${workOrderId}`;

  for (const productId of sortedProductIds) {
    const desired = roundStockQty(desiredAgg.quantities[productId] || 0);
    const provenQty = roundStockQty(proven.byProduct[productId] || 0);
    const legacyQty = roundStockQty(baselineLegacyMap[productId] || 0);
    const effectiveConsumed = roundStockQty(provenQty + legacyQty);

    if (desiredAgg.missingProductIds.includes(productId) && !proven.byProduct[productId] && !baselineLegacyMap[productId]) {
      throw new StockServiceError(
        `Produto vinculado na OS não encontrado no estoque (${productId}).`,
        'PRODUCT_NOT_FOUND',
        404,
        { productId, workOrderId }
      );
    }

    if (desired > effectiveConsumed) {
      const consumeQty = roundStockQty(desired - effectiveConsumed);
      const result = applyStockMovement(workingDb, {
        productId,
        type: 'saida_os',
        quantity: consumeQty,
        referenceType: 'work_order',
        referenceId: workOrderId,
        referenceLabel: label,
        reason: reasonPrefix
          ? `${reasonPrefix} (${label})`
          : referenceType === 'quote_conversion'
          ? `Baixa na conversão de orçamento para ${label}`
          : !hasExistingWorkOrder
          ? `Baixa de peça na abertura da ${label}`
          : `Ajuste de peça na edição da ${label}`,
        movementClientRequestId: idempotency.validKey,
        skipIdempotencyRecord: true,
        allowInactive: false,
        user,
        now: createdAt,
      });
      workingDb = result.nextDb;
      if (result.movement) {
        movements.push(result.movement);
      }
      if (legacyQty > 0) {
        nextLegacyMap[productId] = legacyQty;
      }
    } else if (desired < effectiveConsumed) {
      const reduceQty = roundStockQty(effectiveConsumed - desired);
      const refundQty = roundStockQty(Math.min(reduceQty, Math.max(0, provenQty)));

      if (refundQty > 0) {
        const result = applyStockMovement(workingDb, {
          productId,
          type: 'estorno_os',
          quantity: refundQty,
          referenceType: 'work_order',
          referenceId: workOrderId,
          referenceLabel: label,
          reason: isDeletion
            ? `Estorno por exclusão da ${label}`
            : effectiveNextStatus === 'cancelada'
            ? `Estorno por cancelamento da ${label}`
            : `Estorno por remoção/redução de peça na ${label}`,
          movementClientRequestId: idempotency.validKey,
          skipIdempotencyRecord: true,
          allowInactive: true,
          user,
          now: createdAt,
        });
        workingDb = result.nextDb;
        if (result.movement) {
          movements.push(result.movement);
        }
      }

      const untrackedReduction = roundStockQty(reduceQty - refundQty);
      if (untrackedReduction > 0) {
        legacyUntrackedSkipped = roundStockQty(legacyUntrackedSkipped + untrackedReduction);
      }
      const remainingLegacy = roundStockQty(Math.max(0, legacyQty - untrackedReduction));
      if (remainingLegacy > 0) {
        nextLegacyMap[productId] = remainingLegacy;
      }
    } else if (legacyQty > 0) {
      nextLegacyMap[productId] = legacyQty;
    }
  }

  const finalLegacyMap = Object.keys(nextLegacyMap).length > 0 ? nextLegacyMap : undefined;
  const stockAudit = {
    workOrderId,
    isLegacyUntracked: isUntouchedLegacyOS || Object.keys(baselineLegacyMap).length > 0,
    legacyUntrackedSkipped,
    movementsCount: movements.length,
    netQuantitiesDesired: desiredAgg.quantities,
    skippedNonPhysicalItems: desiredAgg.skippedCustomOrService.length,
  };

  let operationRecord = null;
  if (idempotency.validKey && !skipIdempotencyRecord) {
    operationRecord = {
      key: idempotency.validKey,
      operationType,
      targetScope: effectiveScope,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: workOrderId,
      movementIds: movements.map((m) => m.id),
      summary: {
        ...stockAudit,
        stockTrackingVersion: 1,
        legacyUntrackedQuantities: finalLegacyMap ?? null,
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    movements,
    stockTrackingVersion: 1,
    legacyUntrackedQuantities: finalLegacyMap,
    stockAudit,
    idempotentReplay: false,
    operationRecord,
  };
}

function validateNonNegativePrice(value, fieldLabel) {
  if (value === undefined || value === null || value === '') {
    return 0;
  }
  if (typeof value === 'boolean' || typeof value === 'object') {
    throw new StockServiceError(`Valor inválido para ${fieldLabel}.`, 'INVALID_NUMBER', 400, { fieldLabel });
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new StockServiceError(`O campo ${fieldLabel} não pode ser negativo.`, 'INVALID_NUMBER', 400, { fieldLabel, received: value });
  }
  return Math.round(parsed * 100) / 100;
}

function productHasHistoryOrStock(db, productId) {
  const products = Array.isArray(db?.products) ? db.products : [];
  const product = products.find((p) => p && p.id === productId) || null;
  if (!product) {
    return {
      exists: false,
      hasBalance: false,
      stock: 0,
      movementCount: 0,
      workOrderCount: 0,
      saleCount: 0,
      quoteCount: 0,
      canDelete: false,
    };
  }

  const stock = roundStockQty(Number(product.stock ?? 0));
  const hasBalance = isStockTrackedProduct(product) ? Math.abs(stock) > 1e-6 : false;
  const movementCount = (Array.isArray(db?.stockMovements) ? db.stockMovements : []).filter(
    (m) => m && m.productId === productId
  ).length;
  const workOrderCount = (Array.isArray(db?.workOrders) ? db.workOrders : []).filter(
    (os) => Array.isArray(os?.items) && os.items.some((it) => it && it.productId === productId)
  ).length;
  const saleCount = (Array.isArray(db?.sales) ? db.sales : []).filter(
    (s) => Array.isArray(s?.items) && s.items.some((it) => it && it.productId === productId)
  ).length;
  const quoteCount = (Array.isArray(db?.quotes) ? db.quotes : []).filter(
    (q) => Array.isArray(q?.items) && q.items.some((it) => it && it.productId === productId)
  ).length;

  return {
    exists: true,
    hasBalance,
    stock,
    movementCount,
    workOrderCount,
    saleCount,
    quoteCount,
    hasReferences: movementCount > 0 || workOrderCount > 0 || saleCount > 0 || quoteCount > 0,
    canDelete: !hasBalance && movementCount === 0 && workOrderCount === 0 && saleCount === 0 && quoteCount === 0,
  };
}

function applyManualStockMovement(db, params = {}) {
  const { productId, type, quantity, reason, unitCost, clientRequestId, user, now } = params;
  if (!MANUAL_STOCK_MOVEMENT_TYPES.includes(type)) {
    throw new StockServiceError(
      'Tipo de movimentação manual inválido. Utilize entrada_manual, ajuste_positivo ou ajuste_negativo.',
      'INVALID_MANUAL_MOVEMENT_TYPE',
      400,
      { type, allowedTypes: MANUAL_STOCK_MOVEMENT_TYPES }
    );
  }
  const products = Array.isArray(db?.products) ? db.products : [];
  const product = products.find((p) => p && p.id === productId);
  if (!product) {
    throw new StockServiceError(
      `Produto não encontrado para movimentação de estoque (${productId}).`,
      'PRODUCT_NOT_FOUND',
      404,
      { productId }
    );
  }
  if (!isStockTrackedProduct(product)) {
    throw new StockServiceError(
      'Produtos da categoria Mão de Obra não possuem controle físico nem movimentação de estoque.',
      'NON_PHYSICAL_PRODUCT',
      400,
      { productId, category: product.category }
    );
  }

  return applyStockMovement(db, {
    productId,
    type,
    quantity,
    referenceType: 'manual',
    reason,
    unitCost,
    clientRequestId,
    user,
    now,
  });
}

function createProductTransactional(db, payload = {}, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { clientRequestId, user, now } = options;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const name = normalizeUpper(payload.name);
  if (!name) {
    throw new StockServiceError('Informe o nome do produto ou peça.', 'PRODUCT_NAME_REQUIRED', 400);
  }

  const category = String(payload.category || 'pecas').trim() || 'pecas';
  const isPhysical = category !== 'mao_de_obra';
  const code = normalizeUpper(payload.code, `PRD${Date.now().toString().slice(-4)}`);
  const brand = normalizeUpper(payload.brand);
  const costPrice = validateNonNegativePrice(payload.costPrice, 'preço de custo');
  const sellingPrice = validateNonNegativePrice(payload.sellingPrice, 'preço de venda');
  const initialStock = isPhysical
    ? payload.stock !== undefined && payload.stock !== null && payload.stock !== ''
      ? validateNonNegativeStock(payload.stock, 'estoque inicial')
      : 0
    : 0;
  const minStock = isPhysical
    ? payload.minStock !== undefined && payload.minStock !== null && payload.minStock !== ''
      ? validateNonNegativeStock(payload.minStock, 'estoque mínimo')
      : 2
    : 0;
  const unit = normalizeUpper(payload.unit, isPhysical ? 'UN' : 'SV');
  const ncm = normalizeUpper(payload.ncm, '84717090');
  const cfop = normalizeUpper(payload.cfop, '5102');
  const warrantyDays =
    payload.warrantyDays !== undefined && payload.warrantyDays !== null && payload.warrantyDays !== ''
      ? Math.max(0, Math.round(Number(payload.warrantyDays)))
      : 90;
  if (!Number.isFinite(warrantyDays)) {
    throw new StockServiceError('Garantia padrão inválida.', 'INVALID_WARRANTY', 400);
  }
  const imageUrl = payload.imageUrl ? String(payload.imageUrl).trim() : undefined;
  const isActive = payload.isActive !== false;

  const effectiveRequestId = clientRequestId ?? payload.clientRequestId;
  const idempotencyPayload = {
    code,
    name,
    category,
    brand,
    costPrice,
    sellingPrice,
    initialStock,
    minStock,
    unit,
    ncm,
    cfop,
    warrantyDays,
    isActive,
  };

  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'product_create',
    targetScope: 'products',
    payload: idempotencyPayload,
  });

  if (idempotency.existingRecord) {
    const existingProduct = (db.products || []).find(
      (p) => p && (p.id === idempotency.existingRecord.resultRefId || p.createdClientRequestId === idempotency.validKey)
    ) || null;
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovement = (db.stockMovements || []).find((m) => m && movIds.has(m.id)) || null;
    return {
      nextDb: db,
      product: existingProduct,
      movement: existingMovement,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const existingProducts = Array.isArray(db.products) ? db.products : [];
  let newId = `prod-${Date.now()}`;
  while (existingProducts.some((p) => p && p.id === newId)) {
    newId = `prod-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  }

  const baseProduct = {
    id: newId,
    code,
    name,
    category,
    brand,
    costPrice,
    sellingPrice,
    stock: 0,
    minStock,
    unit,
    ncm,
    cfop,
    warrantyDays,
    ...(imageUrl ? { imageUrl } : {}),
    isActive,
    createdAt,
    ...(idempotency.validKey
      ? {
          createdClientRequestId: idempotency.validKey,
          createdPayloadHash: idempotency.payloadHash,
        }
      : {}),
  };

  let workingDb = {
    ...db,
    products: [...existingProducts, baseProduct],
    stockMovements: Array.isArray(db.stockMovements) ? [...db.stockMovements] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  let initialMovement = null;
  let finalProduct = baseProduct;

  if (isPhysical && initialStock > 0) {
    const movResult = applyStockMovement(workingDb, {
      productId: newId,
      type: 'entrada_manual',
      quantity: initialStock,
      referenceType: 'manual',
      reason: 'Saldo inicial no cadastro do produto',
      unitCost: costPrice,
      movementClientRequestId: idempotency.validKey,
      skipIdempotencyRecord: true,
      user,
      now: createdAt,
    });
    workingDb = movResult.nextDb;
    initialMovement = movResult.movement;
    finalProduct = movResult.product;
  }

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'product_create',
      targetScope: 'products',
      payloadHash: idempotency.payloadHash,
      statusCode: 201,
      resultRefId: finalProduct.id,
      movementIds: initialMovement ? [initialMovement.id] : [],
      summary: {
        productId: finalProduct.id,
        category,
        initialStock,
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    product: finalProduct,
    movement: initialMovement,
    idempotentReplay: false,
    operationRecord,
  };
}

function updateProductTransactional(db, productId, payload = {}, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { clientRequestId, now } = options;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const products = Array.isArray(db.products) ? db.products : [];
  const index = products.findIndex((p) => p && p.id === productId);
  if (index < 0) {
    throw new StockServiceError('Produto não encontrado.', 'PRODUCT_NOT_FOUND', 404, { productId });
  }
  const existing = products[index];

  if (payload.stock !== undefined && payload.stock !== null && payload.stock !== '') {
    const incomingStock = Number(payload.stock);
    const currentStock = roundStockQty(Number(existing.stock ?? 0));
    if (!Number.isFinite(incomingStock) || roundStockQty(incomingStock) !== currentStock) {
      throw new StockServiceError(
        'Não é permitido alterar o saldo diretamente na edição do produto. Utilize Entrada ou Ajuste Manual de Estoque.',
        'STOCK_DIRECT_EDIT_FORBIDDEN',
        400,
        { productId, currentStock, requestedStock: payload.stock }
      );
    }
  }

  const nextCategory = payload.category !== undefined ? String(payload.category || '').trim() || existing.category : existing.category;
  if (isStockTrackedProduct(existing) && nextCategory === 'mao_de_obra') {
    const usage = productHasHistoryOrStock(db, productId);
    if (usage.hasBalance || usage.movementCount > 0) {
      throw new StockServiceError(
        'Não é possível converter um produto físico com saldo ou movimentações para a categoria Mão de Obra.',
        'PRODUCT_HAS_HISTORY_OR_STOCK',
        409,
        usage
      );
    }
  }

  const nextName = payload.name !== undefined ? normalizeUpper(payload.name) : existing.name;
  if (!nextName) {
    throw new StockServiceError('Informe o nome do produto ou peça.', 'PRODUCT_NAME_REQUIRED', 400);
  }

  const nextCode = payload.code !== undefined ? normalizeUpper(payload.code) : existing.code;
  const nextBrand = payload.brand !== undefined ? normalizeUpper(payload.brand) : existing.brand;
  const nextUnit = payload.unit !== undefined ? normalizeUpper(payload.unit) : existing.unit;
  const nextNcm = payload.ncm !== undefined ? normalizeUpper(payload.ncm) : existing.ncm;
  const nextCfop = payload.cfop !== undefined ? normalizeUpper(payload.cfop) : existing.cfop;
  const nextCostPrice = payload.costPrice !== undefined ? validateNonNegativePrice(payload.costPrice, 'preço de custo') : Number(existing.costPrice || 0);
  const nextSellingPrice = payload.sellingPrice !== undefined ? validateNonNegativePrice(payload.sellingPrice, 'preço de venda') : Number(existing.sellingPrice || 0);
  const nextMinStock =
    nextCategory === 'mao_de_obra'
      ? 0
      : payload.minStock !== undefined && payload.minStock !== null && payload.minStock !== ''
      ? validateNonNegativeStock(payload.minStock, 'estoque mínimo')
      : Number(existing.minStock ?? 0);
  const nextWarrantyDays =
    payload.warrantyDays !== undefined && payload.warrantyDays !== null && payload.warrantyDays !== ''
      ? Math.max(0, Math.round(Number(payload.warrantyDays)))
      : existing.warrantyDays !== undefined
      ? Number(existing.warrantyDays)
      : 90;
  if (!Number.isFinite(nextWarrantyDays)) {
    throw new StockServiceError('Garantia padrão inválida.', 'INVALID_WARRANTY', 400);
  }
  const nextImageUrl = payload.imageUrl !== undefined ? (payload.imageUrl || undefined) : existing.imageUrl;
  const nextIsActive = payload.isActive !== undefined ? Boolean(payload.isActive) : existing.isActive !== false;

  const effectiveRequestId = clientRequestId ?? payload.clientRequestId;
  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'product_update',
    targetScope: productId,
    payload: {
      code: nextCode,
      name: nextName,
      category: nextCategory,
      brand: nextBrand,
      unit: nextUnit,
      ncm: nextNcm,
      cfop: nextCfop,
      costPrice: nextCostPrice,
      sellingPrice: nextSellingPrice,
      minStock: nextMinStock,
      warrantyDays: nextWarrantyDays,
      isActive: nextIsActive,
    },
  });

  if (idempotency.existingRecord) {
    return {
      nextDb: db,
      product: existing,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const updatedProduct = {
    ...existing,
    code: nextCode,
    name: nextName,
    category: nextCategory,
    brand: nextBrand,
    unit: nextUnit,
    ncm: nextNcm,
    cfop: nextCfop,
    costPrice: nextCostPrice,
    sellingPrice: nextSellingPrice,
    stock: nextCategory === 'mao_de_obra' ? 0 : roundStockQty(Number(existing.stock ?? 0)),
    minStock: nextMinStock,
    warrantyDays: nextWarrantyDays,
    ...(nextImageUrl !== undefined ? { imageUrl: nextImageUrl } : {}),
    isActive: nextIsActive,
    updatedAt: createdAt,
  };

  if (nextImageUrl === undefined && Object.prototype.hasOwnProperty.call(updatedProduct, 'imageUrl')) {
    delete updatedProduct.imageUrl;
  }

  const nextProducts = [...products];
  nextProducts[index] = updatedProduct;

  let nextOperations = Array.isArray(db.stockOperations) ? db.stockOperations : [];
  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'product_update',
      targetScope: productId,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: productId,
      movementIds: [],
      summary: { productId },
      createdAt,
    };
    nextOperations = appendStockOperationRecord(nextOperations, operationRecord, operationNowMs);
  }

  return {
    nextDb: {
      ...db,
      products: nextProducts,
      stockOperations: nextOperations,
    },
    product: updatedProduct,
    idempotentReplay: false,
    operationRecord,
  };
}

function inactivateProductTransactional(db, productId, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { clientRequestId, user, now } = options;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();
  const { userName } = resolveUserMeta(user);

  const products = Array.isArray(db.products) ? db.products : [];
  const index = products.findIndex((p) => p && p.id === productId);
  if (index < 0) {
    throw new StockServiceError('Produto não encontrado.', 'PRODUCT_NOT_FOUND', 404, { productId });
  }
  const existing = products[index];

  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId,
    operationType: 'product_inactivate',
    targetScope: productId,
    payload: { productId, isActive: false },
  });

  if (idempotency.existingRecord) {
    return {
      nextDb: db,
      product: existing,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const inactivatedProduct = {
    ...existing,
    isActive: false,
    inactivatedAt: existing.isActive === false && existing.inactivatedAt ? existing.inactivatedAt : createdAt,
    inactivatedBy: existing.isActive === false && existing.inactivatedBy ? existing.inactivatedBy : userName,
    updatedAt: createdAt,
  };

  const nextProducts = [...products];
  nextProducts[index] = inactivatedProduct;

  let nextOperations = Array.isArray(db.stockOperations) ? db.stockOperations : [];
  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'product_inactivate',
      targetScope: productId,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: productId,
      movementIds: [],
      summary: { productId, isActive: false },
      createdAt,
    };
    nextOperations = appendStockOperationRecord(nextOperations, operationRecord, operationNowMs);
  }

  return {
    nextDb: {
      ...db,
      products: nextProducts,
      stockOperations: nextOperations,
    },
    product: inactivatedProduct,
    idempotentReplay: false,
    operationRecord,
  };
}

function deleteProductTransactional(db, productId, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const products = Array.isArray(db.products) ? db.products : [];
  const existing = products.find((p) => p && p.id === productId);
  if (!existing) {
    throw new StockServiceError('Produto não encontrado.', 'PRODUCT_NOT_FOUND', 404, { productId });
  }

  const usage = productHasHistoryOrStock(db, productId);
  if (!usage.canDelete) {
    throw new StockServiceError(
      'Este produto possui saldo em estoque ou histórico vinculado (movimentações, OS, vendas ou orçamentos) e não pode ser excluído. Utilize a opção Inativar produto.',
      'PRODUCT_HAS_HISTORY_OR_STOCK',
      409,
      { productId, ...usage }
    );
  }

  return {
    nextDb: {
      ...db,
      products: products.filter((p) => p && p.id !== productId),
    },
    deletedProduct: existing,
    usage,
  };
}

const SERVICE_CATEGORIES = new Set([
  'formatacao',
  'limpeza',
  'hardware',
  'tela_teclado',
  'impressora',
  'outro',
]);

function validateServiceCategory(value, defaultCategory = 'outro') {
  if (value === undefined || value === null || String(value).trim() === '') {
    return defaultCategory;
  }
  const normalized = String(value).trim().toLowerCase();
  if (!SERVICE_CATEGORIES.has(normalized)) {
    throw new StockServiceError(
      'Categoria de serviço inválida.',
      'INVALID_SERVICE_CATEGORY',
      400,
      { category: value, allowedCategories: Array.from(SERVICE_CATEGORIES) }
    );
  }
  return normalized;
}

function validateServiceEstimatedHours(value, defaultHours = 1) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return defaultHours;
  }
  if (typeof value === 'boolean' || typeof value === 'object') {
    throw new StockServiceError('Tempo estimado de serviço inválido.', 'INVALID_ESTIMATED_HOURS', 400, { received: value });
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new StockServiceError('O tempo estimado do serviço deve ser maior que zero.', 'INVALID_ESTIMATED_HOURS', 400, { received: value });
  }
  return Math.round(parsed * 100) / 100;
}

function validateServiceWarrantyDays(value, defaultDays = 90) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return defaultDays;
  }
  if (typeof value === 'boolean' || typeof value === 'object') {
    throw new StockServiceError('Garantia padrão inválida.', 'INVALID_WARRANTY', 400, { received: value });
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new StockServiceError('Garantia padrão inválida.', 'INVALID_WARRANTY', 400, { received: value });
  }
  return Math.round(parsed);
}

function validateServiceIssRate(value, defaultRate = 3.5) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return defaultRate;
  }
  if (typeof value === 'boolean' || typeof value === 'object') {
    throw new StockServiceError('Alíquota de ISS inválida.', 'INVALID_ISS_RATE', 400, { received: value });
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    throw new StockServiceError('A alíquota de ISS deve ser um valor entre 0 e 100%.', 'INVALID_ISS_RATE', 400, { received: value });
  }
  return Math.round(parsed * 100) / 100;
}

function validateServiceRequiredPriceOnUpdate(value, fieldLabel) {
  if (value === null || (typeof value === 'string' && value.trim() === '')) {
    throw new StockServiceError(`Valor inválido para ${fieldLabel}.`, 'INVALID_NUMBER', 400, { fieldLabel, received: value });
  }
  return validateNonNegativePrice(value, fieldLabel);
}

function serviceHasReferences(db, serviceId) {
  const services = Array.isArray(db?.services) ? db.services : [];
  const exists = services.some((s) => s && s.id === serviceId);
  if (!exists) {
    return {
      exists: false,
      workOrderCount: 0,
      saleCount: 0,
      quoteCount: 0,
      planCount: 0,
      contractCount: 0,
      hasReferences: false,
      canDelete: false,
    };
  }

  const matchesItem = (it) => Boolean(it && (it.serviceId === serviceId || it.productId === serviceId));
  const matchesPlanSrv = (srv) => Boolean(srv && (srv.id === serviceId || srv.serviceId === serviceId));

  const workOrderCount = (Array.isArray(db?.workOrders) ? db.workOrders : []).filter(
    (os) => Array.isArray(os?.items) && os.items.some(matchesItem)
  ).length;
  const saleCount = (Array.isArray(db?.sales) ? db.sales : []).filter(
    (s) => Array.isArray(s?.items) && s.items.some(matchesItem)
  ).length;
  const quoteCount = (Array.isArray(db?.quotes) ? db.quotes : []).filter(
    (q) => Array.isArray(q?.items) && q.items.some(matchesItem)
  ).length;
  const planCount = (Array.isArray(db?.companyPlans) ? db.companyPlans : []).filter(
    (p) =>
      (Array.isArray(p?.services) && p.services.some(matchesPlanSrv)) ||
      (Array.isArray(p?.includedServices) && p.includedServices.some(matchesPlanSrv))
  ).length;
  const contractCount = (Array.isArray(db?.companyContracts) ? db.companyContracts : []).filter(
    (c) =>
      (Array.isArray(c?.services) && c.services.some(matchesPlanSrv)) ||
      (Array.isArray(c?.includedServices) && c.includedServices.some(matchesPlanSrv))
  ).length;

  const hasReferences =
    workOrderCount > 0 || saleCount > 0 || quoteCount > 0 || planCount > 0 || contractCount > 0;

  return {
    exists: true,
    workOrderCount,
    saleCount,
    quoteCount,
    planCount,
    contractCount,
    hasReferences,
    canDelete: !hasReferences,
  };
}

function createServiceTransactional(db, payload = {}, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { clientRequestId, canEditCost = true, now } = options;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const name = normalizeUpper(payload?.name);
  if (!name) {
    throw new StockServiceError('Informe o nome do serviço.', 'SERVICE_NAME_REQUIRED', 400);
  }

  const category = validateServiceCategory(payload?.category, 'outro');
  const code = normalizeUpper(payload?.code, `SRV${Date.now().toString().slice(-4)}`);
  const isHideRevenue = Boolean(payload?.hideRevenue);
  const allowCost = Boolean(canEditCost) && !isHideRevenue;
  const costPrice = allowCost
    ? validateNonNegativePrice(payload?.costPrice, 'preço de custo do serviço')
    : 0;
  const price =
    payload?.price !== undefined && payload?.price !== null && payload?.price !== ''
      ? validateNonNegativePrice(payload.price, 'preço do serviço')
      : 0;
  const estimatedHours = validateServiceEstimatedHours(payload?.estimatedHours, 1);
  const defaultWarrantyDays = validateServiceWarrantyDays(payload?.defaultWarrantyDays, 90);
  const description = normalizeUpper(payload?.description || name);
  const serviceCode = normalizeUpper(payload?.serviceCode, '14.01');
  const cnae = normalizeUpper(payload?.cnae, '9511-8/00');
  const issRate = validateServiceIssRate(payload?.issRate, 3.5);
  const issRetention = Boolean(payload?.issRetention || false);
  const municipalTaxCode = normalizeUpper(payload?.municipalTaxCode);

  const effectiveRequestId = clientRequestId ?? payload?.clientRequestId;
  const idempotencyPayload = {
    code,
    name,
    category,
    costPrice,
    price,
    estimatedHours,
    defaultWarrantyDays,
    description,
    serviceCode,
    cnae,
    issRate,
    issRetention,
    municipalTaxCode,
  };

  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'service_create',
    targetScope: 'services',
    payload: idempotencyPayload,
  });

  if (idempotency.existingRecord) {
    const existingService =
      (Array.isArray(db.services) ? db.services : []).find(
        (s) =>
          s &&
          (s.id === idempotency.existingRecord.resultRefId || s.createdClientRequestId === idempotency.validKey)
      ) || null;
    return {
      nextDb: db,
      service: existingService,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const existingServices = Array.isArray(db.services) ? db.services : [];
  let newId = `serv-${Date.now()}`;
  while (existingServices.some((s) => s && s.id === newId)) {
    newId = `serv-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  }

  const newService = {
    id: newId,
    code,
    name,
    category,
    costPrice,
    price,
    estimatedHours,
    defaultWarrantyDays,
    description,
    serviceCode,
    cnae,
    issRate,
    issRetention,
    municipalTaxCode,
    createdAt,
    ...(idempotency.validKey
      ? {
          createdClientRequestId: idempotency.validKey,
          createdPayloadHash: idempotency.payloadHash,
        }
      : {}),
  };

  let nextOperations = Array.isArray(db.stockOperations) ? db.stockOperations : [];
  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'service_create',
      targetScope: 'services',
      payloadHash: idempotency.payloadHash,
      statusCode: 201,
      resultRefId: newId,
      movementIds: [],
      summary: { serviceId: newId, code, name },
      createdAt,
    };
    nextOperations = appendStockOperationRecord(nextOperations, operationRecord, operationNowMs);
  }

  return {
    nextDb: {
      ...db,
      services: [...existingServices, newService],
      stockOperations: nextOperations,
    },
    service: newService,
    idempotentReplay: false,
    operationRecord,
  };
}

function updateServiceTransactional(db, serviceId, payload = {}, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { clientRequestId, canEditCost = true, now } = options;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const services = Array.isArray(db.services) ? db.services : [];
  const index = services.findIndex((s) => s && s.id === serviceId);
  if (index < 0) {
    throw new StockServiceError('Serviço não encontrado.', 'SERVICE_NOT_FOUND', 404, { serviceId });
  }
  const existing = services[index];

  if (
    payload?.id !== undefined &&
    payload?.id !== null &&
    String(payload.id).trim() !== '' &&
    String(payload.id).trim() !== String(existing.id)
  ) {
    throw new StockServiceError(
      'Não é permitido alterar o identificador do serviço.',
      'SERVICE_ID_IMMUTABLE',
      400,
      { serviceId: existing.id, requestedId: payload.id }
    );
  }

  const nextName = payload?.name !== undefined ? normalizeUpper(payload.name) : existing.name;
  if (!nextName) {
    throw new StockServiceError('Informe o nome do serviço.', 'SERVICE_NAME_REQUIRED', 400);
  }

  let nextCode = existing.code;
  if (payload?.code !== undefined) {
    const trimmedCode = normalizeUpper(payload.code);
    if (!trimmedCode) {
      throw new StockServiceError('Informe o código do serviço.', 'SERVICE_CODE_REQUIRED', 400);
    }
    nextCode = trimmedCode;
  }

  const nextCategory =
    payload?.category !== undefined
      ? validateServiceCategory(payload.category, existing.category || 'outro')
      : existing.category || 'outro';

  const isHideRevenue = Boolean(payload?.hideRevenue);
  const allowCost = Boolean(canEditCost) && !isHideRevenue;
  const nextCostPrice =
    allowCost && payload?.costPrice !== undefined
      ? validateServiceRequiredPriceOnUpdate(payload.costPrice, 'preço de custo do serviço')
      : Number(existing.costPrice || 0);

  const nextPrice =
    payload?.price !== undefined
      ? validateServiceRequiredPriceOnUpdate(payload.price, 'preço do serviço')
      : Number(existing.price || 0);

  const nextEstimatedHours =
    payload?.estimatedHours !== undefined
      ? validateServiceEstimatedHours(payload.estimatedHours, Number(existing.estimatedHours || 1))
      : Number(existing.estimatedHours || 1);

  const nextDefaultWarrantyDays =
    payload?.defaultWarrantyDays !== undefined
      ? validateServiceWarrantyDays(
          payload.defaultWarrantyDays,
          existing.defaultWarrantyDays !== undefined ? Number(existing.defaultWarrantyDays) : 90
        )
      : existing.defaultWarrantyDays !== undefined
      ? Number(existing.defaultWarrantyDays)
      : 90;

  const nextDescription =
    payload?.description !== undefined ? normalizeUpper(payload.description) : existing.description;
  const nextServiceCode =
    payload?.serviceCode !== undefined
      ? normalizeUpper(payload.serviceCode, existing.serviceCode || '14.01')
      : existing.serviceCode;
  const nextCnae =
    payload?.cnae !== undefined ? normalizeUpper(payload.cnae, existing.cnae || '9511-8/00') : existing.cnae;
  const nextIssRate =
    payload?.issRate !== undefined
      ? validateServiceIssRate(payload.issRate, existing.issRate !== undefined ? Number(existing.issRate) : 3.5)
      : existing.issRate;
  const nextIssRetention =
    payload?.issRetention !== undefined ? Boolean(payload.issRetention) : Boolean(existing.issRetention);
  const nextMunicipalTaxCode =
    payload?.municipalTaxCode !== undefined
      ? normalizeUpper(payload.municipalTaxCode)
      : existing.municipalTaxCode;

  const effectiveRequestId = clientRequestId ?? payload?.clientRequestId;
  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'service_update',
    targetScope: existing.id,
    payload: {
      code: nextCode,
      name: nextName,
      category: nextCategory,
      costPrice: nextCostPrice,
      price: nextPrice,
      estimatedHours: nextEstimatedHours,
      defaultWarrantyDays: nextDefaultWarrantyDays,
      description: nextDescription,
      serviceCode: nextServiceCode,
      cnae: nextCnae,
      issRate: nextIssRate,
      issRetention: nextIssRetention,
      municipalTaxCode: nextMunicipalTaxCode,
    },
  });

  if (idempotency.existingRecord) {
    return {
      nextDb: db,
      service: existing,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const updatedService = {
    ...existing,
    id: existing.id,
    code: nextCode,
    name: nextName,
    category: nextCategory,
    costPrice: nextCostPrice,
    price: nextPrice,
    estimatedHours: nextEstimatedHours,
    defaultWarrantyDays: nextDefaultWarrantyDays,
    ...(nextDescription !== undefined ? { description: nextDescription } : {}),
    ...(nextServiceCode !== undefined ? { serviceCode: nextServiceCode } : {}),
    ...(nextCnae !== undefined ? { cnae: nextCnae } : {}),
    ...(nextIssRate !== undefined ? { issRate: nextIssRate } : {}),
    issRetention: nextIssRetention,
    ...(nextMunicipalTaxCode !== undefined ? { municipalTaxCode: nextMunicipalTaxCode } : {}),
    updatedAt: createdAt,
  };

  const nextServices = [...services];
  nextServices[index] = updatedService;

  let nextOperations = Array.isArray(db.stockOperations) ? db.stockOperations : [];
  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'service_update',
      targetScope: existing.id,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: existing.id,
      movementIds: [],
      summary: { serviceId: existing.id },
      createdAt,
    };
    nextOperations = appendStockOperationRecord(nextOperations, operationRecord, operationNowMs);
  }

  return {
    nextDb: {
      ...db,
      services: nextServices,
      stockOperations: nextOperations,
    },
    service: updatedService,
    idempotentReplay: false,
    operationRecord,
  };
}

function deleteServiceTransactional(db, serviceId) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const services = Array.isArray(db.services) ? db.services : [];
  const existing = services.find((s) => s && s.id === serviceId);
  if (!existing) {
    throw new StockServiceError('Serviço não encontrado.', 'SERVICE_NOT_FOUND', 404, { serviceId });
  }

  const usage = serviceHasReferences(db, serviceId);
  if (!usage.canDelete) {
    throw new StockServiceError(
      'Este serviço possui histórico ou vínculos (OS, vendas, orçamentos, planos ou contratos) e não pode ser excluído.',
      'SERVICE_HAS_REFERENCES',
      409,
      { serviceId, ...usage }
    );
  }

  return {
    nextDb: {
      ...db,
      services: services.filter((s) => s && s.id !== serviceId),
    },
    deletedService: existing,
    usage,
  };
}

function isLowStockProduct(product) {
  if (!product || typeof product !== 'object') {
    return false;
  }
  if (product.isActive === false) {
    return false;
  }
  if (!isStockTrackedProduct(product)) {
    return false;
  }
  return Number(product.stock ?? 0) <= Number(product.minStock ?? 0);
}

function getLowStockProducts(products = []) {
  if (!Array.isArray(products)) {
    return [];
  }
  return products.filter(isLowStockProduct);
}

function cloneCustomersArray(customers) {
  return (Array.isArray(customers) ? customers : []).map((c) => (c ? { ...c } : c));
}

function canonicalizeOsItems(items = []) {
  return (Array.isArray(items) ? items : []).map((it) => ({
    type: it?.type || 'servico',
    productId: it?.productId || null,
    serviceId: it?.serviceId || null,
    description: normalizeUpper(it?.description),
    quantity: Number(it?.quantity ?? 1),
    unitPrice: Number(it?.unitPrice ?? 0),
    total: Number(it?.total ?? 0),
    isCustom: Boolean(it?.isCustom),
  }));
}

function generateUniqueId(prefix, existingList = []) {
  let candidate = `${prefix}-${Date.now()}`;
  const ids = new Set((Array.isArray(existingList) ? existingList : []).map((x) => x && x.id));
  while (ids.has(candidate)) {
    candidate = `${prefix}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  }
  return candidate;
}

function createWorkOrderTransactional(db, body = {}, helpers = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const {
    findOrCreateCustomer,
    generateSecureToken,
    resolveItemCost,
    resolveItemWarranty,
    computeWarrantyFromItems,
    resolveSellerInfo,
    clientRequestId,
    user,
    now,
  } = helpers;

  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const effectiveRequestId =
    clientRequestId !== undefined && clientRequestId !== null && String(clientRequestId).trim() !== ''
      ? String(clientRequestId).trim()
      : body?.clientRequestId !== undefined &&
        body?.clientRequestId !== null &&
        String(body.clientRequestId).trim() !== ''
      ? String(body.clientRequestId).trim()
      : undefined;

  if (!effectiveRequestId) {
    throw new StockServiceError(
      'Identificador único da operação (clientRequestId) é obrigatório para cadastrar uma Ordem de Serviço. Atualize a página e tente novamente.',
      'IDEMPOTENCY_KEY_REQUIRED',
      400,
      { operation: 'os_create' }
    );
  }
  const normalizedStatus = body.status || 'aberta';
  const rawChecklist = body.checklist && typeof body.checklist === 'object' ? body.checklist : null;
  const idempotencyPayload = {
    customerId: body.customerId || null,
    customerName: normalizeUpper(body.customerName, 'CLIENTE BALCÃO'),
    customerPhone: body.customerPhone ? String(body.customerPhone).trim() : '',
    customerAddress: normalizeUpper(body.customerAddress),
    customerCpf: body.customerCpf ? String(body.customerCpf).trim() : '',
    customerEmail: body.customerEmail ? String(body.customerEmail).trim().toLowerCase() : '',
    customerTradeName: normalizeUpper(body.customerTradeName),
    customerStateRegistration: normalizeUpper(body.customerStateRegistration),
    customerCnae: normalizeUpper(body.customerCnae),
    customerStatus: normalizeUpper(body.customerStatus),
    customerOpeningDate: normalizeUpper(body.customerOpeningDate),
    customerLegalNature: normalizeUpper(body.customerLegalNature),
    customerPartners: normalizeUpper(body.customerPartners),
    customerCep: normalizeUpper(body.customerCep),
    customerStreet: normalizeUpper(body.customerStreet),
    customerNumber: normalizeUpper(body.customerNumber),
    customerComplement: normalizeUpper(body.customerComplement),
    customerNeighborhood: normalizeUpper(body.customerNeighborhood),
    customerCity: normalizeUpper(body.customerCity),
    customerState: normalizeUpper(body.customerState),
    equipmentType: body.equipmentType || 'outro',
    brand: normalizeUpper(body.brand),
    model: normalizeUpper(body.model),
    serialNumber: normalizeUpper(body.serialNumber),
    accessories: normalizeUpper(body.accessories),
    configuration: normalizeUpper(body.configuration),
    reportedIssue: normalizeUpper(body.reportedIssue),
    technicalReport: normalizeUpper(body.technicalReport),
    additionalInfo: normalizeUpper(body.additionalInfo),
    status: normalizedStatus,
    checklist: rawChecklist
      ? {
          ligando: Boolean(rawChecklist.ligando),
          carregadorFonte: Boolean(rawChecklist.carregadorFonte),
          caboForca: Boolean(rawChecklist.caboForca),
          avariasVisiveis: normalizeUpper(rawChecklist.avariasVisiveis),
          senhaAparelho:
            rawChecklist.senhaAparelho !== undefined && rawChecklist.senhaAparelho !== null
              ? String(rawChecklist.senhaAparelho).trim()
              : '',
          testadoNaEntrada: Boolean(rawChecklist.testadoNaEntrada),
        }
      : null,
    items: canonicalizeOsItems(body.items),
    partsTotal: Number(body.partsTotal || 0),
    servicesTotal: Number(body.servicesTotal || 0),
    discount: Number(body.discount || 0),
    total: Number(body.total || 0),
    warrantyDays:
      body.warrantyDays !== undefined && body.warrantyDays !== null
        ? Number(body.warrantyDays)
        : null,
    entryDate: body.entryDate ? String(body.entryDate).trim() : null,
    estimatedDeliveryDate: body.estimatedDeliveryDate ? String(body.estimatedDeliveryDate).trim() : null,
    completionDate: body.completionDate ? String(body.completionDate).trim() : null,
    deliveredDate: body.deliveredDate ? String(body.deliveredDate).trim() : null,
    technicianName: normalizeUpper(body.technicianName, normalizeUpper(db?.storeSettings?.defaultTechnicianName, 'TÉCNICO RESPONSÁVEL')),
    sellerId: body.sellerId || null,
    sellerName: body.sellerName ? normalizeUpper(body.sellerName) : null,
    paymentMethod: body.paymentMethod ? normalizeUpper(body.paymentMethod) : null,
    paymentStatus: body.paymentStatus || 'pendente',
  };

  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'os_create',
    targetScope: 'work_orders',
    payload: idempotencyPayload,
  });

  if (idempotency.existingRecord) {
    const existingOS =
      (db.workOrders || []).find(
        (o) => o && (o.id === idempotency.existingRecord.resultRefId || o.createdClientRequestId === idempotency.validKey)
      ) || null;
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovements = (db.stockMovements || []).filter((m) => m && movIds.has(m.id));
    return {
      nextDb: db,
      workOrder: existingOS,
      movements: existingMovements,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  let workingDb = {
    ...db,
    customers: cloneCustomersArray(db.customers),
    workOrders: Array.isArray(db.workOrders) ? [...db.workOrders] : [],
    stockMovements: Array.isArray(db.stockMovements) ? [...db.stockMovements] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  const nextNumber =
    workingDb.workOrders.reduce((max, o) => Math.max(max, Number(o?.number) || 1000), 1000) + 1;

  const associatedCust =
    typeof findOrCreateCustomer === 'function'
      ? findOrCreateCustomer(workingDb, body, `OS #${nextNumber}`)
      : null;
  const finalCustomerId = associatedCust ? associatedCust.id : (body.customerId || undefined);

  const formattedItems = (Array.isArray(body.items) ? body.items : []).map((it) => {
    const resolvedWarranty =
      typeof resolveItemWarranty === 'function'
        ? resolveItemWarranty(workingDb, it, { allowUndefined: true })
        : it.warrantyDays !== undefined && it.warrantyDays !== null
        ? Math.max(0, Math.round(Number(it.warrantyDays)))
        : undefined;
    const itemCopy = {
      ...it,
      description: normalizeUpper(it.description),
      costPrice: typeof resolveItemCost === 'function' ? resolveItemCost(workingDb, it) : Number(it.costPrice || 0),
    };
    if (resolvedWarranty !== undefined) {
      itemCopy.warrantyDays = resolvedWarranty;
    } else {
      delete itemCopy.warrantyDays;
    }
    return itemCopy;
  });

  const resolvedItemWarranties = formattedItems.map((it) =>
    it.warrantyDays !== undefined && it.warrantyDays !== null ? Number(it.warrantyDays) : undefined
  );
  const definedItemWarranties = resolvedItemWarranties.filter((w) => w !== undefined);
  const distinctItemWarranties = Array.from(new Set(definedItemWarranties));
  const computedUniformOSWarranty =
    formattedItems.length > 0 &&
    definedItemWarranties.length === formattedItems.length &&
    distinctItemWarranties.length === 1
      ? distinctItemWarranties[0]
      : null;

  const newOsId = generateUniqueId('os', workingDb.workOrders);
  const trackingToken = typeof generateSecureToken === 'function' ? generateSecureToken() : crypto.randomBytes(16).toString('hex');
  const sellerInfo = typeof resolveSellerInfo === 'function' ? resolveSellerInfo(workingDb, body.sellerId, body.sellerName) : {};

  const entryDate = body.entryDate || createdAt;
  const newOS = {
    id: newOsId,
    number: nextNumber,
    trackingToken,
    customerId: finalCustomerId,
    customerName: normalizeUpper(body.customerName, 'CLIENTE BALCÃO'),
    customerPhone: body.customerPhone || '',
    customerAddress: normalizeUpper(body.customerAddress),
    customerCpf: body.customerCpf ? String(body.customerCpf).trim() : '',
    customerEmail: body.customerEmail ? String(body.customerEmail).trim().toLowerCase() : '',
    customerTradeName: normalizeUpper(body.customerTradeName),
    customerStateRegistration: normalizeUpper(body.customerStateRegistration),
    customerCnae: normalizeUpper(body.customerCnae),
    customerStatus: normalizeUpper(body.customerStatus),
    customerOpeningDate: normalizeUpper(body.customerOpeningDate),
    customerLegalNature: normalizeUpper(body.customerLegalNature),
    customerPartners: normalizeUpper(body.customerPartners),
    customerCep: normalizeUpper(body.customerCep),
    customerStreet: normalizeUpper(body.customerStreet),
    customerNumber: normalizeUpper(body.customerNumber),
    customerComplement: normalizeUpper(body.customerComplement),
    customerNeighborhood: normalizeUpper(body.customerNeighborhood),
    customerCity: normalizeUpper(body.customerCity),
    customerState: normalizeUpper(body.customerState),
    equipmentType: body.equipmentType || 'outro',
    brand: normalizeUpper(body.brand),
    model: normalizeUpper(body.model),
    serialNumber: normalizeUpper(body.serialNumber),
    accessories: normalizeUpper(body.accessories),
    configuration: normalizeUpper(body.configuration),
    reportedIssue: normalizeUpper(body.reportedIssue),
    technicalReport: normalizeUpper(body.technicalReport),
    additionalInfo: normalizeUpper(body.additionalInfo),
    status: normalizedStatus,
    checklist: body.checklist
      ? {
          ligando: Boolean(body.checklist.ligando),
          carregadorFonte: Boolean(body.checklist.carregadorFonte),
          caboForca: Boolean(body.checklist.caboForca),
          avariasVisiveis: normalizeUpper(body.checklist.avariasVisiveis),
          senhaAparelho:
            body.checklist.senhaAparelho !== undefined && body.checklist.senhaAparelho !== null
              ? String(body.checklist.senhaAparelho).trim()
              : '',
          testadoNaEntrada: Boolean(body.checklist.testadoNaEntrada),
        }
      : {
          ligando: false,
          carregadorFonte: false,
          caboForca: false,
          avariasVisiveis: '',
          senhaAparelho: '',
          testadoNaEntrada: false,
        },
    items: formattedItems,
    partsTotal: Number(body.partsTotal || 0),
    servicesTotal: Number(body.servicesTotal || 0),
    discount: Number(body.discount || 0),
    total: Number(body.total || 0),
    warrantyDays:
      body.warrantyDays !== undefined && body.warrantyDays !== null && body.warrantyDays !== ''
        ? Math.max(0, Math.round(Number(body.warrantyDays)))
        : computedUniformOSWarranty,
    entryDate,
    estimatedDeliveryDate: body.estimatedDeliveryDate,
    completionDate:
      normalizedStatus === 'concluida' || normalizedStatus === 'entregue'
        ? body.completionDate || createdAt
        : undefined,
    deliveredDate:
      normalizedStatus === 'entregue' ? body.deliveredDate || createdAt : undefined,
    statusDates: {
      aberta: entryDate,
      ...(normalizedStatus ? { [normalizedStatus]: entryDate } : {}),
      ...(body.statusDates || {}),
    },
    technicianName: normalizeUpper(body.technicianName, normalizeUpper(db?.storeSettings?.defaultTechnicianName, 'TÉCNICO RESPONSÁVEL')),
    ...sellerInfo,
    paymentMethod: body.paymentMethod,
    paymentStatus: body.paymentStatus || 'pendente',
    createdAt,
    ...(idempotency.validKey
      ? {
          createdClientRequestId: idempotency.validKey,
          createdPayloadHash: idempotency.payloadHash,
        }
      : {}),
  };

  const stockRes = reconcileWorkOrderStock(workingDb, {
    workOrderId: newOS.id,
    workOrderNumber: newOS.number,
    existingWorkOrder: null,
    nextStatus: newOS.status,
    nextItems: newOS.items,
    skipIdempotencyRecord: true,
    movementClientRequestId: idempotency.validKey,
    user,
    now: createdAt,
  });

  workingDb = stockRes.nextDb;
  newOS.stockTrackingVersion = stockRes.stockTrackingVersion;
  if (stockRes.legacyUntrackedQuantities) {
    newOS.legacyUntrackedQuantities = stockRes.legacyUntrackedQuantities;
  }

  workingDb = {
    ...workingDb,
    workOrders: [newOS, ...(workingDb.workOrders || [])],
  };

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'os_create',
      targetScope: 'work_orders',
      payloadHash: idempotency.payloadHash,
      statusCode: 201,
      resultRefId: newOS.id,
      movementIds: stockRes.movements.map((m) => m.id),
      summary: {
        ...stockRes.stockAudit,
        workOrderId: newOS.id,
        workOrderNumber: newOS.number,
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    workOrder: newOS,
    movements: stockRes.movements,
    idempotentReplay: false,
    operationRecord,
  };
}

function appendAppliedClientRequest(existingList, entry) {
  const list = Array.isArray(existingList) ? existingList.filter(Boolean) : [];
  if (!entry || !entry.key) {
    return list;
  }
  if (list.some((item) => item && item.key === entry.key)) {
    return list;
  }
  return [...list, entry];
}

function stripTransientWorkOrderBodyFields(body = {}) {
  const {
    clientRequestId: _ignoredReqId,
    appliedClientRequests: _ignoredAppliedReqs,
    createdClientRequestId: _ignoredCreatedReqId,
    createdPayloadHash: _ignoredCreatedHash,
    stockTrackingVersion: _ignoredTrackingVersion,
    legacyUntrackedQuantities: _ignoredLegacyMap,
    updatedAt: _ignoredUpdatedAt,
    ...cleanBody
  } = body && typeof body === 'object' ? body : {};
  return cleanBody;
}

function buildWorkOrderUpdateIdempotencyPayload(workOrderId, body = {}) {
  const cleanBody = stripTransientWorkOrderBodyFields(body);
  const canonicalBody = { ...cleanBody };
  if (Array.isArray(canonicalBody.items)) {
    canonicalBody.items = canonicalizeOsItems(canonicalBody.items);
  }
  return {
    workOrderId,
    body: canonicalBody,
  };
}

function updateWorkOrderTransactional(db, workOrderId, body = {}, helpers = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const {
    findOrCreateCustomer,
    resolveItemCost,
    resolveItemWarranty,
    resolveSellerInfo,
    clientRequestId,
    user,
    now,
  } = helpers;

  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const workOrders = Array.isArray(db.workOrders) ? db.workOrders : [];
  const index = workOrders.findIndex((o) => o && o.id === workOrderId);
  if (index === -1) {
    throw new StockServiceError('Ordem de Serviço não encontrada', 'WORK_ORDER_NOT_FOUND', 404, { workOrderId });
  }
  const existing = workOrders[index];
  const oldStatus = existing.status;
  const newStatus = body.status || oldStatus;

  const effectiveRequestId = clientRequestId ?? body.clientRequestId;
  const idempotencyPayload = buildWorkOrderUpdateIdempotencyPayload(existing.id, body);

  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'os_reconcile',
    targetScope: existing.id,
    payload: idempotencyPayload,
  });

  if (idempotency.existingRecord) {
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovements = (db.stockMovements || []).filter((m) => m && movIds.has(m.id));
    return {
      nextDb: db,
      workOrder: existing,
      movements: existingMovements,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  let workingDb = {
    ...db,
    customers: cloneCustomersArray(db.customers),
    workOrders: [...workOrders],
    stockMovements: Array.isArray(db.stockMovements) ? [...db.stockMovements] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  let completionDate = existing.completionDate;
  let deliveredDate = existing.deliveredDate;
  const statusDates = {
    ...(existing.statusDates || {}),
    ...(body.statusDates || {}),
  };

  if (!statusDates.aberta) {
    statusDates.aberta = body.entryDate || existing.entryDate || existing.createdAt || createdAt;
  }
  if (newStatus && (!statusDates[newStatus] || newStatus !== oldStatus)) {
    statusDates[newStatus] = body.statusUpdateDate || createdAt;
  }
  if (newStatus === 'concluida' && oldStatus !== 'concluida') {
    completionDate = body.completionDate || createdAt;
    statusDates.concluida = completionDate;
  }
  if (newStatus === 'entregue') {
    if (!deliveredDate || oldStatus !== 'entregue' || body.deliveredDate) {
      deliveredDate = body.deliveredDate || deliveredDate || createdAt;
    }
    if (!completionDate) completionDate = createdAt;
    statusDates.entregue = deliveredDate;
  }

  let finalCustomerId = body.customerId !== undefined ? body.customerId : existing.customerId;
  if (!finalCustomerId && (body.customerName || existing.customerName) && typeof findOrCreateCustomer === 'function') {
    const associatedCust = findOrCreateCustomer(
      workingDb,
      { ...existing, ...body },
      `OS #${existing.number}`
    );
    if (associatedCust) finalCustomerId = associatedCust.id;
  }

  const formattedItems = Array.isArray(body.items)
    ? body.items.map((it) => {
        const resolvedWarranty =
          typeof resolveItemWarranty === 'function'
            ? resolveItemWarranty(workingDb, it, { allowUndefined: true })
            : it.warrantyDays !== undefined && it.warrantyDays !== null
            ? Math.max(0, Math.round(Number(it.warrantyDays)))
            : undefined;
        const itemCopy = {
          ...it,
          description: normalizeUpper(it.description),
          costPrice: typeof resolveItemCost === 'function' ? resolveItemCost(workingDb, it) : Number(it.costPrice || 0),
        };
        if (resolvedWarranty !== undefined) {
          itemCopy.warrantyDays = resolvedWarranty;
        } else {
          delete itemCopy.warrantyDays;
        }
        return itemCopy;
      })
    : existing.items;

  const sellerFields =
    (body.sellerId !== undefined || body.sellerName !== undefined) && typeof resolveSellerInfo === 'function'
      ? resolveSellerInfo(workingDb, body.sellerId, body.sellerName)
      : { sellerId: existing.sellerId, sellerName: existing.sellerName };

  // Remove campos internos/transientes para proteger metadados de idempotência e vínculo
  const cleanBody = stripTransientWorkOrderBodyFields(body);

  const updated = {
    ...existing,
    ...cleanBody,
    id: existing.id,
    number: existing.number,
    ...(existing.createdClientRequestId ? { createdClientRequestId: existing.createdClientRequestId } : {}),
    ...(existing.createdPayloadHash ? { createdPayloadHash: existing.createdPayloadHash } : {}),
    ...(existing.originQuoteId ? { originQuoteId: existing.originQuoteId } : {}),
    customerId: finalCustomerId,
    entryDate: body.entryDate !== undefined ? body.entryDate : (existing.entryDate || existing.createdAt || createdAt),
    customerName: body.customerName !== undefined ? normalizeUpper(body.customerName) : existing.customerName,
    customerPhone: body.customerPhone !== undefined ? body.customerPhone : existing.customerPhone,
    customerAddress: body.customerAddress !== undefined ? normalizeUpper(body.customerAddress) : existing.customerAddress,
    customerCpf: body.customerCpf !== undefined ? String(body.customerCpf).trim() : existing.customerCpf,
    customerEmail: body.customerEmail !== undefined ? String(body.customerEmail).trim().toLowerCase() : existing.customerEmail,
    customerTradeName: body.customerTradeName !== undefined ? normalizeUpper(body.customerTradeName) : existing.customerTradeName,
    customerStateRegistration:
      body.customerStateRegistration !== undefined
        ? normalizeUpper(body.customerStateRegistration)
        : existing.customerStateRegistration,
    customerCnae: body.customerCnae !== undefined ? normalizeUpper(body.customerCnae) : existing.customerCnae,
    customerStatus: body.customerStatus !== undefined ? normalizeUpper(body.customerStatus) : existing.customerStatus,
    customerOpeningDate:
      body.customerOpeningDate !== undefined ? normalizeUpper(body.customerOpeningDate) : existing.customerOpeningDate,
    customerLegalNature:
      body.customerLegalNature !== undefined ? normalizeUpper(body.customerLegalNature) : existing.customerLegalNature,
    customerPartners: body.customerPartners !== undefined ? normalizeUpper(body.customerPartners) : existing.customerPartners,
    customerCep: body.customerCep !== undefined ? normalizeUpper(body.customerCep) : existing.customerCep,
    customerStreet: body.customerStreet !== undefined ? normalizeUpper(body.customerStreet) : existing.customerStreet,
    customerNumber: body.customerNumber !== undefined ? normalizeUpper(body.customerNumber) : existing.customerNumber,
    customerComplement:
      body.customerComplement !== undefined ? normalizeUpper(body.customerComplement) : existing.customerComplement,
    customerNeighborhood:
      body.customerNeighborhood !== undefined ? normalizeUpper(body.customerNeighborhood) : existing.customerNeighborhood,
    customerCity: body.customerCity !== undefined ? normalizeUpper(body.customerCity) : existing.customerCity,
    customerState: body.customerState !== undefined ? normalizeUpper(body.customerState) : existing.customerState,
    brand: body.brand !== undefined ? normalizeUpper(body.brand) : existing.brand,
    model: body.model !== undefined ? normalizeUpper(body.model) : existing.model,
    serialNumber: body.serialNumber !== undefined ? normalizeUpper(body.serialNumber) : existing.serialNumber,
    accessories: body.accessories !== undefined ? normalizeUpper(body.accessories) : existing.accessories,
    configuration: body.configuration !== undefined ? normalizeUpper(body.configuration) : existing.configuration,
    reportedIssue: body.reportedIssue !== undefined ? normalizeUpper(body.reportedIssue) : existing.reportedIssue,
    technicalReport: body.technicalReport !== undefined ? normalizeUpper(body.technicalReport) : existing.technicalReport,
    additionalInfo: body.additionalInfo !== undefined ? normalizeUpper(body.additionalInfo) : existing.additionalInfo,
    technicianName: body.technicianName !== undefined ? normalizeUpper(body.technicianName) : existing.technicianName,
    ...sellerFields,
    ...(Array.isArray(body.items) ? { items: formattedItems } : {}),
    status: newStatus,
    completionDate,
    deliveredDate,
    statusDates,
    warrantyDays:
      body.warrantyDays === null
        ? null
        : body.warrantyDays !== undefined && body.warrantyDays !== ''
        ? Math.max(0, Math.round(Number(body.warrantyDays)))
        : existing.warrantyDays !== undefined
        ? existing.warrantyDays
        : null,
    paymentMethod: body.paymentMethod !== undefined ? normalizeUpper(body.paymentMethod) : existing.paymentMethod,
    paymentStatus: body.paymentStatus !== undefined ? body.paymentStatus : (existing.paymentStatus || 'pendente'),
    updatedAt: createdAt,
  };

  const stockRes = reconcileWorkOrderStock(workingDb, {
    workOrderId: existing.id,
    workOrderNumber: updated.number,
    existingWorkOrder: existing,
    previousItems: existing.items || [],
    nextItems: updated.items || [],
    previousStatus: oldStatus,
    nextStatus: updated.status,
    isDeletion: false,
    skipIdempotencyRecord: true,
    movementClientRequestId: idempotency.validKey,
    user,
    now: createdAt,
  });

  workingDb = stockRes.nextDb;
  updated.stockTrackingVersion = stockRes.stockTrackingVersion;
  if (stockRes.legacyUntrackedQuantities) {
    updated.legacyUntrackedQuantities = stockRes.legacyUntrackedQuantities;
  } else if (Object.prototype.hasOwnProperty.call(updated, 'legacyUntrackedQuantities')) {
    delete updated.legacyUntrackedQuantities;
  }

  if (idempotency.validKey) {
    updated.appliedClientRequests = appendAppliedClientRequest(existing.appliedClientRequests, {
      key: idempotency.validKey,
      operationType: 'os_reconcile',
      payloadHash: idempotency.payloadHash,
      movementIds: stockRes.movements.map((m) => m.id),
      createdAt,
    });
  } else if (Array.isArray(existing.appliedClientRequests)) {
    updated.appliedClientRequests = [...existing.appliedClientRequests];
  }

  const nextWorkOrders = [...workingDb.workOrders];
  nextWorkOrders[index] = updated;
  workingDb = {
    ...workingDb,
    workOrders: nextWorkOrders,
  };

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'os_reconcile',
      targetScope: existing.id,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: existing.id,
      movementIds: stockRes.movements.map((m) => m.id),
      summary: {
        ...stockRes.stockAudit,
        stockTrackingVersion: 1,
        legacyUntrackedQuantities: stockRes.legacyUntrackedQuantities ?? null,
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    workOrder: updated,
    movements: stockRes.movements,
    idempotentReplay: false,
    operationRecord,
  };
}

function addWorkOrderItemsTransactional(db, idOrNum, body = {}, helpers = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const {
    resolveItemCost,
    resolveItemWarranty,
    computeWarrantyFromItems,
    clientRequestId,
    user,
    now,
  } = helpers;

  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const workOrders = Array.isArray(db.workOrders) ? db.workOrders : [];
  const paramStr = idOrNum !== undefined && idOrNum !== null ? String(idOrNum).trim() : '';
  const index = workOrders.findIndex((o) => o && (o.id === paramStr || String(o.number) === paramStr));
  if (index === -1) {
    throw new StockServiceError('Ordem de Serviço não encontrada', 'WORK_ORDER_NOT_FOUND', 404, { idOrNum });
  }
  const os = workOrders[index];

  const newItems = body.items || [];
  if (!Array.isArray(newItems) || newItems.length === 0) {
    throw new StockServiceError('Nenhum item informado para adição', 'ITEMS_REQUIRED', 400);
  }

  const productsById = new Map(
    (Array.isArray(db.products) ? db.products : []).filter(Boolean).map((p) => [p.id, p])
  );
  const addedAgg = aggregateWorkOrderPartQuantities(newItems, productsById, {
    validateAllQuantities: true,
    requireKnownProduct: false,
  });

  const effectiveRequestId = clientRequestId ?? body.clientRequestId;
  const idempotencyPayload = {
    workOrderId: os.id,
    items: canonicalizeOsItems(newItems),
    addedPartQuantities: addedAgg.quantities,
    paymentMethod: body.paymentMethod !== undefined ? normalizeUpper(body.paymentMethod) : undefined,
    paymentStatus: body.paymentStatus !== undefined ? body.paymentStatus : undefined,
    warrantyDays: body.warrantyDays !== undefined ? Number(body.warrantyDays) : undefined,
  };

  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'os_add_items',
    targetScope: os.id,
    payload: idempotencyPayload,
  });

  if (idempotency.existingRecord) {
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovements = (db.stockMovements || []).filter((m) => m && movIds.has(m.id));
    return {
      nextDb: db,
      workOrder: os,
      movements: existingMovements,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  if (os.status === 'cancelada') {
    throw new StockServiceError(
      'Não é possível adicionar peças ou serviços a uma Ordem de Serviço cancelada.',
      'WORK_ORDER_CANCELED',
      409,
      { workOrderId: os.id }
    );
  }

  const formattedNewItems = newItems.map((it) => {
    const qty = Number(it.quantity) || 1;
    const price = Number(it.unitPrice) || 0;
    const resolvedWarranty =
      typeof resolveItemWarranty === 'function'
        ? resolveItemWarranty(db, it, { allowUndefined: true })
        : it.warrantyDays !== undefined && it.warrantyDays !== null
        ? Math.max(0, Math.round(Number(it.warrantyDays)))
        : undefined;
    const itemCopy = {
      id: it.id || `item-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      type: it.type === 'peca' ? 'peca' : 'servico',
      description: normalizeUpper(it.description),
      quantity: qty,
      unitPrice: price,
      costPrice: typeof resolveItemCost === 'function' ? resolveItemCost(db, it) : Number(it.costPrice || 0),
      total: Number(it.total) || qty * price,
      productId: it.productId,
      serviceId: it.serviceId,
      isCustom: !!it.isCustom,
      paymentMethod: it.paymentMethod ? normalizeUpper(it.paymentMethod) : undefined,
    };
    if (resolvedWarranty !== undefined) {
      itemCopy.warrantyDays = resolvedWarranty;
    }
    return itemCopy;
  });

  const allItems = [...(os.items || []), ...formattedNewItems];
  const partsTotal = allItems.filter((i) => i.type === 'peca').reduce((acc, i) => acc + (Number(i.total) || 0), 0);
  const servicesTotal = allItems.filter((i) => i.type === 'servico').reduce((acc, i) => acc + (Number(i.total) || 0), 0);
  const discount = Number(os.discount) || 0;
  const total = Math.max(0, partsTotal + servicesTotal - discount);

  let workingDb = {
    ...db,
    workOrders: [...workOrders],
    stockMovements: Array.isArray(db.stockMovements) ? [...db.stockMovements] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  const stockRes = reconcileWorkOrderStock(workingDb, {
    workOrderId: os.id,
    workOrderNumber: os.number,
    existingWorkOrder: os,
    previousItems: os.items || [],
    nextItems: allItems,
    previousStatus: os.status,
    nextStatus: os.status,
    isDeletion: false,
    skipIdempotencyRecord: true,
    movementClientRequestId: idempotency.validKey,
    user,
    now: createdAt,
  });

  workingDb = stockRes.nextDb;

  const updatedOS = {
    ...os,
    items: allItems,
    partsTotal,
    servicesTotal,
    total,
    warrantyDays:
      body.warrantyDays === null
        ? null
        : body.warrantyDays !== undefined && body.warrantyDays !== ''
        ? Math.max(0, Number(body.warrantyDays))
        : os.warrantyDays !== undefined
        ? os.warrantyDays
        : null,
    ...(body.paymentMethod !== undefined && body.paymentMethod !== ''
      ? { paymentMethod: normalizeUpper(body.paymentMethod) }
      : {}),
    ...(body.paymentStatus !== undefined && body.paymentStatus !== ''
      ? { paymentStatus: body.paymentStatus }
      : {}),
    stockTrackingVersion: stockRes.stockTrackingVersion,
    updatedAt: createdAt,
  };

  if (stockRes.legacyUntrackedQuantities) {
    updatedOS.legacyUntrackedQuantities = stockRes.legacyUntrackedQuantities;
  } else if (Object.prototype.hasOwnProperty.call(updatedOS, 'legacyUntrackedQuantities')) {
    delete updatedOS.legacyUntrackedQuantities;
  }

  if (idempotency.validKey) {
    updatedOS.appliedClientRequests = appendAppliedClientRequest(os.appliedClientRequests, {
      key: idempotency.validKey,
      operationType: 'os_add_items',
      payloadHash: idempotency.payloadHash,
      movementIds: stockRes.movements.map((m) => m.id),
      createdAt,
    });
  } else if (Array.isArray(os.appliedClientRequests)) {
    updatedOS.appliedClientRequests = [...os.appliedClientRequests];
  }

  const nextWorkOrders = [...workingDb.workOrders];
  nextWorkOrders[index] = updatedOS;
  workingDb = {
    ...workingDb,
    workOrders: nextWorkOrders,
  };

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'os_add_items',
      targetScope: os.id,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: os.id,
      movementIds: stockRes.movements.map((m) => m.id),
      summary: {
        ...stockRes.stockAudit,
        addedCount: formattedNewItems.length,
        stockTrackingVersion: 1,
        legacyUntrackedQuantities: stockRes.legacyUntrackedQuantities ?? null,
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    workOrder: updatedOS,
    movements: stockRes.movements,
    idempotentReplay: false,
    operationRecord,
  };
}

function deleteWorkOrderTransactional(db, rawParam, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { clientRequestId, user, now } = options;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();

  const targetParam = rawParam !== undefined && rawParam !== null ? String(rawParam).trim() : '';
  if (!targetParam) {
    throw new StockServiceError('Identificador de Ordem de Serviço não informado.', 'INVALID_WORK_ORDER_ID', 400);
  }

  const list = Array.isArray(db.workOrders) ? db.workOrders : [];
  const targetLower = targetParam.toLowerCase();

  let matches = list.filter((o) => o && String(o.id || '').trim().toLowerCase() === targetLower);
  if (matches.length === 0) {
    matches = list.filter((o) => o && String(o.number || '').trim() === targetParam);
  }
  if (matches.length > 1) {
    throw new StockServiceError(
      'Ambiguidade detectada: múltiplos registros encontrados para este identificador. Operação cancelada por segurança.',
      'AMBIGUOUS_IDENTIFIER',
      409,
      { targetParam, matchCount: matches.length }
    );
  }

  const validKey = validateClientRequestId(clientRequestId);

  if (matches.length === 0) {
    if (validKey) {
      const deletedHistory = Array.isArray(db.deletedWorkOrdersHistory) ? db.deletedWorkOrdersHistory : [];
      const matchedDeleted = deletedHistory.find((entry) => entry && entry.clientRequestId === validKey);
      if (matchedDeleted) {
        const matchesParam =
          String(matchedDeleted.id || '').trim().toLowerCase() === targetLower ||
          (matchedDeleted.number !== undefined &&
            matchedDeleted.number !== null &&
            String(matchedDeleted.number).trim() === targetParam);
        if (!matchesParam) {
          throw new StockServiceError(
            'A chave clientRequestId já foi utilizada na exclusão de outra Ordem de Serviço.',
            'IDEMPOTENCY_KEY_CONFLICT',
            409,
            {
              clientRequestId: validKey,
              existingOperationType: 'os_delete',
              existingTargetScope: matchedDeleted.id,
              requestedOperationType: 'os_delete',
              requestedTargetScope: targetParam,
            }
          );
        }

        const expectedHash = computeCanonicalPayloadHash('os_delete', matchedDeleted.id, {
          workOrderId: matchedDeleted.id,
          isDeletion: true,
          nextStatus: 'cancelada',
          desiredQuantities: {},
        });
        if (matchedDeleted.payloadHash && matchedDeleted.payloadHash !== expectedHash) {
          throw new StockServiceError(
            'A chave clientRequestId já foi utilizada na exclusão de OS com parâmetros divergentes.',
            'IDEMPOTENCY_KEY_CONFLICT',
            409,
            { clientRequestId: validKey }
          );
        }

        const movIds = new Set(matchedDeleted.movementIds || []);
        const existingMovements = (Array.isArray(db.stockMovements) ? db.stockMovements : []).filter(
          (m) =>
            m &&
            (movIds.has(m.id) ||
              (m.clientRequestId === validKey && m.referenceType === 'work_order' && m.referenceId === matchedDeleted.id))
        );
        return {
          nextDb: db,
          deletedWorkOrder: {
            id: matchedDeleted.id,
            number: matchedDeleted.number,
            customerName: matchedDeleted.deletedWorkOrder?.customerName,
          },
          movements: existingMovements,
          stockAudit: matchedDeleted.stockAudit || {
            workOrderId: matchedDeleted.id,
            movementsCount: existingMovements.length,
            legacyUntrackedSkipped: 0,
          },
          idempotentReplay: true,
          operationRecord: {
            key: validKey,
            operationType: 'os_delete',
            targetScope: matchedDeleted.id,
            payloadHash: expectedHash,
            statusCode: 200,
            resultRefId: matchedDeleted.id,
            movementIds: matchedDeleted.movementIds || existingMovements.map((m) => m.id),
            recoveredFromDeletedWorkOrderHistory: true,
            createdAt: matchedDeleted.deletedAt || '',
          },
        };
      }

      // Garante conflito 409 se a chave pertencer a outra operação ou outra OS em stockOperations/histórico
      const checkOther = checkIdempotencyRecord(db, {
        clientRequestId: validKey,
        operationType: 'os_delete',
        targetScope: targetParam,
        payload: {
          workOrderId: targetParam,
          isDeletion: true,
          nextStatus: 'cancelada',
          desiredQuantities: {},
        },
      });
      if (checkOther.existingRecord && checkOther.existingRecord.operationType === 'os_delete') {
        const movIds = new Set(checkOther.existingRecord.movementIds || []);
        const existingMovements = (Array.isArray(db.stockMovements) ? db.stockMovements : []).filter(
          (m) => m && movIds.has(m.id)
        );
        return {
          nextDb: db,
          deletedWorkOrder: {
            id: checkOther.existingRecord.resultRefId,
            number: checkOther.existingRecord.summary?.workOrderNumber,
          },
          movements: existingMovements,
          stockAudit: checkOther.existingRecord.summary || {
            workOrderId: checkOther.existingRecord.resultRefId,
            movementsCount: existingMovements.length,
          },
          idempotentReplay: true,
          operationRecord: checkOther.existingRecord,
        };
      }
    }

    throw new StockServiceError('Ordem de Serviço não encontrada.', 'WORK_ORDER_NOT_FOUND', 404, { targetParam });
  }

  const targetOS = matches[0];
  const targetIndex = list.indexOf(targetOS);
  if (targetIndex === -1) {
    throw new StockServiceError('Falha interna ao localizar o registro na lista para remoção.', 'INTERNAL_LOCATE_ERROR', 500);
  }

  const stockRes = reconcileWorkOrderStock(db, {
    workOrderId: targetOS.id,
    workOrderNumber: targetOS.number,
    existingWorkOrder: targetOS,
    isDeletion: true,
    clientRequestId: validKey,
    user,
    now: createdAt,
  });

  if (stockRes.idempotentReplay) {
    return {
      nextDb: stockRes.nextDb,
      deletedWorkOrder: {
        id: targetOS.id,
        number: targetOS.number,
        customerName: targetOS.customerName,
      },
      movements: stockRes.movements,
      stockAudit: stockRes.stockAudit,
      idempotentReplay: true,
      operationRecord: stockRes.operationRecord,
    };
  }

  const initialLength = list.length;
  const updatedWorkOrders = list.filter((_, idx) => idx !== targetIndex);
  if (updatedWorkOrders.length !== initialLength - 1) {
    throw new StockServiceError(
      'Erro de integridade: a remoção afetou quantidade inesperada de registros.',
      'INTEGRITY_ERROR',
      500
    );
  }

  const userMeta = resolveUserMeta(user);
  const deletionHash = validKey
    ? computeCanonicalPayloadHash('os_delete', targetOS.id, {
        workOrderId: targetOS.id,
        isDeletion: true,
        nextStatus: 'cancelada',
        desiredQuantities: {},
      })
    : null;
  const deletedRecord = {
    id: targetOS.id,
    number: targetOS.number,
    clientRequestId: validKey || null,
    payloadHash: deletionHash,
    deletedAt: createdAt,
    deletedBy: userMeta.userName,
    deletedWorkOrder: { ...targetOS },
    stockAudit: stockRes.stockAudit,
    movementIds: stockRes.movements.map((m) => m.id),
  };
  const nextDeletedHistory = [
    ...(Array.isArray(stockRes.nextDb.deletedWorkOrdersHistory) ? stockRes.nextDb.deletedWorkOrdersHistory : []),
    deletedRecord,
  ];

  return {
    nextDb: {
      ...stockRes.nextDb,
      workOrders: updatedWorkOrders,
      deletedWorkOrdersHistory: nextDeletedHistory,
    },
    deletedWorkOrder: {
      id: targetOS.id,
      number: targetOS.number,
      customerName: targetOS.customerName,
    },
    movements: stockRes.movements,
    stockAudit: stockRes.stockAudit,
    idempotentReplay: false,
    operationRecord: stockRes.operationRecord,
  };
}

const ALLOWED_QUOTE_EDIT_STATUSES = Object.freeze(['pendente', 'aprovado', 'rejeitado']);
const QUOTE_EDIT_STATUS_SET = new Set(ALLOWED_QUOTE_EDIT_STATUSES);

function validateQuoteValidityDays(value, defaultDays = 10) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return defaultDays;
  }
  if (typeof value === 'boolean' || typeof value === 'object') {
    throw new StockServiceError('Validade do orçamento inválida.', 'INVALID_QUOTE_VALIDITY', 400, { received: value });
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
    throw new StockServiceError(
      'A validade do orçamento deve ser um número inteiro entre 1 e 3650 dias.',
      'INVALID_QUOTE_VALIDITY',
      400,
      { received: value }
    );
  }
  return parsed;
}

function validateAndComputeQuoteFinancials(body = {}) {
  if (body && body.items !== undefined && !Array.isArray(body.items)) {
    throw new StockServiceError('Lista de itens do orçamento inválida.', 'INVALID_QUOTE_ITEMS', 400);
  }

  const rawItems = Array.isArray(body?.items) ? body.items : [];
  if (rawItems.length === 0) {
    throw new StockServiceError(
      'O orçamento precisa conter ao menos um item ou serviço.',
      'EMPTY_QUOTE_ITEMS',
      400
    );
  }

  const normalizedItems = [];
  let computedSubtotalCents = 0;

  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new StockServiceError('Item de orçamento inválido.', 'INVALID_QUOTE_ITEM', 400, { index: i });
    }

    const rawType = item.type !== undefined && item.type !== null ? String(item.type).trim().toLowerCase() : 'servico';
    if (rawType !== 'peca' && rawType !== 'servico') {
      throw new StockServiceError(
        `Tipo de item inválido no orçamento (${item.type}). Utilize "peca" ou "servico".`,
        'INVALID_QUOTE_ITEM_TYPE',
        400,
        { index: i, type: item.type }
      );
    }

    const normalizedDesc = normalizeUpper(item.description || item.productName);
    if (!normalizedDesc) {
      throw new StockServiceError(
        `Informe a descrição do item #${i + 1} do orçamento.`,
        'QUOTE_ITEM_DESCRIPTION_REQUIRED',
        400,
        { index: i }
      );
    }

    const qty = validatePositiveQuantity(item.quantity, 'quantidade do item');
    const unitPriceRes = parseSaleMoneyToCents(
      item.unitPrice,
      'preço unitário do item',
      'INVALID_ITEM_PRICE',
      { optional: false }
    );

    const expectedItemTotalCents = Math.round(Number((qty * unitPriceRes.cents).toFixed(6)));
    const itemTotalRes = parseSaleMoneyToCents(
      item.total,
      'total do item',
      'INVALID_ITEM_TOTAL',
      { optional: true, defaultCents: expectedItemTotalCents }
    );

    if (itemTotalRes.provided && Math.abs(itemTotalRes.cents - expectedItemTotalCents) > 1) {
      throw new StockServiceError(
        `O total do item "${normalizedDesc}" (R$ ${fromSaleCents(itemTotalRes.cents).toFixed(2)}) diverge do cálculo quantidade × preço unitário (R$ ${fromSaleCents(expectedItemTotalCents).toFixed(2)}).`,
        'INVALID_ITEM_TOTAL',
        400,
        {
          index: i,
          description: normalizedDesc,
          quantity: qty,
          unitPrice: fromSaleCents(unitPriceRes.cents),
          receivedItemTotal: fromSaleCents(itemTotalRes.cents),
          expectedItemTotal: fromSaleCents(expectedItemTotalCents),
        }
      );
    }

    computedSubtotalCents += expectedItemTotalCents;
    normalizedItems.push({
      ...item,
      type: rawType,
      description: normalizedDesc,
      quantity: qty,
      unitPrice: fromSaleCents(unitPriceRes.cents),
      total: fromSaleCents(expectedItemTotalCents),
    });
  }

  const clientSubtotalRes = parseSaleMoneyToCents(
    body?.subtotal,
    'subtotal do orçamento',
    'QUOTE_SUBTOTAL_MISMATCH',
    { optional: true, defaultCents: computedSubtotalCents }
  );

  if (clientSubtotalRes.provided && Math.abs(clientSubtotalRes.cents - computedSubtotalCents) > 1) {
    throw new StockServiceError(
      `O subtotal informado (R$ ${fromSaleCents(clientSubtotalRes.cents).toFixed(2)}) diverge da soma dos itens (R$ ${fromSaleCents(computedSubtotalCents).toFixed(2)}).`,
      'QUOTE_SUBTOTAL_MISMATCH',
      400,
      {
        receivedSubtotal: fromSaleCents(clientSubtotalRes.cents),
        expectedSubtotal: fromSaleCents(computedSubtotalCents),
      }
    );
  }

  const discountRes = parseSaleMoneyToCents(
    body?.discount,
    'desconto do orçamento',
    'INVALID_DISCOUNT',
    { optional: true, defaultCents: 0 }
  );
  const discountCents = discountRes.cents;

  if (discountCents > computedSubtotalCents) {
    throw new StockServiceError(
      `O desconto informado (R$ ${fromSaleCents(discountCents).toFixed(2)}) não pode ser superior ao subtotal do orçamento (R$ ${fromSaleCents(computedSubtotalCents).toFixed(2)}).`,
      'DISCOUNT_EXCEEDS_SUBTOTAL',
      400,
      {
        discount: fromSaleCents(discountCents),
        subtotal: fromSaleCents(computedSubtotalCents),
      }
    );
  }

  const computedTotalCents = computedSubtotalCents - discountCents;
  const clientTotalRes = parseSaleMoneyToCents(
    body?.total,
    'total do orçamento',
    'QUOTE_TOTAL_MISMATCH',
    { optional: true, defaultCents: computedTotalCents }
  );

  if (clientTotalRes.provided) {
    if (Math.abs(clientTotalRes.cents - computedTotalCents) > 1) {
      throw new StockServiceError(
        `O total do orçamento informado (R$ ${fromSaleCents(clientTotalRes.cents).toFixed(2)}) diverge do valor calculado pelo servidor (R$ ${fromSaleCents(computedTotalCents).toFixed(2)}).`,
        'QUOTE_TOTAL_MISMATCH',
        400,
        {
          receivedTotal: fromSaleCents(clientTotalRes.cents),
          expectedTotal: fromSaleCents(computedTotalCents),
          subtotal: fromSaleCents(computedSubtotalCents),
          discount: fromSaleCents(discountCents),
        }
      );
    }

    if (
      clientSubtotalRes.provided &&
      Math.abs(clientSubtotalRes.cents - discountCents - clientTotalRes.cents) > 1
    ) {
      throw new StockServiceError(
        'Os valores de subtotal, desconto e total do orçamento são inconsistentes.',
        'QUOTE_TOTAL_MISMATCH',
        400,
        {
          receivedSubtotal: fromSaleCents(clientSubtotalRes.cents),
          discount: fromSaleCents(discountCents),
          receivedTotal: fromSaleCents(clientTotalRes.cents),
        }
      );
    }
  }

  return {
    items: normalizedItems,
    subtotalCents: computedSubtotalCents,
    discountCents,
    totalCents: computedTotalCents,
    subtotal: fromSaleCents(computedSubtotalCents),
    discount: fromSaleCents(discountCents),
    total: fromSaleCents(computedTotalCents),
  };
}

function resolveOptionalItemWarranty(db, item, resolveItemWarranty) {
  if (typeof resolveItemWarranty === 'function') {
    const resolved = resolveItemWarranty(db, item, { allowUndefined: true });
    if (resolved !== undefined && resolved !== null && resolved !== '' && !Number.isNaN(Number(resolved))) {
      return Math.max(0, Math.round(Number(resolved)));
    }
    return undefined;
  }
  if (
    item?.warrantyDays !== undefined &&
    item?.warrantyDays !== null &&
    item?.warrantyDays !== '' &&
    !Number.isNaN(Number(item.warrantyDays))
  ) {
    return Math.max(0, Math.round(Number(item.warrantyDays)));
  }
  if (item?.serviceId) {
    const srv = (Array.isArray(db?.services) ? db.services : []).find((s) => s && s.id === item.serviceId);
    if (srv && srv.defaultWarrantyDays !== undefined && srv.defaultWarrantyDays !== null && srv.defaultWarrantyDays !== '') {
      return Math.max(0, Math.round(Number(srv.defaultWarrantyDays)));
    }
  }
  if (item?.productId) {
    const prod = (Array.isArray(db?.products) ? db.products : []).find((p) => p && p.id === item.productId);
    if (prod && prod.warrantyDays !== undefined && prod.warrantyDays !== null && prod.warrantyDays !== '') {
      return Math.max(0, Math.round(Number(prod.warrantyDays)));
    }
    const srvByProdId = (Array.isArray(db?.services) ? db.services : []).find((s) => s && s.id === item.productId);
    if (
      srvByProdId &&
      srvByProdId.defaultWarrantyDays !== undefined &&
      srvByProdId.defaultWarrantyDays !== null &&
      srvByProdId.defaultWarrantyDays !== ''
    ) {
      return Math.max(0, Math.round(Number(srvByProdId.defaultWarrantyDays)));
    }
  }
  return undefined;
}

function computeUniformOptionalWarrantyFromItems(items = []) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const resolved = items.map((it) =>
    it?.warrantyDays !== undefined && it?.warrantyDays !== null && it?.warrantyDays !== '' && !Number.isNaN(Number(it.warrantyDays))
      ? Math.max(0, Math.round(Number(it.warrantyDays)))
      : undefined
  );
  if (resolved.some((w) => w === undefined)) return null;
  const distinct = Array.from(new Set(resolved));
  return distinct.length === 1 ? distinct[0] : null;
}

function createQuoteTransactional(db, body = {}, helpers = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { resolveItemCost, resolveItemWarranty, clientRequestId, now } = helpers;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const customerName = normalizeUpper(body?.customerName);
  if (!customerName) {
    throw new StockServiceError('Informe o nome do cliente para o orçamento.', 'QUOTE_CUSTOMER_REQUIRED', 400);
  }

  const validDays = validateQuoteValidityDays(body?.validDays, 10);
  const validUntil = new Date(operationNowMs + validDays * 86400000).toISOString();
  const financials = validateAndComputeQuoteFinancials(body);

  const normalizedItems = financials.items.map((it) => {
    const resolvedWarranty = resolveOptionalItemWarranty(db, it, resolveItemWarranty);
    const cleanItem = {
      ...it,
      description: it.description,
      costPrice: typeof resolveItemCost === 'function' ? resolveItemCost(db, it) : Number(it.costPrice || 0),
    };
    if (resolvedWarranty !== undefined) {
      cleanItem.warrantyDays = resolvedWarranty;
    } else {
      delete cleanItem.warrantyDays;
    }
    return cleanItem;
  });

  const customerId = body?.customerId ? String(body.customerId).trim() : '';
  const customerPhone = body?.customerPhone ? String(body.customerPhone).trim() : '';
  const equipmentDesc = normalizeUpper(body?.equipmentDesc);
  const reportedIssue = normalizeUpper(body?.reportedIssue);
  const notes = normalizeUpper(body?.notes);

  const effectiveRequestId = clientRequestId ?? body?.clientRequestId;
  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'quote_create',
    targetScope: 'quotes',
    payload: {
      customerId,
      customerName,
      customerPhone,
      equipmentDesc,
      reportedIssue,
      notes,
      validDays,
      items: normalizedItems.map((it) => ({
        type: it.type,
        productId: it.productId || null,
        serviceId: it.serviceId || null,
        description: it.description,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        total: it.total,
        isCustom: Boolean(it.isCustom),
      })),
      subtotal: financials.subtotal,
      discount: financials.discount,
      total: financials.total,
    },
  });

  if (idempotency.existingRecord) {
    const existingQuote =
      (Array.isArray(db.quotes) ? db.quotes : []).find(
        (q) =>
          q &&
          (q.id === idempotency.existingRecord.resultRefId || q.createdClientRequestId === idempotency.validKey)
      ) || null;
    return {
      nextDb: db,
      quote: existingQuote,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const existingQuotes = Array.isArray(db.quotes) ? [...db.quotes] : [];
  const nextNumber = existingQuotes.reduce((max, q) => Math.max(max, Number(q?.number) || 500), 500) + 1;
  const newQuoteId = generateUniqueId('orc', existingQuotes);

  const newQuote = {
    id: newQuoteId,
    number: nextNumber,
    customerId,
    customerName,
    customerPhone,
    equipmentDesc,
    reportedIssue,
    items: normalizedItems,
    subtotal: financials.subtotal,
    discount: financials.discount,
    total: financials.total,
    validDays,
    validUntil,
    status: 'pendente',
    notes,
    createdAt,
    ...(idempotency.validKey
      ? {
          createdClientRequestId: idempotency.validKey,
          createdPayloadHash: idempotency.payloadHash,
        }
      : {}),
  };

  let nextOperations = Array.isArray(db.stockOperations) ? db.stockOperations : [];
  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'quote_create',
      targetScope: 'quotes',
      payloadHash: idempotency.payloadHash,
      statusCode: 201,
      resultRefId: newQuoteId,
      movementIds: [],
      summary: { quoteId: newQuoteId, quoteNumber: nextNumber, total: financials.total },
      createdAt,
    };
    nextOperations = appendStockOperationRecord(nextOperations, operationRecord, operationNowMs);
  }

  return {
    nextDb: {
      ...db,
      quotes: [newQuote, ...existingQuotes],
      stockOperations: nextOperations,
    },
    quote: newQuote,
    idempotentReplay: false,
    operationRecord,
  };
}

function updateQuoteTransactional(db, quoteId, body = {}, helpers = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { resolveItemCost, resolveItemWarranty, now } = helpers;
  const updatedAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();

  const existingQuotes = Array.isArray(db.quotes) ? [...db.quotes] : [];
  const index = existingQuotes.findIndex((q) => q && q.id === quoteId);
  if (index === -1) {
    throw new StockServiceError('Orçamento não encontrado.', 'QUOTE_NOT_FOUND', 404, { quoteId });
  }
  const existing = existingQuotes[index];

  const linkedWorkOrder = (Array.isArray(db.workOrders) ? db.workOrders : []).find(
    (wo) => wo && wo.originQuoteId === existing.id
  ) || null;
  if (
    existing.status === 'convertido_os' ||
    existing.status === 'convertido_venda' ||
    existing.convertedWorkOrderId ||
    linkedWorkOrder
  ) {
    throw new StockServiceError(
      'Orçamentos já convertidos não podem ser editados.',
      'QUOTE_ALREADY_CONVERTED',
      409,
      { quoteId: existing.id, convertedWorkOrderId: existing.convertedWorkOrderId || linkedWorkOrder?.id }
    );
  }

  const protectedFieldChecks = [
    ['id', existing.id],
    ['number', existing.number],
    ['createdAt', existing.createdAt],
    ['convertedWorkOrderId', existing.convertedWorkOrderId],
    ['convertedAt', existing.convertedAt],
    ['convertedClientRequestId', existing.convertedClientRequestId],
    ['convertedPayloadHash', existing.convertedPayloadHash],
    ['createdClientRequestId', existing.createdClientRequestId],
    ['createdPayloadHash', existing.createdPayloadHash],
  ];
  for (const [field, currentVal] of protectedFieldChecks) {
    if (body && body[field] !== undefined) {
      const sameValue =
        field === 'number'
          ? Number(body[field]) === Number(currentVal)
          : body[field] === currentVal;
      if (!sameValue) {
        throw new StockServiceError(
          `O campo "${field}" do orçamento é protegido e não pode ser alterado manualmente.`,
          'QUOTE_IMMUTABLE_FIELD',
          400,
          { quoteId: existing.id, field }
        );
      }
    }
  }

  let nextStatus = existing.status || 'pendente';
  if (body && body.status !== undefined) {
    const requestedStatus = String(body.status || '').trim();
    if (!QUOTE_EDIT_STATUS_SET.has(requestedStatus)) {
      throw new StockServiceError(
        `Status inválido para edição de orçamento (${body.status}).`,
        'INVALID_QUOTE_STATUS',
        400,
        { status: body.status, allowedStatuses: ALLOWED_QUOTE_EDIT_STATUSES }
      );
    }
    nextStatus = requestedStatus;
  }

  const nextCustomerName =
    body && body.customerName !== undefined ? normalizeUpper(body.customerName) : existing.customerName;
  if (!nextCustomerName) {
    throw new StockServiceError('Informe o nome do cliente para o orçamento.', 'QUOTE_CUSTOMER_REQUIRED', 400);
  }

  let nextValidDays = existing.validDays !== undefined ? Number(existing.validDays) : 10;
  let nextValidUntil = existing.validUntil;
  if (body && body.validDays !== undefined) {
    nextValidDays = validateQuoteValidityDays(body.validDays, nextValidDays);
    const baseMs = existing.createdAt && Number.isFinite(Date.parse(existing.createdAt))
      ? Date.parse(existing.createdAt)
      : Date.now();
    nextValidUntil = new Date(baseMs + nextValidDays * 86400000).toISOString();
  }

  const hasFinancialMutation =
    body &&
    (body.items !== undefined ||
      body.discount !== undefined ||
      body.subtotal !== undefined ||
      body.total !== undefined);

  let nextItems = existing.items || [];
  let nextSubtotal = Number(existing.subtotal || 0);
  let nextDiscount = Number(existing.discount || 0);
  let nextTotal = Number(existing.total || 0);

  if (hasFinancialMutation) {
    const financialInput = {
      items: body.items !== undefined ? body.items : existing.items || [],
      discount: body.discount !== undefined ? body.discount : existing.discount || 0,
      ...(body.subtotal !== undefined ? { subtotal: body.subtotal } : {}),
      ...(body.total !== undefined ? { total: body.total } : {}),
    };
    const financials = validateAndComputeQuoteFinancials(financialInput);
    nextItems = financials.items.map((it) => {
      const resolvedWarranty = resolveOptionalItemWarranty(db, it, resolveItemWarranty);
      const cleanItem = {
        ...it,
        description: it.description,
        costPrice: typeof resolveItemCost === 'function' ? resolveItemCost(db, it) : Number(it.costPrice || 0),
      };
      if (resolvedWarranty !== undefined) {
        cleanItem.warrantyDays = resolvedWarranty;
      } else {
        delete cleanItem.warrantyDays;
      }
      return cleanItem;
    });
    nextSubtotal = financials.subtotal;
    nextDiscount = financials.discount;
    nextTotal = financials.total;
  }

  const updatedQuote = {
    ...existing,
    customerId: body?.customerId !== undefined ? String(body.customerId || '').trim() : existing.customerId,
    customerName: nextCustomerName,
    customerPhone: body?.customerPhone !== undefined ? String(body.customerPhone || '').trim() : existing.customerPhone,
    equipmentDesc: body?.equipmentDesc !== undefined ? normalizeUpper(body.equipmentDesc) : existing.equipmentDesc,
    reportedIssue: body?.reportedIssue !== undefined ? normalizeUpper(body.reportedIssue) : existing.reportedIssue,
    notes: body?.notes !== undefined ? normalizeUpper(body.notes) : existing.notes,
    validDays: nextValidDays,
    validUntil: nextValidUntil,
    status: nextStatus,
    items: nextItems,
    subtotal: nextSubtotal,
    discount: nextDiscount,
    total: nextTotal,
    updatedAt,
  };

  existingQuotes[index] = updatedQuote;

  return {
    nextDb: {
      ...db,
      quotes: existingQuotes,
    },
    quote: updatedQuote,
  };
}

function deleteQuoteTransactional(db, quoteId, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const existingQuotes = Array.isArray(db.quotes) ? db.quotes : [];
  const target = existingQuotes.find((q) => q && q.id === quoteId);
  if (!target) {
    throw new StockServiceError('Orçamento não encontrado.', 'QUOTE_NOT_FOUND', 404, { quoteId });
  }

  const linkedWorkOrder = (Array.isArray(db.workOrders) ? db.workOrders : []).find(
    (wo) => wo && (wo.originQuoteId === target.id || wo.quoteId === target.id)
  ) || null;
  if (
    target.status === 'convertido_os' ||
    target.status === 'convertido_venda' ||
    target.convertedWorkOrderId ||
    target.convertedSaleId ||
    linkedWorkOrder
  ) {
    throw new StockServiceError(
      'Orçamentos já convertidos em OS ou venda não podem ser excluídos.',
      'QUOTE_ALREADY_CONVERTED',
      409,
      { quoteId: target.id, convertedWorkOrderId: target.convertedWorkOrderId || linkedWorkOrder?.id }
    );
  }

  const deletedWorkOrderRef = (Array.isArray(db.deletedWorkOrdersHistory) ? db.deletedWorkOrdersHistory : []).find(
    (entry) =>
      entry &&
      (entry.originQuoteId === target.id ||
        entry.quoteId === target.id ||
        entry.deletedWorkOrder?.originQuoteId === target.id ||
        entry.deletedWorkOrder?.quoteId === target.id)
  ) || null;
  const linkedSale = (Array.isArray(db.sales) ? db.sales : []).find(
    (sale) => sale && (sale.originQuoteId === target.id || sale.quoteId === target.id)
  ) || null;
  const deletedSaleRef = (Array.isArray(db.deletedSalesHistory) ? db.deletedSalesHistory : []).find(
    (entry) =>
      entry &&
      (entry.originQuoteId === target.id ||
        entry.quoteId === target.id ||
        entry.deletedSale?.originQuoteId === target.id ||
        entry.deletedSale?.quoteId === target.id)
  ) || null;
  const linkedCrmOpportunity = (Array.isArray(db.crmOpportunities) ? db.crmOpportunities : []).find(
    (opp) => opp && opp.quoteId === target.id
  ) || null;

  if (deletedWorkOrderRef || linkedSale || deletedSaleRef || linkedCrmOpportunity) {
    throw new StockServiceError(
      'Este orçamento possui vínculos ou histórico no sistema e não pode ser excluído.',
      'QUOTE_HAS_REFERENCES',
      409,
      {
        quoteId: target.id,
        deletedWorkOrderId: deletedWorkOrderRef?.id || null,
        saleId: linkedSale?.id || null,
        deletedSaleId: deletedSaleRef?.id || null,
        crmOpportunityId: linkedCrmOpportunity?.id || null,
      }
    );
  }

  const confirmApproved = options?.confirmApproved === true;
  if (target.status === 'aprovado' && !confirmApproved) {
    throw new StockServiceError(
      'Este orçamento está aprovado. Confirme explicitamente antes de excluir.',
      'QUOTE_APPROVED_CONFIRMATION_REQUIRED',
      409,
      { quoteId: target.id, status: target.status }
    );
  }

  return {
    nextDb: {
      ...db,
      quotes: existingQuotes.filter((q) => q && q.id !== quoteId),
    },
    deletedQuote: target,
  };
}

function findQuoteConversionReferences(db, quote) {
  const quoteId = quote?.id;
  const linkedOS =
    (Array.isArray(db?.workOrders) ? db.workOrders : []).find(
      (o) => o && (o.id === quote?.convertedWorkOrderId || o.originQuoteId === quoteId || o.quoteId === quoteId)
    ) || null;
  const linkedSale =
    (Array.isArray(db?.sales) ? db.sales : []).find(
      (s) => s && (s.id === quote?.convertedSaleId || s.originQuoteId === quoteId || s.quoteId === quoteId)
    ) || null;
  const deletedOSRef =
    (Array.isArray(db?.deletedWorkOrdersHistory) ? db.deletedWorkOrdersHistory : []).find(
      (e) =>
        e &&
        (e.originQuoteId === quoteId ||
          e.quoteId === quoteId ||
          e.deletedWorkOrder?.originQuoteId === quoteId ||
          e.deletedWorkOrder?.quoteId === quoteId)
    ) || null;
  const deletedSaleRef =
    (Array.isArray(db?.deletedSalesHistory) ? db.deletedSalesHistory : []).find(
      (e) =>
        e &&
        (e.originQuoteId === quoteId ||
          e.quoteId === quoteId ||
          e.deletedSale?.originQuoteId === quoteId ||
          e.deletedSale?.quoteId === quoteId)
    ) || null;
  return { linkedOS, linkedSale, deletedOSRef, deletedSaleRef };
}

function assertQuoteEligibleForConversion(db, quote, targetType, operationNowMs, confirmExpired) {
  const targetLabel = targetType === 'sale' ? 'venda' : 'Ordem de Serviço';
  const refs = findQuoteConversionReferences(db, quote);

  if (
    quote.status === 'convertido_os' ||
    quote.convertedWorkOrderId ||
    refs.linkedOS ||
    refs.deletedOSRef
  ) {
    throw new StockServiceError(
      'Este orçamento já foi convertido em Ordem de Serviço.',
      'QUOTE_ALREADY_CONVERTED',
      409,
      {
        quoteId: quote.id,
        convertedWorkOrderId: quote.convertedWorkOrderId || refs.linkedOS?.id || refs.deletedOSRef?.id,
      }
    );
  }
  if (
    quote.status === 'convertido_venda' ||
    quote.convertedSaleId ||
    refs.linkedSale ||
    refs.deletedSaleRef
  ) {
    throw new StockServiceError(
      'Este orçamento já foi convertido em venda.',
      'QUOTE_ALREADY_CONVERTED',
      409,
      {
        quoteId: quote.id,
        convertedSaleId: quote.convertedSaleId || refs.linkedSale?.id || refs.deletedSaleRef?.id,
      }
    );
  }
  if (quote.status === 'rejeitado') {
    throw new StockServiceError(
      `Orçamentos rejeitados não podem ser convertidos em ${targetLabel}.`,
      'QUOTE_REJECTED',
      409,
      { quoteId: quote.id, status: quote.status }
    );
  }
  if (quote.status !== 'aprovado') {
    throw new StockServiceError(
      `Somente orçamentos com status "aprovado" podem ser convertidos em ${targetLabel}.`,
      'QUOTE_NOT_APPROVED',
      409,
      { quoteId: quote.id, status: quote.status }
    );
  }

  const quoteItems = Array.isArray(quote.items) ? quote.items : [];
  if (quoteItems.length === 0) {
    throw new StockServiceError(
      `Este orçamento não possui itens para converter em ${targetLabel}.`,
      'EMPTY_QUOTE_ITEMS',
      400,
      { quoteId: quote.id }
    );
  }

  const parsedValidUntilMs = quote.validUntil ? Date.parse(quote.validUntil) : NaN;
  const isExpired = Number.isFinite(parsedValidUntilMs) && operationNowMs > parsedValidUntilMs;
  if (isExpired && !confirmExpired) {
    throw new StockServiceError(
      `Este orçamento está com a validade expirada. Confirme explicitamente antes de converter em ${targetLabel}.`,
      'QUOTE_EXPIRED_CONFIRMATION_REQUIRED',
      409,
      { quoteId: quote.id, validUntil: quote.validUntil }
    );
  }

  return quoteItems;
}

function buildQuoteCustomerSnapshot(db, quote) {
  const customer = quote.customerId ? (Array.isArray(db?.customers) ? db.customers : []).find((c) => c && c.id === quote.customerId) : null;
  const customerAddress = customer
    ? [
        customer.street ? `${customer.street}${customer.number ? ', ' + customer.number : ''}` : '',
        customer.complement ? `(${customer.complement})` : '',
        customer.neighborhood,
        customer.city ? `${customer.city}${customer.state ? '/' + customer.state : ''}` : '',
        customer.cep ? `CEP: ${customer.cep}` : '',
      ]
        .filter(Boolean)
        .join(' - ')
    : '';
  return {
    customer,
    customerAddress: normalizeUpper(customerAddress),
    customerCpf: customer ? (customer.document || customer.cpfCnpj || '') : (quote.customerDocument || ''),
    customerEmail: customer ? (customer.email || '') : '',
    customerPhone: quote.customerPhone || (customer ? (customer.whatsapp || customer.phone || '') : ''),
  };
}

function convertQuoteToWorkOrderTransactional(db, quoteId, body = {}, helpers = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const {
    generateSecureToken,
    resolveItemWarranty,
    computeWorkOrderWarrantyFromItems,
    clientRequestId,
    user,
    now,
  } = helpers;

  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const quotes = Array.isArray(db.quotes) ? db.quotes : [];
  const quoteIndex = quotes.findIndex((q) => q && q.id === quoteId);
  if (quoteIndex === -1) {
    throw new StockServiceError('Orçamento não encontrado', 'QUOTE_NOT_FOUND', 404, { quoteId });
  }
  const quote = quotes[quoteIndex];

  const confirmExpired = body?.confirmExpired === true;
  const effectiveRequestId = clientRequestId ?? body.clientRequestId;
  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'quote_to_os',
    targetScope: quote.id,
    payload: {
      quoteId: quote.id,
      ...(confirmExpired ? { confirmExpired: true } : {}),
      ...(body?.warrantyDays !== undefined ? { warrantyDays: body.warrantyDays } : {}),
    },
  });

  if (idempotency.existingRecord) {
    const existingOS =
      (db.workOrders || []).find(
        (o) => o && (o.id === idempotency.existingRecord.resultRefId || o.originQuoteId === quote.id)
      ) || null;
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovements = (db.stockMovements || []).filter((m) => m && movIds.has(m.id));
    return {
      nextDb: db,
      workOrder: existingOS,
      quote,
      movements: existingMovements,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const refs = findQuoteConversionReferences(db, quote);
  if (
    idempotency.validKey &&
    quote.status === 'convertido_os' &&
    quote.convertedClientRequestId === idempotency.validKey &&
    refs.linkedOS
  ) {
    if (quote.convertedPayloadHash && quote.convertedPayloadHash !== idempotency.payloadHash) {
      throw new StockServiceError(
        'A chave de idempotência já foi utilizada em outra conversão com parâmetros divergentes.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        { quoteId: quote.id, clientRequestId: idempotency.validKey }
      );
    }
    const existingMovements = (db.stockMovements || []).filter(
      (m) => m && m.referenceId === refs.linkedOS.id && m.clientRequestId === idempotency.validKey
    );
    return {
      nextDb: db,
      workOrder: refs.linkedOS,
      quote,
      movements: existingMovements,
      idempotentReplay: true,
      operationRecord: null,
    };
  }

  const quoteItems = assertQuoteEligibleForConversion(db, quote, 'os', operationNowMs, confirmExpired);

  let workingDb = {
    ...db,
    quotes: [...quotes],
    workOrders: Array.isArray(db.workOrders) ? [...db.workOrders] : [],
    stockMovements: Array.isArray(db.stockMovements) ? [...db.stockMovements] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  const nextOSNumber =
    workingDb.workOrders.reduce((max, o) => Math.max(max, Number(o?.number) || 1000), 1000) + 1;

  let partsTotalCents = 0;
  let servicesTotalCents = 0;
  for (const it of quoteItems) {
    if (!it) continue;
    const itemTotalCents = toSaleCents(it.total || 0);
    if (it.type === 'peca') partsTotalCents += itemTotalCents;
    else servicesTotalCents += itemTotalCents;
  }
  const partsTotal = fromSaleCents(partsTotalCents);
  const servicesTotal = fromSaleCents(servicesTotalCents);
  const discountCents = Math.max(0, toSaleCents(quote.discount || 0));
  const computedTotalCents = Math.max(0, partsTotalCents + servicesTotalCents - discountCents);

  const custSnapshot = buildQuoteCustomerSnapshot(workingDb, quote);

  const newOsId = generateUniqueId('os', workingDb.workOrders);
  const trackingToken = typeof generateSecureToken === 'function' ? generateSecureToken() : crypto.randomBytes(16).toString('hex');

  const convertedItems = quoteItems.map((it) => {
    const itemCopy = { ...it };
    const resolvedWarranty = resolveOptionalItemWarranty(workingDb, it, resolveItemWarranty);
    if (resolvedWarranty !== undefined) {
      itemCopy.warrantyDays = resolvedWarranty;
    } else {
      delete itemCopy.warrantyDays;
    }
    return itemCopy;
  });

  let resolvedOsWarrantyDays = null;
  if (body?.warrantyDays === null) {
    resolvedOsWarrantyDays = null;
  } else if (
    body?.warrantyDays !== undefined &&
    body?.warrantyDays !== '' &&
    !Number.isNaN(Number(body.warrantyDays))
  ) {
    resolvedOsWarrantyDays = Math.max(0, Math.round(Number(body.warrantyDays)));
  } else if (
    quote.warrantyDays !== undefined &&
    quote.warrantyDays !== null &&
    quote.warrantyDays !== '' &&
    !Number.isNaN(Number(quote.warrantyDays))
  ) {
    resolvedOsWarrantyDays = Math.max(0, Math.round(Number(quote.warrantyDays)));
  } else if (typeof computeWorkOrderWarrantyFromItems === 'function') {
    resolvedOsWarrantyDays = computeWorkOrderWarrantyFromItems(workingDb, convertedItems);
  } else {
    resolvedOsWarrantyDays = computeUniformOptionalWarrantyFromItems(convertedItems);
  }

  const newOS = {
    id: newOsId,
    number: nextOSNumber,
    trackingToken,
    originQuoteId: quote.id,
    originQuoteNumber: quote.number,
    customerId: quote.customerId,
    customerName: quote.customerName,
    customerPhone: custSnapshot.customerPhone,
    customerAddress: custSnapshot.customerAddress,
    customerCpf: custSnapshot.customerCpf,
    customerEmail: custSnapshot.customerEmail,
    equipmentType: 'outro',
    brand: '',
    model: quote.equipmentDesc || '',
    serialNumber: '',
    accessories: '',
    reportedIssue: quote.reportedIssue || '',
    technicalReport: '',
    additionalInfo: quote.notes ? normalizeUpper(quote.notes) : '',
    status: 'aprovada',
    checklist: {
      ligando: false,
      carregadorFonte: false,
      caboForca: false,
      avariasVisiveis: '',
      senhaAparelho: '',
      testadoNaEntrada: false,
    },
    items: convertedItems,
    partsTotal,
    servicesTotal,
    discount: fromSaleCents(discountCents),
    total: fromSaleCents(computedTotalCents),
    warrantyDays: resolvedOsWarrantyDays,
    entryDate: createdAt,
    statusDates: {
      aberta: createdAt,
      aprovada: createdAt,
    },
    technicianName: '',
    paymentStatus: 'pendente',
    createdAt,
  };

  const stockRes = reconcileWorkOrderStock(workingDb, {
    workOrderId: newOS.id,
    workOrderNumber: newOS.number,
    existingWorkOrder: null,
    nextStatus: newOS.status,
    nextItems: newOS.items,
    referenceType: 'quote_conversion',
    skipIdempotencyRecord: true,
    movementClientRequestId: idempotency.validKey,
    user,
    now: createdAt,
  });

  workingDb = stockRes.nextDb;
  newOS.stockTrackingVersion = stockRes.stockTrackingVersion;
  if (stockRes.legacyUntrackedQuantities) {
    newOS.legacyUntrackedQuantities = stockRes.legacyUntrackedQuantities;
  }

  const updatedQuote = {
    ...quote,
    status: 'convertido_os',
    convertedWorkOrderId: newOS.id,
    convertedAt: createdAt,
    ...(idempotency.validKey
      ? {
          convertedClientRequestId: idempotency.validKey,
          convertedPayloadHash: idempotency.payloadHash,
        }
      : {}),
  };

  const nextQuotes = [...workingDb.quotes];
  nextQuotes[quoteIndex] = updatedQuote;

  workingDb = {
    ...workingDb,
    quotes: nextQuotes,
    workOrders: [newOS, ...(workingDb.workOrders || [])],
  };

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'quote_to_os',
      targetScope: quote.id,
      payloadHash: idempotency.payloadHash,
      statusCode: 201,
      resultRefId: newOS.id,
      movementIds: stockRes.movements.map((m) => m.id),
      summary: {
        ...stockRes.stockAudit,
        quoteId: quote.id,
        quoteNumber: quote.number,
        workOrderId: newOS.id,
        workOrderNumber: newOS.number,
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    workOrder: newOS,
    quote: updatedQuote,
    movements: stockRes.movements,
    idempotentReplay: false,
    operationRecord,
  };
}

function validateQuoteToSalePayment(body = {}, computedTotalCents) {
  const rawMethod = body?.paymentMethod;
  if (
    rawMethod === undefined ||
    rawMethod === null ||
    (typeof rawMethod === 'string' && rawMethod.trim() === '')
  ) {
    throw new StockServiceError(
      'Informe a forma de pagamento para converter o orçamento em venda.',
      'PAYMENT_METHOD_REQUIRED',
      400
    );
  }
  if (typeof rawMethod === 'boolean' || typeof rawMethod === 'object') {
    throw new StockServiceError('Forma de pagamento inválida.', 'INVALID_PAYMENT_METHOD', 400, {
      received: rawMethod,
    });
  }
  const paymentMethod = String(rawMethod).trim().toLowerCase();
  if (!SALE_PAYMENT_METHOD_SET.has(paymentMethod)) {
    throw new StockServiceError(
      `Forma de pagamento inválida: "${String(rawMethod)}".`,
      'INVALID_PAYMENT_METHOD',
      400,
      { received: rawMethod, allowedMethods: ALLOWED_SALE_PAYMENT_METHODS }
    );
  }

  let installments = 1;
  const rawInstallments = body?.installments;
  const hasInstallments =
    rawInstallments !== undefined &&
    rawInstallments !== null &&
    !(typeof rawInstallments === 'string' && rawInstallments.trim() === '');
  if (hasInstallments) {
    if (typeof rawInstallments === 'boolean' || typeof rawInstallments === 'object') {
      throw new StockServiceError('Número de parcelas inválido.', 'INVALID_INSTALLMENTS', 400);
    }
    const parsedInst = Number(rawInstallments);
    if (!Number.isFinite(parsedInst) || !Number.isInteger(parsedInst) || parsedInst < 1) {
      throw new StockServiceError('O número de parcelas deve ser um inteiro maior ou igual a 1.', 'INVALID_INSTALLMENTS', 400);
    }
    if (paymentMethod === 'credito') {
      if (parsedInst > 12) {
        throw new StockServiceError('O parcelamento no cartão de crédito aceita no máximo 12 parcelas.', 'INVALID_INSTALLMENTS', 400);
      }
      installments = parsedInst;
    }
  }

  const receivedRes = parseSaleMoneyToCents(
    body?.receivedAmount,
    'valor recebido',
    'INVALID_RECEIVED_AMOUNT',
    { optional: true, defaultCents: 0 }
  );
  const changeRes = parseSaleMoneyToCents(
    body?.changeAmount,
    'troco',
    'INVALID_CHANGE_AMOUNT',
    { optional: true, defaultCents: 0 }
  );

  let receivedCents = 0;
  let changeCents = 0;
  let paymentStatus = 'pendente';

  if (paymentMethod === 'dinheiro') {
    if (!receivedRes.provided) {
      throw new StockServiceError(
        'Informe o valor recebido em dinheiro para concluir a venda.',
        'RECEIVED_AMOUNT_REQUIRED',
        400
      );
    }
    receivedCents = receivedRes.cents;
    if (receivedCents < computedTotalCents) {
      throw new StockServiceError(
        `O valor recebido em dinheiro (R$ ${fromSaleCents(receivedCents).toFixed(2)}) é inferior ao total da venda (R$ ${fromSaleCents(computedTotalCents).toFixed(2)}).`,
        'INSUFFICIENT_RECEIVED_AMOUNT',
        400,
        { receivedAmount: fromSaleCents(receivedCents), total: fromSaleCents(computedTotalCents) }
      );
    }
    const expectedChangeCents = receivedCents - computedTotalCents;
    if (changeRes.provided && Math.abs(changeRes.cents - expectedChangeCents) > 1) {
      throw new StockServiceError(
        `O troco informado (R$ ${fromSaleCents(changeRes.cents).toFixed(2)}) diverge do esperado (R$ ${fromSaleCents(expectedChangeCents).toFixed(2)}).`,
        'INVALID_CHANGE_AMOUNT',
        400
      );
    }
    changeCents = expectedChangeCents;
    paymentStatus = 'pago';
  } else {
    if (changeRes.provided && changeRes.cents > 0) {
      throw new StockServiceError(
        `Pagamentos via "${paymentMethod}" não permitem troco.`,
        'INVALID_CHANGE_AMOUNT',
        400
      );
    }
    if (receivedRes.provided) {
      if (receivedRes.cents > computedTotalCents) {
        throw new StockServiceError(
          `Pagamentos via "${paymentMethod}" não aceitam valor recebido maior que o total da venda.`,
          'INVALID_CHANGE_AMOUNT',
          400
        );
      }
      receivedCents = receivedRes.cents;
      paymentStatus = receivedCents >= computedTotalCents ? 'pago' : 'pendente';
    } else {
      receivedCents = 0;
      paymentStatus = computedTotalCents === 0 && paymentMethod !== 'faturado' ? 'pago' : 'pendente';
    }
  }

  let fiscalStatus = 'nao_emitida';
  if (
    body?.fiscalStatus !== undefined &&
    body?.fiscalStatus !== null &&
    !(typeof body.fiscalStatus === 'string' && body.fiscalStatus.trim() === '')
  ) {
    const normFiscal = String(body.fiscalStatus).trim().toLowerCase();
    if (normFiscal !== 'nao_emitida' && normFiscal !== 'solicitada') {
      throw new StockServiceError(
        'Status fiscal inválido na conversão. Apenas "nao_emitida" ou "solicitada" são aceitos.',
        'INVALID_FISCAL_STATUS',
        400
      );
    }
    fiscalStatus = normFiscal;
  }

  return {
    paymentMethod,
    installments,
    receivedAmount: fromSaleCents(receivedCents),
    changeAmount: fromSaleCents(changeCents),
    paymentStatus,
    fiscalStatus,
  };
}

function convertQuoteToSaleTransactional(db, quoteId, body = {}, helpers = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const {
    findOrCreateCustomer,
    generateSecureToken,
    resolveItemCost,
    resolveItemWarranty,
    computeWarrantyFromItems,
    resolveSellerInfo,
    clientRequestId,
    user,
    now,
  } = helpers;

  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const quotes = Array.isArray(db.quotes) ? db.quotes : [];
  const quoteIndex = quotes.findIndex((q) => q && q.id === quoteId);
  if (quoteIndex === -1) {
    throw new StockServiceError('Orçamento não encontrado', 'QUOTE_NOT_FOUND', 404, { quoteId });
  }
  const quote = quotes[quoteIndex];

  const quoteItemsRaw = Array.isArray(quote.items) ? quote.items : [];
  const confirmExpired = body?.confirmExpired === true;
  const effectiveNotes = body?.notes !== undefined ? normalizeUpper(body.notes) : normalizeUpper(quote.notes);
  const sellerId = body?.sellerId ? String(body.sellerId).trim() : null;
  const sellerName = body?.sellerName ? normalizeUpper(body.sellerName) : '';
  const effectiveRequestId = clientRequestId ?? body?.clientRequestId;

  const rawPaymentMethod =
    body?.paymentMethod !== undefined && body?.paymentMethod !== null
      ? String(body.paymentMethod).trim().toLowerCase()
      : '';
  const rawInstallments =
    body?.installments !== undefined && body?.installments !== null && String(body.installments).trim() !== ''
      ? Number(body.installments)
      : 1;
  const rawReceivedAmount =
    body?.receivedAmount !== undefined && body?.receivedAmount !== null && String(body.receivedAmount).trim() !== ''
      ? Number(body.receivedAmount)
      : null;
  const rawChangeAmount =
    body?.changeAmount !== undefined && body?.changeAmount !== null && String(body.changeAmount).trim() !== ''
      ? Number(body.changeAmount)
      : 0;
  const rawFiscal =
    body?.fiscalStatus !== undefined && body?.fiscalStatus !== null && String(body.fiscalStatus).trim() !== ''
      ? String(body.fiscalStatus).trim().toLowerCase()
      : 'nao_emitida';

  const idempotencyPayload = {
    quoteId: quote.id,
    paymentMethod: rawPaymentMethod,
    installments: rawPaymentMethod === 'credito' ? rawInstallments : 1,
    receivedAmount: rawReceivedAmount,
    changeAmount: rawChangeAmount,
    fiscalStatus: rawFiscal,
    sellerId,
    sellerName,
    notes: effectiveNotes,
    ...(confirmExpired ? { confirmExpired: true } : {}),
  };

  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'quote_to_sale',
    targetScope: quote.id,
    payload: idempotencyPayload,
  });

  if (idempotency.existingRecord) {
    const existingSale =
      (Array.isArray(db.sales) ? db.sales : []).find(
        (s) => s && (s.id === idempotency.existingRecord.resultRefId || s.originQuoteId === quote.id)
      ) || null;
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovements = (Array.isArray(db.stockMovements) ? db.stockMovements : []).filter(
      (m) => m && movIds.has(m.id)
    );
    return {
      nextDb: db,
      sale: existingSale,
      quote,
      movements: existingMovements,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const refs = findQuoteConversionReferences(db, quote);
  if (
    idempotency.validKey &&
    quote.status === 'convertido_venda' &&
    quote.convertedClientRequestId === idempotency.validKey &&
    refs.linkedSale
  ) {
    if (quote.convertedPayloadHash && quote.convertedPayloadHash !== idempotency.payloadHash) {
      throw new StockServiceError(
        'A chave de idempotência já foi utilizada em outra conversão com parâmetros divergentes.',
        'IDEMPOTENCY_KEY_CONFLICT',
        409,
        { quoteId: quote.id, clientRequestId: idempotency.validKey }
      );
    }
    const existingMovements = (Array.isArray(db.stockMovements) ? db.stockMovements : []).filter(
      (m) => m && m.referenceId === refs.linkedSale.id && m.clientRequestId === idempotency.validKey
    );
    return {
      nextDb: db,
      sale: refs.linkedSale,
      quote,
      movements: existingMovements,
      idempotentReplay: true,
      operationRecord: null,
    };
  }

  assertQuoteEligibleForConversion(db, quote, 'sale', operationNowMs, confirmExpired);

  const quoteFinancials = validateAndComputeQuoteFinancials({
    items: quoteItemsRaw,
    discount: quote.discount || 0,
  });
  const computedTotalCents = toSaleCents(quoteFinancials.total || 0);
  const payment = validateQuoteToSalePayment(body, computedTotalCents);

  let workingDb = {
    ...db,
    quotes: [...quotes],
    customers: cloneCustomersArray(db.customers),
    products: Array.isArray(db.products) ? db.products.map((p) => (p ? { ...p } : p)) : [],
    sales: Array.isArray(db.sales) ? [...db.sales] : [],
    stockMovements: Array.isArray(db.stockMovements) ? [...db.stockMovements] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  const nextSaleNumber =
    workingDb.sales.reduce((max, s) => Math.max(max, Number(s?.number) || 100), 100) + 1;
  const newSaleId = generateUniqueId('sale', workingDb.sales);

  const productsById = new Map(workingDb.products.filter((p) => p && p.id).map((p) => [p.id, p]));
  const servicesById = new Map((Array.isArray(workingDb.services) ? workingDb.services : []).filter((s) => s && s.id).map((s) => [s.id, s]));

  const formattedItems = quoteFinancials.items.map((it) => {
    const prod = it.productId ? productsById.get(String(it.productId).trim()) : null;
    const srv = it.serviceId ? servicesById.get(String(it.serviceId).trim()) : null;
    const fallbackCode = prod?.code || srv?.code || (it.type === 'peca' ? 'ORC-PEC' : 'ORC-SRV');
    const mappedItem = {
      id: it.id || generateUniqueId('sit', []),
      productId: it.productId ? String(it.productId).trim() : '',
      ...(it.serviceId ? { serviceId: String(it.serviceId).trim() } : {}),
      productName: normalizeUpper(it.description || it.productName),
      code: fallbackCode,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      costPrice: resolveSaleItemHistoricalCost(workingDb, it, resolveItemCost, user),
      total: it.total,
      warrantyDays:
        typeof resolveItemWarranty === 'function'
          ? resolveItemWarranty(workingDb, it)
          : Number(it?.warrantyDays ?? 90),
      ...(it.isCustom ? { isCustom: true } : {}),
      ...(it.type ? { type: it.type } : {}),
    };
    return mappedItem;
  });

  const agg = aggregateSaleProductQuantities(workingDb, formattedItems);
  const movements = [];
  const label = `VENDA #${nextSaleNumber}`;

  for (const [productId, quantity] of Object.entries(agg.quantities)) {
    const product = agg.productsById.get(productId);
    const movRes = applyStockMovement(workingDb, {
      productId,
      type: 'saida_venda',
      quantity,
      referenceType: 'sale',
      referenceId: newSaleId,
      referenceLabel: label,
      reason: `Saída automática por ${label} (Orçamento #${quote.number})`,
      unitCost: product?.costPrice,
      movementClientRequestId: idempotency.validKey,
      skipIdempotencyRecord: true,
      allowInactive: false,
      allowNegative: false,
      user,
      now: createdAt,
    });
    workingDb = movRes.nextDb;
    if (movRes.movement) {
      movements.push(movRes.movement);
    }
  }

  const custSnapshot = buildQuoteCustomerSnapshot(workingDb, quote);
  const associatedCust =
    typeof findOrCreateCustomer === 'function'
      ? findOrCreateCustomer(
          workingDb,
          {
            customerName: quote.customerName,
            customerCpf: custSnapshot.customerCpf,
            customerPhone: custSnapshot.customerPhone,
            customerAddress: custSnapshot.customerAddress,
            customerId: quote.customerId || undefined,
          },
          `Venda #${nextSaleNumber} (Orçamento #${quote.number})`
        )
      : null;

  const finalCustomerId = associatedCust ? associatedCust.id : quote.customerId || undefined;
  const sellerInfo =
    typeof resolveSellerInfo === 'function'
      ? resolveSellerInfo(workingDb, sellerId, sellerName)
      : {};

  const paymentFeeSummary = calculateSafeSaleFeeSummary(
    workingDb.storeSettings?.infinitePayFees,
    {
      paymentMethod: payment.paymentMethod,
      installments: payment.installments,
      total: quoteFinancials.total,
    },
    { now: createdAt }
  );

  const newSale = {
    id: newSaleId,
    number: nextSaleNumber,
    receiptToken:
      typeof generateSecureToken === 'function'
        ? generateSecureToken()
        : crypto.randomBytes(16).toString('hex'),
    originQuoteId: quote.id,
    originQuoteNumber: quote.number,
    customerId: finalCustomerId,
    customerName: quote.customerName,
    customerCpf: custSnapshot.customerCpf || undefined,
    customerAddress: custSnapshot.customerAddress || undefined,
    customerPhone: custSnapshot.customerPhone || undefined,
    ...sellerInfo,
    notes: effectiveNotes,
    items: formattedItems,
    subtotal: quoteFinancials.subtotal,
    discount: quoteFinancials.discount,
    total: quoteFinancials.total,
    warrantyDays:
      typeof computeWarrantyFromItems === 'function'
        ? computeWarrantyFromItems(workingDb, formattedItems, 90)
        : 90,
    paymentMethod: payment.paymentMethod,
    installments: payment.installments,
    paymentFeeSummary,
    receivedAmount: payment.receivedAmount,
    changeAmount: payment.changeAmount,
    paymentStatus: payment.paymentStatus,
    createdAt,
    status: 'concluida',
    fiscalStatus: payment.fiscalStatus,
    stockTrackingVersion: 1,
    ...(idempotency.validKey
      ? {
          createdClientRequestId: idempotency.validKey,
          createdPayloadHash: idempotency.payloadHash,
        }
      : {}),
  };

  const updatedQuote = {
    ...quote,
    status: 'convertido_venda',
    convertedSaleId: newSale.id,
    convertedAt: createdAt,
    ...(idempotency.validKey
      ? {
          convertedClientRequestId: idempotency.validKey,
          convertedPayloadHash: idempotency.payloadHash,
        }
      : {}),
  };

  const nextQuotes = [...workingDb.quotes];
  nextQuotes[quoteIndex] = updatedQuote;

  workingDb = {
    ...workingDb,
    quotes: nextQuotes,
    sales: [newSale, ...workingDb.sales],
  };

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'quote_to_sale',
      targetScope: quote.id,
      payloadHash: idempotency.payloadHash,
      statusCode: 201,
      resultRefId: newSale.id,
      movementIds: movements.map((m) => m.id),
      summary: {
        quoteId: quote.id,
        quoteNumber: quote.number,
        saleId: newSale.id,
        saleNumber: newSale.number,
        trackedProductsCount: Object.keys(agg.quantities).length,
        skippedNonPhysicalItems: agg.skippedCustomOrService.length,
        movementsCount: movements.length,
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    sale: newSale,
    quote: updatedQuote,
    movements,
    idempotentReplay: false,
    operationRecord,
  };
}

function canonicalizeSaleItems(items = []) {
  return (Array.isArray(items) ? items : []).map((it) => ({
    productId: it?.productId !== undefined && it?.productId !== null ? String(it.productId).trim() : null,
    serviceId: it?.serviceId !== undefined && it?.serviceId !== null ? String(it.serviceId).trim() : null,
    productName: normalizeUpper(it?.productName),
    code: normalizeUpper(it?.code),
    quantity: Number(it?.quantity ?? 1),
    unitPrice: Number(it?.unitPrice ?? 0),
    total: Number(it?.total ?? 0),
    isCustom: Boolean(it?.isCustom),
  }));
}

function getSaleProvenNetQuantities(db, saleId) {
  const movements = Array.isArray(db?.stockMovements) ? db.stockMovements : [];
  const net = {};
  for (const m of movements) {
    if (!m || m.referenceType !== 'sale' || m.referenceId !== saleId) {
      continue;
    }
    const qty = Number(m.quantity || 0);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (m.type === 'saida_venda') {
      net[m.productId] = roundStockQty((net[m.productId] || 0) + qty);
    } else if (m.type === 'estorno_venda') {
      net[m.productId] = roundStockQty((net[m.productId] || 0) - qty);
    }
  }
  const clean = {};
  for (const [productId, qty] of Object.entries(net)) {
    if (qty > 0) {
      clean[productId] = roundStockQty(qty);
    }
  }
  return clean;
}

function aggregateSaleProductQuantities(db, items = []) {
  const products = Array.isArray(db?.products) ? db.products : [];
  const services = Array.isArray(db?.services) ? db.services : [];
  const productsById = new Map(products.filter((p) => p && p.id).map((p) => [p.id, p]));
  const servicesById = new Map(services.filter((s) => s && s.id).map((s) => [s.id, s]));

  const quantities = {};
  const skippedCustomOrService = [];

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') {
      throw new StockServiceError('Item de venda inválido.', 'INVALID_SALE_ITEM', 400);
    }
    const qty = validatePositiveQuantity(item.quantity, 'Quantidade do item');
    const rawProductId = item.productId !== undefined && item.productId !== null ? String(item.productId).trim() : '';
    const rawServiceId = item.serviceId !== undefined && item.serviceId !== null ? String(item.serviceId).trim() : '';

    if (item.isCustom === true) {
      skippedCustomOrService.push({ item, reason: 'custom_unlinked' });
      continue;
    }
    if (!rawProductId) {
      skippedCustomOrService.push({ item, reason: rawServiceId ? 'service' : 'custom_unlinked' });
      continue;
    }
    if (productsById.has(rawProductId)) {
      const product = productsById.get(rawProductId);
      if (!isStockTrackedProduct(product)) {
        skippedCustomOrService.push({ item, reason: 'mao_de_obra_category', productId: rawProductId });
        continue;
      }
      quantities[rawProductId] = roundStockQty((quantities[rawProductId] || 0) + qty);
      continue;
    }
    if (rawServiceId || servicesById.has(rawProductId)) {
      skippedCustomOrService.push({ item, reason: 'service', productId: rawProductId });
      continue;
    }
    if (rawProductId.toLowerCase().startsWith('avulso-')) {
      skippedCustomOrService.push({ item, reason: 'legacy_avulso_unlinked', productId: rawProductId });
      continue;
    }
    throw new StockServiceError(
      `Produto não encontrado no estoque (${rawProductId}).`,
      'PRODUCT_NOT_FOUND',
      404,
      { productId: rawProductId }
    );
  }

  return { quantities, skippedCustomOrService, productsById };
}

function resolveSaleTarget(db, rawParam) {
  const targetParam = rawParam !== undefined && rawParam !== null ? String(rawParam).trim() : '';
  if (!targetParam) {
    throw new StockServiceError('Identificador de venda não informado.', 'INVALID_SALE_ID', 400);
  }
  const sales = Array.isArray(db?.sales) ? db.sales : [];
  const targetLower = targetParam.toLowerCase();

  let matches = sales.filter((s) => s && String(s.id || '').trim().toLowerCase() === targetLower);
  if (matches.length === 0) {
    matches = sales.filter((s) => s && s.number !== undefined && s.number !== null && String(s.number).trim() === targetParam);
  }
  if (matches.length > 1) {
    throw new StockServiceError(
      'Ambiguidade detectada: múltiplas vendas encontradas para este identificador. Operação cancelada por segurança.',
      'AMBIGUOUS_IDENTIFIER',
      409,
      { targetParam, matchCount: matches.length }
    );
  }
  const sale = matches[0] || null;
  const index = sale ? sales.indexOf(sale) : -1;
  return { targetParam, targetLower, sale, index };
}

const ALLOWED_SALE_PAYMENT_METHODS = Object.freeze([
  'dinheiro',
  'pix',
  'debito',
  'credito',
  'faturado',
]);
const SALE_PAYMENT_METHOD_SET = new Set(ALLOWED_SALE_PAYMENT_METHODS);

function toSaleCents(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(Number(parsed.toFixed(6)) * 100);
}

function fromSaleCents(cents) {
  const n = Number(cents || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) / 100;
}

function parseSaleMoneyToCents(value, fieldLabel, errorCode, options = {}) {
  const { optional = false, defaultCents = 0 } = options;
  const isMissing =
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '');

  if (isMissing) {
    if (optional) {
      return { provided: false, cents: defaultCents };
    }
    throw new StockServiceError(
      `O campo ${fieldLabel} é obrigatório e deve ser um valor numérico válido não negativo.`,
      errorCode,
      400,
      { fieldLabel, received: value }
    );
  }

  if (typeof value === 'boolean' || typeof value === 'object') {
    throw new StockServiceError(`Valor inválido para ${fieldLabel}.`, errorCode, 400, {
      fieldLabel,
      received: value,
    });
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new StockServiceError(
      `O campo ${fieldLabel} deve ser um número válido maior ou igual a zero.`,
      errorCode,
      400,
      { fieldLabel, received: value }
    );
  }

  return { provided: true, cents: toSaleCents(parsed) };
}

function validateAndComputeSaleFinancials(body = {}) {
  if (body && body.items !== undefined && !Array.isArray(body.items)) {
    throw new StockServiceError('Lista de itens da venda inválida.', 'INVALID_SALE_ITEMS', 400);
  }

  const rawItems = Array.isArray(body?.items) ? body.items : [];
  if (rawItems.length === 0) {
    throw new StockServiceError(
      'O carrinho da venda está vazio. Adicione ao menos um item antes de finalizar.',
      'EMPTY_SALE_CART',
      400
    );
  }

  const normalizedItems = [];
  let computedSubtotalCents = 0;

  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new StockServiceError('Item de venda inválido.', 'INVALID_SALE_ITEM', 400, { index: i });
    }

    const qty = validatePositiveQuantity(item.quantity, 'quantidade do item');
    const unitPriceRes = parseSaleMoneyToCents(
      item.unitPrice,
      'preço unitário do item',
      'INVALID_ITEM_PRICE',
      { optional: false }
    );

    const expectedItemTotalCents = Math.round(Number((qty * unitPriceRes.cents).toFixed(6)));
    const itemTotalRes = parseSaleMoneyToCents(
      item.total,
      'total do item',
      'INVALID_ITEM_TOTAL',
      { optional: true, defaultCents: expectedItemTotalCents }
    );

    if (itemTotalRes.provided && Math.abs(itemTotalRes.cents - expectedItemTotalCents) > 1) {
      throw new StockServiceError(
        `O total do item "${item.productName || item.code || `#${i + 1}`}" (R$ ${fromSaleCents(itemTotalRes.cents).toFixed(2)}) diverge do cálculo quantidade × preço unitário (R$ ${fromSaleCents(expectedItemTotalCents).toFixed(2)}).`,
        'INVALID_ITEM_TOTAL',
        400,
        {
          index: i,
          productName: item.productName || null,
          quantity: qty,
          unitPrice: fromSaleCents(unitPriceRes.cents),
          receivedItemTotal: fromSaleCents(itemTotalRes.cents),
          expectedItemTotal: fromSaleCents(expectedItemTotalCents),
        }
      );
    }

    computedSubtotalCents += expectedItemTotalCents;
    normalizedItems.push({
      ...item,
      quantity: qty,
      unitPrice: fromSaleCents(unitPriceRes.cents),
      total: fromSaleCents(expectedItemTotalCents),
    });
  }

  const clientSubtotalRes = parseSaleMoneyToCents(
    body?.subtotal,
    'subtotal da venda',
    'SALE_SUBTOTAL_MISMATCH',
    { optional: true, defaultCents: computedSubtotalCents }
  );

  if (clientSubtotalRes.provided && Math.abs(clientSubtotalRes.cents - computedSubtotalCents) > 1) {
    throw new StockServiceError(
      `O subtotal informado (R$ ${fromSaleCents(clientSubtotalRes.cents).toFixed(2)}) diverge da soma dos itens (R$ ${fromSaleCents(computedSubtotalCents).toFixed(2)}).`,
      'SALE_SUBTOTAL_MISMATCH',
      400,
      {
        receivedSubtotal: fromSaleCents(clientSubtotalRes.cents),
        expectedSubtotal: fromSaleCents(computedSubtotalCents),
      }
    );
  }

  const discountRes = parseSaleMoneyToCents(
    body?.discount,
    'desconto da venda',
    'INVALID_DISCOUNT',
    { optional: true, defaultCents: 0 }
  );
  const discountCents = discountRes.cents;

  if (discountCents > computedSubtotalCents) {
    throw new StockServiceError(
      `O desconto informado (R$ ${fromSaleCents(discountCents).toFixed(2)}) não pode ser superior ao subtotal da venda (R$ ${fromSaleCents(computedSubtotalCents).toFixed(2)}).`,
      'DISCOUNT_EXCEEDS_SUBTOTAL',
      400,
      {
        discount: fromSaleCents(discountCents),
        subtotal: fromSaleCents(computedSubtotalCents),
      }
    );
  }

  const computedTotalCents = computedSubtotalCents - discountCents;
  const clientTotalRes = parseSaleMoneyToCents(
    body?.total,
    'total da venda',
    'SALE_TOTAL_MISMATCH',
    { optional: true, defaultCents: computedTotalCents }
  );

  if (clientTotalRes.provided) {
    if (Math.abs(clientTotalRes.cents - computedTotalCents) > 1) {
      throw new StockServiceError(
        `O total da venda informado (R$ ${fromSaleCents(clientTotalRes.cents).toFixed(2)}) diverge do valor calculado pelo servidor (R$ ${fromSaleCents(computedTotalCents).toFixed(2)}).`,
        'SALE_TOTAL_MISMATCH',
        400,
        {
          receivedTotal: fromSaleCents(clientTotalRes.cents),
          expectedTotal: fromSaleCents(computedTotalCents),
          subtotal: fromSaleCents(computedSubtotalCents),
          discount: fromSaleCents(discountCents),
        }
      );
    }

    if (
      clientSubtotalRes.provided &&
      Math.abs(clientSubtotalRes.cents - discountCents - clientTotalRes.cents) > 1
    ) {
      throw new StockServiceError(
        'Os valores de subtotal, desconto e total da venda são inconsistentes.',
        'SALE_TOTAL_MISMATCH',
        400,
        {
          receivedSubtotal: fromSaleCents(clientSubtotalRes.cents),
          discount: fromSaleCents(discountCents),
          receivedTotal: fromSaleCents(clientTotalRes.cents),
        }
      );
    }
  }

  const rawMethod = body?.paymentMethod;
  let paymentMethod = 'dinheiro';
  if (
    rawMethod !== undefined &&
    rawMethod !== null &&
    !(typeof rawMethod === 'string' && rawMethod.trim() === '')
  ) {
    if (typeof rawMethod === 'boolean' || typeof rawMethod === 'object') {
      throw new StockServiceError('Forma de pagamento inválida.', 'INVALID_PAYMENT_METHOD', 400, {
        received: rawMethod,
      });
    }
    paymentMethod = String(rawMethod).trim().toLowerCase();
  }
  if (!SALE_PAYMENT_METHOD_SET.has(paymentMethod)) {
    throw new StockServiceError(
      `Forma de pagamento inválida: "${String(rawMethod)}".`,
      'INVALID_PAYMENT_METHOD',
      400,
      { received: rawMethod, allowedMethods: ALLOWED_SALE_PAYMENT_METHODS }
    );
  }

  const rawInstallments = body?.installments;
  const hasInstallments =
    rawInstallments !== undefined &&
    rawInstallments !== null &&
    !(typeof rawInstallments === 'string' && rawInstallments.trim() === '');

  let installments = 1;
  if (hasInstallments) {
    if (typeof rawInstallments === 'boolean' || typeof rawInstallments === 'object') {
      throw new StockServiceError('Número de parcelas inválido.', 'INVALID_INSTALLMENTS', 400, {
        received: rawInstallments,
      });
    }
    const parsedInst = Number(rawInstallments);
    if (!Number.isFinite(parsedInst) || !Number.isInteger(parsedInst) || parsedInst < 1) {
      throw new StockServiceError(
        'O número de parcelas deve ser um inteiro maior ou igual a 1.',
        'INVALID_INSTALLMENTS',
        400,
        { received: rawInstallments }
      );
    }
    if (paymentMethod === 'credito') {
      if (parsedInst > 12) {
        throw new StockServiceError(
          'O parcelamento no cartão de crédito aceita no máximo 12 parcelas.',
          'INVALID_INSTALLMENTS',
          400,
          { received: rawInstallments, maxInstallments: 12 }
        );
      }
      installments = parsedInst;
    } else {
      installments = 1;
    }
  }

  let normalizedSplits = undefined;
  if (body?.paymentSplits !== undefined && body?.paymentSplits !== null) {
    if (!Array.isArray(body.paymentSplits)) {
      throw new StockServiceError('Lista de formas de pagamento dividida inválida.', 'INVALID_PAYMENT_SPLITS', 400);
    }
    if (body.paymentSplits.length > 0) {
      normalizedSplits = body.paymentSplits.map((rawSplit, idx) => {
        if (!rawSplit || typeof rawSplit !== 'object' || Array.isArray(rawSplit)) {
          throw new StockServiceError(`Forma de pagamento #${idx + 1} inválida.`, 'INVALID_PAYMENT_SPLITS', 400);
        }
        const splitMethod = String(rawSplit.method || rawSplit.paymentMethod || '').trim().toLowerCase();
        if (!SALE_PAYMENT_METHOD_SET.has(splitMethod)) {
          throw new StockServiceError(
            `Forma de pagamento inválida na divisão: "${String(rawSplit.method || rawSplit.paymentMethod || '')}".`,
            'INVALID_PAYMENT_METHOD',
            400,
            { splitIndex: idx, allowedMethods: ALLOWED_SALE_PAYMENT_METHODS }
          );
        }
        const amountRes = parseSaleMoneyToCents(
          rawSplit.amount,
          `valor da forma de pagamento (${splitMethod})`,
          'INVALID_PAYMENT_SPLITS',
          { optional: false, allowZero: false }
        );
        let splitInst = 1;
        if (splitMethod === 'credito' && rawSplit.installments !== undefined && rawSplit.installments !== null && rawSplit.installments !== '') {
          const parsedSplitInst = Number(rawSplit.installments);
          if (!Number.isFinite(parsedSplitInst) || !Number.isInteger(parsedSplitInst) || parsedSplitInst < 1 || parsedSplitInst > 12) {
            throw new StockServiceError(
              'O número de parcelas na divisão de pagamento deve ser um inteiro entre 1 e 12.',
              'INVALID_INSTALLMENTS',
              400,
              { splitIndex: idx, received: rawSplit.installments }
            );
          }
          splitInst = parsedSplitInst;
        }
        return {
          method: splitMethod,
          amount: fromSaleCents(amountRes.cents),
          installments: splitInst,
        };
      });

      const splitSumCents = normalizedSplits.reduce((acc, sp) => acc + toSaleCents(sp.amount), 0);
      if (Math.abs(splitSumCents - computedTotalCents) > 1) {
        throw new StockServiceError(
          `A soma das formas de pagamento (R$ ${fromSaleCents(splitSumCents).toFixed(2)}) diverge do total da venda (R$ ${fromSaleCents(computedTotalCents).toFixed(2)}).`,
          'INVALID_PAYMENT_SPLITS',
          400,
          {
            splitsSum: fromSaleCents(splitSumCents),
            expectedTotal: fromSaleCents(computedTotalCents),
          }
        );
      }

      // Derive primary paymentMethod & installments for backwards compatibility
      let dominant = normalizedSplits[0];
      for (const sp of normalizedSplits) {
        if (toSaleCents(sp.amount) > toSaleCents(dominant.amount)) {
          dominant = sp;
        }
      }
      paymentMethod = dominant.method;
      installments = dominant.method === 'credito' ? dominant.installments : 1;
    }
  }

  const hasCashInPayment = Array.isArray(normalizedSplits) && normalizedSplits.length > 0
    ? normalizedSplits.some((sp) => sp.method === 'dinheiro')
    : paymentMethod === 'dinheiro';

  const receivedRes = parseSaleMoneyToCents(
    body?.receivedAmount,
    'valor recebido',
    'INVALID_RECEIVED_AMOUNT',
    { optional: true, defaultCents: computedTotalCents }
  );
  const changeRes = parseSaleMoneyToCents(
    body?.changeAmount,
    'troco',
    'INVALID_CHANGE_AMOUNT',
    { optional: true, defaultCents: 0 }
  );

  let receivedCents = computedTotalCents;
  let changeCents = 0;

  if (!receivedRes.provided) {
    if (changeRes.provided && changeRes.cents > 0) {
      throw new StockServiceError(
        'Não é possível informar troco sem o valor recebido correspondente.',
        'INVALID_CHANGE_AMOUNT',
        400,
        { changeAmount: fromSaleCents(changeRes.cents) }
      );
    }
  } else {
    receivedCents = receivedRes.cents;
    if (hasCashInPayment) {
      if (receivedCents < computedTotalCents) {
        throw new StockServiceError(
          `O valor recebido em dinheiro (R$ ${fromSaleCents(receivedCents).toFixed(2)}) é inferior ao total da venda (R$ ${fromSaleCents(computedTotalCents).toFixed(2)}).`,
          'INSUFFICIENT_RECEIVED_AMOUNT',
          400,
          {
            receivedAmount: fromSaleCents(receivedCents),
            total: fromSaleCents(computedTotalCents),
          }
        );
      }
      const expectedChangeCents = receivedCents - computedTotalCents;
      if (changeRes.provided && Math.abs(changeRes.cents - expectedChangeCents) > 1) {
        throw new StockServiceError(
          `O troco informado (R$ ${fromSaleCents(changeRes.cents).toFixed(2)}) não corresponde ao cálculo esperado (R$ ${fromSaleCents(expectedChangeCents).toFixed(2)}).`,
          'INVALID_CHANGE_AMOUNT',
          400,
          {
            receivedAmount: fromSaleCents(receivedCents),
            total: fromSaleCents(computedTotalCents),
            receivedChangeAmount: fromSaleCents(changeRes.cents),
            expectedChangeAmount: fromSaleCents(expectedChangeCents),
          }
        );
      }
      changeCents = expectedChangeCents;
    } else {
      if (changeRes.provided && changeRes.cents > 0) {
        throw new StockServiceError(
          `Pagamentos via "${paymentMethod}" não permitem troco.`,
          'INVALID_CHANGE_AMOUNT',
          400,
          { paymentMethod, receivedChangeAmount: fromSaleCents(changeRes.cents) }
        );
      }
      changeCents = 0;
    }
  }

  const ALLOWED_INITIAL_FISCAL_STATUSES = ['nao_emitida', 'solicitada'];
  const rawFiscalStatus = body?.fiscalStatus;
  let fiscalStatus = 'nao_emitida';
  if (
    rawFiscalStatus !== undefined &&
    rawFiscalStatus !== null &&
    !(typeof rawFiscalStatus === 'string' && rawFiscalStatus.trim() === '')
  ) {
    if (typeof rawFiscalStatus === 'boolean' || typeof rawFiscalStatus === 'object') {
      throw new StockServiceError('Status fiscal inválido para criação da venda.', 'INVALID_FISCAL_STATUS', 400, {
        received: rawFiscalStatus,
      });
    }
    const normalizedFiscal = String(rawFiscalStatus).trim().toLowerCase();
    if (!ALLOWED_INITIAL_FISCAL_STATUSES.includes(normalizedFiscal)) {
      throw new StockServiceError(
        'Status fiscal inválido na criação da venda. Apenas "nao_emitida" ou "solicitada" são aceitos; "emitida" é exclusivo da emissão fiscal.',
        'INVALID_FISCAL_STATUS',
        400,
        { received: rawFiscalStatus, allowed: ALLOWED_INITIAL_FISCAL_STATUSES }
      );
    }
    fiscalStatus = normalizedFiscal;
  }

  return {
    items: normalizedItems,
    subtotal: fromSaleCents(computedSubtotalCents),
    discount: fromSaleCents(discountCents),
    total: fromSaleCents(computedTotalCents),
    paymentMethod,
    installments,
    ...(normalizedSplits ? { paymentSplits: normalizedSplits } : {}),
    receivedAmount: fromSaleCents(receivedCents),
    changeAmount: fromSaleCents(changeCents),
    fiscalStatus,
  };
}

function resolveSaleItemHistoricalCost(db, item, fallbackResolveItemCost, user = null) {
  if (!item || typeof item !== 'object') return 0;

  const isCustom = item.isCustom === true;
  const rawProductId =
    item.productId !== undefined && item.productId !== null ? String(item.productId).trim() : '';
  const rawServiceId =
    item.serviceId !== undefined && item.serviceId !== null ? String(item.serviceId).trim() : '';

  if (!isCustom && rawProductId) {
    const prod = (Array.isArray(db?.products) ? db.products : []).find(
      (p) => p && p.id === rawProductId
    );
    if (prod) {
      const catalogCost = Number(prod.costPrice);
      return Number.isFinite(catalogCost) && catalogCost >= 0 ? catalogCost : 0;
    }

    const srvByProdId = (Array.isArray(db?.services) ? db.services : []).find(
      (s) => s && s.id === rawProductId
    );
    if (srvByProdId) {
      const serviceCost = Number(srvByProdId.costPrice);
      return Number.isFinite(serviceCost) && serviceCost >= 0 ? serviceCost : 0;
    }
  }

  if (!isCustom && rawServiceId) {
    const srv = (Array.isArray(db?.services) ? db.services : []).find(
      (s) => s && s.id === rawServiceId
    );
    if (srv) {
      const serviceCost = Number(srv.costPrice);
      return Number.isFinite(serviceCost) && serviceCost >= 0 ? serviceCost : 0;
    }
  }

  const canSupplyCustomCost =
    !user || user.role === 'admin' || !user.permissions || user.permissions.reports !== false;
  const effectiveItem = canSupplyCustomCost
    ? item
    : (() => {
        const { costPrice: _ignoredClientCost, ...rest } = item;
        return rest;
      })();

  if (typeof fallbackResolveItemCost === 'function') {
    const resolved = Number(fallbackResolveItemCost(db, effectiveItem));
    return Number.isFinite(resolved) && resolved >= 0 ? resolved : 0;
  }

  const rawCost = Number(effectiveItem.costPrice);
  return Number.isFinite(rawCost) && rawCost >= 0 ? rawCost : 0;
}

function createSaleTransactional(db, body = {}, helpers = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }

  const financials = validateAndComputeSaleFinancials(body);

  const {
    findOrCreateCustomer,
    generateSecureToken,
    resolveItemCost,
    resolveItemWarranty,
    computeWarrantyFromItems,
    resolveSellerInfo,
    clientRequestId,
    user,
    now,
  } = helpers;

  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const effectiveRequestId = clientRequestId ?? body?.clientRequestId;
  const rawItems = financials.items;
  const idempotencyPayload = {
    customerId: body?.customerId || null,
    customerName: normalizeUpper(body?.customerName, 'CLIENTE BALCÃO'),
    customerCpf: body?.customerCpf ? String(body.customerCpf).trim() : '',
    customerPhone: body?.customerPhone ? String(body.customerPhone).trim() : '',
    customerAddress: normalizeUpper(body?.customerAddress),
    sellerId: body?.sellerId || null,
    sellerName: body?.sellerName ? normalizeUpper(body.sellerName) : '',
    notes: normalizeUpper(body?.notes),
    items: canonicalizeSaleItems(rawItems),
    subtotal: financials.subtotal,
    discount: financials.discount,
    total: financials.total,
    paymentMethod: financials.paymentMethod,
    installments: financials.installments,
    paymentSplits: financials.paymentSplits || null,
    receivedAmount: financials.receivedAmount,
    changeAmount: financials.changeAmount,
    fiscalStatus: financials.fiscalStatus,
  };

  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'sale_create',
    targetScope: 'sales',
    payload: idempotencyPayload,
  });

  if (idempotency.existingRecord) {
    const existingSale =
      (Array.isArray(db.sales) ? db.sales : []).find(
        (s) => s && (s.id === idempotency.existingRecord.resultRefId || s.createdClientRequestId === idempotency.validKey)
      ) || null;
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovements = (Array.isArray(db.stockMovements) ? db.stockMovements : []).filter(
      (m) => m && (movIds.has(m.id) || (existingSale && m.clientRequestId === idempotency.validKey && m.referenceType === 'sale' && m.referenceId === existingSale.id))
    );
    return {
      nextDb: db,
      sale: existingSale,
      movements: existingMovements,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  let workingDb = {
    ...db,
    customers: cloneCustomersArray(db.customers),
    products: Array.isArray(db.products) ? db.products.map((p) => (p ? { ...p } : p)) : [],
    sales: Array.isArray(db.sales) ? [...db.sales] : [],
    stockMovements: Array.isArray(db.stockMovements) ? [...db.stockMovements] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  const nextNumber =
    workingDb.sales.reduce((max, s) => Math.max(max, Number(s?.number) || 100), 100) + 1;
  const newSaleId = generateUniqueId('sale', workingDb.sales);
  const formattedItems = rawItems.map((it) => ({
    ...it,
    costPrice: resolveSaleItemHistoricalCost(workingDb, it, resolveItemCost, user),
    warrantyDays: typeof resolveItemWarranty === 'function' ? resolveItemWarranty(workingDb, it) : Number(it?.warrantyDays ?? 90),
  }));

  const agg = aggregateSaleProductQuantities(workingDb, formattedItems);
  const movements = [];
  const label = `VENDA #${nextNumber}`;

  for (const [productId, quantity] of Object.entries(agg.quantities)) {
    const product = agg.productsById.get(productId);
    const movRes = applyStockMovement(workingDb, {
      productId,
      type: 'saida_venda',
      quantity,
      referenceType: 'sale',
      referenceId: newSaleId,
      referenceLabel: label,
      reason: `Saída automática por ${label}`,
      unitCost: product?.costPrice,
      movementClientRequestId: idempotency.validKey,
      skipIdempotencyRecord: true,
      allowInactive: false,
      allowNegative: false,
      user,
      now: createdAt,
    });
    workingDb = movRes.nextDb;
    if (movRes.movement) {
      movements.push(movRes.movement);
    }
  }

  let customerCpf = body?.customerCpf;
  let customerAddress = normalizeUpper(body?.customerAddress);
  let customerPhone = body?.customerPhone;

  if (body?.customerId) {
    const cust = workingDb.customers.find((c) => c && c.id === body.customerId);
    if (cust) {
      if (!customerCpf && (cust.document || cust.cpfCnpj)) {
        customerCpf = cust.document || cust.cpfCnpj;
      }
      if (!customerPhone && (cust.phone || cust.whatsapp)) {
        customerPhone = cust.phone || cust.whatsapp;
      }
      if (!customerAddress) {
        const addrParts = [
          cust.street,
          cust.number,
          cust.neighborhood,
          cust.city ? `${cust.city}/${cust.state || ''}` : '',
        ].filter(Boolean);
        if (addrParts.length > 0) {
          customerAddress = normalizeUpper(addrParts.join(', '));
        }
      }
    }
  }

  const associatedCust =
    typeof findOrCreateCustomer === 'function'
      ? findOrCreateCustomer(
          workingDb,
          {
            customerName: body?.customerName,
            customerCpf,
            customerPhone,
            customerAddress,
            customerId: body?.customerId,
          },
          `Venda #${nextNumber}`
        )
      : null;
  const finalCustomerId = associatedCust ? associatedCust.id : body?.customerId || undefined;
  const sellerInfo =
    typeof resolveSellerInfo === 'function'
      ? resolveSellerInfo(workingDb, body?.sellerId, body?.sellerName)
      : {};

  const paymentFeeSummary = calculateSafeSaleFeeSummary(
    workingDb.storeSettings?.infinitePayFees,
    {
      paymentMethod: financials.paymentMethod,
      installments: financials.installments,
      total: financials.total,
      paymentSplits: financials.paymentSplits,
    },
    { now: createdAt }
  );

  const newSale = {
    id: newSaleId,
    number: nextNumber,
    receiptToken:
      typeof generateSecureToken === 'function'
        ? generateSecureToken()
        : crypto.randomBytes(16).toString('hex'),
    customerId: finalCustomerId,
    customerName: normalizeUpper(body?.customerName, 'CLIENTE BALCÃO'),
    customerCpf: customerCpf || undefined,
    customerAddress: customerAddress || undefined,
    customerPhone: customerPhone || undefined,
    ...sellerInfo,
    notes: normalizeUpper(body?.notes),
    items: formattedItems,
    subtotal: financials.subtotal,
    discount: financials.discount,
    total: financials.total,
    warrantyDays:
      body?.warrantyDays !== undefined && body?.warrantyDays !== null
        ? Math.max(0, Number(body.warrantyDays))
        : typeof computeWarrantyFromItems === 'function'
        ? computeWarrantyFromItems(workingDb, formattedItems, 90)
        : 90,
    paymentMethod: financials.paymentMethod,
    installments: financials.installments,
    ...(financials.paymentSplits ? { paymentSplits: financials.paymentSplits } : {}),
    paymentFeeSummary,
    receivedAmount: financials.receivedAmount,
    changeAmount: financials.changeAmount,
    createdAt,
    status: 'concluida',
    fiscalStatus: financials.fiscalStatus,
    stockTrackingVersion: 1,
    ...(idempotency.validKey
      ? {
          createdClientRequestId: idempotency.validKey,
          createdPayloadHash: idempotency.payloadHash,
        }
      : {}),
  };

  workingDb = {
    ...workingDb,
    sales: [newSale, ...workingDb.sales],
  };

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'sale_create',
      targetScope: 'sales',
      payloadHash: idempotency.payloadHash,
      statusCode: 201,
      resultRefId: newSale.id,
      movementIds: movements.map((m) => m.id),
      summary: {
        saleId: newSale.id,
        saleNumber: newSale.number,
        trackedProductsCount: Object.keys(agg.quantities).length,
        skippedNonPhysicalItems: agg.skippedCustomOrService.length,
        movementsCount: movements.length,
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    sale: newSale,
    movements,
    idempotentReplay: false,
    operationRecord,
  };
}

function updateSaleSellerTransactional(db, rawParam, body = {}, helpers = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { resolveSellerInfo, clientRequestId, now } = helpers;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const target = resolveSaleTarget(db, rawParam);
  if (!target.sale || target.index === -1) {
    throw new StockServiceError('Venda não encontrada', 'SALE_NOT_FOUND', 404, { rawParam });
  }
  const existingSale = target.sale;
  const effectiveRequestId = clientRequestId ?? body?.clientRequestId;
  const idempotencyPayload = {
    saleId: existingSale.id,
    sellerId: body?.sellerId || null,
    sellerName: body?.sellerName ? normalizeUpper(body.sellerName) : '',
  };

  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId: effectiveRequestId,
    operationType: 'sale_seller_update',
    targetScope: existingSale.id,
    payload: idempotencyPayload,
  });

  if (idempotency.existingRecord) {
    return {
      nextDb: db,
      sale: existingSale,
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  const sellerInfo =
    typeof resolveSellerInfo === 'function'
      ? resolveSellerInfo(db, body?.sellerId, body?.sellerName)
      : {
          sellerId: body?.sellerId || undefined,
          sellerName: body?.sellerName ? normalizeUpper(body.sellerName) : undefined,
        };

  let workingDb = {
    ...db,
    sales: Array.isArray(db.sales) ? [...db.sales] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  const updatedSale = {
    ...existingSale,
    sellerId: sellerInfo.sellerId,
    sellerName: sellerInfo.sellerName,
    updatedAt: createdAt,
  };
  if (idempotency.validKey) {
    updatedSale.appliedClientRequests = appendAppliedClientRequest(existingSale.appliedClientRequests, {
      key: idempotency.validKey,
      operationType: 'sale_seller_update',
      payloadHash: idempotency.payloadHash,
      movementIds: [],
      createdAt,
    });
  } else if (Array.isArray(existingSale.appliedClientRequests)) {
    updatedSale.appliedClientRequests = [...existingSale.appliedClientRequests];
  }

  workingDb.sales[target.index] = updatedSale;

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'sale_seller_update',
      targetScope: existingSale.id,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: existingSale.id,
      movementIds: [],
      summary: {
        saleId: existingSale.id,
        sellerId: updatedSale.sellerId ?? null,
        sellerName: updatedSale.sellerName ?? null,
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    sale: updatedSale,
    idempotentReplay: false,
    operationRecord,
  };
}

function buildSaleUntrackedAuditList(db, sale, provenMap) {
  const products = Array.isArray(db?.products) ? db.products : [];
  const productsById = new Map(products.filter((p) => p && p.id).map((p) => [p.id, p]));
  const desiredTracked = {};

  for (const item of Array.isArray(sale?.items) ? sale.items : []) {
    if (!item || typeof item !== 'object') continue;
    if (item.isCustom === true) continue;
    const rawProductId = item.productId !== undefined && item.productId !== null ? String(item.productId).trim() : '';
    if (!rawProductId || rawProductId.toLowerCase().startsWith('avulso-') || item.serviceId) continue;
    const product = productsById.get(rawProductId);
    if (!product || !isStockTrackedProduct(product)) continue;
    const qty = Number(item.quantity || 1);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    desiredTracked[rawProductId] = roundStockQty((desiredTracked[rawProductId] || 0) + qty);
  }

  const skipped = [];
  for (const [productId, totalQty] of Object.entries(desiredTracked)) {
    const provenQty = Number(provenMap[productId] || 0);
    const untrackedQty = roundStockQty(totalQty - provenQty);
    if (untrackedQty > 0) {
      const product = productsById.get(productId);
      skipped.push({
        productId,
        productName: product?.name || 'PRODUTO',
        quantity: untrackedQty,
      });
    }
  }
  return skipped;
}

function cancelSaleTransactional(db, rawParam, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { clientRequestId, user, now } = options;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const target = resolveSaleTarget(db, rawParam);
  if (!target.sale || target.index === -1) {
    throw new StockServiceError('Venda não encontrada', 'SALE_NOT_FOUND', 404, { rawParam });
  }
  const targetSale = target.sale;
  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId,
    operationType: 'sale_cancel',
    targetScope: targetSale.id,
    payload: { saleId: targetSale.id },
  });

  if (idempotency.existingRecord) {
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovements = (Array.isArray(db.stockMovements) ? db.stockMovements : []).filter(
      (m) => m && (movIds.has(m.id) || (m.clientRequestId === idempotency.validKey && m.referenceType === 'sale' && m.referenceId === targetSale.id))
    );
    return {
      nextDb: db,
      sale: targetSale,
      movements: existingMovements,
      stockAudit: idempotency.existingRecord.summary || {
        saleId: targetSale.id,
        restoredItems: existingMovements.map((m) => ({
          productId: m.productId,
          productName: m.productName,
          quantity: m.quantity,
        })),
        legacyUntrackedSkipped: [],
      },
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  if (targetSale.status === 'cancelada') {
    throw new StockServiceError('Esta venda já está cancelada', 'SALE_ALREADY_CANCELED', 400, {
      saleId: targetSale.id,
    });
  }

  let workingDb = {
    ...db,
    products: Array.isArray(db.products) ? db.products.map((p) => (p ? { ...p } : p)) : [],
    sales: Array.isArray(db.sales) ? [...db.sales] : [],
    stockMovements: Array.isArray(db.stockMovements) ? [...db.stockMovements] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  const provenNet = getSaleProvenNetQuantities(workingDb, targetSale.id);
  const legacyUntrackedSkipped = buildSaleUntrackedAuditList(workingDb, targetSale, provenNet);
  const label = `VENDA #${targetSale.number}`;
  const movements = [];
  const restoredItems = [];

  for (const [productId, refundQty] of Object.entries(provenNet)) {
    if (refundQty <= 0) continue;
    const movRes = applyStockMovement(workingDb, {
      productId,
      type: 'estorno_venda',
      quantity: refundQty,
      referenceType: 'sale',
      referenceId: targetSale.id,
      referenceLabel: label,
      reason: `Estorno por cancelamento da ${label}`,
      movementClientRequestId: idempotency.validKey,
      skipIdempotencyRecord: true,
      allowInactive: true,
      user,
      now: createdAt,
    });
    workingDb = movRes.nextDb;
    if (movRes.movement) {
      movements.push(movRes.movement);
      restoredItems.push({
        productId: movRes.movement.productId,
        productName: movRes.movement.productName,
        quantity: movRes.movement.quantity,
      });
    }
  }

  const userMeta = resolveUserMeta(user);
  const updatedSale = {
    ...targetSale,
    status: 'cancelada',
    cancelledAt: createdAt,
    cancelledBy: userMeta.userName,
    updatedAt: createdAt,
    ...(idempotency.validKey
      ? {
          cancelledClientRequestId: idempotency.validKey,
          cancelledPayloadHash: idempotency.payloadHash,
        }
      : {}),
  };
  workingDb.sales[target.index] = updatedSale;

  const stockAudit = {
    saleId: targetSale.id,
    saleNumber: targetSale.number,
    isLegacyUntracked: legacyUntrackedSkipped.length > 0 && Object.keys(provenNet).length === 0,
    restoredItems,
    legacyUntrackedSkipped,
    movementsCount: movements.length,
  };

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'sale_cancel',
      targetScope: targetSale.id,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: targetSale.id,
      movementIds: movements.map((m) => m.id),
      summary: stockAudit,
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    sale: updatedSale,
    movements,
    stockAudit,
    idempotentReplay: false,
    operationRecord,
  };
}

function deleteSaleTransactional(db, rawParam, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new StockServiceError('Estrutura de banco de dados inválida.', 'INVALID_DATABASE', 500);
  }
  const { clientRequestId, user, now } = options;
  const createdAt = now instanceof Date ? now.toISOString() : typeof now === 'string' ? now : new Date().toISOString();
  const parsedCreatedMs = Date.parse(createdAt);
  const operationNowMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();

  const target = resolveSaleTarget(db, rawParam);

  if (!target.sale || target.index === -1) {
    const validKey = validateClientRequestId(clientRequestId);
    if (validKey) {
      const deletedHistory = Array.isArray(db.deletedSalesHistory) ? db.deletedSalesHistory : [];
      const matchedDeleted = deletedHistory.find((entry) => entry && entry.clientRequestId === validKey);
      if (matchedDeleted) {
        const matchesParam =
          String(matchedDeleted.id || '').trim().toLowerCase() === target.targetLower ||
          (matchedDeleted.number !== undefined &&
            matchedDeleted.number !== null &&
            String(matchedDeleted.number).trim() === target.targetParam);
        if (!matchesParam) {
          throw new StockServiceError(
            'A chave clientRequestId já foi utilizada na exclusão de outra venda.',
            'IDEMPOTENCY_KEY_CONFLICT',
            409,
            {
              clientRequestId: validKey,
              existingOperationType: 'sale_delete',
              existingTargetScope: matchedDeleted.id,
              requestedOperationType: 'sale_delete',
              requestedTargetScope: target.targetParam,
            }
          );
        }
        const expectedHash = computeCanonicalPayloadHash('sale_delete', matchedDeleted.id, { saleId: matchedDeleted.id });
        if (matchedDeleted.payloadHash && matchedDeleted.payloadHash !== expectedHash) {
          throw new StockServiceError(
            'A chave clientRequestId já foi utilizada na exclusão de venda com parâmetros divergentes.',
            'IDEMPOTENCY_KEY_CONFLICT',
            409,
            { clientRequestId: validKey }
          );
        }
        const movIds = new Set(matchedDeleted.movementIds || []);
        const existingMovements = (Array.isArray(db.stockMovements) ? db.stockMovements : []).filter(
          (m) => m && (movIds.has(m.id) || (m.clientRequestId === validKey && m.referenceType === 'sale' && m.referenceId === matchedDeleted.id))
        );
        return {
          nextDb: db,
          deletedSale: matchedDeleted.deletedSale || { id: matchedDeleted.id, number: matchedDeleted.number },
          movements: existingMovements,
          stockAudit: matchedDeleted.stockAudit || {
            saleId: matchedDeleted.id,
            saleNumber: matchedDeleted.number,
            restoredItems: [],
            legacyUntrackedSkipped: [],
            movementsCount: existingMovements.length,
          },
          idempotentReplay: true,
          operationRecord: {
            key: validKey,
            operationType: 'sale_delete',
            targetScope: matchedDeleted.id,
            payloadHash: expectedHash,
            statusCode: 200,
            resultRefId: matchedDeleted.id,
            movementIds: matchedDeleted.movementIds || existingMovements.map((m) => m.id),
            recoveredFromDeletedSaleHistory: true,
            createdAt: matchedDeleted.deletedAt || '',
          },
        };
      }

      // Verifica se a chave pertence a outra operação em stockOperations ou outras entidades (causará 409)
      const checkOther = checkIdempotencyRecord(db, {
        clientRequestId: validKey,
        operationType: 'sale_delete',
        targetScope: target.targetParam,
        payload: { saleId: target.targetParam },
      });
      if (checkOther.existingRecord && checkOther.existingRecord.operationType === 'sale_delete') {
        const movIds = new Set(checkOther.existingRecord.movementIds || []);
        const existingMovements = (Array.isArray(db.stockMovements) ? db.stockMovements : []).filter(
          (m) => m && movIds.has(m.id)
        );
        return {
          nextDb: db,
          deletedSale: checkOther.existingRecord.summary?.deletedSale || {
            id: checkOther.existingRecord.resultRefId,
            number: checkOther.existingRecord.summary?.saleNumber,
          },
          movements: existingMovements,
          stockAudit: checkOther.existingRecord.summary || {
            saleId: checkOther.existingRecord.resultRefId,
            restoredItems: [],
            legacyUntrackedSkipped: [],
            movementsCount: existingMovements.length,
          },
          idempotentReplay: true,
          operationRecord: checkOther.existingRecord,
        };
      }
    }
    throw new StockServiceError('Venda não encontrada', 'SALE_NOT_FOUND', 404, { rawParam });
  }

  const targetSale = target.sale;
  const idempotency = checkIdempotencyRecord(db, {
    clientRequestId,
    operationType: 'sale_delete',
    targetScope: targetSale.id,
    payload: { saleId: targetSale.id },
  });

  if (idempotency.existingRecord) {
    const movIds = new Set(idempotency.existingRecord.movementIds || []);
    const existingMovements = (Array.isArray(db.stockMovements) ? db.stockMovements : []).filter(
      (m) => m && movIds.has(m.id)
    );
    return {
      nextDb: db,
      deletedSale: targetSale,
      movements: existingMovements,
      stockAudit: idempotency.existingRecord.summary || {
        saleId: targetSale.id,
        restoredItems: [],
        legacyUntrackedSkipped: [],
        movementsCount: existingMovements.length,
      },
      idempotentReplay: true,
      operationRecord: idempotency.existingRecord,
    };
  }

  let workingDb = {
    ...db,
    products: Array.isArray(db.products) ? db.products.map((p) => (p ? { ...p } : p)) : [],
    sales: Array.isArray(db.sales) ? [...db.sales] : [],
    deletedSalesHistory: Array.isArray(db.deletedSalesHistory) ? [...db.deletedSalesHistory] : [],
    stockMovements: Array.isArray(db.stockMovements) ? [...db.stockMovements] : [],
    stockOperations: Array.isArray(db.stockOperations) ? [...db.stockOperations] : [],
  };

  const provenNet = getSaleProvenNetQuantities(workingDb, targetSale.id);
  const legacyUntrackedSkipped =
    targetSale.status === 'cancelada' ? [] : buildSaleUntrackedAuditList(workingDb, targetSale, provenNet);
  const label = `VENDA #${targetSale.number}`;
  const movements = [];
  const restoredItems = [];

  for (const [productId, refundQty] of Object.entries(provenNet)) {
    if (refundQty <= 0) continue;
    const movRes = applyStockMovement(workingDb, {
      productId,
      type: 'estorno_venda',
      quantity: refundQty,
      referenceType: 'sale',
      referenceId: targetSale.id,
      referenceLabel: label,
      reason: `Estorno por exclusão da ${label}`,
      movementClientRequestId: idempotency.validKey,
      skipIdempotencyRecord: true,
      allowInactive: true,
      user,
      now: createdAt,
    });
    workingDb = movRes.nextDb;
    if (movRes.movement) {
      movements.push(movRes.movement);
      restoredItems.push({
        productId: movRes.movement.productId,
        productName: movRes.movement.productName,
        quantity: movRes.movement.quantity,
      });
    }
  }

  const initialLength = workingDb.sales.length;
  const updatedSales = workingDb.sales.filter((_, idx) => idx !== target.index);
  if (updatedSales.length !== initialLength - 1) {
    throw new StockServiceError(
      'Erro de integridade: a remoção afetou quantidade inesperada de vendas.',
      'INTEGRITY_ERROR',
      500
    );
  }

  const stockAudit = {
    saleId: targetSale.id,
    saleNumber: targetSale.number,
    wasAlreadyCanceled: targetSale.status === 'cancelada',
    isLegacyUntracked: legacyUntrackedSkipped.length > 0 && Object.keys(provenNet).length === 0,
    restoredItems,
    legacyUntrackedSkipped,
    movementsCount: movements.length,
  };

  const userMeta = resolveUserMeta(user);
  const deletedRecord = {
    id: targetSale.id,
    number: targetSale.number,
    clientRequestId: idempotency.validKey || null,
    payloadHash: idempotency.payloadHash || null,
    deletedAt: createdAt,
    deletedBy: userMeta.userName,
    deletedSale: { ...targetSale },
    stockAudit,
    movementIds: movements.map((m) => m.id),
  };

  workingDb = {
    ...workingDb,
    sales: updatedSales,
    deletedSalesHistory: [...workingDb.deletedSalesHistory, deletedRecord],
  };

  let operationRecord = null;
  if (idempotency.validKey) {
    operationRecord = {
      key: idempotency.validKey,
      operationType: 'sale_delete',
      targetScope: targetSale.id,
      payloadHash: idempotency.payloadHash,
      statusCode: 200,
      resultRefId: targetSale.id,
      movementIds: movements.map((m) => m.id),
      summary: {
        ...stockAudit,
        deletedSale: { ...targetSale },
      },
      createdAt,
    };
    workingDb = {
      ...workingDb,
      stockOperations: appendStockOperationRecord(workingDb.stockOperations, operationRecord, operationNowMs),
    };
  }

  return {
    nextDb: workingDb,
    deletedSale: targetSale,
    movements,
    stockAudit,
    idempotentReplay: false,
    operationRecord,
  };
}

module.exports = {
  STOCK_MOVEMENT_TYPES,
  MANUAL_STOCK_MOVEMENT_TYPES,
  StockServiceError,
  roundStockQty,
  isStockTrackedProduct,
  isLowStockProduct,
  getLowStockProducts,
  validatePositiveQuantity,
  validateNonNegativeStock,
  validateClientRequestId,
  computeCanonicalPayloadHash,
  applyStockMovement,
  applyManualStockMovement,
  aggregateWorkOrderPartQuantities,
  getWorkOrderProvenNetQuantities,
  reconcileWorkOrderStock,
  productHasHistoryOrStock,
  createProductTransactional,
  updateProductTransactional,
  inactivateProductTransactional,
  deleteProductTransactional,
  serviceHasReferences,
  createServiceTransactional,
  updateServiceTransactional,
  deleteServiceTransactional,
  createWorkOrderTransactional,
  updateWorkOrderTransactional,
  addWorkOrderItemsTransactional,
  deleteWorkOrderTransactional,
  validateAndComputeQuoteFinancials,
  createQuoteTransactional,
  updateQuoteTransactional,
  deleteQuoteTransactional,
  convertQuoteToWorkOrderTransactional,
  convertQuoteToSaleTransactional,
  getSaleProvenNetQuantities,
  validateAndComputeSaleFinancials,
  resolveSaleItemHistoricalCost,
  createSaleTransactional,
  updateSaleSellerTransactional,
  cancelSaleTransactional,
  deleteSaleTransactional,
};
