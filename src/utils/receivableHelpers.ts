import type {
  AuthUser,
  Company,
  CompanyContract,
  Receivable,
  ReceivableFinancialEvent,
  ReceivableHistoryEvent,
  ReceivablePaymentMethod,
  ReceivablePreviewEligibleItem,
  ReceivablePreviewSkippedItem,
  ReceivableStatus
} from '../types';
import {
  BUSINESS_TIMEZONE,
  calculateContractBillingPeriodKey,
  computeSafeDueDateIso,
  getBillingCycleMonths,
  getBrasiliaIsoDate,
  getBrasiliaYearMonth,
  normalizeIsoDateOnly,
  resolveBrasiliaDateOnly
} from './contractHelpers';

export const VALID_RECEIVABLE_STATUSES: readonly ReceivableStatus[] = [
  'em_aberto',
  'vencido',
  'pago_parcial',
  'pago',
  'cancelado'
];

export const VALID_RECEIVABLE_PAYMENT_METHODS: readonly ReceivablePaymentMethod[] = [
  'pix',
  'boleto',
  'transferencia',
  'dinheiro',
  'debito',
  'credito',
  'outro'
];

export const RECEIVABLE_STATUS_LABELS: Record<ReceivableStatus, string> = {
  em_aberto: 'Em aberto',
  vencido: 'Vencido',
  pago_parcial: 'Pago parcial',
  pago: 'Pago',
  cancelado: 'Cancelado'
};

export const RECEIVABLE_PAYMENT_METHOD_LABELS: Record<ReceivablePaymentMethod, string> = {
  pix: 'PIX',
  boleto: 'Boleto',
  transferencia: 'Transferência',
  dinheiro: 'Dinheiro',
  debito: 'Cartão Débito',
  credito: 'Cartão Crédito',
  outro: 'Outro'
};

export function toCents(value: number | string | undefined | null): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromCents(cents: number | undefined | null): number {
  const n = Number(cents || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) / 100;
}

export function isValidYearMonth(value?: string | null): boolean {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value.trim());
}

export function normalizeYearMonth(value?: string | null): string | undefined {
  if (!isValidYearMonth(value)) return undefined;
  return value!.trim();
}

export type AnchoredScheduleResolution =
  | {
      eligible: true;
      billingPeriodKey: string;
      referenceMonth: string;
      dueDate: string;
    }
  | {
      eligible: false;
      reasonCode: string;
      reason: string;
    };

