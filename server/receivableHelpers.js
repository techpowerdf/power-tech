const {
  BUSINESS_TIMEZONE,
  getBrasiliaIsoDate,
  getBrasiliaYearMonth,
  isValidIsoDateOnly,
  normalizeIsoDateOnly,
  resolveBrasiliaDateOnly,
  getBillingCycleMonths,
  computeSafeDueDateIso,
  calculateContractBillingPeriodKey
} = require('./contractHelpers');

const VALID_RECEIVABLE_STATUSES = [
  'em_aberto',
  'vencido',
  'pago_parcial',
  'pago',
  'cancelado'
];

const VALID_RECEIVABLE_PAYMENT_METHODS = [
  'pix',
  'boleto',
  'transferencia',
  'dinheiro',
  'debito',
  'credito',
  'outro'
];

function toCents(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function fromCents(cents) {
  const n = Number(cents || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) / 100;
}

function isValidYearMonth(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value.trim());
}

function normalizeYearMonth(value) {
  if (!isValidYearMonth(value)) return undefined;
  return value.trim();
}

function getLocalIsoDate(now = new Date()) {
  return getBrasiliaIsoDate(now);
}

function resolveAnchoredContractOccurrenceForMonth(contract, targetMonthRaw) {
  const targetMonth = normalizeYearMonth(targetMonthRaw);
  if (!targetMonth) {
    return {
      eligible: false,
      reasonCode: 'INVALID_TARGET_MONTH',
      reason: 'Competência alvo inválida (use formato YYYY-MM).'
    };
  }

  const startDate = normalizeIsoDateOnly(contract && contract.startDate);
  if (!startDate) {
    return {
      eligible: false,
      reasonCode: 'INVALID_CONTRACT_DATES',
      reason: 'Contrato sem data de início válida.'
    };
  }

  const endDate = normalizeIsoDateOnly(contract && contract.endDate);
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
        contract.billingCycle === 'mensal'
          ? occMonthKey
          : `${occMonthKey}-C${stepMonths}M`;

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

function evaluateContractForBilling(contract, targetMonth, existingReceivables = [], companies = []) {
  if (!contract) {
    return { eligible: false, reasonCode: 'CONTRACT_NOT_FOUND', reason: 'Contrato não encontrado.' };
  }

  const company = Array.isArray(companies)
    ? companies.find(c => c && c.id === contract.companyId)
    : undefined;
  const companyDisplayName = company
    ? (company.tradeName || company.corporateName)
    : contract.companyNameSnapshot;

  const baseInfo = {
    contractId: contract.id,
    contractCode: contract.code,
    companyId: contract.companyId,
    companyName: companyDisplayName,
    contractStatus: contract.status
  };

  if (contract.status !== 'ativo') {
    return {
      eligible: false,
      ...baseInfo,
      reasonCode: 'CONTRACT_NOT_ACTIVE',
      reason: `Contrato com status "${contract.status}" não permite geração de cobrança.`
    };
  }

  if (company && company.active === false) {
    return {
      eligible: false,
      ...baseInfo,
      reasonCode: 'COMPANY_INACTIVE',
      reason: 'A empresa vinculada ao contrato encontra-se inativa.'
    };
  }

  const occ = resolveAnchoredContractOccurrenceForMonth(contract, targetMonth);
  if (!occ.eligible) {
    return {
      eligible: false,
      ...baseInfo,
      reasonCode: occ.reasonCode,
      reason: occ.reason
    };
  }

  const amountCents = toCents(contract.billingAmount);
  if (amountCents <= 0) {
    return {
      eligible: false,
      ...baseInfo,
      reasonCode: 'ZERO_OR_INVALID_AMOUNT',
      reason: 'Contrato possui valor de cobrança zerado ou inválido.'
    };
  }

  const contractReceivables = (existingReceivables || []).filter(
    r => r && r.contractId === contract.id
  );

  const activeDuplicate = contractReceivables.find(
    r =>
      r.status !== 'cancelado' &&
      (r.billingPeriodKey === occ.billingPeriodKey || r.referenceMonth === occ.referenceMonth)
  );

  if (activeDuplicate) {
    return {
      eligible: false,
      ...baseInfo,
      reasonCode: 'ALREADY_BILLED',
      reason: `Competência ${occ.referenceMonth} já cobrada (${activeDuplicate.code}).`
    };
  }

  const canceledForPeriod = contractReceivables.filter(
    r =>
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
      ...baseInfo,
      reasonCode: 'ALREADY_BILLED',
      reason: `Contrato já possui a competência ${contract.lastBilledPeriodKey} registrada como faturada.`
    };
  }

  const latestCanceled =
    canceledForPeriod.length > 0
      ? canceledForPeriod[canceledForPeriod.length - 1]
      : undefined;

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

function computeReceivableFinancialTotals(receivable) {
  const originalCents = Math.max(0, toCents(receivable && receivable.originalAmount));
  const payments = Array.isArray(receivable && receivable.payments) ? receivable.payments : [];
  const financialEvents = Array.isArray(receivable && receivable.financialEvents)
    ? receivable.financialEvents
    : [];

  let netPaidCents = 0;
  if (financialEvents.length > 0) {
    for (const evt of financialEvents) {
      if (!evt) continue;
      netPaidCents += toCents(evt.amount);
    }
  } else {
    for (const pay of payments) {
      if (pay && pay.status === 'confirmado') {
        netPaidCents += toCents(pay.amount);
      }
    }
  }

  netPaidCents = Math.max(0, netPaidCents);
  const remainingCents = Math.max(0, originalCents - netPaidCents);

  let derivedStatus;
  if (receivable && receivable.status === 'cancelado' && netPaidCents === 0) {
    derivedStatus = 'cancelado';
  } else if (netPaidCents === 0) {
    derivedStatus = 'em_aberto';
  } else if (remainingCents === 0) {
    derivedStatus = 'pago';
  } else {
    derivedStatus = 'pago_parcial';
  }

  return {
    originalCents,
    netPaidCents,
    remainingCents,
    paidAmount: fromCents(netPaidCents),
    remainingBalance: fromCents(remainingCents),
    status: derivedStatus
  };
}

function computeReceivableEffectiveStatus(receivable, todayIso) {
  if (!receivable) {
    return { effectiveStatus: 'em_aberto', isOverdue: false };
  }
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

function sortReceivableHistoryChronological(history = [], order = 'asc') {
  const list = Array.isArray(history) ? [...history] : [];
  list.sort((a, b) => {
    const tA = new Date((a && a.timestamp) || 0).getTime() || 0;
    const tB = new Date((b && b.timestamp) || 0).getTime() || 0;
    return order === 'desc' ? tB - tA : tA - tB;
  });
  return list;
}

function calculateRealizedReceivablesSummary(receivables = [], options = {}) {
  const startDate = normalizeIsoDateOnly(options.startDate);
  const endDate = normalizeIsoDateOnly(options.endDate);

  let receiptsCents = 0;
  let reversalsCents = 0;
  let receiptsCount = 0;
  let reversalsCount = 0;
  const matchedEvents = [];
  const seenEventIds = new Set();

  for (const rcv of receivables || []) {
    if (!rcv) continue;
    const events = Array.isArray(rcv.financialEvents) ? rcv.financialEvents : [];
    for (const evt of events) {
      if (!evt || !evt.effectiveDate) continue;
      const evtKey = evt.id ? String(evt.id) : null;
      if (evtKey && seenEventIds.has(evtKey)) continue;
      if (evtKey) seenEventIds.add(evtKey);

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

  const netCents = receiptsCents - reversalsCents;
  return {
    receiptsCount,
    receiptsTotal: fromCents(receiptsCents),
    reversalsCount,
    reversalsTotal: fromCents(reversalsCents),
    netRealizedTotal: fromCents(netCents),
    eventsCount: matchedEvents.length,
    events: matchedEvents
  };
}

function buildDreContractReceivableEvents(db = {}, options = {}) {
  const receivables = Array.isArray(db.receivables) ? db.receivables : [];
  const companies = Array.isArray(db.companies) ? db.companies : [];
  const startDate = normalizeIsoDateOnly(options.startDate);
  const endDate = normalizeIsoDateOnly(options.endDate);

  const companyNameById = new Map();
  for (const c of companies) {
    if (c && c.id) {
      companyNameById.set(c.id, c.tradeName || c.corporateName || '');
    }
  }

  let receiptsCents = 0;
  let reversalsCents = 0;
  let receiptsCount = 0;
  let reversalsCount = 0;
  const enrichedEvents = [];
  const seenEventIds = new Set();

  for (const rcv of receivables) {
    if (!rcv) continue;
    const events = Array.isArray(rcv.financialEvents) ? rcv.financialEvents : [];
    if (events.length === 0) continue;

    const totals = computeReceivableFinancialTotals(rcv);
    const currentCompName = rcv.companyId ? companyNameById.get(rcv.companyId) : undefined;
    const companyName = currentCompName || rcv.companyNameSnapshot || 'EMPRESA NÃO INFORMADA';

    for (const evt of events) {
      if (!evt || !evt.effectiveDate) continue;
      const evtKey = evt.id ? String(evt.id) : null;
      if (evtKey && seenEventIds.has(evtKey)) continue;
      if (evtKey) seenEventIds.add(evtKey);

      const effDate = normalizeIsoDateOnly(evt.effectiveDate);
      if (!effDate) continue;
      if (startDate && effDate < startDate) continue;
      if (endDate && effDate > endDate) continue;

      const amtCents = toCents(evt.amount);
      if (evt.type === 'recebimento' && amtCents > 0) {
        receiptsCents += amtCents;
        receiptsCount += 1;
      } else if (evt.type === 'estorno' && amtCents < 0) {
        reversalsCents += Math.abs(amtCents);
        reversalsCount += 1;
      } else {
        continue;
      }

      enrichedEvents.push({
        eventId: evt.id || `${rcv.id}-${effDate}-${enrichedEvents.length}`,
        paymentId: evt.paymentId || '',
        receivableId: rcv.id,
        receivableCode: rcv.code || rcv.id,
        companyId: rcv.companyId || '',
        companyName,
        companyNameSnapshot: rcv.companyNameSnapshot || companyName,
        contractId: rcv.contractId || '',
        contractCode: rcv.contractCodeSnapshot || '',
        contractTitle: rcv.contractTitleSnapshot || '',
        planNameSnapshot: rcv.planNameSnapshot || undefined,
        referenceMonth: rcv.referenceMonth || '',
        receivableStatus: totals.status,
        effectiveDate: effDate,
        eventType: evt.type,
        amount: fromCents(amtCents),
        paymentMethod: evt.paymentMethod || 'outro',
        actor: evt.actor || 'sistema',
        ...(evt.reason ? { reason: evt.reason } : {}),
        timestamp: evt.timestamp || `${effDate}T12:00:00.000Z`
      });
    }
  }

  enrichedEvents.sort((a, b) => {
    if (a.effectiveDate !== b.effectiveDate) {
      return a.effectiveDate < b.effectiveDate ? -1 : 1;
    }
    return new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime();
  });

  const netCents = receiptsCents - reversalsCents;
  return {
    summary: {
      receiptsCount,
      receiptsTotal: fromCents(receiptsCents),
      reversalsCount,
      reversalsTotal: fromCents(reversalsCents),
      netRealizedTotal: fromCents(netCents),
      eventsCount: enrichedEvents.length
    },
    events: enrichedEvents
  };
}

function computeDashboardContractsSnapshot(receivables = [], asOfDateIso) {
  const localToday = normalizeIsoDateOnly(asOfDateIso) || getLocalIsoDate();
  const localMonth = localToday.slice(0, 7);

  let todayNetCents = 0;
  let todayEventsCount = 0;
  let monthReceiptsCents = 0;
  let monthReversalsCents = 0;
  let monthEventsCount = 0;

  let openCents = 0;
  let openCount = 0;
  let overdueCents = 0;
  let overdueCount = 0;

  const seenEventIds = new Set();

  for (const rcv of receivables || []) {
    if (!rcv) continue;
    const events = Array.isArray(rcv.financialEvents) ? rcv.financialEvents : [];
    for (const evt of events) {
      if (!evt || !evt.effectiveDate) continue;
      const evtKey = evt.id ? String(evt.id) : null;
      if (evtKey && seenEventIds.has(evtKey)) continue;
      if (evtKey) seenEventIds.add(evtKey);

      const effDate = normalizeIsoDateOnly(evt.effectiveDate);
      if (!effDate) continue;

      const amtCents = toCents(evt.amount);
      if (evt.type !== 'recebimento' && evt.type !== 'estorno') continue;

      if (effDate === localToday) {
        todayNetCents += amtCents;
        todayEventsCount += 1;
      }

      if (effDate.slice(0, 7) === localMonth) {
        if (evt.type === 'recebimento' && amtCents > 0) {
          monthReceiptsCents += amtCents;
        } else if (evt.type === 'estorno' && amtCents < 0) {
          monthReversalsCents += Math.abs(amtCents);
        }
        monthEventsCount += 1;
      }
    }

    const totals = computeReceivableFinancialTotals(rcv);
    if (totals.status === 'cancelado') continue;

    if (totals.remainingCents > 0) {
      openCents += totals.remainingCents;
      openCount += 1;
    }

    const effective = computeReceivableEffectiveStatus(
      { ...rcv, status: totals.status },
      localToday
    );
    if (effective.isOverdue && totals.remainingCents > 0) {
      overdueCents += totals.remainingCents;
      overdueCount += 1;
    }
  }

  return {
    asOfDate: localToday,
    contractsRealizedTodayTotal: fromCents(todayNetCents),
    contractsRealizedTodayCount: todayEventsCount,
    contractsRealizedMonthTotal: fromCents(monthReceiptsCents - monthReversalsCents),
    contractsRealizedMonthReceiptsTotal: fromCents(monthReceiptsCents),
    contractsRealizedMonthReversalsTotal: fromCents(monthReversalsCents),
    contractsRealizedMonthEventsCount: monthEventsCount,
    contractsOpenTotal: fromCents(openCents),
    contractsOpenCount: openCount,
    contractsOverdueTotal: fromCents(overdueCents),
    contractsOverdueCount: overdueCount
  };
}

module.exports = {
  BUSINESS_TIMEZONE,
  VALID_RECEIVABLE_STATUSES,
  VALID_RECEIVABLE_PAYMENT_METHODS,
  toCents,
  fromCents,
  isValidIsoDateOnly,
  isValidYearMonth,
  normalizeYearMonth,
  getBrasiliaIsoDate,
  getBrasiliaYearMonth,
  resolveBrasiliaDateOnly,
  getLocalIsoDate,
  resolveAnchoredContractOccurrenceForMonth,
  evaluateContractForBilling,
  computeReceivableFinancialTotals,
  computeReceivableEffectiveStatus,
  sortReceivableHistoryChronological,
  calculateRealizedReceivablesSummary,
  buildDreContractReceivableEvents,
  computeDashboardContractsSnapshot
};
