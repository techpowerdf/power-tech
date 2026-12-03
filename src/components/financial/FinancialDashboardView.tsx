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
import { Expense } from '../../types';
import { DEFAULT_EXPENSE_CATEGORIES } from '../../views/ExpensesView';
import { getTodayIsoDateLocal } from '../../utils/receivableHelpers';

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
  hideValues?: boolean;
  onNavigateToTab?: (tab: 'despesas' | 'contas_pagar' | 'recorrentes' | 'relatorios') => void;
}

export const FinancialDashboardView: React.FC<FinancialDashboardViewProps> = ({
  expenses = [],
  hideValues = false,
  onNavigateToTab
}) => {
  const [selectedPeriodMonths, setSelectedPeriodMonths] = useState<6 | 12>(6);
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
        const catDef = DEFAULT_EXPENSE_CATEGORIES.find((c) => c.id === catId);
        const percent = totalAll > 0 ? (amount / totalAll) * 100 : 0;
        return {
          catId,
          label: catDef?.label || catId,
          amount,
          percent,
          color: categoryColorMap[catId] || '#94a3b8'
        };
      })
      .sort((a, b) => b.amount - a.amount);

    return { items, totalAll };
  }, [expenses, currentMonthKey]);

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

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* 1. 6 Indicadores / Cards Executivos */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {/* Total do Mês */}
        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
            Gastos no Mês
          </span>
          <p className="mt-1 text-lg font-black text-slate-900 dark:text-white">
            {hideValues ? '••••••' : `R$ ${kpis.currentTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400 mt-1 block">
            Liquidado + Pendente
          </span>
        </div>

        {/* Total Efetivamente Pago */}
        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block">
            Total Pago
          </span>
          <p className="mt-1 text-lg font-black text-emerald-600 dark:text-emerald-400">
            {hideValues ? '••••••' : `R$ ${kpis.currentPaid.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-emerald-600 font-semibold mt-1 block">
            {kpis.paidPercent}% do total liquidado
          </span>
        </div>

        {/* Total Pendente a Pagar */}
        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider block">
            A Pagar no Mês
          </span>
          <p className="mt-1 text-lg font-black text-amber-600 dark:text-amber-400">
            {hideValues ? '••••••' : `R$ ${kpis.currentPending.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-amber-600 font-medium mt-1 block">
            Dentro do vencimento
          </span>
        </div>

        {/* Total em Atraso */}
        <div
          onClick={() => onNavigateToTab && onNavigateToTab('contas_pagar')}
          className="cursor-pointer p-4 bg-white dark:bg-slate-900 rounded-2xl border border-rose-200 dark:border-rose-900/60 shadow-sm col-span-2 sm:col-span-1 lg:col-span-1 hover:border-rose-400 transition-all"
        >
          <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 uppercase tracking-wider flex items-center gap-1">
            <AlertTriangle className="w-3 h-3" />
            Em Atraso
          </span>
          <p className="mt-1 text-lg font-black text-rose-600 dark:text-rose-400">
            {hideValues ? '••••••' : `R$ ${kpis.currentOverdue.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-rose-600 font-semibold mt-1 block underline">
            Ver contas atrasadas →
          </span>
        </div>

        {/* Média Mensal */}
        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
            Média Mensal
          </span>
          <p className="mt-1 text-lg font-black text-slate-800 dark:text-slate-100">
            {hideValues ? '••••••' : `R$ ${kpis.monthlyAvg.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400 mt-1 block">
            Últimos 6 meses
          </span>
        </div>

        {/* Comparativo Mês Anterior */}
        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm col-span-2 sm:col-span-1 lg:col-span-1">
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
            Vs. Mês Anterior
          </span>
          <div className="mt-1 flex items-center gap-1">
            {kpis.percentChange <= 0 ? (
              <TrendingDown className="w-4 h-4 text-emerald-500 shrink-0" />
            ) : (
              <TrendingUp className="w-4 h-4 text-rose-500 shrink-0" />
            )}
            <p className={`text-lg font-black ${kpis.percentChange <= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {Math.abs(kpis.percentChange).toFixed(1)}%
            </p>
          </div>
          <span className="text-[10px] text-slate-400 mt-1 block">
            {kpis.percentChange <= 0 ? 'Economia / Redução' : 'Aumento em relação a ant.'}
          </span>
        </div>
      </div>

      {/* 2. Grid de Gráficos: Linha 1 (Evolução Mensal + Donut Categoria) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Gráfico A: Evolução Mensal (Colunas SVG Nativas) */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <BarChart2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Evolução Mensal de Gastos
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Histórico de compromissos pagos vs. pendentes
              </p>
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold">
              <button
                onClick={() => setSelectedPeriodMonths(6)}
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  selectedPeriodMonths === 6
                    ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                6 Meses
              </button>
              <button
                onClick={() => setSelectedPeriodMonths(12)}
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  selectedPeriodMonths === 12
                    ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                12 Meses
              </button>
            </div>
          </div>

          {/* Gráfico SVG de Barras Nativas */}
          <div className="h-56 w-full pt-4">
            <svg className="w-full h-full overflow-visible" viewBox="0 0 500 200" preserveAspectRatio="none">
              {/* Linhas de Grade Horizontais */}
              <line x1="0" y1="20" x2="500" y2="20" stroke="currentColor" className="text-slate-100 dark:text-slate-800" strokeDasharray="3 3" />
              <line x1="0" y1="70" x2="500" y2="70" stroke="currentColor" className="text-slate-100 dark:text-slate-800" strokeDasharray="3 3" />
              <line x1="0" y1="120" x2="500" y2="120" stroke="currentColor" className="text-slate-100 dark:text-slate-800" strokeDasharray="3 3" />
              <line x1="0" y1="170" x2="500" y2="170" stroke="currentColor" className="text-slate-200 dark:text-slate-700" />

              {monthlyEvolution.list.map((m, idx) => {
                const totalBars = monthlyEvolution.list.length;
                const slotWidth = 500 / totalBars;
                const barWidth = Math.min(slotWidth * 0.5, 28);
                const x = idx * slotWidth + (slotWidth - barWidth) / 2;

                const max = monthlyEvolution.maxVal;
                const totalHeight = (m.total / max) * 150;
                const paidHeight = (m.paid / max) * 150;
                const pendingHeight = (m.pending / max) * 150;

                const yBase = 170;
                const yPaid = yBase - paidHeight;
                const yPending = yPaid - pendingHeight;

                return (
                  <g key={m.key} className="group">
                    {/* Barra de Pendente (Topo âmbar) */}
                    {pendingHeight > 0 && (
                      <rect
                        x={x}
                        y={yPending}
                        width={barWidth}
                        height={pendingHeight}
                        rx="3"
                        className="fill-amber-400 transition-all hover:opacity-80"
                      />
                    )}

                    {/* Barra de Pago (Base azul/emerald) */}
                    {paidHeight > 0 && (
                      <rect
                        x={x}
                        y={yPaid}
                        width={barWidth}
                        height={paidHeight}
                        rx={pendingHeight > 0 ? '0' : '3'}
                        className="fill-blue-600 transition-all hover:opacity-80"
                      />
                    )}

                    {/* Rótulo do Eixo X */}
                    <text
                      x={x + barWidth / 2}
                      y={188}
                      textAnchor="middle"
                      className="text-[10px] font-medium fill-slate-400 dark:fill-slate-500"
                    >
                      {m.label}
                    </text>

                    {/* Valor acima da barra em hover/estático */}
                    {m.total > 0 && (
                      <text
                        x={x + barWidth / 2}
                        y={yBase - totalHeight - 5}
                        textAnchor="middle"
                        className="text-[9px] font-bold fill-slate-700 dark:fill-slate-300 opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        {hideValues ? '••' : `R$ ${m.total.toFixed(0)}`}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Legenda do Gráfico */}
          <div className="flex items-center justify-center gap-6 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-blue-600" />
              <span className="text-slate-600 dark:text-slate-400 font-medium">Pago / Liquidado</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-amber-400" />
              <span className="text-slate-600 dark:text-slate-400 font-medium">Pendente / Agendado</span>
            </div>
          </div>
        </div>

        {/* Gráfico B: Despesas por Categoria (Rosca / Donut SVG) */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div>
            <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <PieChartIcon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              Gastos por Categoria
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Distribuição percentual deste mês
            </p>
          </div>

          {/* Donut Chart SVG */}
          <div className="py-4 flex flex-col items-center justify-center relative">
            <svg width="160" height="160" viewBox="0 0 160 160" className="transform -rotate-90">
              <circle
                cx="80"
                cy="80"
                r="60"
                className="stroke-slate-100 dark:stroke-slate-800"
                strokeWidth="20"
                fill="transparent"
              />
              {categoryData.items.reduce<{ elements: React.ReactNode[]; accumulatedPercent: number }>(
                (acc, cat, idx) => {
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
              <span className="text-[10px] uppercase font-bold text-slate-400">Total</span>
              <span className="text-sm font-black text-slate-900 dark:text-white">
                {hideValues ? '••••••' : `R$ ${categoryData.totalAll.toFixed(0)}`}
              </span>
            </div>
          </div>

          {/* Lista das 4 principais categorias */}
          <div className="space-y-1.5 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
            {categoryData.items.slice(0, 4).map((c) => (
              <div key={c.catId} className="flex items-center justify-between py-0.5">
                <div className="flex items-center gap-2 overflow-hidden">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                  <span className="text-slate-600 dark:text-slate-300 font-medium truncate max-w-[130px]">
                    {c.label}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-right">
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {c.percent.toFixed(0)}%
                  </span>
                  <span className="text-[11px] text-slate-400">
                    ({hideValues ? '••' : `R$ ${c.amount.toFixed(0)}`})
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 3. Grid de Gráficos: Linha 2 (Formas de Pagamento + Previsão 30/60/90 dias) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Gráfico C: Formas de Pagamento */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div>
            <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Distribuição por Meio de Pagamento
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Canais financeiros utilizados nos gastos deste mês
            </p>
          </div>

          {/* Barra Horizontal Colorida Proporcional */}
          <div className="my-5">
            <div className="h-4 rounded-full overflow-hidden flex bg-slate-100 dark:bg-slate-800">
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
              <div key={pm.method} className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-700/50">
                <div className="flex items-center gap-1.5 overflow-hidden">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: pm.color }} />
                  <span className="font-semibold text-slate-700 dark:text-slate-300 truncate text-[11px]">
                    {pm.method}
                  </span>
                </div>
                <span className="font-bold text-slate-900 dark:text-white text-[11px]">
                  {pm.percent.toFixed(0)}%
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Gráfico D: Linha do Tempo de Compromissos Futuros (30, 60, 90+ dias) */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Clock className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                Compromissos Futuros (30 / 60 / 90 dias)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Previsão de saída de caixa para as próximas contas a vencer
              </p>
            </div>
            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-purple-500/10 text-purple-700 dark:text-purple-300">
              Total: {hideValues ? '••••••' : `R$ ${futureCommitments.totalFuture.toFixed(2)}`}
            </span>
          </div>

          {/* 4 Blocos de Horizonte Temporal */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 my-4">
            {/* Próximos 30 dias */}
            <div className="p-3 rounded-xl bg-purple-500/5 border border-purple-500/20 text-center">
              <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400 uppercase tracking-wider block">
                Até 30 dias
              </span>
              <p className="text-base font-black text-slate-900 dark:text-white mt-1">
                {hideValues ? '••••••' : `R$ ${futureCommitments.next30.toFixed(0)}`}
              </p>
            </div>

            {/* 31 a 60 dias */}
            <div className="p-3 rounded-xl bg-blue-500/5 border border-blue-500/20 text-center">
              <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider block">
                31 a 60 dias
              </span>
              <p className="text-base font-black text-slate-900 dark:text-white mt-1">
                {hideValues ? '••••••' : `R$ ${futureCommitments.next60.toFixed(0)}`}
              </p>
            </div>

            {/* 61 a 90 dias */}
            <div className="p-3 rounded-xl bg-indigo-500/5 border border-indigo-500/20 text-center">
              <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider block">
                61 a 90 dias
              </span>
              <p className="text-base font-black text-slate-900 dark:text-white mt-1">
                {hideValues ? '••••••' : `R$ ${futureCommitments.next90.toFixed(0)}`}
              </p>
            </div>

            {/* Acima de 90 dias */}
            <div className="p-3 rounded-xl bg-slate-500/5 border border-slate-500/20 text-center">
              <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                Acima de 90 d
              </span>
              <p className="text-base font-black text-slate-900 dark:text-white mt-1">
                {hideValues ? '••••••' : `R$ ${futureCommitments.over90.toFixed(0)}`}
              </p>
            </div>
          </div>

          {/* Dica de Gestão */}
          <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between text-xs">
            <span className="text-slate-600 dark:text-slate-400 font-medium">
              Controle contas parceladas e despesas fixas com antecedência.
            </span>
            <button
              onClick={() => onNavigateToTab && onNavigateToTab('contas_pagar')}
              className="text-blue-600 hover:text-blue-700 font-semibold flex items-center gap-1 shrink-0"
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