export function resolveAnchoredContractOccurrenceForMonth(
  contract: Pick<
    CompanyContract,
    'startDate' | 'endDate' | 'billingCycle' | 'customCycleMonths' | 'billingDay'
  >,
  targetMonthRaw: string
): AnchoredScheduleResolution {
  const targetMonth = normalizeYearMonth(targetMonthRaw);
  if (!targetMonth) {
    return {
      eligible: false,
      reasonCode: 'INVALID_TARGET_MONTH',
      reason: 'Competência alvo inválida (use formato YYYY-MM).'
    };
  }

  const startDate = normalizeIsoDateOnly(contract.startDate);
  if (!startDate) {
    return {
      eligible: false,
      reasonCode: 'INVALID_CONTRACT_DATES',
      reason: 'Contrato sem data de início válida.'
    };
  }

  const endDate = normalizeIsoDateOnly(contract.endDate);
  const startMonthKey = startDate.slice(0, 7);
  if (targetMonth < startMonthKey) {
    return {
      eligible: false,
      reasonCode: 'BEFORE_START_DATE',
      reason: `Competência ${targetMonth} é anterior ao início de vigência do contrato (${startDate}).`
    };
  }

  if (endDate && targetMonth > endDate.slice(0, 7)) {
    return {
      eligible: false,
      reasonCode: 'AFTER_END_DATE',
      reason: `Competência ${targetMonth} é posterior ao término de vigência do contrato (${endDate}).`
    };
  }

  const startYear = Number(startDate.slice(0, 4));
  const startMonth = Number(startDate.slice(5, 7));
  const stepMonths = getBillingCycleMonths(contract.billingCycle, contract.customCycleMonths);
  const baseTotalMonths = startYear * 12 + (startMonth - 1);

  for (let k = 0; k < 600; k++) {
    const occTotalMonths = baseTotalMonths + k * stepMonths;
    const occYear = Math.floor(occTotalMonths / 12);
    const occMonth1Based = (occTotalMonths % 12) + 1;
    const occMonthKey = `${String(occYear).padStart(4, '0')}-${String(occMonth1Based).padStart(2, '0')}`;

    if (occMonthKey > targetMonth) {
      break;
    }

    if (occMonthKey === targetMonth) {
      const dueDate = computeSafeDueDateIso(occYear, occMonth1Based, contract.billingDay);
      if (dueDate < startDate) {
        return {
          eligible: false,
          reasonCode: 'BEFORE_START_DATE',
          reason: `Vencimento calculado (${dueDate}) antecede a data de início (${startDate}).`
        };
      }
      if (endDate && dueDate > endDate) {
        return {
          eligible: false,
          reasonCode: 'AFTER_END_DATE',
          reason: `Vencimento calculado (${dueDate}) ultrapassa a data de término (${endDate}).`
        };
      }

      const billingPeriodKey =
        contract.billingCycle === 'mensal' ? occMonthKey : `${occMonthKey}-C${stepMonths}M`;

      return {
        eligible: true,
        billingPeriodKey,
        referenceMonth: occMonthKey,
        dueDate
      };
    }
  }

  return {
    eligible: false,
    reasonCode: 'OUT_OF_CYCLE_MONTH',
    reason: `Contrato com periodicidade "${contract.billingCycle}" (início ${startMonthKey}) não possui vencimento programado em ${targetMonth}.`
  };
}

export type ContractBillingEvaluation =
  | ({ eligible: true } & ReceivablePreviewEligibleItem)
  | ({ eligible: false } & ReceivablePreviewSkippedItem);

export function evaluateContractForBilling(
  contract: CompanyContract,
  targetMonth: string,
  existingReceivables: Receivable[] = [],
  companies: Company[] = []
): ContractBillingEvaluation {
  const company = companies.find((c) => c.id === contract.companyId);
  const companyDisplayName = company
    ? company.tradeName || company.corporateName
    : contract.companyNameSnapshot;

  const baseSkipped = {
    contractId: contract.id,
    contractCode: contract.code,
    companyId: contract.companyId,
    companyName: companyDisplayName,
    contractStatus: contract.status
  };

  if (contract.status !== 'ativo') {
    return {
      eligible: false,
      ...baseSkipped,
      reasonCode: 'CONTRACT_NOT_ACTIVE',
      reason: `Contrato com status "${contract.status}" não permite geração de cobrança.`
    };
  }

  if (company && company.active === false) {
    return {
      eligible: false,
      ...baseSkipped,
      reasonCode: 'COMPANY_INACTIVE',
      reason: 'A empresa vinculada ao contrato encontra-se inativa.'
    };
  }

  const occ = resolveAnchoredContractOccurrenceForMonth(contract, targetMonth);
  if (!occ.eligible) {
    return {
      eligible: false,
      ...baseSkipped,
      reasonCode: occ.reasonCode,
      reason: occ.reason
    };
  }

  const amountCents = toCents(contract.billingAmount);
  if (amountCents <= 0) {
    return {
      eligible: false,
      ...baseSkipped,
      reasonCode: 'ZERO_OR_INVALID_AMOUNT',
      reason: 'Contrato possui valor de cobrança zerado ou inválido.'
    };
  }

  const contractReceivables = existingReceivables.filter((r) => r.contractId === contract.id);
  const activeDuplicate = contractReceivables.find(
    (r) =>
      r.status !== 'cancelado' &&
      (r.billingPeriodKey === occ.billingPeriodKey || r.referenceMonth === occ.referenceMonth)
  );
  if (activeDuplicate) {
    return {
      eligible: false,
      ...baseSkipped,
      reasonCode: 'ALREADY_BILLED',
      reason: `Competência ${occ.referenceMonth} já cobrada (${activeDuplicate.code}).`
    };
  }

  const canceledForPeriod = contractReceivables.filter(
    (r) =>
      r.status === 'cancelado' &&
      (r.billingPeriodKey === occ.billingPeriodKey || r.referenceMonth === occ.referenceMonth)
  );

  const legacyPeriodKey = calculateContractBillingPeriodKey(
    occ.dueDate,
    contract.billingCycle,
    contract.customCycleMonths
  );
  if (
    canceledForPeriod.length === 0 &&
    contract.lastBilledPeriodKey &&
    (contract.lastBilledPeriodKey === occ.billingPeriodKey ||
      contract.lastBilledPeriodKey === legacyPeriodKey)
  ) {
    return {
      eligible: false,
      ...baseSkipped,
      reasonCode: 'ALREADY_BILLED',
      reason: `Contrato já possui a competência ${contract.lastBilledPeriodKey} registrada como faturada.`
    };
  }

  const latestCanceled =
    canceledForPeriod.length > 0 ? canceledForPeriod[canceledForPeriod.length - 1] : undefined;

  return {
    eligible: true,
    contractId: contract.id,
    contractCode: contract.code,
    companyId: contract.companyId,
    companyName: companyDisplayName,
    planId: contract.planId,
    planNameSnapshot: contract.planNameSnapshot,
    contractTitle: contract.title,
    billingPeriodKey: occ.billingPeriodKey,
    referenceMonth: occ.referenceMonth,
    billingCycle: contract.billingCycle,
    customCycleMonths: contract.customCycleMonths,
    billingDay: contract.billingDay,
    dueDate: occ.dueDate,
    amount: fromCents(amountCents),
    isReissueAfterCancel: Boolean(latestCanceled),
    ...(latestCanceled ? { previousCanceledReceivableId: latestCanceled.id } : {})
  };
}

