import type {
  CompanyContract,
  ContractBillingCycle,
  ContractHistoryEvent,
  ContractStatus
} from '../types';

export const VALID_CONTRACT_STATUSES: readonly ContractStatus[] = [
  'em_negociacao',
  'ativo',
  'suspenso',
  'cancelado',
  'encerrado'
];

export const VALID_BILLING_CYCLES: readonly ContractBillingCycle[] = [
  'mensal',
  'trimestral',
  'semestral',
  'anual',
  'personalizado'
];

export const CONTRACT_STATUS_TRANSITIONS: Record<ContractStatus, readonly ContractStatus[]> = {
  em_negociacao: ['ativo', 'cancelado'],
  ativo: ['suspenso', 'cancelado', 'encerrado'],
  suspenso: ['ativo', 'cancelado', 'encerrado'],
  cancelado: [],
  encerrado: []
};

export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = {
  em_negociacao: 'Em negociação',
  ativo: 'Ativo',
  suspenso: 'Suspenso',
  cancelado: 'Cancelado',
  encerrado: 'Encerrado'
};

export const CONTRACT_BILLING_CYCLE_LABELS: Record<ContractBillingCycle, string> = {
  mensal: 'Mensal',
  trimestral: 'Trimestral',
  semestral: 'Semestral',
  anual: 'Anual',
  personalizado: 'Personalizado'
};

export const BUSINESS_TIMEZONE = 'America/Sao_Paulo';

export function getBrasiliaIsoDate(now: Date = new Date()): string {
  const d = now instanceof Date ? now : new Date(now);
  const target = Number.isNaN(d.getTime()) ? new Date() : d;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: BUSINESS_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(target);
    let year = '';
    let month = '';
    let day = '';
    for (const part of parts) {
      if (part.type === 'year') year = part.value;
      else if (part.type === 'month') month = part.value;
      else if (part.type === 'day') day = part.value;
    }
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback para ambientes sem suporte a Intl timeZone
  }
  const y = target.getFullYear();
  const m = String(target.getMonth() + 1).padStart(2, '0');
  const day = String(target.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getBrasiliaYearMonth(now: Date = new Date()): string {
  return getBrasiliaIsoDate(now).slice(0, 7);
}

export function isValidIsoDateOnly(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const maxDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= maxDays;
}

export function normalizeIsoDateOnly(value?: string | Date | null): string | undefined {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : getBrasiliaIsoDate(value);
  }
  if (!value || typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  if (isValidIsoDateOnly(trimmed)) {
    return trimmed;
  }

  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const isoCandidate = trimmed.includes(' ') && !trimmed.includes('T') ? trimmed.replace(' ', 'T') : trimmed;
    const parsed = new Date(isoCandidate);
    if (!Number.isNaN(parsed.getTime())) {
      return getBrasiliaIsoDate(parsed);
    }
  }

  const head = trimmed.slice(0, 10);
  return isValidIsoDateOnly(head) ? head : undefined;
}

export const resolveBrasiliaDateOnly = normalizeIsoDateOnly;

export function getBillingCycleMonths(
  billingCycle: ContractBillingCycle,
  customCycleMonths?: number | null
): number {
  switch (billingCycle) {
    case 'mensal':
      return 1;
    case 'trimestral':
      return 3;
    case 'semestral':
      return 6;
    case 'anual':
      return 12;
    case 'personalizado': {
      const parsed = Number(customCycleMonths);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 120) {
        return parsed;
      }
      return 1;
    }
    default:
      return 1;
  }
}

export function calculateMonthlyEquivalentValue(
  billingAmount: number,
  billingCycle: ContractBillingCycle,
  customCycleMonths?: number | null
): number {
  const amount = Number(billingAmount);
  if (!Number.isFinite(amount) || amount < 0) return 0;
  const months = getBillingCycleMonths(billingCycle, customCycleMonths);
  return Math.round((amount / months) * 100) / 100;
}

