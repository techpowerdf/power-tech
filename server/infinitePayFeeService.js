const VALID_SINGLE_FEE_MODALITIES = new Set(['dinheiro', 'pix', 'debito', 'credito_avista']);
const VALID_CREDIT_INSTALLMENTS = new Set(['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);

class InfinitePayFeeValidationError extends Error {
  constructor(message, code = 'INVALID_INFINITEPAY_FEES', statusCode = 400, extra = {}) {
    super(message);
    this.name = 'InfinitePayFeeValidationError';
    this.code = code;
    this.statusCode = statusCode;
    this.extra = extra;
  }
}

function toFeeCents(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

function fromFeeCents(cents) {
  return Math.round(Number(cents) || 0) / 100;
}

function parseValidatedRatePercent(rawRate, label) {
  if (
    rawRate === undefined ||
    rawRate === null ||
    typeof rawRate === 'boolean' ||
    typeof rawRate === 'object' ||
    (typeof rawRate === 'string' && rawRate.trim() === '')
  ) {
    throw new InfinitePayFeeValidationError(
      `Informe uma taxa percentual numérica válida para ${label}.`,
      'INVALID_INFINITEPAY_FEE_RATE',
      400,
      { field: label, received: rawRate }
    );
  }

  const normalizedStr = typeof rawRate === 'string' ? rawRate.trim().replace(',', '.') : rawRate;
  const parsed = Number(normalizedStr);

  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    throw new InfinitePayFeeValidationError(
      `A taxa de ${label} deve ser um número entre 0% e 100%.`,
      'INVALID_INFINITEPAY_FEE_RATE',
      400,
      { field: label, received: rawRate }
    );
  }

  return Math.round((parsed + Number.EPSILON) * 10000) / 10000;
}

function normalizeFeeEntry(rawEntry, label) {
  if (rawEntry === undefined || rawEntry === null) {
    return null;
  }
  if (typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
    throw new InfinitePayFeeValidationError(
      `Configuração de taxa inválida para ${label}.`,
      'INVALID_INFINITEPAY_FEES',
      400,
      { field: label }
    );
  }

  const enabled = rawEntry.enabled === undefined ? true : Boolean(rawEntry.enabled);
  const ratePercent = parseValidatedRatePercent(rawEntry.ratePercent, label);

  return {
    enabled,
    ratePercent,
  };
}

function modalityHumanLabel(key) {
  switch (key) {
    case 'dinheiro':
      return 'Dinheiro';
    case 'pix':
      return 'PIX';
    case 'debito':
      return 'Débito';
    case 'credito_avista':
      return 'Crédito à vista';
    default:
      return String(key);
  }
}

/**
 * Validates and normalizes `storeSettings.infinitePayFees`.
 * Never invents default rates; unconfigured modalities/installments stay omitted.
 */
function validateAndNormalizeInfinitePayFees(rawConfig, options = {}) {
  if (rawConfig === undefined) return undefined;
  if (rawConfig === null) {
    return {
      modalities: {},
      creditInstallments: {},
      updatedAt: options.now || new Date().toISOString(),
    };
  }
  if (typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    throw new InfinitePayFeeValidationError(
      'Estrutura de taxas InfinitePay inválida.',
      'INVALID_INFINITEPAY_FEES',
      400
    );
  }

  const modalities = {};
  if (rawConfig.modalities !== undefined && rawConfig.modalities !== null) {
    if (typeof rawConfig.modalities !== 'object' || Array.isArray(rawConfig.modalities)) {
      throw new InfinitePayFeeValidationError(
        'Mapa de modalidades da InfinitePay inválido.',
        'INVALID_INFINITEPAY_FEES',
        400
      );
    }

    for (const [key, entry] of Object.entries(rawConfig.modalities)) {
      if (!VALID_SINGLE_FEE_MODALITIES.has(key)) {
        throw new InfinitePayFeeValidationError(
          `Modalidade InfinitePay não reconhecida: "${key}".`,
          'INVALID_INFINITEPAY_MODALITY',
          400,
          { modality: key }
        );
      }
      const normalized = normalizeFeeEntry(entry, modalityHumanLabel(key));
      if (normalized) {
        modalities[key] = normalized;
      }
    }
  }

  const creditInstallments = {};
  if (rawConfig.creditInstallments !== undefined && rawConfig.creditInstallments !== null) {
    if (typeof rawConfig.creditInstallments !== 'object' || Array.isArray(rawConfig.creditInstallments)) {
      throw new InfinitePayFeeValidationError(
        'Mapa de taxas por parcela do crédito inválido.',
        'INVALID_INFINITEPAY_FEES',
        400
      );
    }

    for (const [key, entry] of Object.entries(rawConfig.creditInstallments)) {
      const cleanKey = String(key).trim();
      if (!VALID_CREDIT_INSTALLMENTS.has(cleanKey)) {
        throw new InfinitePayFeeValidationError(
          `Parcela de crédito inválida para taxa InfinitePay: "${key}". Permitido de 2x até 12x.`,
          'INVALID_INFINITEPAY_INSTALLMENT',
          400,
          { installment: key }
        );
      }
      const normalized = normalizeFeeEntry(entry, `Crédito ${cleanKey}x`);
      if (normalized) {
        creditInstallments[cleanKey] = normalized;
      }
    }
  }

  return {
    modalities,
    creditInstallments,
    updatedAt: options.now || new Date().toISOString(),
  };
}

function resolvePaymentMethodModalitySpec(method, installments = 1) {
  const cleanMethod = String(method || '').trim().toLowerCase();
  const parsedInst = Math.max(1, Math.min(12, Math.round(Number(installments) || 1)));

  if (cleanMethod === 'dinheiro') {
    return { paymentMethod: 'dinheiro', installments: 1, modalityKey: 'dinheiro', modalityLabel: 'Dinheiro', configGroup: 'modalities', configKey: 'dinheiro' };
  }
  if (cleanMethod === 'pix') {
    return { paymentMethod: 'pix', installments: 1, modalityKey: 'pix', modalityLabel: 'PIX', configGroup: 'modalities', configKey: 'pix' };
  }
  if (cleanMethod === 'debito') {
    return { paymentMethod: 'debito', installments: 1, modalityKey: 'debito', modalityLabel: 'Débito', configGroup: 'modalities', configKey: 'debito' };
  }
  if (cleanMethod === 'credito') {
    if (parsedInst <= 1) {
      return { paymentMethod: 'credito', installments: 1, modalityKey: 'credito_avista', modalityLabel: 'Crédito à vista', configGroup: 'modalities', configKey: 'credito_avista' };
    }
    return {
      paymentMethod: 'credito',
      installments: parsedInst,
      modalityKey: `credito_parcelado_${parsedInst}x`,
      modalityLabel: `Crédito ${parsedInst}x`,
      configGroup: 'creditInstallments',
      configKey: String(parsedInst),
    };
  }
  return {
    paymentMethod: cleanMethod || 'faturado',
    installments: 1,
    modalityKey: cleanMethod || 'faturado',
    modalityLabel: 'Faturado / A prazo',
    configGroup: null,
    configKey: null,
  };
}

function resolveInfinitePayFeeForSplit(feeConfig, split) {
  const grossCents = Math.max(0, toFeeCents(split?.amount ?? split?.grossAmount ?? 0));
  const grossAmount = fromFeeCents(grossCents);
  const spec = resolvePaymentMethodModalitySpec(split?.method ?? split?.paymentMethod, split?.installments);

  if (!spec.configGroup) {
    return {
      paymentMethod: spec.paymentMethod,
      installments: spec.installments,
      modalityKey: spec.modalityKey,
      modalityLabel: spec.modalityLabel,
      grossAmount,
      feeStatus: 'unavailable',
      feePercent: null,
      feeAmount: null,
      netAmount: null,
      unavailableReason: `Taxa não cadastrada para ${spec.modalityLabel}.`,
    };
  }

  const groupMap = feeConfig && typeof feeConfig === 'object' ? feeConfig[spec.configGroup] : null;
  const entry = groupMap && typeof groupMap === 'object' ? groupMap[spec.configKey] : null;

  if (!entry || typeof entry !== 'object') {
    return {
      paymentMethod: spec.paymentMethod,
      installments: spec.installments,
      modalityKey: spec.modalityKey,
      modalityLabel: spec.modalityLabel,
      grossAmount,
      feeStatus: 'unavailable',
      feePercent: null,
      feeAmount: null,
      netAmount: null,
      unavailableReason: `Taxa não cadastrada para ${spec.modalityLabel}.`,
    };
  }

  const rateNum = Number(entry.ratePercent);
  const validRate = Number.isFinite(rateNum) && rateNum >= 0 && rateNum <= 100
    ? Math.round((rateNum + Number.EPSILON) * 10000) / 10000
    : null;

  if (entry.enabled === false) {
    return {
      paymentMethod: spec.paymentMethod,
      installments: spec.installments,
      modalityKey: spec.modalityKey,
      modalityLabel: spec.modalityLabel,
      grossAmount,
      feeStatus: 'unavailable',
      feePercent: validRate,
      feeAmount: null,
      netAmount: null,
      unavailableReason: `Taxa desativada para ${spec.modalityLabel}.`,
    };
  }

  if (validRate === null) {
    return {
      paymentMethod: spec.paymentMethod,
      installments: spec.installments,
      modalityKey: spec.modalityKey,
      modalityLabel: spec.modalityLabel,
      grossAmount,
      feeStatus: 'unavailable',
      feePercent: null,
      feeAmount: null,
      netAmount: null,
      unavailableReason: `Percentual de taxa inválido para ${spec.modalityLabel}.`,
    };
  }

  const bpsPer10k = Math.round(validRate * 10000);
  const feeCents = Math.round((grossCents * bpsPer10k) / 1000000);
  const netCents = grossCents - feeCents;

  return {
    paymentMethod: spec.paymentMethod,
    installments: spec.installments,
    modalityKey: spec.modalityKey,
    modalityLabel: spec.modalityLabel,
    grossAmount,
    feeStatus: 'applied',
    feePercent: validRate,
    feeAmount: fromFeeCents(feeCents),
    netAmount: fromFeeCents(netCents),
  };
}

/**
 * Computes full historical InfinitePay fee snapshot for a sale.
 * Never mutates grossTotal.
 */
function calculateSaleInfinitePayFeeSummary(feeConfig, salePaymentInput, options = {}) {
  const snapshotAt = options.now || new Date().toISOString();
  const splitsInput =
    Array.isArray(salePaymentInput?.paymentSplits) && salePaymentInput.paymentSplits.length > 0
      ? salePaymentInput.paymentSplits
      : [
          {
            method: salePaymentInput?.paymentMethod || 'dinheiro',
            installments: salePaymentInput?.installments || 1,
            amount: salePaymentInput?.total ?? salePaymentInput?.grossTotal ?? 0,
          },
        ];

  const splitSnapshots = splitsInput.map((sp) => resolveInfinitePayFeeForSplit(feeConfig, sp));
  const grossCents = toFeeCents(salePaymentInput?.total ?? salePaymentInput?.grossTotal ?? 0);

  let coveredGrossCents = 0;
  let uncoveredGrossCents = 0;
  let appliedFeeCents = 0;
  let appliedCount = 0;

  for (const snap of splitSnapshots) {
    const snapGrossCents = toFeeCents(snap.grossAmount);
    if (snap.feeStatus === 'applied') {
      appliedCount += 1;
      coveredGrossCents += snapGrossCents;
      appliedFeeCents += toFeeCents(snap.feeAmount);
    } else {
      uncoveredGrossCents += snapGrossCents;
    }
  }

  const allApplied = splitSnapshots.length > 0 && appliedCount === splitSnapshots.length;
  const noneApplied = appliedCount === 0;
  const calculationStatus = allApplied ? 'complete' : noneApplied ? 'unavailable' : 'partial';

  return {
    provider: 'infinitepay',
    snapshotAt,
    grossTotal: fromFeeCents(grossCents),
    calculationStatus,
    estimatedFeeTotal: allApplied ? fromFeeCents(appliedFeeCents) : null,
    estimatedNetTotal: allApplied ? fromFeeCents(grossCents - appliedFeeCents) : null,
    appliedFeeTotal: fromFeeCents(appliedFeeCents),
    coveredGrossAmount: fromFeeCents(coveredGrossCents),
    uncoveredGrossAmount: fromFeeCents(uncoveredGrossCents),
    splits: splitSnapshots,
  };
}

/**
 * Fault-tolerant wrapper used inside sale creation so fee calculation issues
 * can never prevent finishing a valid sale.
 */
function calculateSafeSaleFeeSummary(feeConfig, salePaymentInput, options = {}) {
  try {
    return calculateSaleInfinitePayFeeSummary(feeConfig, salePaymentInput, options);
  } catch (err) {
    console.warn('[InfinitePayFees] Falha nao bloqueante ao calcular snapshot da taxa:', err?.message || err);
    const grossTotal = fromFeeCents(toFeeCents(salePaymentInput?.total ?? salePaymentInput?.grossTotal ?? 0));
    return {
      provider: 'infinitepay',
      snapshotAt: options.now || new Date().toISOString(),
      grossTotal,
      calculationStatus: 'unavailable',
      estimatedFeeTotal: null,
      estimatedNetTotal: null,
      appliedFeeTotal: 0,
      coveredGrossAmount: 0,
      uncoveredGrossAmount: grossTotal,
      splits: [],
    };
  }
}

module.exports = {
  InfinitePayFeeValidationError,
  VALID_SINGLE_FEE_MODALITIES,
  VALID_CREDIT_INSTALLMENTS,
  validateAndNormalizeInfinitePayFees,
  resolvePaymentMethodModalitySpec,
  resolveInfinitePayFeeForSplit,
  calculateSaleInfinitePayFeeSummary,
  calculateSafeSaleFeeSummary,
};