export function computeReceivableFinancialTotals(receivable: Receivable) {
  const originalCents = Math.max(0, toCents(receivable.originalAmount));
  const financialEvents = Array.isArray(receivable.financialEvents)
    ? receivable.financialEvents
    : [];
  const payments = Array.isArray(receivable.payments) ? receivable.payments : [];

  let netPaidCents = 0;
  if (financialEvents.length > 0) {
    for (const evt of financialEvents) {
      netPaidCents += toCents(evt.amount);
    }
  } else {
    for (const pay of payments) {
      if (pay.status === 'confirmado') {
        netPaidCents += toCents(pay.amount);
      }
    }
  }

  netPaidCents = Math.max(0, netPaidCents);
  const remainingCents = Math.max(0, originalCents - netPaidCents);

  let status: ReceivableStatus;
  if (receivable.status === 'cancelado' && netPaidCents === 0) {
    status = 'cancelado';
  } else if (netPaidCents === 0) {
    status = 'em_aberto';
  } else if (remainingCents === 0) {
    status = 'pago';
  } else {
    status = 'pago_parcial';
  }

  return {
    originalCents,
    netPaidCents,
    remainingCents,
    paidAmount: fromCents(netPaidCents),
    remainingBalance: fromCents(remainingCents),
    status
  };
}

export function computeReceivableEffectiveStatus(
  receivable: Pick<Receivable, 'status' | 'dueDate'>,
  todayIso?: string
): { effectiveStatus: ReceivableStatus; isOverdue: boolean } {
  const refDate =
    normalizeIsoDateOnly(todayIso) || getBrasiliaIsoDate();

  if (receivable.status === 'cancelado' || receivable.status === 'pago') {
    return { effectiveStatus: receivable.status, isOverdue: false };
  }

  const due = normalizeIsoDateOnly(receivable.dueDate);
  const isOverdue = Boolean(due && due < refDate);
  if (receivable.status === 'em_aberto' && isOverdue) {
    return { effectiveStatus: 'vencido', isOverdue: true };
  }
  return { effectiveStatus: receivable.status, isOverdue };
}

