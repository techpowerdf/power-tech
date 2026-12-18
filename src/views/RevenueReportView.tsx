import React, { useState, useMemo, useEffect } from 'react';
import {
  BarChart3,
  DollarSign,
  ShoppingCart,
  Wrench,
  BadgeDollarSign,
  TrendingUp,
  TrendingDown,
  CreditCard,
  Printer,
  Eye,
  EyeOff,
  Download,
  Filter,
  X,
  Users,
  Calendar,
  CheckCircle2,
  Package,
  Cpu,
  FileCheck2,
  Info
} from 'lucide-react';
import {
  Sale,
  WorkOrder,
  Seller,
  StoreSettings,
  Product,
  ServiceItem,
  Expense,
  DreContractFinancialEvent,
  InfinitePayImportedTransaction
} from '../types';
import { api } from '../services/api';
import {
  ReportPeriod,
  BUSINESS_TIMEZONE,
  UNASSIGNED_SELLER_KEY,
  getLocalDateStr,
  getLocalMonthStr,
  getLocalYearStr,
  getWorkOrderEffectiveDate,
  parseReportDateLocal,
  isDateInPeriod,
  matchesSellerFilter,
  resolveRecordSeller,
  buildSellerBreakdown,
  calculateSaleGross,
  calculateSaleCost,
  calculateWorkOrderGross,
  calculateWorkOrderCost,
  filterContractReceivableEventsInPeriod,
  summarizeContractReceivableEvents,
  computeDreInfinitePayIntegration
} from '../utils/reportHelpers';
import {
  RECEIVABLE_PAYMENT_METHOD_LABELS,
  formatIsoDateBr,
  fromCents,
  toCents
} from '../utils/receivableHelpers';

interface RevenueReportViewProps {
  sales: Sale[];
  workOrders: WorkOrder[];
  sellers: Seller[];
  expenses?: Expense[];
  contractEvents?: DreContractFinancialEvent[];
  infinitePayTransactions?: InfinitePayImportedTransaction[];
  products?: Product[];
  services?: ServiceItem[];
  storeSettings?: StoreSettings;
  hideRevenue?: boolean;
  onToggleHideRevenue?: () => void;
}