export function computeSafeDueDateIso(
  year: number,
  month1Based: number,
  billingDay: number
): string {
  const normalizedDay = Math.max(1, Math.min(31, Math.trunc(Number(billingDay) || 1)));
  const totalMonths = year * 12 + (month1Based - 1);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth1Based = (totalMonths % 12) + 1;
  const maxDayInMonth = new Date(Date.UTC(targetYear, targetMonth1Based, 0)).getUTCDate();
  const clampedDay = Math.min(normalizedDay, maxDayInMonth);
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth1Based).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function calculateContractBillingPeriodKey(
  dateIso: string,
  billingCycle: ContractBillingCycle,
  customCycleMonths?: number | null
): string {
  const normalized = normalizeIsoDateOnly(dateIso);
  if (!normalized) return '';
  const year = Number(normalized.slice(0, 4));
  const month = Number(normalized.slice(5, 7));

  switch (billingCycle) {
    case 'mensal':
      return `${year}-${String(month).padStart(2, '0')}`;
    case 'trimestral': {
      const quarter = Math.ceil(month / 3);
      return `${year}-Q${quarter}`;
    }
    case 'semestral': {
      const semester = month <= 6 ? 1 : 2;
      return `${year}-S${semester}`;
    }
    case 'anual':
      return `${year}`;
    case 'personalizado': {
      const months = getBillingCycleMonths(billingCycle, customCycleMonths);
      return `${year}-${String(month).padStart(2, '0')}-C${months}M`;
    }
    default:
      return `${year}-${String(month).padStart(2, '0')}`;
  }
}

export function calculateNextDueDate(params: {
  startDate: string;
  billingCycle: ContractBillingCycle;
  billingDay: number;
  customCycleMonths?: number | null;
  referenceDateIso?: string;
  lastBilledPeriodKey?: string;
  endDate?: string;
}): string | undefined {
  const start = normalizeIsoDateOnly(params.startDate);
  if (!start) return undefined;

  const refDate =
    normalizeIsoDateOnly(params.referenceDateIso) ||
    getBrasiliaIsoDate();
  const effectiveFloor = refDate > start ? refDate : start;
  const endLimit = normalizeIsoDateOnly(params.endDate);

  const startYear = Number(start.slice(0, 4));
  const startMonth = Number(start.slice(5, 7));
  const stepMonths = getBillingCycleMonths(params.billingCycle, params.customCycleMonths);

  let monthOffset = 0;
  for (let i = 0; i < 240; i++) {
    const candidate = computeSafeDueDateIso(
      startYear,
      startMonth + monthOffset,
      params.billingDay
    );
    const periodKey = calculateContractBillingPeriodKey(
      candidate,
      params.billingCycle,
      params.customCycleMonths
    );

    const afterFloor = candidate >= effectiveFloor;
    const notAlreadyBilled =
      !params.lastBilledPeriodKey || periodKey !== params.lastBilledPeriodKey;

    if (afterFloor && notAlreadyBilled) {
      if (endLimit && candidate > endLimit) {
        return undefined;
      }
      return candidate;
    }

    monthOffset += stepMonths;
  }

  return undefined;
}

export function canTransitionContractStatus(
  fromStatus: ContractStatus,
  toStatus: ContractStatus
): boolean {
  if (!fromStatus || !toStatus || fromStatus === toStatus) return false;
  const allowed = CONTRACT_STATUS_TRANSITIONS[fromStatus] || [];
  return allowed.includes(toStatus);
}

