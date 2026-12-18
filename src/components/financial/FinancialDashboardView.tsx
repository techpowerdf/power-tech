import React, { useMemo, useState } from 'react';
import {
  TrendingDown,
  TrendingUp,
  DollarSign,
  Calendar,
  CheckCircle2,
  Clock,
  AlertTriangle,
  PieChart as PieChartIcon,
  BarChart2,
  ArrowRight,
  Filter,
  CreditCard,
  Layers
} from 'lucide-react';
import { Expense, InfinitePayImportedTransaction, Sale, StoreSettings } from '../../types';
import { findExpenseCategoryDef, resolveCategoryHexColor } from '../../views/ExpensesView';
import { getTodayIsoDateLocal } from '../../utils/receivableHelpers';
import { buildClientInfinitePayIntegratedSnapshot } from '../../utils/infinitePayDreHelpers';

function shiftYearMonthKey(yearMonthKey: string, deltaMonths: number): { key: string; year: number; month1Based: number } {
  const [y, m] = yearMonthKey.split('-').map(Number);
  const total = y * 12 + (m - 1) + deltaMonths;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12) + 1;
  return {
    key: `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}`,
    year: targetYear,
    month1Based: targetMonth
  };
}

interface FinancialDashboardViewProps {
  expenses: Expense[];
  sales?: Sale[];
  infinitePayTransactions?: InfinitePayImportedTransaction[];
  storeSettings?: StoreSettings;
  hideValues?: boolean;
  canViewReports?: boolean;
  onNavigateToTab?: (tab: 'despesas' | 'contas_pagar' | 'recorrentes' | 'relatorios' | 'conciliacao_infinitepay') => void;
  onOpenGeneralReport?: () => void;
}

