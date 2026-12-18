import {
  Expense,
  InfinitePayCsvMethod,
  InfinitePayDreFeeOverlapWarning,
  InfinitePayDreSummary,
  InfinitePayImportedTransaction,
  InfinitePayIntegratedPeriodRow,
  InfinitePayIntegratedReportResponse,
  InfinitePayMethodComparisonRow,
  InfinitePayMetricsSlice,
  Sale,
  WorkOrder
} from '../types';
import { resolveBrasiliaDateOnly } from './contractHelpers';
import { fromCents, toCents } from './receivableHelpers';

const CARD_FEE_OVERLAP_REGEX = /(infinite\s*pay|taxa.*cart[aã]o|tarifa.*cart[aã]o|\bmdr\b|maquininha|antecipac[aã]o)/i;

const CSV_METHOD_LABELS: Record<InfinitePayCsvMethod, string> = {
  pix: 'PIX',
  credit: 'Crédito',
  debit: 'Débito',
  money: 'Dinheiro'
};

export function mapSalePaymentToCsvMethod(rawMethod?: string): InfinitePayCsvMethod | null {
  const norm = String(rawMethod || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (norm === 'pix') return 'pix';
  if (norm === 'debito' || norm === 'debit') return 'debit';
  if (norm === 'credito' || norm === 'credit') return 'credit';
  if (norm === 'dinheiro' || norm === 'money') return 'money';
  return null;
}

function buildMetricsSliceFromTx(rows: InfinitePayImportedTransaction[]): InfinitePayMetricsSlice {
  let count = 0;
  let grossCents = 0;
  let netCents = 0;
  let feeCents = 0;

  for (const r of rows) {
    count += 1;
    grossCents += toCents(r.grossAmount || 0);
    netCents += toCents(r.netAmount || 0);
    feeCents += toCents(r.feeAmount || 0);
  }

  return {
    count,
    grossTotal: fromCents(grossCents),
    netTotal: fromCents(netCents),
    feeTotal: fromCents(feeCents),
    weightedEffectiveFeePercent:
      grossCents > 0 ? Math.round(((feeCents / grossCents) * 100 + Number.EPSILON) * 10000) / 10000 : 0
  };
}

export function extractSaleEstimatedFeeCents(sale: Sale): {
  hasEstimate: boolean;
  estimatedFeeCents: number;
} {
  const summary = sale?.paymentFeeSummary;
  if (!summary || summary.calculationStatus === 'unavailable') {
    return { hasEstimate: false, estimatedFeeCents: 0 };
  }
  const applied =
    summary.estimatedFeeTotal !== null && summary.estimatedFeeTotal !== undefined
      ? summary.estimatedFeeTotal
      : summary.appliedFeeTotal;
  return {
    hasEstimate: true,
    estimatedFeeCents: toCents(applied || 0)
  };
}

export function computeDreInfinitePayIntegration(params: {
  validSales: Sale[];
  cancelledSales: Sale[];
  validWorkOrders: WorkOrder[];
  cancelledWorkOrders: WorkOrder[];
  contractsReceiptsTotal: number;
  contractsReversalsTotal: number;
  contractsNetTotal: number;
  salesNet: number;
  osNet: number;
  totalCost: number;
  totalExpenses: number;
  paidExpensesInPeriod: Expense[];
  infinitePayTransactions?: InfinitePayImportedTransaction[];
  allInfinitePayInPeriodByCsvDate?: InfinitePayImportedTransaction[];
  sourceFilter: 'geral' | 'vendas' | 'servicos' | 'contratos';
  sellerFilter: string;
}): InfinitePayDreSummary {
  const {
    validSales,
    cancelledSales,
    cancelledWorkOrders,
    contractsReceiptsTotal,
    contractsReversalsTotal,
    contractsNetTotal,
    salesNet,
    osNet,
    totalCost,
    totalExpenses,
    paidExpensesInPeriod,
    infinitePayTransactions = [],
    allInfinitePayInPeriodByCsvDate = [],
    sourceFilter,
    sellerFilter
  } = params;

  const cancelledSalesTotalCents = cancelledSales.reduce((acc, s) => acc + toCents(s.total || 0), 0);
  const cancelledOsTotalCents = cancelledWorkOrders.reduce((acc, os) => acc + toCents(os.total || 0), 0);
  const contractsReceiptsCents = toCents(contractsReceiptsTotal || 0);
  const contractsReversalsCents = toCents(contractsReversalsTotal || 0);
  const contractsNetCents = toCents(contractsNetTotal || 0);
  const salesNetCents = toCents(salesNet || 0);
  const osNetCents = toCents(osNet || 0);

  // 1. Receita bruta = vendas válidas + OS válidas + contratos recebidos + vendas/OS canceladas
  const grossRevenueBeforeCancellationsCents =
    salesNetCents + osNetCents + contractsReceiptsCents + cancelledSalesTotalCents + cancelledOsTotalCents;

  // 2. (-) Cancelamentos e estornos = vendas canceladas + OS canceladas + estornos contratuais
  const cancellationsAndReversalsCents =
    cancelledSalesTotalCents + cancelledOsTotalCents + contractsReversalsCents;

  // 3. (=) Receita após cancelamentos (= salesNet + osNet + contractsNetTotal)
  const netRevenueAfterCancellationsCents = salesNetCents + osNetCents + contractsNetCents;

  // Estimativas salvas no PDV (estritamente separadas das taxas reais da DRE)
  let pdvEstimatedFeesCents = 0;
  let pdvEstimatedSalesCount = 0;
  let pdvWithoutFeeHistoryCount = 0;
  for (const s of validSales) {
    const est = extractSaleEstimatedFeeCents(s);
    if (est.hasEstimate) {
      pdvEstimatedSalesCount += 1;
      pdvEstimatedFeesCents += est.estimatedFeeCents;
    } else {
      pdvWithoutFeeHistoryCount += 1;
    }
  }

  // Taxas efetivas InfinitePay dedutíveis na DRE (A1 + A2):
  // Apenas transações 'conciliado_auto' ou 'conciliado_manual' vinculadas a validSales no período/filtro
  const allowInfinitePayInSource = sourceFilter === 'geral' || sourceFilter === 'vendas';
  const validSalesById = new Map<string, Sale>();
  validSales.forEach((s) => {
    if (s && s.id) validSalesById.set(s.id, s);
  });
  const cancelledSalesById = new Map<string, Sale>();
  cancelledSales.forEach((s) => {
    if (s && s.id) cancelledSalesById.set(s.id, s);
  });

  const seenTxKeys = new Set<string>();
  const seenSaleTargets = new Set<string>();
  const reconciledTxs: InfinitePayImportedTransaction[] = [];
  let cancelledLinkedAlertCount = 0;

  if (allowInfinitePayInSource) {
    for (const tx of infinitePayTransactions || []) {
      if (!tx || tx.reconciliationStatus === 'ignorado') continue;
      const uniqueKey = tx.dedupeKey || tx.id;
      if (!uniqueKey || seenTxKeys.has(uniqueKey)) continue;
      seenTxKeys.add(uniqueKey);

      const isConfirmedReconciled =
        tx.reconciliationStatus === 'conciliado_auto' || tx.reconciliationStatus === 'conciliado_manual';
      if (!isConfirmedReconciled || !tx.matchedSaleId) continue;

      if (cancelledSalesById.has(tx.matchedSaleId)) {
        cancelledLinkedAlertCount += 1;
        continue;
      }

      if (!validSalesById.has(tx.matchedSaleId)) continue;

      const targetKey =
        tx.matchedSplitIndex !== null && tx.matchedSplitIndex !== undefined
          ? `${tx.matchedSaleId}::split:${tx.matchedSplitIndex}`
          : `${tx.matchedSaleId}::single`;
      if (seenSaleTargets.has(targetKey)) continue;
      seenSaleTargets.add(targetKey);

      reconciledTxs.push(tx);
    }
  }

  let reconciledGrossCents = 0;
  let effectiveInfinitePayFeesCents = 0;
  let reconciledNetReceivedCents = 0;
  let comparedCount = 0;
  let comparedEstimatedFeesCents = 0;
  let comparedActualFeesCents = 0;

  for (const tx of reconciledTxs) {
    reconciledGrossCents += toCents(tx.grossAmount || 0);
    effectiveInfinitePayFeesCents += toCents(tx.feeAmount || 0);
    reconciledNetReceivedCents += toCents(tx.netAmount || 0);

    const cmp = tx.matchedSaleComparison;
    if (cmp && cmp.hasEstimatedFee && cmp.estimatedFeeAmount !== null && cmp.estimatedFeeAmount !== undefined) {
      comparedCount += 1;
      comparedEstimatedFeesCents += toCents(cmp.estimatedFeeAmount);
      comparedActualFeesCents += toCents(cmp.actualFeeAmount);
    }
  }

  // Pendentes e divergentes por período do extrato CSV (somente quando vendedor = todos ou divergente vinculado)
  let pendingCount = 0;
  let pendingGrossCents = 0;
  let pendingFeeCents = 0;
  let pendingNetCents = 0;
  let divergentCount = 0;
  let divergentGrossCents = 0;
  let divergentFeeCents = 0;
  let divergentNetCents = 0;

  if (allowInfinitePayInSource) {
    const seenPeriodAlertKeys = new Set<string>();
    for (const tx of allInfinitePayInPeriodByCsvDate || []) {
      if (!tx || tx.reconciliationStatus === 'ignorado') continue;
      const key = tx.dedupeKey || tx.id;
      if (!key || seenPeriodAlertKeys.has(key)) continue;
      seenPeriodAlertKeys.add(key);

      if (tx.reconciliationStatus === 'pendente') {
        if (sellerFilter !== 'todos') continue;
        pendingCount += 1;
        pendingGrossCents += toCents(tx.grossAmount || 0);
        pendingFeeCents += toCents(tx.feeAmount || 0);
        pendingNetCents += toCents(tx.netAmount || 0);
      } else if (tx.reconciliationStatus === 'divergente') {
        if (sellerFilter !== 'todos' && (!tx.matchedSaleId || !validSalesById.has(tx.matchedSaleId))) {
          continue;
        }
        divergentCount += 1;
        divergentGrossCents += toCents(tx.grossAmount || 0);
        divergentFeeCents += toCents(tx.feeAmount || 0);
        divergentNetCents += toCents(tx.netAmount || 0);
      }
    }
  }

  // Detecção não destrutiva de possíveis despesas manuais de taxa InfinitePay/cartão (Regra A4)
  const suspectedFeeOverlapExpenses: InfinitePayDreFeeOverlapWarning[] = [];
  if (reconciledTxs.length > 0) {
    for (const exp of paidExpensesInPeriod || []) {
      if (!exp) continue;
      const desc = `${exp.description || ''} ${exp.subcategory || ''} ${exp.notes || ''}`;
      if (CARD_FEE_OVERLAP_REGEX.test(desc)) {
        suspectedFeeOverlapExpenses.push({
          expenseId: exp.id,
          description: exp.description || 'Despesa',
          amount: Number(exp.paidAmount !== undefined ? exp.paidAmount : exp.amount || 0),
          date: exp.paidDate || exp.dueDate || exp.date || ''
        });
      }
    }
  }

  const cmvCostCents = toCents(totalCost || 0);
  const operatingExpensesCents = toCents(totalExpenses || 0);
  const netRevenueAfterInfinitePayFeesCents =
    netRevenueAfterCancellationsCents - effectiveInfinitePayFeesCents;
  const grossProfitBeforeExpensesCents =
    netRevenueAfterInfinitePayFeesCents - cmvCostCents;
  const operatingResultCents =
    netRevenueAfterInfinitePayFeesCents - cmvCostCents - operatingExpensesCents;

  return {
    grossRevenueBeforeCancellations: fromCents(grossRevenueBeforeCancellationsCents),
    cancellationsAndReversals: fromCents(cancellationsAndReversalsCents),
    cancelledSalesCount: cancelledSales.length,
    cancelledSalesTotal: fromCents(cancelledSalesTotalCents),
    cancelledWorkOrdersCount: cancelledWorkOrders.length,
    cancelledWorkOrdersTotal: fromCents(cancelledOsTotalCents),
    netRevenueAfterCancellations: fromCents(netRevenueAfterCancellationsCents),
    hasEffectiveInfinitePayData: reconciledTxs.length > 0,
    effectiveInfinitePayFees: fromCents(effectiveInfinitePayFeesCents),
    reconciledCount: reconciledTxs.length,
    reconciledGrossTotal: fromCents(reconciledGrossCents),
    reconciledNetReceivedTotal: fromCents(reconciledNetReceivedCents),
    netRevenueAfterInfinitePayFees: fromCents(netRevenueAfterInfinitePayFeesCents),
    cmvCost: fromCents(cmvCostCents),
    operatingExpenses: fromCents(operatingExpensesCents),
    grossProfitBeforeExpenses: fromCents(grossProfitBeforeExpensesCents),
    operatingResult: fromCents(operatingResultCents),
    pdvEstimatedFeesTotal: fromCents(pdvEstimatedFeesCents),
    pdvEstimatedSalesCount,
    pdvWithoutFeeHistoryCount,
    comparedCount,
    comparedEstimatedFeesTotal: fromCents(comparedEstimatedFeesCents),
    comparedActualFeesTotal: fromCents(comparedActualFeesCents),
    estimatedVsActualFeeDiff: fromCents(comparedActualFeesCents - comparedEstimatedFeesCents),
    pendingCount,
    pendingGrossTotal: fromCents(pendingGrossCents),
    pendingFeeTotal: fromCents(pendingFeeCents),
    pendingNetTotal: fromCents(pendingNetCents),
    divergentCount,
    divergentGrossTotal: fromCents(divergentGrossCents),
    divergentFeeTotal: fromCents(divergentFeeCents),
    divergentNetTotal: fromCents(divergentNetCents),
    cancelledLinkedAlertCount,
    suspectedFeeOverlapExpenses,
    reconciledTransactionIds: reconciledTxs.map((t) => t.id)
  };
}

export function buildClientInfinitePayIntegratedSnapshot(params: {
  sales: Sale[];
  transactions: InfinitePayImportedTransaction[];
  startDate?: string;
  endDate?: string;
  methodFilter?: string;
  originFilter?: string;
  statusFilter?: string;
}): InfinitePayIntegratedReportResponse {
  const {
    sales = [],
    transactions = [],
    startDate = '',
    endDate = '',
    methodFilter = 'todas',
    originFilter = 'todas',
    statusFilter = 'todos'
  } = params;

  const cleanStart = startDate ? resolveBrasiliaDateOnly(startDate) : '';
  const cleanEnd = endDate ? resolveBrasiliaDateOnly(endDate) : '';
  const cleanMethod = String(methodFilter || 'todas').trim().toLowerCase();
  const cleanOrigin = String(originFilter || 'todas').trim().toLowerCase();
  const cleanStatus = String(statusFilter || 'todos').trim().toLowerCase();

  // Filtrar vendas do PDV no período e modalidade
  const pdvSalesInPeriod = (sales || []).filter((s) => {
    if (!s) return false;
    const dateIso = resolveBrasiliaDateOnly(s.createdAt) || '';
    if (cleanStart && (!dateIso || dateIso < cleanStart)) return false;
    if (cleanEnd && (!dateIso || dateIso > cleanEnd)) return false;
    if (cleanMethod !== 'todas') {
      if (Array.isArray(s.paymentSplits) && s.paymentSplits.length > 0) {
        const hasSplitMethod = s.paymentSplits.some((sp) => mapSalePaymentToCsvMethod(sp.method) === cleanMethod);
        if (!hasSplitMethod) return false;
      } else if (mapSalePaymentToCsvMethod(s.paymentMethod) !== cleanMethod) {
        return false;
      }
    }
    return true;
  });

  const validPdvSales = pdvSalesInPeriod.filter((s) => s.status !== 'cancelada');
  const cancelledPdvSales = pdvSalesInPeriod.filter((s) => s.status === 'cancelada');

  let validPdvGrossCents = 0;
  let cancelledPdvGrossCents = 0;
  let pdvEstFeeSalesCount = 0;
  let pdvEstFeeTotalCents = 0;
  let pdvNoHistoryCount = 0;

  for (const s of validPdvSales) {
    validPdvGrossCents += toCents(s.total || 0);
    const est = extractSaleEstimatedFeeCents(s);
    if (est.hasEstimate) {
      pdvEstFeeSalesCount += 1;
      pdvEstFeeTotalCents += est.estimatedFeeCents;
    } else {
      pdvNoHistoryCount += 1;
    }
  }
  for (const s of cancelledPdvSales) {
    cancelledPdvGrossCents += toCents(s.total || 0);
  }

  // Filtrar movimentações CSV
  const filteredCsv = (transactions || []).filter((tx) => {
    if (!tx) return false;
    const dateIso = tx.localDate || resolveBrasiliaDateOnly(tx.occurredAt) || '';
    if (cleanStart && (!dateIso || dateIso < cleanStart)) return false;
    if (cleanEnd && (!dateIso || dateIso > cleanEnd)) return false;
    if (cleanMethod !== 'todas' && tx.method !== cleanMethod) return false;
    if (cleanOrigin !== 'todas' && tx.origem !== cleanOrigin) return false;
    if (cleanStatus !== 'todos' && tx.reconciliationStatus !== cleanStatus) return false;
    return true;
  });

  const nonIgnored = filteredCsv.filter((t) => t.reconciliationStatus !== 'ignorado');
  const reconciledTxs = nonIgnored.filter(
    (t) => t.reconciliationStatus === 'conciliado_auto' || t.reconciliationStatus === 'conciliado_manual'
  );
  const pendingTxs = nonIgnored.filter((t) => t.reconciliationStatus === 'pendente');
  const divergentTxs = nonIgnored.filter((t) => t.reconciliationStatus === 'divergente');
  const ignoredCount = filteredCsv.filter((t) => t.reconciliationStatus === 'ignorado').length;

  const importedSlice = buildMetricsSliceFromTx(nonIgnored);
  const bankingSlice = buildMetricsSliceFromTx(nonIgnored.filter((t) => t.origem === 'banking'));
  const pdvOriginSlice = buildMetricsSliceFromTx(nonIgnored.filter((t) => t.origem === 'pdv'));

  let comparedCount = 0;
  let estFeeCompCents = 0;
  let actFeeCompCents = 0;
  let estNetCompCents = 0;
  let actNetCompCents = 0;
  for (const t of reconciledTxs) {
    const cmp = t.matchedSaleComparison;
    if (cmp && cmp.hasEstimatedFee && cmp.estimatedFeeAmount !== null && cmp.estimatedNetAmount !== null) {
      comparedCount += 1;
      estFeeCompCents += toCents(cmp.estimatedFeeAmount);
      actFeeCompCents += toCents(cmp.actualFeeAmount);
      estNetCompCents += toCents(cmp.estimatedNetAmount);
      actNetCompCents += toCents(cmp.actualNetAmount);
    }
  }

  // Comparativo por modalidade
  const byMethodComparison: InfinitePayMethodComparisonRow[] = (
    ['credit', 'debit', 'pix', 'money'] as InfinitePayCsvMethod[]
  ).map((m) => {
    let mPdvCount = 0;
    let mPdvGrossCents = 0;
    let mPdvEstFeeCents = 0;

    for (const s of validPdvSales) {
      if (Array.isArray(s.paymentSplits) && s.paymentSplits.length > 0) {
        s.paymentSplits.forEach((sp, idx) => {
          if (mapSalePaymentToCsvMethod(sp.method) === m) {
            mPdvCount += 1;
            mPdvGrossCents += toCents(sp.amount || 0);
            const snap = s.paymentFeeSummary?.splits?.[idx];
            if (snap && snap.feeStatus === 'applied') {
              mPdvEstFeeCents += toCents(snap.feeAmount || 0);
            }
          }
        });
      } else if (mapSalePaymentToCsvMethod(s.paymentMethod) === m) {
        mPdvCount += 1;
        mPdvGrossCents += toCents(s.total || 0);
        const est = extractSaleEstimatedFeeCents(s);
        if (est.hasEstimate) mPdvEstFeeCents += est.estimatedFeeCents;
      }
    }

    const mCsv = nonIgnored.filter((t) => t.method === m);
    const mSlice = buildMetricsSliceFromTx(mCsv);
    const mRec = mCsv.filter(
      (t) => t.reconciliationStatus === 'conciliado_auto' || t.reconciliationStatus === 'conciliado_manual'
    );
    const mPend = mCsv.filter((t) => t.reconciliationStatus === 'pendente');
    const mDiv = mCsv.filter((t) => t.reconciliationStatus === 'divergente');

    let mCmpEstCents = 0;
    let mCmpActCents = 0;
    let mCmpCount = 0;
    for (const t of mRec) {
      if (t.matchedSaleComparison?.hasEstimatedFee && t.matchedSaleComparison.estimatedFeeAmount !== null) {
        mCmpCount += 1;
        mCmpEstCents += toCents(t.matchedSaleComparison.estimatedFeeAmount);
        mCmpActCents += toCents(t.matchedSaleComparison.actualFeeAmount);
      }
    }

    return {
      method: m,
      label: CSV_METHOD_LABELS[m],
      pdvSalesCount: mPdvCount,
      pdvGrossTotal: fromCents(mPdvGrossCents),
      pdvEstimatedFeeTotal: fromCents(mPdvEstFeeCents),
      csvCount: mSlice.count,
      csvGrossTotal: mSlice.grossTotal,
      csvFeeTotal: mSlice.feeTotal,
      csvNetTotal: mSlice.netTotal,
      weightedEffectiveFeePercent: mSlice.weightedEffectiveFeePercent,
      reconciledCount: mRec.length,
      pendingCount: mPend.length,
      divergentCount: mDiv.length,
      feeDiffActualMinusEstimated: mCmpCount > 0 ? fromCents(mCmpActCents - mCmpEstCents) : null
    };
  });

  // Histórico mensal cruzado (PDV x CSV)
  const periodMap = new Map<string, { pdv: Sale[]; csv: InfinitePayImportedTransaction[] }>();
  for (const s of validPdvSales) {
    const pKey = (resolveBrasiliaDateOnly(s.createdAt) || '').slice(0, 7) || 'desconhecido';
    if (!periodMap.has(pKey)) periodMap.set(pKey, { pdv: [], csv: [] });
    periodMap.get(pKey)!.pdv.push(s);
  }
  for (const tx of nonIgnored) {
    const pKey = (tx.localDate || resolveBrasiliaDateOnly(tx.occurredAt) || '').slice(0, 7) || 'desconhecido';
    if (!periodMap.has(pKey)) periodMap.set(pKey, { pdv: [], csv: [] });
    periodMap.get(pKey)!.csv.push(tx);
  }

  const byPeriodHistory: InfinitePayIntegratedPeriodRow[] = [...periodMap.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([period, bucket]) => {
      const pdvGrossCents = bucket.pdv.reduce((acc, s) => acc + toCents(s.total || 0), 0);
      const csvSlice = buildMetricsSliceFromTx(bucket.csv);
      const recRows = bucket.csv.filter(
        (t) => t.reconciliationStatus === 'conciliado_auto' || t.reconciliationStatus === 'conciliado_manual'
      );
      const recSlice = buildMetricsSliceFromTx(recRows);
      const pendRows = bucket.csv.filter((t) => t.reconciliationStatus === 'pendente');
      const pendSlice = buildMetricsSliceFromTx(pendRows);
      const divRows = bucket.csv.filter((t) => t.reconciliationStatus === 'divergente');

      return {
        period,
        pdvSalesCount: bucket.pdv.length,
        pdvGrossTotal: fromCents(pdvGrossCents),
        csvCount: csvSlice.count,
        csvGrossTotal: csvSlice.grossTotal,
        csvFeeTotal: csvSlice.feeTotal,
        csvNetTotal: csvSlice.netTotal,
        reconciledCount: recSlice.count,
        reconciledGrossTotal: recSlice.grossTotal,
        reconciledFeeTotal: recSlice.feeTotal,
        reconciledNetTotal: recSlice.netTotal,
        pendingCount: pendSlice.count,
        pendingGrossTotal: pendSlice.grossTotal,
        divergentCount: divRows.length
      };
    });

  return {
    generatedAt: new Date().toISOString(),
    canViewDre: false,
    filters: {
      startDate: cleanStart || null,
      endDate: cleanEnd || null,
      method: cleanMethod,
      origin: cleanOrigin,
      status: cleanStatus
    },
    pdv: {
      validSalesCount: validPdvSales.length,
      validGrossTotal: fromCents(validPdvGrossCents),
      cancelledSalesCount: cancelledPdvSales.length,
      cancelledSalesTotal: fromCents(cancelledPdvGrossCents),
      estimatedFeeSalesCount: pdvEstFeeSalesCount,
      estimatedFeeTotal: fromCents(pdvEstFeeTotalCents),
      salesWithoutFeeHistoryCount: pdvNoHistoryCount
    },
    imported: {
      totalCount: importedSlice.count,
      grossProcessed: importedSlice.grossTotal,
      effectiveFees: importedSlice.feeTotal,
      netInformed: importedSlice.netTotal,
      weightedEffectiveFeePercent: importedSlice.weightedEffectiveFeePercent,
      byOrigin: {
        banking: bankingSlice,
        pdv: pdvOriginSlice
      }
    },
    reconciliation: {
      reconciled: buildMetricsSliceFromTx(reconciledTxs),
      pending: buildMetricsSliceFromTx(pendingTxs),
      divergent: buildMetricsSliceFromTx(divergentTxs),
      ignoredCount,
      feeComparison: {
        comparedCount,
        estimatedFeeTotal: fromCents(estFeeCompCents),
        actualFeeTotal: fromCents(actFeeCompCents),
        feeDiffTotal: fromCents(actFeeCompCents - estFeeCompCents),
        estimatedNetTotal: fromCents(estNetCompCents),
        actualNetTotal: fromCents(actNetCompCents),
        netDiffTotal: fromCents(actNetCompCents - estNetCompCents)
      }
    },
    byMethodComparison,
    byPeriodHistory,
    pendingTransactions: pendingTxs,
    divergentTransactions: divergentTxs,
    dre: null
  };
}

export function buildInfinitePayExecutiveCsvContent(
  snapshot: InfinitePayIntegratedReportResponse,
  periodLabel: string
): string {
  const fmt = (n: number | null | undefined) =>
    n === null || n === undefined ? 'N/D' : Number(n).toFixed(2).replace('.', ',');
  const lines: string[] = [];

  lines.push(`RELATORIO INTEGRADO INFINITEPAY E RECEBIMENTOS - ${periodLabel}`);
  lines.push(
    `Filtros:;Inicio:${snapshot.filters.startDate || 'Todos'};Fim:${snapshot.filters.endDate || 'Todos'};Modalidade:${snapshot.filters.method};Situacao:${snapshot.filters.status}`
  );
  lines.push('');
  lines.push('SEPARACAO FATURAMENTO BRUTO X TAXAS X LIQUIDO RECEBIDO');
  lines.push(`Vendas PDV (Bruto Original);${fmt(snapshot.pdv.validGrossTotal)};Qtd:;${snapshot.pdv.validSalesCount}`);
  lines.push(`Vendas PDV (Taxas Estimadas Separadas);${fmt(snapshot.pdv.estimatedFeeTotal)};Sem historico taxas:;${snapshot.pdv.salesWithoutFeeHistoryCount}`);
  lines.push(`CSV Importado Total Processado (exceto ignorados);${fmt(snapshot.imported.grossProcessed)};Taxas Reais CSV:;${fmt(snapshot.imported.effectiveFees)};Liquido Informado CSV:;${fmt(snapshot.imported.netInformed)}`);
  lines.push(`Conciliado Confirmado (Bruto / Taxa / Liquido);${fmt(snapshot.reconciliation.reconciled.grossTotal)};${fmt(snapshot.reconciliation.reconciled.feeTotal)};${fmt(snapshot.reconciliation.reconciled.netTotal)};Qtd:;${snapshot.reconciliation.reconciled.count}`);
  lines.push(`Pendente NAO Confirmado (Bruto / Taxa / Liquido);${fmt(snapshot.reconciliation.pending.grossTotal)};${fmt(snapshot.reconciliation.pending.feeTotal)};${fmt(snapshot.reconciliation.pending.netTotal)};Qtd:;${snapshot.reconciliation.pending.count}`);
  lines.push(`Divergente em Revisao (Bruto / Taxa / Liquido);${fmt(snapshot.reconciliation.divergent.grossTotal)};${fmt(snapshot.reconciliation.divergent.feeTotal)};${fmt(snapshot.reconciliation.divergent.netTotal)};Qtd:;${snapshot.reconciliation.divergent.count}`);
  lines.push(
    `Comparativo Estimado PDV x Efetivo CSV (${snapshot.reconciliation.feeComparison.comparedCount} comparadas);Estimado:${fmt(snapshot.reconciliation.feeComparison.estimatedFeeTotal)};Efetivo:${fmt(snapshot.reconciliation.feeComparison.actualFeeTotal)};Diferenca:${fmt(snapshot.reconciliation.feeComparison.feeDiffTotal)}`
  );
  lines.push('');
  lines.push('COMPARATIVO POR MODALIDADE');
  lines.push('Modalidade;Qtd PDV;Bruto PDV (R$);Taxa Est. PDV (R$);Qtd CSV;Bruto CSV (R$);Taxa Real CSV (R$);Liquido CSV (R$);Taxa Media Efetiva (%);Dif. Real-Est (R$);Conciliadas;Pendentes;Divergentes');
  snapshot.byMethodComparison.forEach((m) => {
    lines.push(
      [
        m.label,
        m.pdvSalesCount,
        fmt(m.pdvGrossTotal),
        fmt(m.pdvEstimatedFeeTotal),
        m.csvCount,
        fmt(m.csvGrossTotal),
        fmt(m.csvFeeTotal),
        fmt(m.csvNetTotal),
        m.weightedEffectiveFeePercent.toFixed(2).replace('.', ','),
        fmt(m.feeDiffActualMinusEstimated),
        m.reconciledCount,
        m.pendingCount,
        m.divergentCount
      ].join(';')
    );
  });

  if (snapshot.divergentTransactions.length > 0) {
    lines.push('');
    lines.push('DIVERGENCIAS DE CONCILIACAO');
    lines.push('Data;Origem;Modalidade;NSU;Venda PDV;Bruto CSV (R$);Taxa PDV Est (R$);Taxa Real CSV (R$);Diferenca Taxa (R$);Motivos');
    snapshot.divergentTransactions.forEach((t) => {
      const reasons = (t.matchedSaleComparison?.divergenceReasons || []).join(' | ');
      lines.push(
        [
          t.localDate,
          t.origem.toUpperCase(),
          t.method.toUpperCase(),
          t.nsu || t.fingerprint.slice(0, 12),
          t.matchedSaleNumber ? `#${t.matchedSaleNumber}` : '-',
          fmt(t.grossAmount),
          fmt(t.matchedSaleComparison?.estimatedFeeAmount ?? null),
          fmt(t.feeAmount),
          fmt(t.matchedSaleComparison?.feeAmountDiff ?? null),
          `"${reasons.replace(/"/g, '""')}"`
        ].join(';')
      );
    });
  }

  if (snapshot.pendingTransactions.length > 0) {
    lines.push('');
    lines.push('MOVIMENTACOES PENDENTES (NAO CONFIRMADAS COMO RECEBIMENTO CONCILIADO)');
    lines.push('Data;Origem;Modalidade;Parcelas;NSU;Cliente;Bruto CSV (R$);Taxa CSV (R$);Liquido CSV (R$)');
    snapshot.pendingTransactions.forEach((t) => {
      lines.push(
        [
          t.localDate,
          t.origem.toUpperCase(),
          t.method.toUpperCase(),
          `${t.installments}x`,
          t.nsu || t.fingerprint.slice(0, 12),
          `"${String(t.customer || '').replace(/"/g, '""')}"`,
          fmt(t.grossAmount),
          fmt(t.feeAmount),
          fmt(t.netAmount)
        ].join(';')
      );
    });
  }

  return '\uFEFF' + lines.join('\r\n');
}