export function sortReceivableHistoryChronological(
  history: ReceivableHistoryEvent[] = [],
  order: 'asc' | 'desc' = 'asc'
): ReceivableHistoryEvent[] {
  const list = Array.isArray(history) ? [...history] : [];
  list.sort((a, b) => {
    const tA = new Date(a?.timestamp || 0).getTime() || 0;
    const tB = new Date(b?.timestamp || 0).getTime() || 0;
    return order === 'desc' ? tB - tA : tA - tB;
  });
  return list;
}

export function calculateRealizedReceivablesSummary(
  receivables: Receivable[] = [],
  options: { startDate?: string; endDate?: string } = {}
): {
  receiptsCount: number;
  receiptsTotal: number;
  reversalsCount: number;
  reversalsTotal: number;
  netRealizedTotal: number;
  events: ReceivableFinancialEvent[];
} {
  const startDate = normalizeIsoDateOnly(options.startDate);
  const endDate = normalizeIsoDateOnly(options.endDate);

  let receiptsCents = 0;
  let reversalsCents = 0;
  let receiptsCount = 0;
  let reversalsCount = 0;
  const matchedEvents: ReceivableFinancialEvent[] = [];
  const seenEventIds = new Set<string>();

  for (const rcv of receivables) {
    const events = Array.isArray(rcv.financialEvents) ? rcv.financialEvents : [];
    for (const evt of events) {
      if (!evt || !evt.effectiveDate) continue;
      if (evt.id) {
        if (seenEventIds.has(evt.id)) continue;
        seenEventIds.add(evt.id);
      }
      if (startDate && evt.effectiveDate < startDate) continue;
      if (endDate && evt.effectiveDate > endDate) continue;

      const amtCents = toCents(evt.amount);
      if (evt.type === 'recebimento' && amtCents > 0) {
        receiptsCents += amtCents;
        receiptsCount += 1;
      } else if (evt.type === 'estorno' && amtCents < 0) {
        reversalsCents += Math.abs(amtCents);
        reversalsCount += 1;
      }
      matchedEvents.push(evt);
    }
  }

  matchedEvents.sort((a, b) => {
    if (a.effectiveDate !== b.effectiveDate) {
      return a.effectiveDate < b.effectiveDate ? -1 : 1;
    }
    return new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime();
  });

  return {
    receiptsCount,
    receiptsTotal: fromCents(receiptsCents),
    reversalsCount,
    reversalsTotal: fromCents(reversalsCents),
    netRealizedTotal: fromCents(receiptsCents - reversalsCents),
    events: matchedEvents
  };
}

// ============================================================================
// BLOCO 3.5.1 — Helpers de UI, Filtros, KPIs, Paginação e Permissões
// ============================================================================

export const RECEIVABLE_STATUS_BADGE_CLASSES: Record<ReceivableStatus, string> = {
  em_aberto:
    'bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
  vencido:
    'bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  pago_parcial:
    'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  pago:
    'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  cancelado:
    'bg-slate-200 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
};

export interface ReceivableFilterState {
  searchTerm: string;
  companyId: string;
  contractId: string;
  status: '' | ReceivableStatus;
  referenceMonth: string;
  dueDateFrom: string;
  dueDateTo: string;
  overdueOnly: boolean;
}

export function createDefaultReceivableFilters(): ReceivableFilterState {
  return {
    searchTerm: '',
    companyId: '',
    contractId: '',
    status: '',
    referenceMonth: '',
    dueDateFrom: '',
    dueDateTo: '',
    overdueOnly: false
  };
}

export function hasActiveReceivableFilters(filters: ReceivableFilterState): boolean {
  return Boolean(
    filters.searchTerm.trim() ||
      filters.companyId ||
      filters.contractId ||
      filters.status ||
      filters.referenceMonth.trim() ||
      filters.dueDateFrom ||
      filters.dueDateTo ||
      filters.overdueOnly
  );
}