export function canPhysicallyDeleteContract(
  contract: Pick<
    CompanyContract,
    | 'status'
    | 'activatedAt'
    | 'suspendedAt'
    | 'canceledAt'
    | 'endedAt'
    | 'lastBilledPeriodKey'
    | 'history'
  >,
  dependencies: { maintenanceCount?: number; financialCount?: number } = {}
): { allowed: boolean; reason?: string } {
  const maintenanceCount = Number(dependencies.maintenanceCount || 0);
  const financialCount = Number(dependencies.financialCount || 0);

  if (contract.status !== 'em_negociacao') {
    return {
      allowed: false,
      reason: 'Apenas contratos em negociação que nunca foram ativados podem ser excluídos.'
    };
  }

  if (
    contract.activatedAt ||
    contract.suspendedAt ||
    contract.canceledAt ||
    contract.endedAt ||
    contract.lastBilledPeriodKey
  ) {
    return {
      allowed: false,
      reason: 'Contrato já possui histórico de ativação ou ciclo faturado e deve ser preservado.'
    };
  }

  const hasLifecycleOrAdjustmentEvents = Array.isArray(contract.history) &&
    contract.history.some(
      (evt) =>
        evt &&
        evt.type !== 'criacao' &&
        evt.type !== 'atualizacao'
    );

  if (hasLifecycleOrAdjustmentEvents) {
    return {
      allowed: false,
      reason: 'Contrato possui eventos de histórico financeiro/status e não pode ser excluído.'
    };
  }

  if (maintenanceCount > 0 || financialCount > 0) {
    return {
      allowed: false,
      reason: 'Contrato possui vínculos operacionais ou financeiros e não pode ser excluído.'
    };
  }

  return { allowed: true };
}

export function sortContractHistoryChronological(
  history: ContractHistoryEvent[] = [],
  order: 'asc' | 'desc' = 'asc'
): ContractHistoryEvent[] {
  const list = Array.isArray(history) ? [...history] : [];
  list.sort((a, b) => {
    const tA = new Date(a?.timestamp || 0).getTime() || 0;
    const tB = new Date(b?.timestamp || 0).getTime() || 0;
    return order === 'desc' ? tB - tA : tA - tB;
  });
  return list;
}

export interface ContractStatusMeta {
  label: string;
  badgeClass: string;
  description: string;
}

export const CONTRACT_STATUS_META: Record<ContractStatus, ContractStatusMeta> = {
  em_negociacao: {
    label: 'Em negociação',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    description: 'Contrato em elaboração antes da ativação oficial.'
  },
  ativo: {
    label: 'Ativo',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    description: 'Contrato vigente e apto para faturamento periódico.'
  },
  suspenso: {
    label: 'Suspenso',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    description: 'Contrato temporariamente suspenso mediante justificativa.'
  },
  cancelado: {
    label: 'Cancelado',
    badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
    description: 'Contrato cancelado definitivamente (estado terminal).'
  },
  encerrado: {
    label: 'Encerrado',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    description: 'Contrato encerrado ao término da vigência (estado terminal).'
  }
};

export interface ContractHistoryEventMeta {
  label: string;
  badgeClass: string;
}

export const CONTRACT_HISTORY_EVENT_META: Record<
  ContractHistoryEvent['type'],
  ContractHistoryEventMeta
> = {
  criacao: {
    label: 'Criação',
    badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30'
  },
  atualizacao: {
    label: 'Atualização cadastral',
    badgeClass: 'bg-slate-700/70 text-slate-200 border-slate-600'
  },
  reajuste: {
    label: 'Reajuste',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
  },
  mudanca_status: {
    label: 'Mudança de status',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30'
  },
  renovacao: {
    label: 'Reativação / Renovação',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
  },
  cancelamento: {
    label: 'Cancelamento',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
  }
};

export interface ContractFilters {
  searchTerm: string;
  companyFilter: string;
  planFilter: string;
  statusFilter: string;
  cycleFilter: string;
}

export function createDefaultContractFilters(
  overrides: Partial<ContractFilters> = {}
): ContractFilters {
  return {
    searchTerm: '',
    companyFilter: 'todos',
    planFilter: 'todos',
    statusFilter: 'todos',
    cycleFilter: 'todos',
    ...overrides
  };
}

export function hasActiveContractFilters(filters: ContractFilters): boolean {
  return (
    filters.searchTerm.trim() !== '' ||
    filters.companyFilter !== 'todos' ||
    filters.planFilter !== 'todos' ||
    filters.statusFilter !== 'todos' ||
    filters.cycleFilter !== 'todos'
  );
}