export const RevenueReportView: React.FC<RevenueReportViewProps> = ({
  sales,
  workOrders,
  sellers,
  expenses = [],
  contractEvents,
  infinitePayTransactions,
  products = [],
  services = [],
  storeSettings,
  hideRevenue = false,
  onToggleHideRevenue
}) => {
  const now = new Date();
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('mensal');
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateStr(now));
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getLocalMonthStr(now));
  const [selectedYear, setSelectedYear] = useState<string>(() => getLocalYearStr(now));
  const [sourceFilter, setSourceFilter] = useState<'geral' | 'vendas' | 'servicos' | 'contratos'>('geral');
  const [sellerFilter, setSellerFilter] = useState<string>('todos');
  const [osStatusScope, setOsStatusScope] = useState<'ativas' | 'finalizadas'>('ativas');
  const [showPrintPreview, setShowPrintPreview] = useState<boolean>(false);
  const [fetchedContractEvents, setFetchedContractEvents] = useState<DreContractFinancialEvent[]>([]);
  const [fetchedInfinitePayTx, setFetchedInfinitePayTx] = useState<InfinitePayImportedTransaction[]>([]);

  useEffect(() => {
    if (contractEvents !== undefined) return;
    let active = true;
    api
      .getReportContractReceivables()
      .then((res) => {
        if (active) {
          setFetchedContractEvents(Array.isArray(res?.events) ? res.events : []);
        }
      })
      .catch(() => {
        if (active) setFetchedContractEvents([]);
      });
    return () => {
      active = false;
    };
  }, [contractEvents]);

  useEffect(() => {
    if (infinitePayTransactions !== undefined) return;
    let active = true;
    api
      .getInfinitePayTransactions()
      .then((list) => {
        if (active) {
          setFetchedInfinitePayTx(Array.isArray(list) ? list : []);
        }
      })
      .catch(() => {
        if (active) setFetchedInfinitePayTx([]);
      });
    return () => {
      active = false;
    };
  }, [infinitePayTransactions]);

  const resolvedContractEvents = contractEvents !== undefined ? contractEvents : fetchedContractEvents;
  const resolvedInfinitePayTx =
    infinitePayTransactions !== undefined ? infinitePayTransactions : fetchedInfinitePayTx;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showPrintPreview) {
        setShowPrintPreview(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showPrintPreview]);

  const periodOptions = useMemo(
    () => ({ selectedDate, selectedMonth, selectedYear }),
    [selectedDate, selectedMonth, selectedYear]
  );

  // Vendas e OS dentro do período selecionado (antes do filtro de vendedor, para o ranking completo por vendedor)
  const salesInPeriod = useMemo(() => {
    if (sourceFilter === 'servicos' || sourceFilter === 'contratos') return [];
    return sales.filter((s) => {
      if (s.status === 'cancelada') return false;
      return isDateInPeriod(s.createdAt, reportPeriod, periodOptions);
    });
  }, [sales, sourceFilter, reportPeriod, periodOptions]);

  const cancelledSalesInPeriod = useMemo(() => {
    if (sourceFilter === 'servicos' || sourceFilter === 'contratos') return [];
    return sales.filter((s) => {
      if (s.status !== 'cancelada') return false;
      return isDateInPeriod(s.createdAt, reportPeriod, periodOptions);
    });
  }, [sales, sourceFilter, reportPeriod, periodOptions]);

  const workOrdersInPeriod = useMemo(() => {
    if (sourceFilter === 'vendas' || sourceFilter === 'contratos') return [];
    return workOrders.filter((os) => {
      if (os.status === 'cancelada') return false;
      if (osStatusScope === 'finalizadas' && os.status !== 'concluida' && os.status !== 'entregue') {
        return false;
      }
      const dateStr = getWorkOrderEffectiveDate(os);
      return isDateInPeriod(dateStr, reportPeriod, periodOptions);
    });
  }, [workOrders, sourceFilter, osStatusScope, reportPeriod, periodOptions]);

  const cancelledWorkOrdersInPeriod = useMemo(() => {
    if (sourceFilter === 'vendas' || sourceFilter === 'contratos') return [];
    return workOrders.filter((os) => {
      if (os.status !== 'cancelada') return false;
      const dateStr = getWorkOrderEffectiveDate(os);
      return isDateInPeriod(dateStr, reportPeriod, periodOptions);
    });
  }, [workOrders, sourceFilter, reportPeriod, periodOptions]);

  const infinitePayInPeriodByCsvDate = useMemo(() => {
    if (sourceFilter === 'servicos' || sourceFilter === 'contratos') return [];
    return (resolvedInfinitePayTx || []).filter((tx) => {
      if (!tx || tx.reconciliationStatus === 'ignorado') return false;
      return isDateInPeriod(tx.localDate || tx.occurredAt, reportPeriod, periodOptions);
    });
  }, [resolvedInfinitePayTx, sourceFilter, reportPeriod, periodOptions]);

  // Recebimentos e estornos realizados de contratos no período (pela data efetiva do evento financeiro)
  const contractEventsInPeriod = useMemo(() => {
    if (sourceFilter === 'vendas' || sourceFilter === 'servicos') return [];
    return filterContractReceivableEventsInPeriod(resolvedContractEvents, reportPeriod, periodOptions);
  }, [resolvedContractEvents, sourceFilter, reportPeriod, periodOptions]);

  // Contratos pertencem às empresas (sem vínculo de vendedor): entram apenas quando sellerFilter === 'todos'
  const filteredContractEvents = useMemo(() => {
    if (sellerFilter !== 'todos') return [];
    return contractEventsInPeriod;
  }, [contractEventsInPeriod, sellerFilter]);

  // Despesas dentro do período selecionado (DRE - Regime de Caixa Realizado)
  const expensesInPeriod = useMemo(() => {
    return (expenses || []).filter((e) => {
      // 1. Despesas canceladas nunca entram no DRE
      if (e.status === 'cancelado') return false;

      // 2. Despesas pendentes não entram no DRE realizado (não reduzem o fluxo de caixa)
      const isPaid = e.status === 'pago';
      const isLegacy = !e.status; // compatibilidade: despesas antigas sem status são consideradas pagas
      if (!isPaid && !isLegacy) return false;

      // 3. Referência temporal: para despesas pagas, utiliza paidDate; para legadas, utiliza date ou createdAt
      const effectiveDateStr = (isPaid && e.paidDate) ? e.paidDate : (e.date || e.createdAt);
      return isDateInPeriod(effectiveDateStr, reportPeriod, periodOptions);
    });
  }, [expenses, reportPeriod, periodOptions]);

  // Separação por vendedor no período (ranking geral de todos os vendedores no período com faturamento, custos e gastos)
  const sellerBreakdown = useMemo(() => {
    return buildSellerBreakdown(salesInPeriod, workOrdersInPeriod, sellers, products, services, expensesInPeriod);
  }, [salesInPeriod, workOrdersInPeriod, sellers, products, services, expensesInPeriod]);

  // Dados filtrados pelo vendedor selecionado
  const filteredSales = useMemo(() => {
    return salesInPeriod.filter((s) => matchesSellerFilter(s, sellerFilter, sellers));
  }, [salesInPeriod, sellerFilter, sellers]);

  const filteredCancelledSales = useMemo(() => {
    return cancelledSalesInPeriod.filter((s) => matchesSellerFilter(s, sellerFilter, sellers));
  }, [cancelledSalesInPeriod, sellerFilter, sellers]);

  const filteredWorkOrders = useMemo(() => {
    return workOrdersInPeriod.filter((os) => matchesSellerFilter(os, sellerFilter, sellers));
  }, [workOrdersInPeriod, sellerFilter, sellers]);

  const filteredCancelledWorkOrders = useMemo(() => {
    return cancelledWorkOrdersInPeriod.filter((os) => matchesSellerFilter(os, sellerFilter, sellers));
  }, [cancelledWorkOrdersInPeriod, sellerFilter, sellers]);

  const filteredExpenses = useMemo(() => {
    return expensesInPeriod.filter((e) => matchesSellerFilter(e, sellerFilter, sellers));
  }, [expensesInPeriod, sellerFilter, sellers]);

  // Métricas Consolidadas
  const metrics = useMemo(() => {
    const salesGross = filteredSales.reduce((acc, s) => acc + calculateSaleGross(s), 0);
    const salesCost = filteredSales.reduce((acc, s) => acc + calculateSaleCost(s, products, services), 0);
    const salesDiscounts = filteredSales.reduce((acc, s) => acc + Number(s.discount || 0), 0);
    const salesNet = filteredSales.reduce((acc, s) => acc + Number(s.total || 0), 0);
    const salesCount = filteredSales.length;

    const osServices = filteredWorkOrders.reduce((acc, os) => acc + Number(os.servicesTotal || 0), 0);
    const osParts = filteredWorkOrders.reduce((acc, os) => acc + Number(os.partsTotal || 0), 0);
    const osGross = filteredWorkOrders.reduce((acc, os) => acc + calculateWorkOrderGross(os), 0);
    let osPartsCost = 0;
    let osServicesCost = 0;
    let osCost = 0;
    filteredWorkOrders.forEach((os) => {
      const c = calculateWorkOrderCost(os, products, services);
      osPartsCost += c.partsCost;
      osServicesCost += c.servicesCost;
      osCost += c.totalCost;
    });
    const osDiscounts = filteredWorkOrders.reduce((acc, os) => acc + Number(os.discount || 0), 0);
    const osNet = filteredWorkOrders.reduce((acc, os) => acc + Number(os.total || 0), 0);
    const osCount = filteredWorkOrders.length;

    const contractsSummary = summarizeContractReceivableEvents(filteredContractEvents);
    const contractsReceiptsTotal = contractsSummary.receiptsTotal;
    const contractsReceiptsCount = contractsSummary.receiptsCount;
    const contractsReversalsTotal = contractsSummary.reversalsTotal;
    const contractsReversalsCount = contractsSummary.reversalsCount;
    const contractsNetTotal = contractsSummary.netRealizedTotal;
    const contractsEventsCount = contractsSummary.eventsCount;

    const totalGross = fromCents(toCents(salesGross) + toCents(osGross) + toCents(contractsNetTotal));
    const totalCost = fromCents(toCents(salesCost) + toCents(osCost));
    const totalRevenue = fromCents(toCents(salesNet) + toCents(osNet) + toCents(contractsNetTotal));
    // No DRE, deduzir do lucro líquido real apenas despesas efetivamente pagas no período
    const paidExpensesInPeriod = filteredExpenses.filter((e) => !e.status || e.status === 'pago');
    const totalExpenses = paidExpensesInPeriod.reduce((acc, e) => acc + Number(e.paidAmount !== undefined ? e.paidAmount : (e.amount || 0)), 0);

    const dreIntegration = computeDreInfinitePayIntegration({
      validSales: filteredSales,
      cancelledSales: filteredCancelledSales,
      validWorkOrders: filteredWorkOrders,
      cancelledWorkOrders: filteredCancelledWorkOrders,
      contractsReceiptsTotal,
      contractsReversalsTotal,
      contractsNetTotal,
      salesNet,
      osNet,
      totalCost,
      totalExpenses,
      paidExpensesInPeriod,
      infinitePayTransactions: resolvedInfinitePayTx,
      allInfinitePayInPeriodByCsvDate: infinitePayInPeriodByCsvDate,
      sourceFilter,
      sellerFilter
    });

    const grossProfit = dreIntegration.grossProfitBeforeExpenses;
    const netProfit = dreIntegration.operatingResult;
    const totalDiscounts = fromCents(toCents(salesDiscounts) + toCents(osDiscounts));
    const totalCount = salesCount + osCount + contractsEventsCount;
    const avgTicket = totalCount > 0 ? totalRevenue / totalCount : 0;

    // Formas de Pagamento Consolidado
    const byPaymentCents: Record<string, { label: string; count: number; cents: number; color: string }> = {
      dinheiro: { label: 'Dinheiro', count: 0, cents: 0, color: 'bg-emerald-500' },
      pix: { label: 'PIX', count: 0, cents: 0, color: 'bg-teal-500' },
      debito: { label: 'Cartão Débito', count: 0, cents: 0, color: 'bg-blue-500' },
      credito: { label: 'Cartão Crédito', count: 0, cents: 0, color: 'bg-indigo-500' },
      faturado: { label: 'Faturado / Boleto', count: 0, cents: 0, color: 'bg-amber-500' },
      outro: { label: 'Transferência / Outros', count: 0, cents: 0, color: 'bg-slate-500' }
    };

    const normalizePm = (raw?: string): string => {
      const m = (raw || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (m.includes('pix')) return 'pix';
      if (m.includes('dinheiro')) return 'dinheiro';
      if (m.includes('debito')) return 'debito';
      if (m.includes('credito')) return 'credito';
      if (m.includes('faturado') || m.includes('prazo') || m.includes('boleto')) return 'faturado';
      return 'outro';
    };

    filteredSales.forEach((s) => {
      const key = normalizePm(s.paymentMethod);
      byPaymentCents[key].count += 1;
      byPaymentCents[key].cents += toCents(s.total || 0);
    });

    filteredWorkOrders.forEach((os) => {
      const key = normalizePm(os.paymentMethod);
      byPaymentCents[key].count += 1;
      byPaymentCents[key].cents += toCents(os.total || 0);
    });

    filteredContractEvents.forEach((evt) => {
      const key = normalizePm(evt.paymentMethod);
      byPaymentCents[key].count += 1;
      byPaymentCents[key].cents += toCents(evt.amount);
    });

    const byPayment: Record<string, { label: string; count: number; total: number; color: string }> = {};
    Object.entries(byPaymentCents).forEach(([k, v]) => {
      byPayment[k] = {
        label: v.label,
        count: v.count,
        total: fromCents(v.cents),
        color: v.color
      };
    });

    return {
      salesGross,
      salesCost,
      salesDiscounts,
      salesNet,
      salesCount,
      osServices,
      osParts,
      osGross,
      osPartsCost,
      osServicesCost,
      osCost,
      osDiscounts,
      osNet,
      osCount,
      contractsReceiptsTotal,
      contractsReceiptsCount,
      contractsReversalsTotal,
      contractsReversalsCount,
      contractsNetTotal,
      contractsEventsCount,
      totalGross,
      totalCost,
      totalRevenue,
      totalExpenses,
      grossProfit,
      netProfit,
      totalDiscounts,
      totalCount,
      avgTicket,
      byPayment,
      dreIntegration
    };
  }, [
    filteredSales,
    filteredCancelledSales,
    filteredWorkOrders,
    filteredCancelledWorkOrders,
    filteredContractEvents,
    filteredExpenses,
    resolvedInfinitePayTx,
    infinitePayInPeriodByCsvDate,
    sourceFilter,
    sellerFilter,
    products,
    services
  ]);

  // Movimentações unificadas para listagem detalhada
  const unifiedEntries = useMemo(() => {
    const entries: Array<{
      id: string;
      kind: 'VENDA' | 'OS' | 'CONTRATO_RECEBIMENTO' | 'CONTRATO_ESTORNO';
      number: string | number;
      date: string;
      isDateOnly?: boolean;
      sortTimestamp: number;
      customerName: string;
      sellerName: string;
      paymentMethod: string;
      statusLabel: string;
      gross: number;
      cost: number;
      total: number;
      detail: string;
      eventId?: string;
      receivableCode?: string;
      contractCode?: string;
    }> = [];

    filteredSales.forEach((s) => {
      const resolved = resolveRecordSeller(s, sellers);
      entries.push({
        id: s.id,
        kind: 'VENDA',
        number: s.number,
        date: s.createdAt,
        sortTimestamp: new Date(s.createdAt || 0).getTime() || 0,
        customerName: s.customerName || 'CONSUMIDOR FINAL',
        sellerName: resolved.sellerName,
        paymentMethod: (s.paymentMethod || 'DINHEIRO').toUpperCase(),
        statusLabel: 'CONCLUÍDA',
        gross: calculateSaleGross(s),
        cost: calculateSaleCost(s, products, services),
        total: Number(s.total || 0),
        detail: `${(s.items || []).length} item(ns)`
      });
    });

    filteredWorkOrders.forEach((os) => {
      const resolved = resolveRecordSeller(os, sellers);
      const dateStr = getWorkOrderEffectiveDate(os) || '';
      const osCosts = calculateWorkOrderCost(os, products, services);
      entries.push({
        id: os.id,
        kind: 'OS',
        number: os.number,
        date: dateStr,
        isDateOnly: /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim()),
        sortTimestamp: (parseReportDateLocal(dateStr)?.getTime() || 0),
        customerName: os.customerName || 'CLIENTE BALCÃO',
        sellerName: resolved.sellerName,
        paymentMethod: (os.paymentMethod || 'A COMBINAR').toUpperCase(),
        statusLabel: (os.status || 'aberta').toUpperCase(),
        gross: calculateWorkOrderGross(os),
        cost: osCosts.totalCost,
        total: Number(os.total || 0),
        detail: [os.brand, os.model].filter(Boolean).join(' ') || os.equipmentType
      });
    });

    filteredContractEvents.forEach((evt) => {
      const isReversal = evt.eventType === 'estorno' || evt.amount < 0;
      const pmLabel =
        RECEIVABLE_PAYMENT_METHOD_LABELS[evt.paymentMethod] ||
        String(evt.paymentMethod || 'OUTRO').toUpperCase();
      const baseDateMs = parseReportDateLocal(evt.effectiveDate)?.getTime() || 0;
      const eventTimeMs = new Date(evt.timestamp || 0).getTime() || baseDateMs;
      entries.push({
        id: evt.eventId,
        kind: isReversal ? 'CONTRATO_ESTORNO' : 'CONTRATO_RECEBIMENTO',
        number: `${evt.receivableCode}${evt.contractCode ? ` / ${evt.contractCode}` : ''}`,
        date: evt.effectiveDate,
        isDateOnly: true,
        sortTimestamp: Math.max(baseDateMs, eventTimeMs),
        customerName: evt.companyName || evt.companyNameSnapshot,
        sellerName: 'CONTRATO RECORRENTE',
        paymentMethod: pmLabel.toUpperCase(),
        statusLabel: isReversal ? 'ESTORNO' : 'CONFIRMADO',
        gross: evt.amount,
        cost: 0,
        total: evt.amount,
        detail: [
          evt.contractTitle,
          evt.referenceMonth ? `Comp. ${evt.referenceMonth}` : '',
          isReversal && evt.reason ? `Motivo: ${evt.reason}` : '',
          `Evt: ${evt.eventId}`
        ]
          .filter(Boolean)
          .join(' • '),
        eventId: evt.eventId,
        receivableCode: evt.receivableCode,
        contractCode: evt.contractCode
      });
    });

    return entries.sort((a, b) => b.sortTimestamp - a.sortTimestamp);
  }, [filteredSales, filteredWorkOrders, filteredContractEvents, sellers, products, services]);

  const periodDescription = useMemo(() => {
    if (reportPeriod === 'diario') {
      const [y, m, d] = selectedDate.split('-');
      return `Diário (${d}/${m}/${y})`;
    }
    if (reportPeriod === 'semanal') return 'Semanal (Últimos 7 Dias)';
    if (reportPeriod === 'mensal') {
      const [y, m] = selectedMonth.split('-');
      return `Mensal (${m}/${y})`;
    }
    return `Anual (${selectedYear})`;
  }, [reportPeriod, selectedDate, selectedMonth, selectedYear]);

  const selectedSellerLabel = useMemo(() => {
    if (sellerFilter === 'todos') return 'Todos os Vendedores';
    if (sellerFilter === UNASSIGNED_SELLER_KEY) return 'Sem Vendedor / Loja';
    const found = sellerBreakdown.find((b) => b.key === sellerFilter) || sellers.find((s) => s.id === sellerFilter);
    return found ? ('name' in found ? found.name : found.sellerName) : 'Selecionado';
  }, [sellerFilter, sellerBreakdown, sellers]);

  const totalPeriodAllSellersRevenue = useMemo(() => {
    return sellerBreakdown.reduce((acc, r) => acc + r.totalRevenue, 0);
  }, [sellerBreakdown]);

  const sellerTotals = useMemo(() => {
    return sellerBreakdown.reduce(
      (acc, r) => ({
        salesCount: acc.salesCount + r.salesCount,
        salesGross: acc.salesGross + r.salesGross,
        salesCost: acc.salesCost + r.salesCost,
        salesNet: acc.salesNet + r.salesNet,
        osCount: acc.osCount + r.osCount,
        osGross: acc.osGross + r.osGross,
        osServices: acc.osServices + r.osServices,
        osParts: acc.osParts + r.osParts,
        osCost: acc.osCost + r.osCost,
        osNet: acc.osNet + r.osNet,
        totalGross: acc.totalGross + r.totalGross,
        totalCost: acc.totalCost + r.totalCost,
        totalRevenue: acc.totalRevenue + r.totalRevenue,
        expensesTotal: acc.expensesTotal + (r.expensesTotal || 0),
        grossProfit: acc.grossProfit + r.grossProfit,
        netProfit: acc.netProfit + (r.netProfit ?? (r.grossProfit - (r.expensesTotal || 0))),
        estimatedCommission: acc.estimatedCommission + r.estimatedCommission
      }),
      {
        salesCount: 0,
        salesGross: 0,
        salesCost: 0,
        salesNet: 0,
        osCount: 0,
        osGross: 0,
        osServices: 0,
        osParts: 0,
        osCost: 0,
        osNet: 0,
        totalGross: 0,
        totalCost: 0,
        totalRevenue: 0,
        expensesTotal: 0,
        grossProfit: 0,
        netProfit: 0,
        estimatedCommission: 0
      }
    );
  }, [sellerBreakdown]);

  const handleExportCSV = () => {
    const lines: string[] = [];
    lines.push(`RELATORIO DE FATURAMENTO GERAL E DRE - ${periodDescription}`);
    lines.push(`Filtro Vendedor:;${selectedSellerLabel};Origem:;${sourceFilter.toUpperCase()}`);
    lines.push(
      'Criterios Temporais:;Vendas (data da venda) | OS (entrega/conclusao/entrada) | Contratos (data efetiva de recebimentos e estornos confirmados) | Despesas (data de pagamento)'
    );
    lines.push('');
    const csvMask = (val: number) =>
      hideRevenue ? 'OCULTO' : val.toFixed(2).replace('.', ',');
    const dre = metrics.dreIntegration;
    lines.push('RESUMO CONSOLIDADO E DRE ESTRUTURADO');
    lines.push(`Valor Bruto Geral antes de Descontos (R$);${csvMask(metrics.totalGross)}`);
    lines.push(`Descontos Concedidos (R$);${csvMask(metrics.totalDiscounts)}`);
    lines.push(`1. Receita Bruta (R$);${csvMask(dre.grossRevenueBeforeCancellations)}`);
    lines.push(`2. Cancelamentos e Estornos (R$);${csvMask(-dre.cancellationsAndReversals)}`);
    lines.push(`3. Receita Apos Cancelamentos (R$);${csvMask(dre.netRevenueAfterCancellations)}`);
    lines.push(
      `4. Taxas Efetivas InfinitePay Conciliadas (R$);${
        hideRevenue
          ? 'OCULTO'
          : dre.hasEffectiveInfinitePayData
          ? (-dre.effectiveInfinitePayFees).toFixed(2).replace('.', ',')
          : 'Nao disponivel'
      }`
    );
    lines.push(`5. CMV - Custo Mercadorias e Servicos (R$);${csvMask(-dre.cmvCost)}`);
    lines.push(`6. Despesas Operacionais Pagas (R$);${csvMask(-dre.operatingExpenses)}`);
    lines.push(`7. Resultado Operacional - Lucro Liquido Real (R$);${csvMask(dre.operatingResult)}`);
    lines.push(`InfinitePay - Recebimento Liquido Conciliado (R$);${hideRevenue ? 'OCULTO' : dre.hasEffectiveInfinitePayData ? dre.reconciledNetReceivedTotal.toFixed(2).replace('.', ',') : 'Nao disponivel'}`);
    lines.push(`InfinitePay - Taxas Estimadas PDV (Informativo Separado) (R$);${csvMask(dre.pdvEstimatedFeesTotal)}`);
    lines.push(`InfinitePay - Movimentacoes Pendentes NAO Confirmadas (${dre.pendingCount}) (R$);${csvMask(dre.pendingGrossTotal)}`);
    lines.push(`InfinitePay - Movimentacoes Divergentes (${dre.divergentCount}) (R$);${csvMask(dre.divergentGrossTotal)}`);
    lines.push(`Contratos - Recebimentos Confirmados (R$);${csvMask(metrics.contractsReceiptsTotal)}`);
    lines.push(`Contratos - Estornos (R$);${csvMask(-metrics.contractsReversalsTotal)}`);
    lines.push(`Contratos - Liquido Realizado (R$);${csvMask(metrics.contractsNetTotal)}`);
    lines.push(`Lucro Bruto Apos Taxas e CMV (R$);${csvMask(metrics.grossProfit)}`);
    lines.push('');
    lines.push('RESUMO POR VENDEDOR');
    lines.push('Vendedor;Qtd Vendas;Bruto Vendas (R$);Custo Vendas (R$);Liquido Vendas (R$);Qtd OS;Bruto OS (R$);Mao de Obra OS (R$);Pecas OS (R$);Custo OS (R$);Liquido OS (R$);Valor Bruto Geral (R$);Custo Geral (R$);Faturamento Liquido Geral (R$);Gastos Vendedor (R$);Lucro Bruto (R$);Lucro Liquido Real (R$);Comissao (%);Comissao Estimada (R$)');
    sellerBreakdown.forEach((row) => {
      lines.push(
        [
          `"${row.sellerName}"`,
          row.salesCount,
          row.salesGross.toFixed(2).replace('.', ','),
          row.salesCost.toFixed(2).replace('.', ','),
          row.salesNet.toFixed(2).replace('.', ','),
          row.osCount,
          row.osGross.toFixed(2).replace('.', ','),
          row.osServices.toFixed(2).replace('.', ','),
          row.osParts.toFixed(2).replace('.', ','),
          row.osCost.toFixed(2).replace('.', ','),
          row.osNet.toFixed(2).replace('.', ','),
          row.totalGross.toFixed(2).replace('.', ','),
          row.totalCost.toFixed(2).replace('.', ','),
          row.totalRevenue.toFixed(2).replace('.', ','),
          (row.expensesTotal || 0).toFixed(2).replace('.', ','),
          row.grossProfit.toFixed(2).replace('.', ','),
          (row.netProfit ?? (row.grossProfit - (row.expensesTotal || 0))).toFixed(2).replace('.', ','),
          row.commissionRate.toFixed(1).replace('.', ','),
          row.estimatedCommission.toFixed(2).replace('.', ',')
        ].join(';')
      );
    });
    lines.push(
      [
        '"TOTAL GERAL"',
        sellerTotals.salesCount,
        sellerTotals.salesGross.toFixed(2).replace('.', ','),
        sellerTotals.salesCost.toFixed(2).replace('.', ','),
        sellerTotals.salesNet.toFixed(2).replace('.', ','),
        sellerTotals.osCount,
        sellerTotals.osGross.toFixed(2).replace('.', ','),
        sellerTotals.osServices.toFixed(2).replace('.', ','),
        sellerTotals.osParts.toFixed(2).replace('.', ','),
        sellerTotals.osCost.toFixed(2).replace('.', ','),
        sellerTotals.osNet.toFixed(2).replace('.', ','),
        sellerTotals.totalGross.toFixed(2).replace('.', ','),
        sellerTotals.totalCost.toFixed(2).replace('.', ','),
        sellerTotals.totalRevenue.toFixed(2).replace('.', ','),
        sellerTotals.expensesTotal.toFixed(2).replace('.', ','),
        sellerTotals.grossProfit.toFixed(2).replace('.', ','),
        sellerTotals.netProfit.toFixed(2).replace('.', ','),
        '',
        sellerTotals.estimatedCommission.toFixed(2).replace('.', ',')
      ].join(';')
    );
    lines.push('');
    lines.push('MOVIMENTACOES DETALHADAS');
    lines.push('Data;Tipo;Identificacao;Cliente/Empresa;Vendedor/Origem;Detalhe/Evento;Pagamento;Status;Valor Bruto (R$);Custo (R$);Valor Liquido (R$)');
    unifiedEntries.forEach((e) => {
      const dt = e.date
        ? e.isDateOnly
          ? formatIsoDateBr(e.date)
          : new Date(e.date).toLocaleString('pt-BR', { timeZone: BUSINESS_TIMEZONE })
        : '-';
      const kindLabel =
        e.kind === 'CONTRATO_RECEBIMENTO'
          ? 'CONTRATO (+)'
          : e.kind === 'CONTRATO_ESTORNO'
          ? 'ESTORNO CONTRATO (-)'
          : e.kind;
      const numLabel =
        typeof e.number === 'number' ? `#${e.number}` : String(e.number || '-');
      lines.push(
        [
          `"${dt}"`,
          kindLabel,
          `"${numLabel.replace(/"/g, '""')}"`,
          `"${e.customerName.replace(/"/g, '""')}"`,
          `"${e.sellerName.replace(/"/g, '""')}"`,
          `"${(e.detail || '').replace(/"/g, '""')}"`,
          `"${e.paymentMethod}"`,
          e.statusLabel,
          e.gross.toFixed(2).replace('.', ','),
          e.cost.toFixed(2).replace('.', ','),
          e.total.toFixed(2).replace('.', ',')
        ].join(';')
      );
    });

    const csvContent = '\uFEFF' + lines.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const fileName = `Relatorio_Faturamento_${reportPeriod}_${getLocalDateStr(new Date())}.csv`;
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);

    // Salva automaticamente cópia física no diretório de documentos do sistema
    try {
      api.saveReportToDirectory(fileName, csvContent).catch(() => {});
    } catch {}
  };

  const maskVal = (val: number, prefix = 'R$ ') => {
    if (hideRevenue) return `${prefix}•••••`;
    const num = Number(val || 0);
    if (num < 0) return `- ${prefix}${Math.abs(num).toFixed(2)}`;
    return `${prefix}${num.toFixed(2)}`;
  };

  return (
    <div className="space-y-5">
      {/* Cabeçalho e Ações Rápidas */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-blue-400" />
            <span>Relatório de Faturamento Geral & DRE (Vendas + OS + Contratos)</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Consolidado financeiro diário, semanal, mensal e anual com separação por origem, vendedor e recebimentos contratuais realizados.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {onToggleHideRevenue && (
            <button
              type="button"
              onClick={onToggleHideRevenue}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition ${
                hideRevenue
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25'
                  : 'bg-slate-900 text-slate-300 border-slate-800 hover:text-white hover:bg-slate-800'
              }`}
              title={hideRevenue ? 'Exibir valores' : 'Ocultar valores'}
            >
              {hideRevenue ? <EyeOff className="w-4 h-4 text-amber-400" /> : <Eye className="w-4 h-4" />}
              <span>{hideRevenue ? 'Valores Ocultos' : 'Ocultar Valores'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold transition"
            title="Exportar relatório completo para CSV / Excel"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>Exportar Excel (CSV)</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPrintPreview(true)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-lg shadow-blue-600/30 transition"
          >
            <Printer className="w-4 h-4" />
            <span>Imprimir Relatório Geral</span>
          </button>
        </div>
      </div>

      {/* Barra Completa de Filtros */}
      <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-3 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Períodos */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-blue-400" />
              Período:
            </span>
            <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              {(
                [
                  { id: 'diario', label: 'Diário' },
                  { id: 'semanal', label: 'Semanal (7 Dias)' },
                  { id: 'mensal', label: 'Mensal' },
                  { id: 'anual', label: 'Anual' }
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setReportPeriod(p.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    reportPeriod === p.id
                      ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {reportPeriod === 'diario' && (
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-semibold focus:outline-none focus:border-blue-500"
              />
            )}

            {reportPeriod === 'mensal' && (
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-semibold focus:outline-none focus:border-blue-500"
              />
            )}

            {reportPeriod === 'anual' && (
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white font-semibold focus:outline-none focus:border-blue-500"
              >
                {[2023, 2024, 2025, 2026, 2027, 2028].map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Origem & Vendedor */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Filtro de Origem */}
            <div className="flex flex-wrap items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              {(
                [
                  { id: 'geral', label: 'Geral (Vendas + OS + Contratos)' },
                  { id: 'vendas', label: 'Somente Vendas' },
                  { id: 'servicos', label: 'Somente Serviços (OS)' },
                  { id: 'contratos', label: 'Somente Contratos' }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSourceFilter(opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    sourceFilter === opt.id
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Filtro de Vendedor */}
            <div className="flex items-center gap-1.5">
              <BadgeDollarSign className="w-4 h-4 text-emerald-400" />
              <select
                value={sellerFilter}
                onChange={(e) => setSellerFilter(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white font-semibold focus:outline-none focus:border-emerald-500"
                title="Filtrar relatório por vendedor"
              >
                <option value="todos">Todos os Vendedores ({sellerBreakdown.length})</option>
                {sellers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.active === false ? '(Inativo)' : ''}
                  </option>
                ))}
                <option value={UNASSIGNED_SELLER_KEY}>Sem Vendedor / Loja</option>
              </select>
            </div>

            {sourceFilter !== 'vendas' && sourceFilter !== 'contratos' && (
              <select
                value={osStatusScope}
                onChange={(e) => setOsStatusScope(e.target.value as any)}
                className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-300 font-semibold focus:outline-none focus:border-blue-500"
                title="Filtrar status das Ordens de Serviço contabilizadas"
              >
                <option value="ativas">OS: Todas (exceto canceladas)</option>
                <option value="finalizadas">OS: Somente Concluídas / Entregues</option>
              </select>
            )}
          </div>
        </div>

        {/* Nota explicativa sobre critérios temporais distintos */}
        <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-blue-500/10 border border-blue-500/25 text-[11px] text-blue-200">
          <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
          <span>
            <strong>Critérios temporais por origem:</strong> Vendas (PDV) usam a data da venda;
            Ordens de Serviço usam entrega/conclusão/entrada; <strong>Contratos / Mensalidades</strong>{' '}
            utilizam exclusivamente a <strong>data efetiva de recebimentos e estornos confirmados</strong>{' '}
            (cobranças emitidas sem baixa, vencidas em aberto ou canceladas não entram na receita realizada);
            Despesas usam a data de pagamento efetivo.
          </span>
        </div>

        {sellerFilter !== 'todos' && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs">
            <span className="text-emerald-300 font-semibold flex items-center gap-2">
              <Filter className="w-3.5 h-3.5 shrink-0" />
              <span>
                Exibindo faturamento filtrado para o vendedor:{' '}
                <strong className="text-white">{selectedSellerLabel}</strong>.{' '}
                <span className="font-normal text-emerald-200/80">
                  (Recebimentos de contratos pertencem às empresas e não são atribuídos a vendedores individuais.)
                </span>
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSellerFilter('todos')}
              className="text-emerald-300 hover:text-white underline font-bold text-[11px] shrink-0"
            >
              Limpar filtro de vendedor
            </button>
          </div>
        )}
      </div>

      {/* Cards KPIs Principais */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-900 border border-blue-500/30 p-4 rounded-2xl shadow-lg">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-blue-300 tracking-wider">
              Valor Bruto Geral
            </span>
            <TrendingUp className="w-4 h-4 text-blue-400" />
          </div>
          <h3 className="text-xl font-black text-blue-300 mt-1.5">
            {maskVal(metrics.totalGross)}
          </h3>
          <p className="text-[10px] text-slate-400 mt-1">
            Descontos: {maskVal(metrics.totalDiscounts, '- R$ ')}
          </p>
        </div>

        <div className="bg-slate-900 border border-rose-500/30 p-4 rounded-2xl shadow-lg">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-rose-300 tracking-wider">
              Custo Total Geral
            </span>
            <BadgeDollarSign className="w-4 h-4 text-rose-400" />
          </div>
          <h3 className="text-xl font-black text-rose-400 mt-1.5">
            {maskVal(metrics.totalCost)}
          </h3>
          <p className="text-[10px] text-slate-400 mt-1">
            {hideRevenue ? '•••' : `PDV: R$ ${metrics.salesCost.toFixed(2)} | OS: R$ ${metrics.osCost.toFixed(2)}`}
          </p>
        </div>

        <div className="bg-slate-900 border border-amber-500/30 p-4 rounded-2xl shadow-lg">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-amber-300 tracking-wider">
              Total de Gastos (Despesas)
            </span>
            <TrendingDown className="w-4 h-4 text-amber-400" />
          </div>
          <h3 className="text-xl font-black text-amber-400 mt-1.5">
            {maskVal(metrics.totalExpenses)}
          </h3>
          <p className="text-[10px] text-slate-400 mt-1">
            {filteredExpenses.length} lançamento(s) de despesa
          </p>
        </div>

        <div className="app-report-kpi-emerald bg-gradient-to-br from-emerald-950/60 to-slate-900 border border-emerald-500/30 p-4 rounded-2xl shadow-lg">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-emerald-300 tracking-wider">
              Faturamento Líquido
            </span>
            <DollarSign className="w-4 h-4 text-emerald-400" />
          </div>
          <h3 className="text-xl font-black text-emerald-400 mt-1.5">
            {maskVal(metrics.totalRevenue)}
          </h3>
          <p className="text-[10px] text-slate-400 mt-1">
            {metrics.totalCount} mov. • Ticket: {maskVal(metrics.avgTicket)}
          </p>
        </div>

        <div className="bg-slate-900 border border-teal-500/30 p-4 rounded-2xl shadow-lg">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-teal-300 tracking-wider">
              Lucro Bruto Estimado
            </span>
            <CheckCircle2 className="w-4 h-4 text-teal-400" />
          </div>
          <h3 className={`text-xl font-black mt-1.5 ${metrics.grossProfit >= 0 ? 'text-teal-400' : 'text-rose-400'}`}>
            {maskVal(metrics.grossProfit)}
          </h3>
          <p className="text-[10px] text-slate-400 mt-1">
            Margem: {metrics.totalRevenue > 0 ? ((metrics.grossProfit / metrics.totalRevenue) * 100).toFixed(1) : '0.0'}%
          </p>
        </div>

        <div className="app-report-kpi-purple bg-gradient-to-br from-purple-950/50 to-slate-900 border border-purple-500/30 p-4 rounded-2xl shadow-lg">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-purple-300 tracking-wider">
              Lucro Líquido Real
            </span>
            <DollarSign className="w-4 h-4 text-purple-400" />
          </div>
          <h3 className={`text-xl font-black mt-1.5 ${metrics.netProfit >= 0 ? 'text-purple-300' : 'text-rose-400'}`}>
            {maskVal(metrics.netProfit)}
          </h3>
          <p className="text-[10px] text-slate-400 mt-1">
            {metrics.dreIntegration.hasEffectiveInfinitePayData
              ? 'Líquido - Taxas InfinitePay - Custos - Gastos'
              : 'Líquido - Custos - Gastos'}{' '}
            ({metrics.totalRevenue > 0 ? ((metrics.netProfit / metrics.totalRevenue) * 100).toFixed(1) : '0.0'}%)
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
              Vendas (PDV)
            </span>
            <ShoppingCart className="w-4 h-4 text-blue-400" />
          </div>
          <h3 className="text-xl font-extrabold text-blue-400 mt-1.5">
            {maskVal(metrics.salesNet)}
          </h3>
          <p className="text-[10px] text-slate-400 mt-1">
            {metrics.salesCount} {metrics.salesCount === 1 ? 'venda' : 'vendas'} • Bruto: {maskVal(metrics.salesGross)}
          </p>
          <p className="text-[10px] text-rose-400 mt-0.5">
            Custo PDV: {maskVal(metrics.salesCost)}
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
              Serviços & OS
            </span>
            <Wrench className="w-4 h-4 text-indigo-400" />
          </div>
          <h3 className="text-xl font-extrabold text-indigo-400 mt-1.5">
            {maskVal(metrics.osNet)}
          </h3>
          <p className="text-[10px] text-slate-400 mt-1">
            {metrics.osCount} OS • Bruto: {maskVal(metrics.osGross)}
          </p>
          <p className="text-[10px] text-rose-400 mt-0.5">
            Custo OS: {maskVal(metrics.osCost)}
          </p>
        </div>

        <div className="bg-slate-900 border border-cyan-500/30 p-4 rounded-2xl sm:col-span-2 lg:col-span-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[10px] uppercase font-bold text-cyan-300 tracking-wider flex items-center gap-1.5">
                <FileCheck2 className="w-3.5 h-3.5 text-cyan-400" />
                Contratos / Mensalidades (Realizado)
              </span>
              <h3
                className={`text-xl font-black mt-1 ${
                  metrics.contractsNetTotal < 0 ? 'text-rose-400' : 'text-cyan-300'
                }`}
              >
                {maskVal(metrics.contractsNetTotal)}
              </h3>
            </div>
            <div className="text-right text-[11px] text-slate-300 space-y-0.5">
              <div>
                Recebimentos ({metrics.contractsReceiptsCount}):{' '}
                <strong className="text-emerald-400">{maskVal(metrics.contractsReceiptsTotal)}</strong>
              </div>
              <div>
                Estornos ({metrics.contractsReversalsCount}):{' '}
                <strong className="text-rose-400">
                  {maskVal(-metrics.contractsReversalsTotal)}
                </strong>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* DEMONSTRATIVO DRE ESTRUTURADO (1 a 7) + SEPARAÇÃO INFINITEPAY */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl" data-testid="dre-infinitepay-breakdown">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-400" />
              <span>Demonstrativo do Resultado (DRE) &amp; Taxas Efetivas InfinitePay</span>
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Separação explícita entre faturamento bruto das vendas, taxas efetivamente conciliadas no extrato CSV e recebimento líquido confirmado.
            </p>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
              metrics.dreIntegration.hasEffectiveInfinitePayData
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-slate-800 text-slate-300 border-slate-700'
            }`}
          >
            {metrics.dreIntegration.hasEffectiveInfinitePayData
              ? `${metrics.dreIntegration.reconciledCount} movimentação(ões) conciliada(s) na DRE`
              : 'Taxas efetivas não disponíveis no período'}
          </span>
        </div>

        {/* Os 3 valores-chave exigidos: Bruto x Taxas Efetivas x Líquido Recebido */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-950/80 border border-blue-500/25">
            <span className="text-[10px] font-bold uppercase text-blue-300 block">
              Faturamento Bruto (Vendas + OS + Contratos)
            </span>
            <strong className="text-lg font-black text-white mt-1 block">
              {maskVal(metrics.totalRevenue)}
            </strong>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              Valor original das vendas preservado • Vendas no PDV: {maskVal(metrics.salesNet)}
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-950/80 border border-amber-500/25">
            <span className="text-[10px] font-bold uppercase text-amber-300 block">
              Taxas Efetivas InfinitePay (Conciliadas)
            </span>
            <strong className="text-lg font-black text-amber-300 mt-1 block">
              {metrics.dreIntegration.hasEffectiveInfinitePayData
                ? maskVal(metrics.dreIntegration.effectiveInfinitePayFees)
                : 'Não disponível'}
            </strong>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              Estimado PDV (informativo separado): {maskVal(metrics.dreIntegration.pdvEstimatedFeesTotal)}
              {metrics.dreIntegration.pdvWithoutFeeHistoryCount > 0 &&
                ` • ${metrics.dreIntegration.pdvWithoutFeeHistoryCount} sem histórico`}
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-950/80 border border-emerald-500/25">
            <span className="text-[10px] font-bold uppercase text-emerald-300 block">
              Recebimento Líquido Confirmado (InfinitePay)
            </span>
            <strong className="text-lg font-black text-emerald-400 mt-1 block">
              {metrics.dreIntegration.hasEffectiveInfinitePayData
                ? maskVal(metrics.dreIntegration.reconciledNetReceivedTotal)
                : 'Não disponível'}
            </strong>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              {metrics.dreIntegration.comparedCount > 0
                ? `Dif. real vs estimado (${metrics.dreIntegration.comparedCount}): ${
                    metrics.dreIntegration.estimatedVsActualFeeDiff > 0 ? '+' : ''
                  }${maskVal(metrics.dreIntegration.estimatedVsActualFeeDiff)}`
                : 'Somente conciliações confirmadas (pendentes ficam à parte)'}
            </span>
          </div>
        </div>

        {/* Estrutura DRE 1..7 */}
        <div className="rounded-xl border border-slate-800 overflow-x-auto bg-slate-950/60">
          <table className="w-full text-xs">
            <tbody className="divide-y divide-slate-800/80">
              <tr className="hover:bg-slate-800/30">
                <td className="py-2.5 px-3 font-semibold text-slate-200">
                  <div>1. (+) Receita bruta</div>
                  <div className="text-[10px] font-normal text-slate-400 sm:hidden">
                    Vendas + OS + Contratos recebidos + Cancelamentos brutos
                  </div>
                </td>
                <td className="hidden sm:table-cell py-2.5 px-3.5 text-[11px] text-slate-400">
                  Vendas + OS + Contratos recebidos + Cancelamentos brutos do período
                </td>
                <td className="py-2.5 px-3 text-right font-bold text-blue-300 whitespace-nowrap align-top">
                  {maskVal(metrics.dreIntegration.grossRevenueBeforeCancellations)}
                </td>
              </tr>
              <tr className="hover:bg-slate-800/30">
                <td className="py-2.5 px-3 font-semibold text-slate-200">
                  <div>2. (-) Cancelamentos e estornos</div>
                  <div className="text-[10px] font-normal text-slate-400 sm:hidden">
                    Vendas ({metrics.dreIntegration.cancelledSalesCount}), OS ({metrics.dreIntegration.cancelledWorkOrdersCount}) e estornos ({metrics.contractsReversalsCount})
                  </div>
                </td>
                <td className="hidden sm:table-cell py-2.5 px-3.5 text-[11px] text-slate-400">
                  Vendas canceladas ({metrics.dreIntegration.cancelledSalesCount}), OS canceladas ({metrics.dreIntegration.cancelledWorkOrdersCount}) e estornos de contratos ({metrics.contractsReversalsCount})
                </td>
                <td className="py-2.5 px-3 text-right font-bold text-rose-400 whitespace-nowrap align-top">
                  {maskVal(-metrics.dreIntegration.cancellationsAndReversals)}
                </td>
              </tr>
              <tr className="bg-slate-900/70">
                <td className="py-2.5 px-3 font-extrabold text-white">
                  <div>3. (=) Receita após cancelamentos</div>
                  <div className="text-[10px] font-normal text-slate-400 sm:hidden">
                    Descontos: {maskVal(metrics.totalDiscounts)}
                  </div>
                </td>
                <td className="hidden sm:table-cell py-2.5 px-3.5 text-[11px] text-slate-400">
                  Base líquida de cancelamentos (descontos concedidos: {maskVal(metrics.totalDiscounts)})
                </td>
                <td className="py-2.5 px-3 text-right font-black text-emerald-400 whitespace-nowrap align-top">
                  {maskVal(metrics.dreIntegration.netRevenueAfterCancellations)}
                </td>
              </tr>
              <tr className="hover:bg-slate-800/30">
                <td className="py-2.5 px-3 font-semibold text-amber-200">
                  <div>4. (-) Taxas efetivas InfinitePay</div>
                  <div className="text-[10px] font-normal text-slate-400 sm:hidden">
                    {metrics.dreIntegration.hasEffectiveInfinitePayData
                      ? `${metrics.dreIntegration.reconciledCount} conciliada(s)`
                      : 'Sem conciliações confirmadas'}
                  </div>
                </td>
                <td className="hidden sm:table-cell py-2.5 px-3.5 text-[11px] text-slate-400">
                  {metrics.dreIntegration.hasEffectiveInfinitePayData
                    ? `Dedução única sobre ${metrics.dreIntegration.reconciledCount} transação(ões) conciliada(s) (estimativas PDV não somadas)`
                    : 'Sem conciliações InfinitePay confirmadas neste período (não estimado retroativamente)'}
                </td>
                <td className="py-2.5 px-3 text-right font-bold text-amber-300 whitespace-nowrap align-top">
                  {metrics.dreIntegration.hasEffectiveInfinitePayData
                    ? maskVal(-metrics.dreIntegration.effectiveInfinitePayFees)
                    : 'Não disponível'}
                </td>
              </tr>
              <tr className="hover:bg-slate-800/30">
                <td className="py-2.5 px-3 font-semibold text-slate-200">
                  <div>5. (-) CMV (Custo das Mercadorias / Serviços)</div>
                  <div className="text-[10px] font-normal text-slate-400 sm:hidden">
                    Custo histórico em vendas e OS válidas
                  </div>
                </td>
                <td className="hidden sm:table-cell py-2.5 px-3.5 text-[11px] text-slate-400">
                  Custo histórico apurado em vendas válidas e ordens de serviço
                </td>
                <td className="py-2.5 px-3 text-right font-bold text-rose-400 whitespace-nowrap align-top">
                  {maskVal(-metrics.dreIntegration.cmvCost)}
                </td>
              </tr>
              <tr className="hover:bg-slate-800/30">
                <td className="py-2.5 px-3 font-semibold text-slate-200">
                  <div>6. (-) Despesas operacionais</div>
                  <div className="text-[10px] font-normal text-slate-400 sm:hidden">
                    Despesas pagas no período
                  </div>
                </td>
                <td className="hidden sm:table-cell py-2.5 px-3.5 text-[11px] text-slate-400">
                  Despesas efetivamente pagas no regime de caixa do período
                </td>
                <td className="py-2.5 px-3 text-right font-bold text-amber-400 whitespace-nowrap align-top">
                  {maskVal(-metrics.dreIntegration.operatingExpenses)}
                </td>
              </tr>
              <tr className="bg-purple-950/30 border-t-2 border-purple-500/40">
                <td className="py-3 px-3 font-black text-white">
                  <div>7. (=) Resultado operacional</div>
                  <div className="text-[10px] font-normal text-slate-300 sm:hidden">
                    Receita - Taxas - CMV - Despesas
                  </div>
                </td>
                <td className="hidden sm:table-cell py-3 px-3.5 text-[11px] text-slate-300">
                  Receita após cancelamentos - Taxas efetivas - CMV - Despesas operacionais
                </td>
                <td
                  className={`py-3 px-3 text-right text-sm font-black whitespace-nowrap align-top ${
                    metrics.dreIntegration.operatingResult >= 0 ? 'text-emerald-300' : 'text-rose-400'
                  }`}
                >
                  {maskVal(metrics.dreIntegration.operatingResult)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Alertas de integridade (pendentes, divergentes, possível dupla contagem manual ou venda cancelada) */}
        {(metrics.dreIntegration.pendingCount > 0 ||
          metrics.dreIntegration.divergentCount > 0 ||
          metrics.dreIntegration.cancelledLinkedAlertCount > 0 ||
          metrics.dreIntegration.suspectedFeeOverlapExpenses.length > 0) && (
          <div className="space-y-2 text-[11px]">
            {(metrics.dreIntegration.pendingCount > 0 || metrics.dreIntegration.divergentCount > 0) && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200">
                <strong>Atenção na Conciliação InfinitePay:</strong> existem{' '}
                <strong>{metrics.dreIntegration.pendingCount} pendente(s)</strong> ({maskVal(metrics.dreIntegration.pendingGrossTotal)} bruto / taxas {maskVal(metrics.dreIntegration.pendingFeeTotal)}) e{' '}
                <strong>{metrics.dreIntegration.divergentCount} divergente(s)</strong> ({maskVal(metrics.dreIntegration.divergentGrossTotal)} bruto / taxas {maskVal(metrics.dreIntegration.divergentFeeTotal)}) no período. Esses valores <strong>não</strong> são contabilizados como recebimento confirmado nem deduzidos da DRE até conciliação/revisão manual.
              </div>
            )}
            {metrics.dreIntegration.cancelledLinkedAlertCount > 0 && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200">
                <strong>Vendas canceladas com vínculo InfinitePay:</strong> {metrics.dreIntegration.cancelledLinkedAlertCount}{' '}
                transação(ões) conciliada(s) aponta(m) para venda cancelada e não foi(ram) deduzida(s) na DRE de vendas válidas.
              </div>
            )}
            {metrics.dreIntegration.suspectedFeeOverlapExpenses.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200">
                <strong>Aviso de possível sobreposição em Despesas Operacionais:</strong> foram localizados{' '}
                {metrics.dreIntegration.suspectedFeeOverlapExpenses.length} lançamento(s) pago(s) cujo texto menciona taxa/cartão/InfinitePay (ex.:{' '}
                <em>{metrics.dreIntegration.suspectedFeeOverlapExpenses.map((w) => w.description).slice(0, 3).join(', ')}</em>). Caso já estejam contemplados no extrato CSV conciliado, avalie manter apenas uma fonte para evitar dedução duplicada.
              </div>
            )}
          </div>
        )}
      </div>

      {/* SEPARAÇÃO DE FATURAMENTO POR VENDEDOR */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-400" />
            <div>
              <h3 className="text-sm font-bold text-white">
                Separação de Faturamento por Vendedor ({periodDescription})
              </h3>
              <p className="text-[11px] text-slate-400">
                Desempenho individual separado entre Vendas (PDV), Mão de Obra / Peças (OS) e Faturamento Consolidado. Clique em um vendedor para filtrar.
              </p>
            </div>
          </div>
          {sellerFilter !== 'todos' && (
            <button
              type="button"
              onClick={() => setSellerFilter('todos')}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white font-semibold transition"
            >
              Mostrar Todos
            </button>
          )}
        </div>

        {sellerBreakdown.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            Nenhum vendedor ou movimentação encontrada para o período selecionado.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  <th className="py-2.5 px-3">Vendedor</th>
                  <th className="py-2.5 px-3 text-right">Vendas (PDV)</th>
                  <th className="py-2.5 px-3 text-right">Custo Vendas</th>
                  <th className="py-2.5 px-3 text-right">Ordens de Serviço</th>
                  <th className="py-2.5 px-3 text-right">Custo OS</th>
                  <th className="py-2.5 px-3 text-right">Valor Bruto Total</th>
                  <th className="py-2.5 px-3 text-right">Custo Total</th>
                  <th className="py-2.5 px-3 text-right">Gastos</th>
                  <th className="py-2.5 px-3 text-right">Líquido / Lucro</th>
                  <th className="py-2.5 px-3 text-center">% Part.</th>
                  <th className="py-2.5 px-3 text-right">Comissão</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {sellerBreakdown.map((row) => {
                  const share = totalPeriodAllSellersRevenue > 0
                    ? (row.totalRevenue / totalPeriodAllSellersRevenue) * 100
                    : 0;
                  const isSelected = sellerFilter === row.key;

                  return (
                    <tr
                      key={row.key}
                      onClick={() => setSellerFilter(isSelected ? 'todos' : row.key)}
                      className={`cursor-pointer transition ${
                        isSelected
                          ? 'bg-emerald-500/15 hover:bg-emerald-500/20'
                          : 'hover:bg-slate-800/40'
                      }`}
                      title="Clique para filtrar por este vendedor"
                    >
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              row.isUnassigned ? 'bg-slate-500' : row.active ? 'bg-emerald-400' : 'bg-amber-400'
                            }`}
                          />
                          <div>
                            <div className="font-bold text-white flex items-center gap-1.5">
                              <span>{row.sellerName}</span>
                              {isSelected && (
                                <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500 text-white font-bold uppercase">
                                  Filtrado
                                </span>
                              )}
                            </div>
                            {!row.active && (
                              <span className="text-[10px] text-amber-400">Vendedor inativo</span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="font-bold text-blue-300">
                          {maskVal(row.salesGross)}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {row.salesCount} {row.salesCount === 1 ? 'venda' : 'vendas'}
                          {row.salesDiscounts > 0 && !hideRevenue ? ` • Líq: R$ ${row.salesNet.toFixed(2)}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-rose-400">
                        {maskVal(row.salesCost)}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="font-bold text-indigo-300">{maskVal(row.osGross)}</div>
                        <div className="text-[10px] text-slate-400">
                          {row.osCount} OS
                          {row.osCount > 0 && !hideRevenue
                            ? ` (MO: R$ ${row.osServices.toFixed(2)} | Peças: R$ ${row.osParts.toFixed(2)})`
                            : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-rose-400">
                        {maskVal(row.osCost)}
                      </td>
                      <td className="py-3 px-3 text-right font-extrabold text-blue-300">
                        {maskVal(row.totalGross)}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-rose-400">
                        {maskVal(row.totalCost)}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-amber-400">
                        {maskVal(row.expensesTotal)}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="font-black text-emerald-400 text-sm">
                          {maskVal(row.totalRevenue)}
                        </div>
                        <div className={`text-[10px] font-semibold ${row.netProfit >= 0 ? 'text-teal-300' : 'text-rose-400'}`}>
                          Líq. Real: {maskVal(row.netProfit)}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2 min-w-[90px]">
                          <div className="flex-1 bg-slate-950 h-2 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${row.isUnassigned ? 'bg-slate-500' : 'bg-emerald-500'}`}
                              style={{ width: `${Math.min(100, Math.max(0, share))}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-semibold app-chart-value text-slate-300 w-11 text-right shrink-0">
                            {share.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        {row.commissionRate > 0 ? (
                          <div>
                            <div className="font-bold text-amber-300">
                              {maskVal(row.estimatedCommission)}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              ({row.commissionRate.toFixed(1)}%)
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t-2 border-slate-700 bg-slate-950/70 text-xs font-extrabold">
                <tr>
                  <td className="py-3 px-3 text-white uppercase tracking-wider">Total Geral</td>
                  <td className="py-3 px-3 text-right text-blue-300">
                    <div>{maskVal(sellerTotals.salesGross)}</div>
                    <div className="text-[10px] font-normal text-slate-400">
                      {sellerTotals.salesCount} vendas
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right text-rose-400">
                    {maskVal(sellerTotals.salesCost)}
                  </td>
                  <td className="py-3 px-3 text-right text-indigo-300">
                    <div>{maskVal(sellerTotals.osGross)}</div>
                    <div className="text-[10px] font-normal text-slate-400">
                      {sellerTotals.osCount} OS
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right text-rose-400">
                    {maskVal(sellerTotals.osCost)}
                  </td>
                  <td className="py-3 px-3 text-right text-blue-300">
                    {maskVal(sellerTotals.totalGross)}
                  </td>
                  <td className="py-3 px-3 text-right text-rose-400">
                    {maskVal(sellerTotals.totalCost)}
                  </td>
                  <td className="py-3 px-3 text-right text-amber-400">
                    {maskVal(sellerTotals.expensesTotal)}
                  </td>
                  <td className="py-3 px-3 text-right">
                    <div className="text-emerald-400 text-sm">{maskVal(sellerTotals.totalRevenue)}</div>
                    <div className={`text-[10px] ${sellerTotals.netProfit >= 0 ? 'text-teal-300' : 'text-rose-400'}`}>
                      Líq. Real: {maskVal(sellerTotals.netProfit)}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-center text-slate-400 font-mono">100.0%</td>
                  <td className="py-3 px-3 text-right text-amber-300">
                    {maskVal(sellerTotals.estimatedCommission)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Composição de Origem & Formas de Pagamento */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Formas de Pagamento */}
        <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-3">
          <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-blue-400" />
            <span>Faturamento Consolidado por Forma de Pagamento</span>
          </h4>
          <div className="space-y-2.5">
            {Object.entries(metrics.byPayment).map(([key, stat]) => {
              if (stat.count === 0 && key === 'outro') return null;
              const percent = metrics.totalRevenue > 0 ? (stat.total / metrics.totalRevenue) * 100 : 0;
              return (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-semibold text-slate-300">
                      {stat.label} ({stat.count} {stat.count === 1 ? 'lançamento' : 'lançamentos'})
                    </span>
                    <div className="text-right shrink-0 app-chart-value">
                      <span className="font-bold text-white">{maskVal(stat.total)}</span>
                      <span className="text-[11px] font-semibold text-slate-400 ml-1.5">
                        ({percent.toFixed(1)}%)
                      </span>
                    </div>
                  </div>
                  <div className="w-full bg-slate-950 h-2 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${stat.color}`}
                      style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Composição Origem */}
        <div className="bg-slate-900 border border-slate-800 p-4 rounded-2xl space-y-3">
          <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            <span>Distribuição da Receita (Vendas x Mão de Obra x Peças x Contratos)</span>
          </h4>
          <div className="space-y-3 pt-1">
            {[
              { label: 'Vendas Diretas (PDV)', icon: ShoppingCart, color: 'bg-blue-500', textColor: 'text-blue-300', val: metrics.salesNet, cost: metrics.salesCost },
              { label: 'Serviços / Mão de Obra (OS)', icon: Cpu, color: 'bg-indigo-500', textColor: 'text-indigo-300', val: metrics.osServices, cost: metrics.osServicesCost },
              { label: 'Peças & Componentes (OS)', icon: Package, color: 'bg-amber-500', textColor: 'text-amber-300', val: metrics.osParts, cost: metrics.osPartsCost },
              { label: 'Contratos / Mensalidades (Realizado)', icon: FileCheck2, color: 'bg-cyan-500', textColor: 'text-cyan-300', val: metrics.contractsNetTotal, cost: 0 }
            ].map((item) => {
              const sumComponents =
                Math.max(0, metrics.salesNet) +
                Math.max(0, metrics.osServices) +
                Math.max(0, metrics.osParts) +
                Math.max(0, metrics.contractsNetTotal);
              const pct = sumComponents > 0 ? Math.max(0, (item.val / sumComponents) * 100) : 0;
              const Icon = item.icon;
              return (
                <div key={item.label} className="space-y-1">
                  <div className="flex justify-between items-center text-xs">
                    <span className={`font-semibold flex items-center gap-1.5 ${item.textColor}`}>
                      <Icon className="w-3.5 h-3.5" />
                      {item.label}
                    </span>
                    <div className="text-right shrink-0 app-chart-value">
                      <span className={`font-bold ${item.val < 0 ? 'text-rose-400' : 'text-white'}`}>
                        {maskVal(item.val)}
                      </span>
                      <span className="text-[11px] font-semibold text-rose-400 ml-2">
                        (Custo: {maskVal(item.cost)})
                      </span>
                      <span className="text-[11px] font-semibold text-slate-400 ml-1.5">
                        ({pct.toFixed(1)}%)
                      </span>
                    </div>
                  </div>
                  <div className="w-full bg-slate-950 h-2.5 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${item.color}`}
                      style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Listagem Detalhada de Vendas, OS e Eventos Contratuais no Período */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-blue-400" />
            <span>Detalhamento de Lançamentos no Período ({unifiedEntries.length})</span>
          </h4>
          <span className="text-[11px] text-slate-400">
            Ordenado do mais recente para o mais antigo
          </span>
        </div>

        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950/90 text-[10px] font-bold uppercase text-slate-400 border-b border-slate-800 sticky top-0">
              <tr>
                <th className="py-2.5 px-3">Data Efetiva / Hora</th>
                <th className="py-2.5 px-3">Tipo</th>
                <th className="py-2.5 px-3">Nº / Cobrança</th>
                <th className="py-2.5 px-3">Cliente / Empresa</th>
                <th className="py-2.5 px-3">Vendedor / Origem</th>
                <th className="py-2.5 px-3">Detalhes / Evento</th>
                <th className="py-2.5 px-3">Pagamento</th>
                <th className="py-2.5 px-3 text-right">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {unifiedEntries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    Nenhuma movimentação registrada neste período/filtro.
                  </td>
                </tr>
              ) : (
                unifiedEntries.map((entry) => {
                  const formattedDate = !entry.date
                    ? '-'
                    : entry.isDateOnly
                    ? formatIsoDateBr(entry.date)
                    : new Date(entry.date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: BUSINESS_TIMEZONE });
                  const isReversal = entry.kind === 'CONTRATO_ESTORNO';
                  const isContractReceipt = entry.kind === 'CONTRATO_RECEBIMENTO';

                  return (
                    <tr
                      key={`${entry.kind}-${entry.id}`}
                      className={`transition ${
                        entry.kind === 'OS' && (entry.statusLabel === 'SEM_REPARO' || entry.statusLabel === 'DESCARTE')
                          ? 'bg-slate-950/95 brightness-[0.55] opacity-75 hover:brightness-75'
                          : isReversal
                          ? 'bg-rose-950/20 hover:bg-rose-950/35'
                          : 'hover:bg-slate-800/30'
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                        {formattedDate}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            entry.kind === 'VENDA'
                              ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                              : entry.kind === 'OS'
                              ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                              : isContractReceipt
                              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30'
                              : 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                          }`}
                        >
                          {entry.kind === 'VENDA'
                            ? 'VENDA PDV'
                            : entry.kind === 'OS'
                            ? 'ORDEM SERVIÇO'
                            : isContractReceipt
                            ? 'CONTRATO (+)'
                            : 'ESTORNO CONTRATO (-)'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-white whitespace-nowrap">
                        {typeof entry.number === 'number' ? `#${entry.number}` : entry.number}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-white max-w-[200px] truncate">{entry.customerName}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                            entry.sellerName === 'SEM VENDEDOR / LOJA'
                              ? 'bg-slate-800 text-slate-400'
                              : isContractReceipt || isReversal
                              ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                              : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          }`}
                        >
                          {entry.sellerName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-300 max-w-[240px] truncate" title={entry.detail}>
                        {entry.detail}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-300 whitespace-nowrap">{entry.paymentMethod}</td>
                      <td
                        className={`py-2.5 px-3 text-right font-bold whitespace-nowrap ${
                          isReversal || entry.total < 0 ? 'text-rose-400' : 'text-emerald-400'
                        }`}
                      >
                        {maskVal(entry.total)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL DE IMPRESSÃO DO RELATÓRIO GERAL (compatível com @media print .print-modal-overlay) */}
      {showPrintPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto print-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPrintPreview(false);
          }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl print-modal-box">
            {/* Barra de ações (não impressa) */}
            <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between no-print">
              <div className="flex items-center gap-2">
                <Printer className="w-5 h-5 text-blue-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">Pré-visualização para Impressão — Relatório Geral</h3>
                  <p className="text-[11px] text-slate-400">{periodDescription} • {selectedSellerLabel}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-md transition"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir / Salvar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintPreview(false)}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Corpo Imprimível */}
            <div className="p-6 bg-white text-black overflow-y-auto flex-1 print-modal-body text-xs space-y-5">
              {/* Cabeçalho Loja */}
              <div className="border-b-2 border-black pb-3 flex items-start justify-between">
                <div>
                  <h1 className="text-base font-black uppercase">
                    {storeSettings?.tradeName || storeSettings?.storeName || 'POWER TECH INFORMÁTICA'}
                  </h1>
                  {storeSettings?.cnpj && <p className="text-[11px]">CNPJ: {storeSettings.cnpj}</p>}
                  {(storeSettings?.phone || storeSettings?.whatsapp) && (
                    <p className="text-[11px]">Tel/WhatsApp: {storeSettings.phone || storeSettings.whatsapp}</p>
                  )}
                </div>
                <div className="text-right">
                  <h2 className="text-sm font-black uppercase">Relatório de Faturamento Geral</h2>
                  <p className="text-[11px] font-semibold">Período: {periodDescription}</p>
                  <p className="text-[11px]">Vendedor: {selectedSellerLabel}</p>
                  <p className="text-[10px] text-gray-600">Emitido em: {new Date().toLocaleString('pt-BR', { timeZone: BUSINESS_TIMEZONE })}</p>
                </div>
              </div>

              {/* Nota de critérios temporais na impressão */}
              <div className="border border-gray-300 bg-gray-50 p-2 rounded text-[10px]">
                <strong>Critérios temporais:</strong> Vendas (data da venda) • OS (entrega/conclusão/entrada) •
                Contratos (data efetiva de recebimentos e estornos confirmados) • Despesas (data de pagamento).
              </div>

              {/* Resumo Consolidado e DRE 1..7 */}
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                <div className="border border-gray-400 p-2 rounded">
                  <div className="text-[10px] uppercase font-bold text-gray-600">1. Receita Bruta</div>
                  <div className="text-sm font-black">{maskVal(metrics.dreIntegration.grossRevenueBeforeCancellations)}</div>
                </div>
                <div className="border border-gray-400 p-2 rounded">
                  <div className="text-[10px] uppercase font-bold text-gray-600">2. Cancelamentos / Estornos</div>
                  <div className="text-sm font-black text-red-700">{maskVal(-metrics.dreIntegration.cancellationsAndReversals)}</div>
                </div>
                <div className="border border-gray-400 p-2 rounded">
                  <div className="text-[10px] uppercase font-bold text-gray-600">3. Receita Após Cancel.</div>
                  <div className="text-base font-black">{maskVal(metrics.dreIntegration.netRevenueAfterCancellations)}</div>
                </div>
                <div className="border border-gray-400 p-2 rounded">
                  <div className="text-[10px] uppercase font-bold text-gray-600">4. Taxas InfinitePay (Reais)</div>
                  <div className="text-sm font-black">
                    {metrics.dreIntegration.hasEffectiveInfinitePayData
                      ? maskVal(-metrics.dreIntegration.effectiveInfinitePayFees)
                      : 'Não disponível'}
                  </div>
                </div>
                <div className="border border-gray-400 p-2 rounded">
                  <div className="text-[10px] uppercase font-bold text-gray-600">5. CMV Geral</div>
                  <div className="text-sm font-black">{maskVal(metrics.totalCost)}</div>
                </div>
                <div className="border border-gray-400 p-2 rounded">
                  <div className="text-[10px] uppercase font-bold text-gray-600">6. Despesas Operacionais</div>
                  <div className="text-sm font-black text-red-600">{maskVal(metrics.totalExpenses)}</div>
                </div>
                <div className="border border-gray-400 p-2 rounded">
                  <div className="text-[10px] uppercase font-bold text-gray-600">7. Resultado Operacional</div>
                  <div className="text-sm font-black text-green-700">{maskVal(metrics.netProfit)}</div>
                </div>
                <div className="border border-gray-400 p-2 rounded">
                  <div className="text-[10px] uppercase font-bold text-gray-600">Contratos / Taxas Est. PDV</div>
                  <div className="text-[10px] font-bold">
                    Contratos: {maskVal(metrics.contractsNetTotal)} | Est. PDV: {maskVal(metrics.dreIntegration.pdvEstimatedFeesTotal)}
                  </div>
                </div>
              </div>

              {/* Tabela por Vendedor */}
              <div>
                <h3 className="font-black uppercase text-xs mb-1.5 border-b border-gray-400 pb-1">
                  Separação por Vendedor
                </h3>
                <table className="w-full border-collapse text-[10px]">
                  <thead>
                    <tr className="bg-gray-200 border-b border-black">
                      <th className="py-1.5 px-1.5 text-left">Vendedor</th>
                      <th className="py-1.5 px-1.5 text-right">Vendas Bruto (Qtd)</th>
                      <th className="py-1.5 px-1.5 text-right">Custo Vendas</th>
                      <th className="py-1.5 px-1.5 text-right">OS Bruto (Qtd)</th>
                      <th className="py-1.5 px-1.5 text-right">Custo OS</th>
                      <th className="py-1.5 px-1.5 text-right">Bruto Geral</th>
                      <th className="py-1.5 px-1.5 text-right">Custo Geral</th>
                      <th className="py-1.5 px-1.5 text-right">Gastos</th>
                      <th className="py-1.5 px-1.5 text-right">Líquido Geral</th>
                      <th className="py-1.5 px-1.5 text-right">Lucro Líq.</th>
                      <th className="py-1.5 px-1.5 text-right">Comissão Est.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sellerBreakdown.map((r) => (
                      <tr key={r.key} className="border-b border-gray-300">
                        <td className="py-1.5 px-1.5 font-bold">{r.sellerName}</td>
                        <td className="py-1.5 px-1.5 text-right">R$ {r.salesGross.toFixed(2)} ({r.salesCount})</td>
                        <td className="py-1.5 px-1.5 text-right">R$ {r.salesCost.toFixed(2)}</td>
                        <td className="py-1.5 px-1.5 text-right">R$ {r.osGross.toFixed(2)} ({r.osCount})</td>
                        <td className="py-1.5 px-1.5 text-right">R$ {r.osCost.toFixed(2)}</td>
                        <td className="py-1.5 px-1.5 text-right font-bold">R$ {r.totalGross.toFixed(2)}</td>
                        <td className="py-1.5 px-1.5 text-right">R$ {r.totalCost.toFixed(2)}</td>
                        <td className="py-1.5 px-1.5 text-right text-red-600 font-semibold">R$ {(r.expensesTotal || 0).toFixed(2)}</td>
                        <td className="py-1.5 px-1.5 text-right font-bold">R$ {r.totalRevenue.toFixed(2)}</td>
                        <td className="py-1.5 px-1.5 text-right font-bold text-green-700">R$ {(r.netProfit ?? (r.grossProfit - (r.expensesTotal || 0))).toFixed(2)}</td>
                        <td className="py-1.5 px-1.5 text-right">
                          {r.commissionRate > 0 ? `R$ ${r.estimatedCommission.toFixed(2)}` : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-gray-100 border-t-2 border-black font-black">
                      <td className="py-1.5 px-1.5">TOTAL GERAL</td>
                      <td className="py-1.5 px-1.5 text-right">R$ {sellerTotals.salesGross.toFixed(2)} ({sellerTotals.salesCount})</td>
                      <td className="py-1.5 px-1.5 text-right">R$ {sellerTotals.salesCost.toFixed(2)}</td>
                      <td className="py-1.5 px-1.5 text-right">R$ {sellerTotals.osGross.toFixed(2)} ({sellerTotals.osCount})</td>
                      <td className="py-1.5 px-1.5 text-right">R$ {sellerTotals.osCost.toFixed(2)}</td>
                      <td className="py-1.5 px-1.5 text-right">R$ {sellerTotals.totalGross.toFixed(2)}</td>
                      <td className="py-1.5 px-1.5 text-right">R$ {sellerTotals.totalCost.toFixed(2)}</td>
                      <td className="py-1.5 px-1.5 text-right text-red-600">R$ {sellerTotals.expensesTotal.toFixed(2)}</td>
                      <td className="py-1.5 px-1.5 text-right">R$ {sellerTotals.totalRevenue.toFixed(2)}</td>
                      <td className="py-1.5 px-1.5 text-right text-green-700">R$ {sellerTotals.netProfit.toFixed(2)}</td>
                      <td className="py-1.5 px-1.5 text-right">R$ {sellerTotals.estimatedCommission.toFixed(2)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Movimentações */}
              <div>
                <h3 className="font-black uppercase text-xs mb-1.5 border-b border-gray-400 pb-1">
                  Lançamentos do Período ({unifiedEntries.length})
                </h3>
                <table className="w-full border-collapse text-[10px]">
                  <thead>
                    <tr className="bg-gray-200 border-b border-black">
                      <th className="py-1 px-1.5 text-left">Data</th>
                      <th className="py-1 px-1.5 text-left">Tipo/Identificação</th>
                      <th className="py-1 px-1.5 text-left">Cliente/Empresa</th>
                      <th className="py-1 px-1.5 text-left">Vendedor/Origem</th>
                      <th className="py-1 px-1.5 text-left">Detalhe</th>
                      <th className="py-1 px-1.5 text-left">Pgto</th>
                      <th className="py-1 px-1.5 text-right">Bruto</th>
                      <th className="py-1 px-1.5 text-right">Custo</th>
                      <th className="py-1 px-1.5 text-right">Líquido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unifiedEntries.map((e) => {
                      const dtStr = !e.date
                        ? '-'
                        : e.isDateOnly
                        ? formatIsoDateBr(e.date)
                        : new Date(e.date).toLocaleDateString('pt-BR', { timeZone: BUSINESS_TIMEZONE });
                      const kindText =
                        e.kind === 'CONTRATO_RECEBIMENTO'
                          ? 'CONTRATO (+)'
                          : e.kind === 'CONTRATO_ESTORNO'
                          ? 'ESTORNO (-)'
                          : e.kind;
                      const idText = typeof e.number === 'number' ? `#${e.number}` : e.number;
                      const fmtSigned = (v: number) =>
                        v < 0 ? `- R$ ${Math.abs(v).toFixed(2)}` : `R$ ${v.toFixed(2)}`;
                      return (
                        <tr key={`${e.kind}-${e.id}`} className="border-b border-gray-200">
                          <td className="py-1 px-1.5 whitespace-nowrap">{dtStr}</td>
                          <td className="py-1 px-1.5 font-bold">{kindText} {idText}</td>
                          <td className="py-1 px-1.5">{e.customerName}</td>
                          <td className="py-1 px-1.5">{e.sellerName}</td>
                          <td className="py-1 px-1.5">{e.detail}</td>
                          <td className="py-1 px-1.5">{e.paymentMethod}</td>
                          <td className="py-1 px-1.5 text-right whitespace-nowrap">{fmtSigned(e.gross)}</td>
                          <td className="py-1 px-1.5 text-right whitespace-nowrap">R$ {e.cost.toFixed(2)}</td>
                          <td className={`py-1 px-1.5 text-right font-bold whitespace-nowrap ${e.total < 0 ? 'text-red-700' : ''}`}>
                            {fmtSigned(e.total)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