export function filterReceivables(
  receivables: Receivable[] = [],
  filters: ReceivableFilterState,
  todayIso?: string
): Receivable[] {
  const refDate = normalizeIsoDateOnly(todayIso) || getTodayIsoDateLocal();
  const term = filters.searchTerm.trim().toLowerCase();
  const monthFilter = filters.referenceMonth.trim();
  const dueFrom = normalizeIsoDateOnly(filters.dueDateFrom);
  const dueTo = normalizeIsoDateOnly(filters.dueDateTo);

  return receivables.filter((rcv) => {
    const { effectiveStatus, isOverdue } = computeReceivableEffectiveStatus(rcv, refDate);

    if (filters.companyId && rcv.companyId !== filters.companyId) {
      return false;
    }

    if (filters.contractId && rcv.contractId !== filters.contractId) {
      return false;
    }

    if (filters.status && effectiveStatus !== filters.status) {
      return false;
    }

    if (monthFilter && rcv.referenceMonth !== monthFilter) {
      return false;
    }

    const due = normalizeIsoDateOnly(rcv.dueDate) || '';
    if (dueFrom && (!due || due < dueFrom)) {
      return false;
    }
    if (dueTo && (!due || due > dueTo)) {
      return false;
    }

    if (filters.overdueOnly && !isOverdue) {
      return false;
    }

    if (term) {
      const searchable = [
        rcv.code,
        rcv.currentCompanyName,
        rcv.companyNameSnapshot,
        rcv.contractCodeSnapshot,
        rcv.contractTitleSnapshot,
        rcv.planNameSnapshot,
        rcv.referenceMonth
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      if (!searchable.includes(term)) {
        return false;
      }
    }

    return true;
  });
}

export interface ReceivableKpiSummary {
  activeCount: number;
  canceledCount: number;
  totalOpenAmount: number;
  totalOpenCount: number;
  totalReceivedAmount: number;
  totalPaidCount: number;
  totalOverdueAmount: number;
  totalOverdueCount: number;
  totalPartiallyPaidAmount: number;
  totalPartiallyPaidRemainingAmount: number;
  totalPartiallyPaidCount: number;
}

export function calculateReceivableKpis(
  receivables: Receivable[] = [],
  todayIso?: string
): ReceivableKpiSummary {
  const refDate = normalizeIsoDateOnly(todayIso) || getTodayIsoDateLocal();

  let activeCount = 0;
  let canceledCount = 0;
  let openCents = 0;
  let openCount = 0;
  let receivedCents = 0;
  let paidCount = 0;
  let overdueCents = 0;
  let overdueCount = 0;
  let partialPaidCents = 0;
  let partialRemainingCents = 0;
  let partialCount = 0;

  for (const rcv of receivables) {
    if (!rcv) continue;
    const { effectiveStatus, isOverdue } = computeReceivableEffectiveStatus(rcv, refDate);
    if (effectiveStatus === 'cancelado' || rcv.status === 'cancelado') {
      canceledCount += 1;
      continue;
    }

    activeCount += 1;
    const totals = computeReceivableFinancialTotals(rcv);
    const paidCents = toCents(rcv.paidAmount ?? totals.paidAmount);
    const remainingCents = toCents(rcv.remainingBalance ?? totals.remainingBalance);

    if (remainingCents > 0) {
      openCents += remainingCents;
      openCount += 1;
    }

    if (paidCents > 0) {
      receivedCents += paidCents;
    }

    if (effectiveStatus === 'pago') {
      paidCount += 1;
    }

    if (isOverdue || effectiveStatus === 'vencido') {
      overdueCents += remainingCents;
      overdueCount += 1;
    }

    if (effectiveStatus === 'pago_parcial') {
      partialPaidCents += paidCents;
      partialRemainingCents += remainingCents;
      partialCount += 1;
    }
  }

  return {
    activeCount,
    canceledCount,
    totalOpenAmount: fromCents(openCents),
    totalOpenCount: openCount,
    totalReceivedAmount: fromCents(receivedCents),
    totalPaidCount: paidCount,
    totalOverdueAmount: fromCents(overdueCents),
    totalOverdueCount: overdueCount,
    totalPartiallyPaidAmount: fromCents(partialPaidCents),
    totalPartiallyPaidRemainingAmount: fromCents(partialRemainingCents),
    totalPartiallyPaidCount: partialCount
  };
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
}

export function paginateItems<T>(
  items: T[] = [],
  requestedPage = 1,
  requestedPageSize = 10
): PaginatedResult<T> {
  const safeList = Array.isArray(items) ? items : [];
  const pageSize = Math.max(1, Math.floor(Number(requestedPageSize) || 10));
  const totalItems = safeList.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(Number(requestedPage) || 1)));
  const startIndex = (page - 1) * pageSize;
  const sliced = safeList.slice(startIndex, startIndex + pageSize);
  const endIndex = startIndex + sliced.length;

  return {
    items: sliced,
    page,
    pageSize,
    totalItems,
    totalPages,
    startIndex,
    endIndex
  };
}