export function filterContracts(
  contracts: CompanyContract[] = [],
  filters: ContractFilters
): CompanyContract[] {
  const query = filters.searchTerm.trim().toLowerCase();

  return contracts.filter((contract) => {
    if (filters.companyFilter !== 'todos') {
      if (filters.companyFilter === '__orpha__') {
        if (!contract.isOrphanCompany) return false;
      } else if (contract.companyId !== filters.companyFilter) {
        return false;
      }
    }

    if (filters.planFilter !== 'todos') {
      if (filters.planFilter === '__sem_plano__') {
        if (contract.planId) return false;
      } else if (filters.planFilter === '__orpha_plano__') {
        if (!contract.isOrphanPlan) return false;
      } else if (contract.planId !== filters.planFilter) {
        return false;
      }
    }

    if (filters.statusFilter !== 'todos' && contract.status !== filters.statusFilter) {
      return false;
    }

    if (filters.cycleFilter !== 'todos' && contract.billingCycle !== filters.cycleFilter) {
      return false;
    }

    if (query) {
      const haystack = [
        contract.code,
        contract.title,
        contract.description,
        contract.companyNameSnapshot,
        contract.currentCompanyName,
        contract.planNameSnapshot
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });
}

export interface ContractListSummary {
  total: number;
  active: number;
  negotiation: number;
  suspended: number;
  closed: number;
  orphanCount: number;
  activeMonthlyEquivalentTotal: number;
}

export function calculateContractListSummary(
  contracts: CompanyContract[] = []
): ContractListSummary {
  let active = 0;
  let negotiation = 0;
  let suspended = 0;
  let closed = 0;
  let orphanCount = 0;
  let activeMonthlyEquivalentTotal = 0;

  for (const ctr of contracts) {
    if (ctr.isOrphanCompany || ctr.isOrphanPlan) orphanCount++;
    if (ctr.status === 'ativo') {
      active++;
      activeMonthlyEquivalentTotal += Number(ctr.monthlyEquivalentValue ?? 0);
    } else if (ctr.status === 'em_negociacao') {
      negotiation++;
    } else if (ctr.status === 'suspenso') {
      suspended++;
    } else if (ctr.status === 'cancelado' || ctr.status === 'encerrado') {
      closed++;
    }
  }

  return {
    total: contracts.length,
    active,
    negotiation,
    suspended,
    closed,
    orphanCount,
    activeMonthlyEquivalentTotal: Math.round(activeMonthlyEquivalentTotal * 100) / 100
  };
}

export function formatBillingCycleLabel(
  billingCycle: ContractBillingCycle,
  customCycleMonths?: number
): string {
  if (billingCycle === 'personalizado' && customCycleMonths) {
    return `A cada ${customCycleMonths} mes(es)`;
  }
  return CONTRACT_BILLING_CYCLE_LABELS[billingCycle] || billingCycle;
}

export function formatCurrencyBrl(value: number | undefined | null): string {
  return Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });
}

export function formatIsoDateBr(value?: string | null): string {
  if (!value) return '—';
  const normalized = normalizeIsoDateOnly(value);
  if (!normalized) return value;
  const [y, m, d] = normalized.split('-');
  return `${d}/${m}/${y}`;
}

export function formatIsoDateTimeBr(value?: string | null): string {
  if (!value) return '—';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString('pt-BR', {
    timeZone: BUSINESS_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function getTodayIsoDateLocal(now: Date = new Date()): string {
  return getBrasiliaIsoDate(now);
}

export function generateContractClientRequestId(prefix = 'ctr-req'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`;
}

export function formatApiErrorMessage(err: any, fallbackMessage: string): string {
  const baseMessage = err?.message || fallbackMessage;
  if (err?.code === 'OCC_CONFLICT') {
    return `${baseMessage} (Conflito de versão — atualize a listagem antes de tentar novamente.)`;
  }
  return baseMessage;
}
