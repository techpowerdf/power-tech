const VALID_CONTRACT_STATUSES = [
  'em_negociacao',
  'ativo',
  'suspenso',
  'cancelado',
  'encerrado'
];

const VALID_BILLING_CYCLES = [
  'mensal',
  'trimestral',
  'semestral',
  'anual',
  'personalizado'
];

const CONTRACT_STATUS_TRANSITIONS = {
  em_negociacao: ['ativo', 'cancelado'],
  ativo: ['suspenso', 'cancelado', 'encerrado'],
  suspenso: ['ativo', 'cancelado', 'encerrado'],
  cancelado: [],
  encerrado: []
};

const BUSINESS_TIMEZONE = 'America/Sao_Paulo';

function getBrasiliaIsoDate(now = new Date()) {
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
    // Fallback para runtimes sem suporte a Intl timeZone
  }
  const y = target.getFullYear();
  const m = String(target.getMonth() + 1).padStart(2, '0');
  const day = String(target.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getBrasiliaYearMonth(now = new Date()) {
  return getBrasiliaIsoDate(now).slice(0, 7);
}

function isValidIsoDateOnly(value) {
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

function normalizeIsoDateOnly(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : getBrasiliaIsoDate(value);
  }
  if (!value || typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  // Data civil pura YYYY-MM-DD permanece imutavel sem qualquer deslocamento de fuso
  if (isValidIsoDateOnly(trimmed)) {
    return trimmed;
  }

  // Instante completo com fuso explicito (Z ou +-HH:MM) eh convertido para o calendario de Brasilia
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed.includes(' ') && !trimmed.includes('T') ? trimmed.replace(' ', 'T') : trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return getBrasiliaIsoDate(parsed);
    }
  }

  const head = trimmed.slice(0, 10);
  return isValidIsoDateOnly(head) ? head : undefined;
}

function resolveBrasiliaDateOnly(value) {
  return normalizeIsoDateOnly(value);
}

function getBillingCycleMonths(billingCycle, customCycleMonths) {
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

function calculateMonthlyEquivalentValue(billingAmount, billingCycle, customCycleMonths) {
  const amount = Number(billingAmount);
  if (!Number.isFinite(amount) || amount < 0) return 0;
  const months = getBillingCycleMonths(billingCycle, customCycleMonths);
  return Math.round((amount / months) * 100) / 100;
}

function computeSafeDueDateIso(year, month1Based, billingDay) {
  const normalizedDay = Math.max(1, Math.min(31, Math.trunc(Number(billingDay) || 1)));
  const totalMonths = year * 12 + (month1Based - 1);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth1Based = (totalMonths % 12) + 1;
  const maxDayInMonth = new Date(Date.UTC(targetYear, targetMonth1Based, 0)).getUTCDate();
  const clampedDay = Math.min(normalizedDay, maxDayInMonth);
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth1Based).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function calculateContractBillingPeriodKey(dateIso, billingCycle, customCycleMonths) {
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

function calculateNextDueDate(params) {
  const start = normalizeIsoDateOnly(params && params.startDate);
  if (!start) return undefined;

  const refDate =
    normalizeIsoDateOnly(params && params.referenceDateIso) ||
    getBrasiliaIsoDate();
  const effectiveFloor = refDate > start ? refDate : start;
  const endLimit = normalizeIsoDateOnly(params && params.endDate);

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

function canTransitionContractStatus(fromStatus, toStatus) {
  if (!fromStatus || !toStatus || fromStatus === toStatus) return false;
  const allowed = CONTRACT_STATUS_TRANSITIONS[fromStatus] || [];
  return allowed.includes(toStatus);
}

function canPhysicallyDeleteContract(contract, dependencies = {}) {
  const maintenanceCount = Number(dependencies.maintenanceCount || 0);
  const financialCount = Number(dependencies.financialCount || 0);

  if (!contract || contract.status !== 'em_negociacao') {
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

function sortContractHistoryChronological(history = [], order = 'asc') {
  const list = Array.isArray(history) ? [...history] : [];
  list.sort((a, b) => {
    const tA = new Date((a && a.timestamp) || 0).getTime() || 0;
    const tB = new Date((b && b.timestamp) || 0).getTime() || 0;
    return order === 'desc' ? tB - tA : tA - tB;
  });
  return list;
}

module.exports = {
  BUSINESS_TIMEZONE,
  getBrasiliaIsoDate,
  getBrasiliaYearMonth,
  VALID_CONTRACT_STATUSES,
  VALID_BILLING_CYCLES,
  CONTRACT_STATUS_TRANSITIONS,
  isValidIsoDateOnly,
  normalizeIsoDateOnly,
  resolveBrasiliaDateOnly,
  getBillingCycleMonths,
  calculateMonthlyEquivalentValue,
  computeSafeDueDateIso,
  calculateContractBillingPeriodKey,
  calculateNextDueDate,
  canTransitionContractStatus,
  canPhysicallyDeleteContract,
  sortContractHistoryChronological
};