export const FinancialDashboardView: React.FC<FinancialDashboardViewProps> = ({
  expenses = [],
  sales = [],
  infinitePayTransactions = [],
  storeSettings,
  hideValues = false,
  canViewReports = true,
  onNavigateToTab,
  onOpenGeneralReport
}) => {
  const [selectedPeriodMonths, setSelectedPeriodMonths] = useState<6 | 12>(6);
  const [ipPeriodScope, setIpPeriodScope] = useState<'mes' | 'todos'>('todos');
  const [ipMethodFilter, setIpMethodFilter] = useState<string>('todas');
  const [ipStatusFilter, setIpStatusFilter] = useState<string>('todos');
  const now = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => getTodayIsoDateLocal(now), [now]);
  const currentMonthKey = useMemo(() => todayStr.substring(0, 7), [todayStr]);

  // Mês anterior para comparativo
  const prevMonthKey = useMemo(() => shiftYearMonthKey(currentMonthKey, -1).key, [currentMonthKey]);

  // 1. Cálculos de KPIs do Mês Atual
  const kpis = useMemo(() => {
    let currentTotal = 0;
    let currentPaid = 0;
    let currentPending = 0;
    let currentOverdue = 0;
    let prevTotal = 0;

    expenses.forEach((e) => {
      const amount = Number(e.amount || 0);
      const expenseMonth = (e.dueDate || e.date || '').substring(0, 7);
      const isOverdue = (e.dueDate && e.dueDate < todayStr && e.status !== 'pago' && e.status !== 'cancelado') || e.status === 'atrasado';

      if (expenseMonth === currentMonthKey) {
        if (e.status !== 'cancelado') {
          currentTotal += amount;
          if (e.status === 'pago') {
            currentPaid += Number(e.paidAmount !== undefined ? e.paidAmount : amount);
          } else if (isOverdue) {
            currentOverdue += amount;
          } else {
            currentPending += amount;
          }
        }
      }

      if (expenseMonth === prevMonthKey && e.status !== 'cancelado') {
        prevTotal += amount;
      }
    });

    // Variação percentual em relação ao mês anterior
    const percentChange = prevTotal > 0 ? ((currentTotal - prevTotal) / prevTotal) * 100 : 0;

    // Média dos últimos 6 meses
    const last6MonthsTotals: Record<string, number> = {};
    for (let i = 0; i < 6; i++) {
      const k = shiftYearMonthKey(currentMonthKey, -i).key;
      last6MonthsTotals[k] = 0;
    }
    expenses.forEach((e) => {
      const k = (e.dueDate || e.date || '').substring(0, 7);
      if (last6MonthsTotals[k] !== undefined && e.status !== 'cancelado') {
        last6MonthsTotals[k] += Number(e.amount || 0);
      }
    });
    const monthlySum = Object.values(last6MonthsTotals).reduce((a, b) => a + b, 0);
    const monthlyAvg = monthlySum / 6;

    return {
      currentTotal,
      currentPaid,
      currentPending,
      currentOverdue,
      paidPercent: currentTotal > 0 ? Math.round((currentPaid / currentTotal) * 100) : 0,
      monthlyAvg,
      percentChange,
      prevTotal
    };
  }, [expenses, currentMonthKey, prevMonthKey, todayStr]);

  // 2. Gráfico A: Evolução Mensal (Últimos 6 ou 12 meses)
  const monthlyEvolution = useMemo(() => {
    const list: Array<{
      key: string;
      label: string;
      paid: number;
      pending: number;
      total: number;
    }> = [];

    const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

    for (let i = selectedPeriodMonths - 1; i >= 0; i--) {
      const shifted = shiftYearMonthKey(currentMonthKey, -i);
      const k = shifted.key;
      const label = `${monthNames[shifted.month1Based - 1]}/${String(shifted.year).slice(-2)}`;

      let paid = 0;
      let pending = 0;

      expenses.forEach((e) => {
        const expMonth = (e.dueDate || e.date || '').substring(0, 7);
        if (expMonth === k && e.status !== 'cancelado') {
          const val = Number(e.amount || 0);
          if (e.status === 'pago') {
            paid += Number(e.paidAmount !== undefined ? e.paidAmount : val);
          } else {
            pending += val;
          }
        }
      });

      list.push({ key: k, label, paid, pending, total: paid + pending });
    }

    const maxVal = Math.max(...list.map((m) => m.total), 1);
    return { list, maxVal };
  }, [expenses, selectedPeriodMonths, now]);

  // 3. Gráfico B: Despesas por Categoria (Rosca / Donut SVG)
  const categoryData = useMemo(() => {
    const totals: Record<string, number> = {};
    let totalAll = 0;

    expenses.forEach((e) => {
      const expMonth = (e.dueDate || e.date || '').substring(0, 7);
      if (expMonth === currentMonthKey && e.status !== 'cancelado') {
        const val = Number(e.amount || 0);
        totals[e.category] = (totals[e.category] || 0) + val;
        totalAll += val;
      }
    });

    const categoryColorMap: Record<string, string> = {
      alimentacao: '#f59e0b',
      compra_mercadoria: '#6366f1',
      compra_equipamento: '#06b6d4',
      internet: '#3b82f6',
      agua: '#0ea5e9',
      energia: '#eab308',
      imposto: '#f43f5e',
      dasmei: '#10b981',
      gasolina: '#f97316',
      outros: '#94a3b8'
    };

    const items = Object.entries(totals)
      .map(([catId, amount]) => {
        const catDef = findExpenseCategoryDef(catId, storeSettings);
        const percent = totalAll > 0 ? (amount / totalAll) * 100 : 0;
        return {
          catId,
          label: catDef?.label || catId,
          amount,
          percent,
          color: categoryColorMap[catId] || resolveCategoryHexColor(catDef?.color)
        };
      })
      .sort((a, b) => b.amount - a.amount);

    return { items, totalAll };
  }, [expenses, currentMonthKey, storeSettings]);

  // 4. Gráfico C: Formas de Pagamento
  const paymentMethodsData = useMemo(() => {
    const totals: Record<string, number> = {};
    let total = 0;

    expenses.forEach((e) => {
      const expMonth = (e.dueDate || e.date || '').substring(0, 7);
      if (expMonth === currentMonthKey && e.status !== 'cancelado') {
        const pm = (e.paymentMethod || 'A COMBINAR').toUpperCase();
        const amt = Number(e.amount || 0);
        totals[pm] = (totals[pm] || 0) + amt;
        total += amt;
      }
    });

    const colorPalette = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#64748b'];

    return Object.entries(totals)
      .map(([method, amount], idx) => ({
        method,
        amount,
        percent: total > 0 ? (amount / total) * 100 : 0,
        color: colorPalette[idx % colorPalette.length]
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [expenses, currentMonthKey]);

  // 5. Gráfico D: Linha do Tempo de Compromissos Futuros (30, 60, 90+ dias)
  const futureCommitments = useMemo(() => {
    let next30 = 0;
    let next60 = 0;
    let next90 = 0;
    let over90 = 0;

    const baseToday = new Date(todayStr + 'T12:00:00').getTime();
    const dayMs = 24 * 60 * 60 * 1000;

    expenses.forEach((e) => {
      if (e.status !== 'pago' && e.status !== 'cancelado') {
        const due = new Date((e.dueDate || e.date || todayStr) + 'T12:00:00').getTime();
        const diffDays = Math.round((due - baseToday) / dayMs);
        const amt = Number(e.amount || 0);

        if (diffDays <= 30) {
          next30 += amt;
        } else if (diffDays <= 60) {
          next60 += amt;
        } else if (diffDays <= 90) {
          next90 += amt;
        } else {
          over90 += amt;
        }
      }
    });

    const totalFuture = next30 + next60 + next90 + over90;
    return { next30, next60, next90, over90, totalFuture };
  }, [expenses, todayStr]);

  const ipIntegrated = useMemo(() => {
    const monthStart = ipPeriodScope === 'mes' ? `${currentMonthKey}-01` : '';
    const monthEnd = ipPeriodScope === 'mes' ? `${currentMonthKey}-31` : '';
    return buildClientInfinitePayIntegratedSnapshot({
      sales,
      transactions: infinitePayTransactions,
      startDate: monthStart,
      endDate: monthEnd,
      methodFilter: ipMethodFilter,
      statusFilter: ipStatusFilter
    });
  }, [sales, infinitePayTransactions, ipPeriodScope, currentMonthKey, ipMethodFilter, ipStatusFilter]);

  const fmtMoney = (val: number | null | undefined, forceSigned = false) => {
    if (hideValues) return '••••••';
    const num = Number(val || 0);
    const formatted = Math.abs(num).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (num < 0) return `- R$ ${formatted}`;
    if (forceSigned && num > 0) return `+ R$ ${formatted}`;
    return `R$ ${formatted}`;
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* 1. 6 Indicadores / Cards Executivos */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {/* Total do Mês */}
        <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 shadow-xl col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
            Gastos no Mês
          </span>
          <p className="mt-1 text-lg font-black text-white">
            {hideValues ? '••••••' : `R$ ${kpis.currentTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400 mt-1 block">
            Liquidado + Pendente
          </span>
        </div>

        {/* Total Efetivamente Pago */}
        <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 shadow-xl col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider block">
            Total Pago
          </span>
          <p className="mt-1 text-lg font-black text-emerald-400">
            {hideValues ? '••••••' : `R$ ${kpis.currentPaid.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-emerald-400/90 font-semibold mt-1 block">
            {kpis.paidPercent}% do total liquidado
          </span>
        </div>

        {/* Total Pendente a Pagar */}
        <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 shadow-xl col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-amber-400 uppercase tracking-wider block">
            A Pagar no Mês
          </span>
          <p className="mt-1 text-lg font-black text-amber-400">
            {hideValues ? '••••••' : `R$ ${kpis.currentPending.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-amber-400/90 font-medium mt-1 block">
            Dentro do vencimento
          </span>
        </div>

        {/* Total em Atraso */}
        <div
          onClick={() => onNavigateToTab && onNavigateToTab('contas_pagar')}
          className="cursor-pointer p-4 bg-slate-900 rounded-2xl border border-rose-500/30 hover:border-rose-500/60 shadow-xl col-span-2 sm:col-span-1 lg:col-span-1 transition-all"
        >
          <span className="text-[11px] font-semibold text-rose-400 uppercase tracking-wider flex items-center gap-1">
            <AlertTriangle className="w-3 h-3" />
            Em Atraso
          </span>
          <p className="mt-1 text-lg font-black text-rose-400">
            {hideValues ? '••••••' : `R$ ${kpis.currentOverdue.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-rose-400 font-semibold mt-1 block underline">
            Ver contas atrasadas →
          </span>
        </div>

        {/* Média Mensal */}
        <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 shadow-xl col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
            Média Mensal
          </span>
          <p className="mt-1 text-lg font-black text-white">
            {hideValues ? '••••••' : `R$ ${kpis.monthlyAvg.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400 mt-1 block">
            Últimos 6 meses
          </span>
        </div>

        {/* Comparativo Mês Anterior */}
        <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 shadow-xl col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
            Vs. Mês Anterior
          </span>
          <div className="mt-1 flex items-center gap-1">
            {kpis.percentChange <= 0 ? (
              <TrendingDown className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <TrendingUp className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <p className={`text-lg font-black ${kpis.percentChange <= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {Math.abs(kpis.percentChange).toFixed(1)}%
            </p>
          </div>
          <span className="text-[10px] text-slate-400 mt-1 block">
            {kpis.percentChange <= 0 ? 'Economia / Redução' : 'Aumento em relação a ant.'}
          </span>
        </div>
      </div>

      {/* 1B. Painel Integrado InfinitePay (Bruto x Taxas x Líquido Recebido) */}
      <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-4 shadow-xl" data-testid="financial-dashboard-infinitepay-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-400" />
              Painel Integrado InfinitePay — Bruto, Taxas &amp; Líquido Recebido
            </h4>
            <p className="text-xs text-slate-400">
              Separação entre Vendas (PDV), extratos CSV importados, recebimentos conciliados confirmados e movimentações pendentes/divergentes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={ipPeriodScope}
              onChange={(e) => setIpPeriodScope(e.target.value as any)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-semibold"
              aria-label="Período Painel InfinitePay"
            >
              <option value="todos">Todo o Histórico</option>
              <option value="mes">Mês Atual ({currentMonthKey})</option>
            </select>
            <select
              value={ipMethodFilter}
              onChange={(e) => setIpMethodFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-semibold"
              aria-label="Modalidade Painel InfinitePay"
            >
              <option value="todas">Todas Modalidades</option>
              <option value="credit">Crédito</option>
              <option value="debit">Débito</option>
              <option value="pix">PIX</option>
              <option value="money">Dinheiro</option>
            </select>
            <select
              value={ipStatusFilter}
              onChange={(e) => setIpStatusFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-semibold"
              aria-label="Situação Painel InfinitePay"
            >
              <option value="todos">Todas Situações</option>
              <option value="conciliado_auto">Conciliado (Auto)</option>
              <option value="conciliado_manual">Conciliado (Manual)</option>
              <option value="pendente">Pendente</option>
              <option value="divergente">Divergente</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <span className="text-[10px] font-bold uppercase text-blue-300 block">Vendas PDV (Bruto Original)</span>
            <strong className="text-base font-black text-white mt-1 block">{fmtMoney(ipIntegrated.pdv.validGrossTotal)}</strong>
            <span className="text-[10px] text-slate-400">
              {ipIntegrated.pdv.validSalesCount} venda(s) • Est. taxas PDV: {fmtMoney(ipIntegrated.pdv.estimatedFeeTotal)}
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <span className="text-[10px] font-bold uppercase text-slate-300 block">Bruto Processado (CSV)</span>
            <strong className="text-base font-black text-white mt-1 block">{fmtMoney(ipIntegrated.imported.grossProcessed)}</strong>
            <span className="text-[10px] text-slate-400">
              {ipIntegrated.imported.totalCount} mov. (Banking: {ipIntegrated.imported.byOrigin.banking.count} | PDV: {ipIntegrated.imported.byOrigin.pdv.count})
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-amber-500/25">
            <span className="text-[10px] font-bold uppercase text-amber-300 block">Taxas Efetivas (CSV)</span>
            <strong className="text-base font-black text-amber-300 mt-1 block">{fmtMoney(ipIntegrated.imported.effectiveFees)}</strong>
            <span className="text-[10px] text-slate-400">
              Taxa média: {ipIntegrated.imported.weightedEffectiveFeePercent.toFixed(2)}% • Dif. est×real: {fmtMoney(ipIntegrated.reconciliation.feeComparison.feeDiffTotal, true)}
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-emerald-500/25">
            <span className="text-[10px] font-bold uppercase text-emerald-300 block">Líquido Recebido (Conciliado)</span>
            <strong className="text-base font-black text-emerald-400 mt-1 block">{fmtMoney(ipIntegrated.reconciliation.reconciled.netTotal)}</strong>
            <span className="text-[10px] text-slate-400">
              {ipIntegrated.reconciliation.reconciled.count} conciliada(s) confirmada(s)
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-rose-500/25">
            <span className="text-[10px] font-bold uppercase text-rose-300 block">Pendentes &amp; Divergentes</span>
            <strong className="text-base font-black text-amber-300 mt-1 block">{fmtMoney(ipIntegrated.reconciliation.pending.grossTotal)}</strong>
            <span className="text-[10px] text-slate-400">
              {ipIntegrated.reconciliation.pending.count} pend. (não confirm.) • {ipIntegrated.reconciliation.divergent.count} div.
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-800 font-bold text-slate-300 text-[11px]">
              Comparativo por Modalidade (PDV × CSV)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-slate-950 text-slate-400">
                  <tr>
                    <th className="py-1.5 px-2.5">Modalidade</th>
                    <th className="py-1.5 px-2.5 text-right">PDV Bruto</th>
                    <th className="py-1.5 px-2.5 text-right">CSV Bruto</th>
                    <th className="py-1.5 px-2.5 text-right">Taxa Real</th>
                    <th className="py-1.5 px-2.5 text-right">CSV Líquido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {ipIntegrated.byMethodComparison.map((row) => (
                    <tr key={row.method}>
                      <td className="py-1.5 px-2.5 font-semibold text-white whitespace-nowrap">{row.label}</td>
                      <td className="py-1.5 px-2.5 text-right text-slate-300 whitespace-nowrap">{fmtMoney(row.pdvGrossTotal)}</td>
                      <td className="py-1.5 px-2.5 text-right text-slate-200 whitespace-nowrap">{fmtMoney(row.csvGrossTotal)}</td>
                      <td className="py-1.5 px-2.5 text-right text-amber-300 whitespace-nowrap">{fmtMoney(row.csvFeeTotal)}</td>
                      <td className="py-1.5 px-2.5 text-right text-emerald-400 font-bold whitespace-nowrap">{fmtMoney(row.csvNetTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/50 overflow-hidden flex flex-col justify-between">
            <div>
              <div className="px-3 py-2 border-b border-slate-800 font-bold text-slate-300 text-[11px]">
                Histórico Mensal (Conciliados × Pendentes)
              </div>
              <div className="overflow-x-auto max-h-40 overflow-y-auto">
                <table className="w-full text-[11px] text-left">
                  <thead className="bg-slate-950 text-slate-400">
                    <tr>
                      <th className="py-1.5 px-2.5">Período</th>
                      <th className="py-1.5 px-2.5 text-right">Conciliado Líq.</th>
                      <th className="py-1.5 px-2.5 text-right">Taxas CSV</th>
                      <th className="py-1.5 px-2.5 text-right">Pendentes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {ipIntegrated.byPeriodHistory.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-3 text-center text-slate-500">Sem movimentações registradas no filtro atual.</td>
                      </tr>
                    ) : (
                      ipIntegrated.byPeriodHistory.slice(0, 6).map((p) => (
                        <tr key={p.period}>
                          <td className="py-1.5 px-2.5 font-mono text-white whitespace-nowrap">{p.period}</td>
                          <td className="py-1.5 px-2.5 text-right text-emerald-400 font-bold whitespace-nowrap">{fmtMoney(p.reconciledNetTotal)} ({p.reconciledCount})</td>
                          <td className="py-1.5 px-2.5 text-right text-amber-300 whitespace-nowrap">{fmtMoney(p.csvFeeTotal)}</td>
                          <td className="py-1.5 px-2.5 text-right text-slate-300 whitespace-nowrap">{fmtMoney(p.pendingGrossTotal)} ({p.pendingCount})</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="px-3 py-2 border-t border-slate-800 flex flex-wrap items-center justify-end gap-3 text-[11px]">
              {onNavigateToTab && (
                <button
                  type="button"
                  onClick={() => onNavigateToTab('conciliacao_infinitepay')}
                  className="text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-1"
                >
                  Abrir Conciliação InfinitePay <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              {canViewReports && onOpenGeneralReport && (
                <button
                  type="button"
                  onClick={onOpenGeneralReport}
                  className="text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1"
                >
                  Abrir DRE Geral <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Grid de Gráficos: Linha 1 (Evolução Mensal + Donut Categoria) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Gráfico A: Evolução Mensal (Colunas SVG Nativas) */}
        <div className="lg:col-span-2 bg-slate-900 p-5 rounded-2xl border border-slate-800 shadow-xl flex flex-col justify-between">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <BarChart2 className="w-4 h-4 text-blue-400" />
                Evolução Mensal de Gastos
              </h4>
              <p className="text-xs text-slate-400">
                Histórico de compromissos pagos vs. pendentes
              </p>
            </div>

            <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 p-1 rounded-xl text-xs font-semibold shrink-0">
              <button
                onClick={() => setSelectedPeriodMonths(6)}
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  selectedPeriodMonths === 6
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                6 Meses
              </button>
              <button
                onClick={() => setSelectedPeriodMonths(12)}
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  selectedPeriodMonths === 12
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                12 Meses
              </button>
            </div>
          </div>

          {/* Gráfico de Barras Nativas sem distorção de texto */}
          <div className="pt-4 select-none">
            <div className="relative h-48 w-full">
              {/* Linhas de Grade Horizontais (apenas linhas vetoriais com stroke uniforme) */}
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 w-full h-full"
                viewBox="0 0 100 170"
                preserveAspectRatio="none"
              >
                <line x1="0" y1="20" x2="100" y2="20" className="app-chart-gridline" vectorEffect="non-scaling-stroke" strokeDasharray="3 3" strokeWidth="1" />
                <line x1="0" y1="70" x2="100" y2="70" className="app-chart-gridline" vectorEffect="non-scaling-stroke" strokeDasharray="3 3" strokeWidth="1" />
                <line x1="0" y1="120" x2="100" y2="120" className="app-chart-gridline" vectorEffect="non-scaling-stroke" strokeDasharray="3 3" strokeWidth="1" />
                <line x1="0" y1="170" x2="100" y2="170" className="app-chart-baseline" vectorEffect="non-scaling-stroke" strokeWidth="1" />
              </svg>

              {/* Barras proporcionais + tooltip HTML nítido */}
              <div
                className={`relative z-10 grid h-full items-end px-1 sm:px-2 ${
                  selectedPeriodMonths === 12 ? 'grid-cols-12 gap-1 sm:gap-2' : 'grid-cols-6 gap-2 sm:gap-4'
                }`}
              >
                {monthlyEvolution.list.map((m) => {
                  const max = monthlyEvolution.maxVal;
                  const totalPct = max > 0 ? Math.min(88.2, Math.max(0, (m.total / max) * 88.2)) : 0;

                  return (
                    <div
                      key={m.key}
                      className="group relative flex h-full flex-col items-center justify-end"
                    >
                      {/* Tooltip de valor acima da barra (HTML sem escala SVG) */}
                      {m.total > 0 && (
                        <div
                          className="app-chart-tooltip pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1.5 z-20 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-bold shadow-md opacity-0 group-hover:opacity-100 transition-opacity app-chart-value"
                          style={{ bottom: `${Math.max(totalPct, 4)}%` }}
                        >
                          {hideValues
                            ? '••••'
                            : `R$ ${m.total.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`}
                        </div>
                      )}

                      {/* Barra SVG nativa por coluna (sem texto no SVG) */}
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 32 170"
                        preserveAspectRatio="none"
                        className={`h-full transition-all ${
                          selectedPeriodMonths === 12 ? 'w-4 sm:w-6 md:w-7' : 'w-6 sm:w-8'
                        }`}
                      >
                        {(() => {
                          const totalHeight = max > 0 ? Math.min(150, (m.total / max) * 150) : 0;
                          const paidHeight = max > 0 ? Math.min(150, (m.paid / max) * 150) : 0;
                          const pendingHeight = Math.max(0, totalHeight - paidHeight);
                          const yBase = 170;
                          const yPaid = yBase - paidHeight;
                          const yPending = yPaid - pendingHeight;
                          return (
                            <>
                              {pendingHeight > 0 && (
                                <rect
                                  x="0"
                                  y={yPending}
                                  width="32"
                                  height={pendingHeight}
                                  rx="3"
                                  className="fill-amber-400 transition-opacity group-hover:opacity-85"
                                />
                              )}
                              {paidHeight > 0 && (
                                <rect
                                  x="0"
                                  y={yPaid}
                                  width="32"
                                  height={paidHeight}
                                  rx={pendingHeight > 0 ? '0' : '3'}
                                  className="fill-blue-600 transition-opacity group-hover:opacity-85"
                                />
                              )}
                            </>
                          );
                        })()}
                      </svg>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Rótulos do Eixo X em HTML 1:1 (nunca achatados) */}
            <div
              className={`grid pt-2.5 px-1 sm:px-2 ${
                selectedPeriodMonths === 12 ? 'grid-cols-12 gap-1 sm:gap-2' : 'grid-cols-6 gap-2 sm:gap-4'
              }`}
            >
              {monthlyEvolution.list.map((m) => {
                const [monthPart, yearPart] = m.label.split('/');
                return (
                  <div key={`${m.key}-label`} className="text-center min-w-0">
                    {selectedPeriodMonths === 12 ? (
                      <span className="app-chart-axis-label block text-[11px] sm:text-xs text-slate-400">
                        <span className="hidden sm:inline">{m.label}</span>
                        <span className="sm:hidden block leading-tight">{monthPart}</span>
                        <span className="sm:hidden block text-[10px] opacity-80 leading-tight">/{yearPart}</span>
                      </span>
                    ) : (
                      <span className="app-chart-axis-label block text-[11px] sm:text-xs text-slate-400 truncate">
                        {m.label}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Legenda do Gráfico */}
          <div className="flex items-center justify-center gap-6 pt-3 mt-1 border-t border-slate-800 text-xs">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-blue-600 shrink-0" />
              <span className="text-slate-300 font-semibold">Pago / Liquidado</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-amber-400 shrink-0" />
              <span className="text-slate-300 font-semibold">Pendente / Agendado</span>
            </div>
          </div>
        </div>

        {/* Gráfico B: Despesas por Categoria (Rosca / Donut SVG) */}
        <div className="bg-slate-900 p-5 rounded-2xl border border-slate-800 shadow-xl flex flex-col justify-between">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <PieChartIcon className="w-4 h-4 text-indigo-400" />
              Gastos por Categoria
            </h4>
            <p className="text-xs text-slate-400">
              Distribuição percentual deste mês
            </p>
          </div>

          {/* Donut Chart SVG */}
          <div className="py-4 flex flex-col items-center justify-center relative">
            <svg width="160" height="160" viewBox="0 0 160 160" shapeRendering="geometricPrecision" className="transform -rotate-90">
              <circle
                cx="80"
                cy="80"
                r="60"
                className="app-chart-donut-track"
                strokeWidth="20"
                fill="transparent"
              />
              {categoryData.items.reduce<{ elements: React.ReactNode[]; accumulatedPercent: number }>(
                (acc, cat) => {
                  const circumference = 2 * Math.PI * 60; // ~376.99
                  const strokeLength = (cat.percent / 100) * circumference;
                  const strokeOffset = (acc.accumulatedPercent / 100) * circumference;

                  acc.elements.push(
                    <circle
                      key={cat.catId}
                      cx="80"
                      cy="80"
                      r="60"
                      stroke={cat.color}
                      strokeWidth="20"
                      strokeDasharray={`${strokeLength} ${circumference}`}
                      strokeDashoffset={-strokeOffset}
                      fill="transparent"
                      className="transition-all hover:opacity-80"
                    />
                  );
                  acc.accumulatedPercent += cat.percent;
                  return acc;
                },
                { elements: [], accumulatedPercent: 0 }
              ).elements}
            </svg>

            {/* Centro do Donut */}
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-[11px] uppercase font-bold tracking-wider text-slate-400">Total</span>
              <span className="text-base font-extrabold text-white app-chart-value">
                {hideValues ? '••••••' : `R$ ${categoryData.totalAll.toFixed(0)}`}
              </span>
            </div>
          </div>

          {/* Lista das 4 principais categorias */}
          <div className="space-y-2 text-xs pt-2.5 border-t border-slate-800">
            {categoryData.items.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-1">Sem despesas lançadas neste mês</p>
            ) : (
              categoryData.items.slice(0, 4).map((c) => (
                <div key={c.catId} className="flex items-center justify-between gap-2 py-0.5">
                  <div className="flex items-center gap-2 overflow-hidden">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                    <span className="text-slate-300 font-semibold truncate max-w-[140px] sm:max-w-[165px]">
                      {c.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-right shrink-0 app-chart-value">
                    <span className="font-bold text-white">
                      {c.percent.toFixed(0)}%
                    </span>
                    <span className="text-xs font-medium text-slate-400">
                      ({hideValues ? '••' : `R$ ${c.amount.toFixed(0)}`})
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* 3. Grid de Gráficos: Linha 2 (Formas de Pagamento + Previsão 30/60/90 dias) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Gráfico C: Formas de Pagamento */}
        <div className="bg-slate-900 p-5 rounded-2xl border border-slate-800 shadow-xl flex flex-col justify-between">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-400" />
              Distribuição por Meio de Pagamento
            </h4>
            <p className="text-xs text-slate-400">
              Canais financeiros utilizados nos gastos deste mês
            </p>
          </div>

          {/* Barra Horizontal Colorida Proporcional */}
          <div className="my-5">
            <div className="h-3.5 rounded-full overflow-hidden flex bg-slate-950 border border-slate-800">
              {paymentMethodsData.map((pm) => (
                <div
                  key={pm.method}
                  style={{ width: `${pm.percent}%`, backgroundColor: pm.color }}
                  className="h-full transition-all hover:opacity-85"
                  title={`${pm.method}: ${pm.percent.toFixed(1)}%`}
                />
              ))}
            </div>
          </div>

          {/* Lista com porcentagens e valores */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            {paymentMethodsData.slice(0, 6).map((pm) => (
              <div key={pm.method} className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-950/80 border border-slate-800">
                <div className="flex items-center gap-1.5 overflow-hidden">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: pm.color }} />
                  <span className="font-semibold text-slate-300 truncate text-xs">
                    {pm.method}
                  </span>
                </div>
                <span className="font-bold text-white text-xs shrink-0 app-chart-value">
                  {pm.percent.toFixed(0)}%
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Gráfico D: Linha do Tempo de Compromissos Futuros (30, 60, 90+ dias) */}
        <div className="bg-slate-900 p-5 rounded-2xl border border-slate-800 shadow-xl flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-purple-400" />
                Compromissos Futuros (30 / 60 / 90 dias)
              </h4>
              <p className="text-xs text-slate-400">
                Previsão de saída de caixa para as próximas contas a vencer
              </p>
            </div>
            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/20 shrink-0 app-chart-value">
              Total: {hideValues ? '••••••' : `R$ ${futureCommitments.totalFuture.toFixed(2)}`}
            </span>
          </div>

          {/* 4 Blocos de Horizonte Temporal */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 my-4">
            {/* Próximos 30 dias */}
            <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/20 text-center">
              <span className="text-[10.5px] xl:text-[11px] font-bold text-purple-400 uppercase tracking-tight whitespace-nowrap block">
                Até 30 dias
              </span>
              <p className="text-base font-extrabold text-white mt-1 app-chart-value">
                {hideValues ? '••••••' : `R$ ${futureCommitments.next30.toFixed(0)}`}
              </p>
            </div>

            {/* 31 a 60 dias */}
            <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-center">
              <span className="text-[10.5px] xl:text-[11px] font-bold text-blue-400 uppercase tracking-tight whitespace-nowrap block">
                31 a 60 dias
              </span>
              <p className="text-base font-extrabold text-white mt-1 app-chart-value">
                {hideValues ? '••••••' : `R$ ${futureCommitments.next60.toFixed(0)}`}
              </p>
            </div>

            {/* 61 a 90 dias */}
            <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-center">
              <span className="text-[10.5px] xl:text-[11px] font-bold text-indigo-400 uppercase tracking-tight whitespace-nowrap block">
                61 a 90 dias
              </span>
              <p className="text-base font-extrabold text-white mt-1 app-chart-value">
                {hideValues ? '••••••' : `R$ ${futureCommitments.next90.toFixed(0)}`}
              </p>
            </div>

            {/* Acima de 90 dias */}
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-center">
              <span className="text-[10.5px] xl:text-[11px] font-bold text-slate-400 uppercase tracking-tight whitespace-nowrap block">
                Acima de 90 d
              </span>
              <p className="text-base font-extrabold text-white mt-1 app-chart-value">
                {hideValues ? '••••••' : `R$ ${futureCommitments.over90.toFixed(0)}`}
              </p>
            </div>
          </div>

          {/* Dica de Gestão */}
          <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 flex items-center justify-between gap-3 text-xs">
            <span className="text-slate-400 font-medium">
              Controle contas parceladas e despesas fixas com antecedência.
            </span>
            <button
              onClick={() => onNavigateToTab && onNavigateToTab('contas_pagar')}
              className="text-blue-400 hover:text-blue-300 font-semibold flex items-center gap-1 shrink-0 transition-colors"
            >
              Abrir Contas a Pagar
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
