import {
  InfinitePayFeeConfig,
  InfinitePayFeeRule,
  InfinitePaySingleModalityKey,
  SalePaymentFeeItemSnapshot,
  SalePaymentFeeSummary,
  SalePaymentMethod,
  SalePaymentSplit
} from '../types';

export const CREDIT_INSTALLMENT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
export const CREDIT_INSTALLMENT_FEE_KEYS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'] as const;

export const SINGLE_FEE_MODALITIES: Array<{
  key: InfinitePaySingleModalityKey;
  label: string;
  description: string;
}> = [
  { key: 'dinheiro', label: 'Dinheiro', description: 'Recebimento em espécie no balcão' },
  { key: 'pix', label: 'PIX', description: 'Recebimento instantâneo via QR Code / chave' },
  { key: 'debito', label: 'Débito', description: 'Cartão de débito na maquininha' },
  { key: 'credito_avista', label: 'Crédito à vista', description: 'Cartão de crédito em 1x' }
];

function toFeeCents(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

function fromFeeCents(cents: number): number {
  return Math.round(Number(cents) || 0) / 100;
}

export function formatFeePercent(ratePercent?: number | null): string {
  if (ratePercent === undefined || ratePercent === null || !Number.isFinite(Number(ratePercent))) {
    return '--';
  }
  const num = Number(ratePercent);
  return `${num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

export function parseFeeRateInput(raw: string): { valid: boolean; value?: number; error?: string } {
  const trimmed = String(raw ?? '').trim().replace(',', '.');
  if (!trimmed) {
    return { valid: false, error: 'Informe um percentual numérico (ex: 0, 1.99, 4.50).' };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    return { valid: false, error: 'A taxa deve estar entre 0% e 100%.' };
  }
  return {
    valid: true,
    value: Math.round((parsed + Number.EPSILON) * 10000) / 10000
  };
}

export function getPaymentModalityLabel(method: SalePaymentMethod, installments = 1): string {
  const inst = Math.max(1, Math.min(12, Math.round(Number(installments) || 1)));
  switch (method) {
    case 'dinheiro':
      return 'Dinheiro';
    case 'pix':
      return 'PIX';
    case 'debito':
      return 'Débito';
    case 'credito':
      return inst <= 1 ? 'Crédito à vista' : `Crédito ${inst}x`;
    case 'faturado':
      return 'Faturado / A prazo';
    default:
      return String(method);
  }
}

export function lookupFeeRule(
  feeConfig: InfinitePayFeeConfig | undefined,
  method: SalePaymentMethod,
  installments = 1
): { rule?: InfinitePayFeeRule; modalityKey: string; modalityLabel: string } {
  const inst = Math.max(1, Math.min(12, Math.round(Number(installments) || 1)));
  const modalityLabel = getPaymentModalityLabel(method, inst);

  if (method === 'dinheiro' || method === 'pix' || method === 'debito') {
    return {
      rule: feeConfig?.modalities?.[method],
      modalityKey: method,
      modalityLabel
    };
  }
  if (method === 'credito') {
    if (inst <= 1) {
      return {
        rule: feeConfig?.modalities?.credito_avista,
        modalityKey: 'credito_avista',
        modalityLabel
      };
    }
    return {
      rule: feeConfig?.creditInstallments?.[String(inst)],
      modalityKey: `credito_parcelado_${inst}x`,
      modalityLabel
    };
  }

  return {
    rule: undefined,
    modalityKey: method || 'faturado',
    modalityLabel
  };
}

export function calculateSplitInfinitePayFee(
  feeConfig: InfinitePayFeeConfig | undefined,
  split: Pick<SalePaymentSplit, 'method' | 'amount' | 'installments'>
): SalePaymentFeeItemSnapshot {
  const grossCents = Math.max(0, toFeeCents(split.amount));
  const grossAmount = fromFeeCents(grossCents);
  const inst = split.method === 'credito' ? Math.max(1, Math.min(12, Math.round(Number(split.installments) || 1))) : 1;
  const { rule, modalityKey, modalityLabel } = lookupFeeRule(feeConfig, split.method, inst);

  if (!rule) {
    return {
      paymentMethod: split.method,
      installments: inst,
      modalityKey,
      modalityLabel,
      grossAmount,
      feeStatus: 'unavailable',
      feePercent: null,
      feeAmount: null,
      netAmount: null,
      unavailableReason: `Taxa não cadastrada para ${modalityLabel}.`
    };
  }

  const rateNum = Number(rule.ratePercent);
  const validRate =
    Number.isFinite(rateNum) && rateNum >= 0 && rateNum <= 100
      ? Math.round((rateNum + Number.EPSILON) * 10000) / 10000
      : null;

  if (rule.enabled === false) {
    return {
      paymentMethod: split.method,
      installments: inst,
      modalityKey,
      modalityLabel,
      grossAmount,
      feeStatus: 'unavailable',
      feePercent: validRate,
      feeAmount: null,
      netAmount: null,
      unavailableReason: `Taxa desativada para ${modalityLabel}.`
    };
  }

  if (validRate === null) {
    return {
      paymentMethod: split.method,
      installments: inst,
      modalityKey,
      modalityLabel,
      grossAmount,
      feeStatus: 'unavailable',
      feePercent: null,
      feeAmount: null,
      netAmount: null,
      unavailableReason: `Percentual de taxa inválido para ${modalityLabel}.`
    };
  }

  const bpsPer10k = Math.round(validRate * 10000);
  const feeCents = Math.round((grossCents * bpsPer10k) / 1000000);
  const netCents = grossCents - feeCents;

  return {
    paymentMethod: split.method,
    installments: inst,
    modalityKey,
    modalityLabel,
    grossAmount,
    feeStatus: 'applied',
    feePercent: validRate,
    feeAmount: fromFeeCents(feeCents),
    netAmount: fromFeeCents(netCents)
  };
}

export function calculateSafeInfinitePayPreview(
  feeConfig: InfinitePayFeeConfig | undefined,
  input: {
    grossTotal: number;
    paymentMethod: SalePaymentMethod;
    installments?: number;
    paymentSplits?: SalePaymentSplit[];
  }
): SalePaymentFeeSummary {
  const grossCents = Math.max(0, toFeeCents(input.grossTotal));
  const nowIso = new Date().toISOString();

  try {
    const activeSplits: Array<Pick<SalePaymentSplit, 'method' | 'amount' | 'installments'>> =
      input.paymentSplits && input.paymentSplits.length > 0
        ? input.paymentSplits
        : [
            {
              method: input.paymentMethod,
              installments: input.paymentMethod === 'credito' ? Math.max(1, Math.min(12, Math.round(Number(input.installments) || 1))) : 1,
              amount: fromFeeCents(grossCents)
            }
          ];

    const splitSnapshots = activeSplits.map((sp) => calculateSplitInfinitePayFee(feeConfig, sp));

    let coveredGrossCents = 0;
    let uncoveredGrossCents = 0;
    let appliedFeeCents = 0;
    let appliedCount = 0;

    for (const snap of splitSnapshots) {
      const snapGrossCents = toFeeCents(snap.grossAmount);
      if (snap.feeStatus === 'applied') {
        appliedCount += 1;
        coveredGrossCents += snapGrossCents;
        appliedFeeCents += toFeeCents(snap.feeAmount || 0);
      } else {
        uncoveredGrossCents += snapGrossCents;
      }
    }

    const allApplied = splitSnapshots.length > 0 && appliedCount === splitSnapshots.length;
    const noneApplied = appliedCount === 0;
    const calculationStatus = allApplied ? 'complete' : noneApplied ? 'unavailable' : 'partial';

    return {
      provider: 'infinitepay',
      snapshotAt: nowIso,
      grossTotal: fromFeeCents(grossCents),
      calculationStatus,
      estimatedFeeTotal: allApplied ? fromFeeCents(appliedFeeCents) : null,
      estimatedNetTotal: allApplied ? fromFeeCents(grossCents - appliedFeeCents) : null,
      appliedFeeTotal: fromFeeCents(appliedFeeCents),
      coveredGrossAmount: fromFeeCents(coveredGrossCents),
      uncoveredGrossAmount: fromFeeCents(uncoveredGrossCents),
      splits: splitSnapshots
    };
  } catch {
    const fallbackGross = fromFeeCents(grossCents);
    return {
      provider: 'infinitepay',
      snapshotAt: nowIso,
      grossTotal: fallbackGross,
      calculationStatus: 'unavailable',
      estimatedFeeTotal: null,
      estimatedNetTotal: null,
      appliedFeeTotal: 0,
      coveredGrossAmount: 0,
      uncoveredGrossAmount: fallbackGross,
      splits: []
    };
  }
}