export function formatCurrencyBrl(
  value: number | string | undefined | null,
  hideValues = false
): string {
  if (hideValues) return 'R$ ••••';
  const num = Number(value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  }).format(safe);
}

export function formatIsoDateBr(value?: string | null): string {
  const normalized = normalizeIsoDateOnly(value);
  if (!normalized) return '—';
  const [y, m, d] = normalized.split('-');
  return `${d}/${m}/${y}`;
}

export function formatIsoDateTimeBr(value?: string | null): string {
  if (!value) return '—';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  return dt.toLocaleString('pt-BR', { timeZone: BUSINESS_TIMEZONE });
}

export function formatReferenceMonthBr(yearMonth?: string | null): string {
  if (!isValidYearMonth(yearMonth)) return yearMonth || '—';
  const [y, m] = yearMonth!.trim().split('-');
  return `${m}/${y}`;
}

export function getTodayIsoDateLocal(now: Date = new Date()): string {
  return getBrasiliaIsoDate(now);
}

export function getCurrentYearMonthLocal(now: Date = new Date()): string {
  return getBrasiliaYearMonth(now);
}

export function generateReceivableClientRequestId(prefix = 'rcv'): string {
  const safePrefix = String(prefix || 'rcv').replace(/[^a-zA-Z0-9_-]/g, '');
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${safePrefix}-${globalThis.crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${safePrefix}-${Date.now()}-${rand}`;
}

export interface ReceivablePermissionSummary {
  canViewReceivables: boolean;
  canRecordPayment: boolean;
  canReversePayment: boolean;
  canCancelReceivable: boolean;
  canGenerateBilling: boolean;
}

export function getReceivablesPermissions(
  currentUser?: Pick<AuthUser, 'role' | 'permissions'> | null
): ReceivablePermissionSummary {
  if (!currentUser) {
    return {
      canViewReceivables: false,
      canRecordPayment: false,
      canReversePayment: false,
      canCancelReceivable: false,
      canGenerateBilling: false
    };
  }

  const isAdmin = currentUser.role === 'admin';
  const hasExpenses = isAdmin || currentUser.permissions?.expenses !== false;
  const hasCompanies = isAdmin || currentUser.permissions?.companies !== false;

  return {
    canViewReceivables: hasExpenses,
    canRecordPayment: hasExpenses,
    canReversePayment: hasExpenses,
    canCancelReceivable: hasExpenses,
    canGenerateBilling: hasCompanies
  };
}

export function formatReceivableApiError(
  err: unknown,
  fallbackMessage = 'Não foi possível concluir a operação.'
): string {
  const anyErr = err as { status?: number; code?: string; message?: string } | undefined;
  const status = anyErr?.status;
  const rawMessage = typeof anyErr?.message === 'string' ? anyErr.message.trim() : '';

  if (status === 403) {
    return rawMessage || 'Acesso negado: verifique suas permissões ou a senha administrativa.';
  }
  if (status === 409) {
    return rawMessage
      ? `Conflito de atualização: ${rawMessage}`
      : 'Conflito de concorrência ou duplicidade detectado. Recarregue os dados e tente novamente.';
  }
  if (status === 400 && rawMessage) {
    return rawMessage;
  }
  return rawMessage || fallbackMessage;
}
