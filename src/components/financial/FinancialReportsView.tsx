import React, { useState, useMemo } from 'react';
import {
  FileText,
  Download,
  Printer,
  Calendar,
  Filter,
  Search,
  DollarSign,
  Building2,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ArrowUpDown,
  CreditCard
} from 'lucide-react';
import { Expense, InfinitePayImportedTransaction, Sale, StoreSettings } from '../../types';
import { findExpenseCategoryDef, resolveExpenseCategories } from '../../views/ExpensesView';
import { COST_CENTERS } from './ExpenseModal';
import { getTodayIsoDateLocal } from '../../utils/receivableHelpers';
import {
  buildClientInfinitePayIntegratedSnapshot,
  buildInfinitePayExecutiveCsvContent
} from '../../utils/infinitePayDreHelpers';

interface FinancialReportsViewProps {
  expenses: Expense[];
  sales?: Sale[];
  infinitePayTransactions?: InfinitePayImportedTransaction[];
  storeSettings?: StoreSettings;
  hideValues?: boolean;
}

export const FinancialReportsView: React.FC<FinancialReportsViewProps> = ({
  expenses = [],
  sales = [],
  infinitePayTransactions = [],
  storeSettings,
  hideValues = false
}) => {
  const now = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => getTodayIsoDateLocal(now), [now]);
  const currentMonthStr = useMemo(() => todayStr.substring(0, 7), [todayStr]);

  // Filters State
  const [periodType, setPeriodType] = useState<'mes' | 'ano' | 'personalizado'>('mes');
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);
  const [selectedYear, setSelectedYear] = useState<string>(() => todayStr.substring(0, 4));
  const [startDate, setStartDate] = useState<string>(() => `${currentMonthStr}-01`);
  const [endDate, setEndDate] = useState<string>(todayStr);

  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [statusFilter, setStatusFilter] = useState<string>('todas');
  const [costCenterFilter, setCostCenterFilter] = useState<string>('todos');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [ipMethodFilter, setIpMethodFilter] = useState<string>('todas');
  const [ipReconciliationFilter, setIpReconciliationFilter] = useState<string>('todos');

  // Filtered expenses
  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      const expDate = (e.status === 'pago' && e.paidDate) ? e.paidDate : (e.dueDate || e.date || '');

      // Period filtering
      if (periodType === 'mes') {
        if (!expDate.startsWith(selectedMonth)) return false;
      } else if (periodType === 'ano') {
        if (!expDate.startsWith(selectedYear)) return false;
      } else if (periodType === 'personalizado') {
        if (startDate && expDate < startDate) return false;
        if (endDate && expDate > endDate) return false;
      }

      // Status filtering
      if (statusFilter !== 'todas') {
        if (e.status !== statusFilter) return false;
      }

      // Category filtering
      if (categoryFilter !== 'todas') {
        if (e.category !== categoryFilter) return false;
      }

      // Cost Center filtering
      if (costCenterFilter !== 'todos') {
        if (e.costCenter !== costCenterFilter) return false;
      }

      // Search term
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const mDesc = (e.description || '').toLowerCase().includes(term);
        const mSupp = (e.supplierName || '').toLowerCase().includes(term);
        const mNotes = (e.notes || '').toLowerCase().includes(term);
        if (!mDesc && !mSupp && !mNotes) return false;
      }

      return true;
    }).sort((a, b) => {
      const da = a.dueDate || a.date || '';
      const db = b.dueDate || b.date || '';
      return db.localeCompare(da);
    });
  }, [
    expenses,
    periodType,
    selectedMonth,
    selectedYear,
    startDate,
    endDate,
    statusFilter,
    categoryFilter,
    costCenterFilter,
    searchTerm
  ]);

  // Totals of filtered set
  const totals = useMemo(() => {
    let totalGeneral = 0;
    let totalPaid = 0;
    let totalPending = 0;

    filteredExpenses.forEach((e) => {
      const amt = Number(e.amount || 0);
      if (e.status !== 'cancelado') {
        totalGeneral += amt;
        if (e.status === 'pago') {
          totalPaid += Number(e.paidAmount !== undefined ? e.paidAmount : amt);
        } else {
          totalPending += amt;
        }
      }
    });

    return { totalGeneral, totalPaid, totalPending, count: filteredExpenses.length };
  }, [filteredExpenses]);

  const ipReportSnapshot = useMemo(() => {
    const resolvedStart =
      periodType === 'mes'
        ? `${selectedMonth}-01`
        : periodType === 'ano'
        ? `${selectedYear}-01-01`
        : startDate;
    const resolvedEnd =
      periodType === 'mes'
        ? `${selectedMonth}-31`
        : periodType === 'ano'
        ? `${selectedYear}-12-31`
        : endDate;
    return buildClientInfinitePayIntegratedSnapshot({
      sales,
      transactions: infinitePayTransactions,
      startDate: resolvedStart,
      endDate: resolvedEnd,
      methodFilter: ipMethodFilter,
      statusFilter: ipReconciliationFilter
    });
  }, [
    sales,
    infinitePayTransactions,
    periodType,
    selectedMonth,
    selectedYear,
    startDate,
    endDate,
    ipMethodFilter,
    ipReconciliationFilter
  ]);

  const handleExportInfinitePayCSV = () => {
    if (hideValues) return;
    const periodDesc =
      periodType === 'mes'
        ? selectedMonth
        : periodType === 'ano'
        ? selectedYear
        : `${startDate || 'Inicio'}_a_${endDate || 'Fim'}`;
    const csvContent = buildInfinitePayExecutiveCsvContent(ipReportSnapshot, periodDesc);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `relatorio_infinitepay_${periodType}_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const maskMoney = (v: number | null | undefined, forceSigned = false) => {
    if (hideValues) return '••••••';
    const n = Number(v || 0);
    const formatted = Math.abs(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (n < 0) return `- R$ ${formatted}`;
    if (forceSigned && n > 0) return `+ R$ ${formatted}`;
    return `R$ ${formatted}`;
  };

  // CSV Export for Excel (Semicolon + UTF-8 BOM)
  const handleExportCSV = () => {
    const BOM = '\uFEFF';
    const headers = [
      'Data Lançamento',
      'Data Vencimento',
      'Data Pagamento',
      'Status',
      'Categoria',
      'Subcategoria',
      'Descrição',
      'Fornecedor',
      'Centro de Custo',
      'Forma de Pagamento',
      'Valor Original (R$)',
      'Valor Pago (R$)',
      'Parcela',
      'Observações'
    ];

    const rows = filteredExpenses.map((e) => [
      e.date || '',
      e.dueDate || '',
      e.paidDate || '',
      (e.status || 'pago').toUpperCase(),
      e.category || '',
      e.subcategory || '',
      `"${(e.description || '').replace(/"/g, '""')}"`,
      `"${(e.supplierName || '').replace(/"/g, '""')}"`,
      e.costCenter || 'LOJA',
      e.paymentMethod || '',
      Number(e.amount || 0).toFixed(2).replace('.', ','),
      e.paidAmount !== undefined ? Number(e.paidAmount).toFixed(2).replace('.', ',') : '',
      e.isInstallment ? `${e.installmentNumber}/${e.totalInstallments}` : 'À Vista',
      `"${(e.notes || '').replace(/"/g, '""')}"`
    ]);

    const csvContent = BOM + [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `relatorio_financeiro_${periodType}_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Direct print layout
  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* Barra de Filtros do Relatório */}
      <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-3.5 shadow-xl print:hidden">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-400" />
              Relatórios e Extratos Financeiros
            </h4>
            <p className="text-xs text-slate-400">
              Filtre lançamentos por competência, status e centro de custo para auditoria e prestação de contas
            </p>
          </div>

          {/* Botões de Ação: CSV e Imprimir */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              onClick={handleExportCSV}
              disabled={filteredExpenses.length === 0}
              className="flex-1 sm:flex-initial h-9 px-3.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
              title="Exportar para Excel (CSV compatível com separador ponto-e-vírgula)"
            >
              <Download className="w-3.5 h-3.5 text-blue-400" />
              Exportar Excel
            </button>
            <button
              onClick={handlePrint}
              disabled={filteredExpenses.length === 0}
              className="flex-1 sm:flex-initial h-9 px-3.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-blue-600/30 flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimir Extrato
            </button>
          </div>
        </div>

        {/* Linha 1: Seletores de Período */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Tipo de Período
            </label>
            <select
              value={periodType}
              onChange={(e) => setPeriodType(e.target.value as any)}
              className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white font-semibold focus:outline-none focus:border-blue-500"
            >
              <option value="mes">Mensal</option>
              <option value="ano">Anual</option>
              <option value="personalizado">Personalizado (De/Até)</option>
            </select>
          </div>

          {periodType === 'mes' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                Mês de Referência
              </label>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white font-semibold focus:outline-none focus:border-blue-500"
              />
            </div>
          )}

          {periodType === 'ano' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                Ano de Referência
              </label>
              <input
                type="number"
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white font-semibold focus:outline-none focus:border-blue-500"
              />
            </div>
          )}

          {periodType === 'personalizado' && (
            <>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Data Inicial
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-9 px-2 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Data Final
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-9 px-2 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </>
          )}

          {/* Status */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Status do Pagamento
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white font-medium focus:outline-none focus:border-blue-500"
            >
              <option value="todas">Todos os Status</option>
              <option value="pago">Pagas (Liquidadas)</option>
              <option value="pendente">Pendentes</option>
              <option value="atrasado">Em Atraso / Vencidas</option>
              <option value="cancelado">Canceladas</option>
            </select>
          </div>
        </div>

        {/* Linha 2: Categoria, Centro de Custo e Busca */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-800">
          <div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-blue-500"
            >
              <option value="todas">Todas as Categorias</option>
              {resolveExpenseCategories(storeSettings).map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={costCenterFilter}
              onChange={(e) => setCostCenterFilter(e.target.value)}
              className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-blue-500"
            >
              <option value="todos">Todos Centros de Custo</option>
              {COST_CENTERS.map((cc) => (
                <option key={cc} value={cc}>
                  {cc}
                </option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filtrar por texto, fornecedor..."
              className="w-full h-9 pl-8 pr-3 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>
      </div>

      {/* Resumo do Relatório (Exibido no ecrã e na impressão) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 bg-slate-900 rounded-2xl border border-slate-800 shadow-xl">
          <span className="text-[10px] font-bold uppercase text-slate-400">Total do Período</span>
          <p className="text-base font-black text-white mt-0.5">
            {hideValues ? '••••••' : `R$ ${totals.totalGeneral.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400">{totals.count} lançamentos</span>
        </div>

        <div className="p-3.5 bg-slate-900 rounded-2xl border border-slate-800 shadow-xl">
          <span className="text-[10px] font-bold uppercase text-emerald-400">Total Pago</span>
          <p className="text-base font-black text-emerald-400 mt-0.5">
            {hideValues ? '••••••' : `R$ ${totals.totalPaid.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400">Baixadas no caixa</span>
        </div>

        <div className="p-3.5 bg-slate-900 rounded-2xl border border-slate-800 shadow-xl">
          <span className="text-[10px] font-bold uppercase text-amber-400">Total Pendente</span>
          <p className="text-base font-black text-amber-400 mt-0.5">
            {hideValues ? '••••••' : `R$ ${totals.totalPending.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400">A liquidar</span>
        </div>

        <div className="p-3.5 bg-slate-900 rounded-2xl border border-slate-800 shadow-xl">
          <span className="text-[10px] font-bold uppercase text-blue-400">Taxa de Liquidação</span>
          <p className="text-base font-black text-blue-400 mt-0.5">
            {totals.totalGeneral > 0 ? `${((totals.totalPaid / totals.totalGeneral) * 100).toFixed(0)}%` : '0%'}
          </p>
          <span className="text-[10px] text-slate-400">Percentual liquidado</span>
        </div>
      </div>

      {/* Tabela do Extrato Analítico */}
      <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden shadow-xl">
        {filteredExpenses.length === 0 ? (
          <div className="p-12 text-center">
            <FileText className="w-10 h-10 text-slate-700 mx-auto mb-3" />
            <h4 className="text-sm font-bold text-slate-300">
              Nenhum registro para os filtros selecionados
            </h4>
            <p className="text-xs text-slate-400 mt-1">
              Altere o período ou os critérios de busca para visualizar os lançamentos.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/80 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  <th className="py-2.5 px-3">Data</th>
                  <th className="py-2.5 px-3">Vencimento</th>
                  <th className="py-2.5 px-3">Descrição / Fornecedor</th>
                  <th className="py-2.5 px-3">Categoria</th>
                  <th className="py-2.5 px-3">Centro</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Valor Original</th>
                  <th className="py-2.5 px-3 text-right">Valor Pago</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredExpenses.map((exp) => (
                  <tr key={exp.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-2 px-3 whitespace-nowrap text-slate-400">
                      {exp.date ? new Date(exp.date + 'T12:00:00').toLocaleDateString('pt-BR') : '-'}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap text-slate-200 font-medium">
                      {exp.dueDate ? new Date(exp.dueDate + 'T12:00:00').toLocaleDateString('pt-BR') : '-'}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-semibold text-white">
                        {exp.description}
                        {exp.isInstallment && (
                          <span className="ml-1 text-[10px] font-bold text-purple-300">
                            ({exp.installmentNumber}/{exp.totalInstallments})
                          </span>
                        )}
                      </div>
                      {exp.supplierName && (
                        <div className="text-[11px] text-slate-400">
                          {exp.supplierName}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap text-slate-300">
                      {findExpenseCategoryDef(exp.category, storeSettings)?.label || exp.category}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap text-slate-400 text-[11px] uppercase">
                      {exp.costCenter || 'LOJA'}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        exp.status === 'pago'
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          : exp.status === 'atrasado'
                          ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                          : exp.status === 'cancelado'
                          ? 'bg-slate-800 text-slate-400 border-slate-700'
                          : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                      }`}>
                        {(exp.status || 'pago').toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap font-bold text-white">
                      {hideValues ? '••••••' : `R$ ${Number(exp.amount || 0).toFixed(2)}`}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap text-emerald-400 font-semibold">
                      {hideValues ? '••••••' : exp.status === 'pago' ? `R$ ${Number(exp.paidAmount !== undefined ? exp.paidAmount : exp.amount).toFixed(2)}` : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Relatório Integrado InfinitePay (Bruto x Taxas Reais x Líquido Recebido x Pendentes x Divergências) */}
      <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-4 shadow-xl" data-testid="financial-reports-infinitepay-section">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-400" />
              Relatório Consolidado InfinitePay (Recebimentos, Taxas &amp; Divergências)
            </h4>
            <p className="text-xs text-slate-400">
              Utiliza o período selecionado acima e permite filtrar modalidade e situação da conciliação InfinitePay.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs print:hidden">
            <select
              value={ipMethodFilter}
              onChange={(e) => setIpMethodFilter(e.target.value)}
              className="h-9 px-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white font-semibold"
              aria-label="Modalidade Relatório InfinitePay"
            >
              <option value="todas">Todas Modalidades</option>
              <option value="credit">Crédito</option>
              <option value="debit">Débito</option>
              <option value="pix">PIX</option>
              <option value="money">Dinheiro</option>
            </select>
            <select
              value={ipReconciliationFilter}
              onChange={(e) => setIpReconciliationFilter(e.target.value)}
              className="h-9 px-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white font-semibold"
              aria-label="Situação Relatório InfinitePay"
            >
              <option value="todos">Todas Situações</option>
              <option value="conciliado_auto">Conciliado (Auto)</option>
              <option value="conciliado_manual">Conciliado (Manual)</option>
              <option value="pendente">Pendente</option>
              <option value="divergente">Divergente</option>
            </select>
            <button
              type="button"
              onClick={handleExportInfinitePayCSV}
              disabled={hideValues}
              className="h-9 px-3.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 disabled:opacity-50"
              title={hideValues ? 'Desative Ocultar Valores para exportar CSV' : 'Exportar Relatório InfinitePay para CSV/Excel'}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar InfinitePay (CSV)</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <span className="text-[10px] font-bold uppercase text-blue-300 block">Faturamento Bruto (PDV)</span>
            <p className="text-base font-black text-white mt-0.5">{maskMoney(ipReportSnapshot.pdv.validGrossTotal)}</p>
            <span className="text-[10px] text-slate-400">
              {ipReportSnapshot.pdv.validSalesCount} venda(s) • Est. PDV: {maskMoney(ipReportSnapshot.pdv.estimatedFeeTotal)}
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <span className="text-[10px] font-bold uppercase text-amber-300 block">Taxas Reais (CSV)</span>
            <p className="text-base font-black text-amber-300 mt-0.5">{maskMoney(ipReportSnapshot.imported.effectiveFees)}</p>
            <span className="text-[10px] text-slate-400">
              Bruto CSV: {maskMoney(ipReportSnapshot.imported.grossProcessed)} • Dif. real-est: {maskMoney(ipReportSnapshot.reconciliation.feeComparison.feeDiffTotal, true)}
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <span className="text-[10px] font-bold uppercase text-emerald-300 block">Líquido Recebido (Conciliado)</span>
            <p className="text-base font-black text-emerald-400 mt-0.5">{maskMoney(ipReportSnapshot.reconciliation.reconciled.netTotal)}</p>
            <span className="text-[10px] text-slate-400">{ipReportSnapshot.reconciliation.reconciled.count} movimentação(ões)</span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <span className="text-[10px] font-bold uppercase text-rose-300 block">Pendentes &amp; Divergências</span>
            <p className="text-base font-black text-rose-300 mt-0.5">{maskMoney(ipReportSnapshot.reconciliation.pending.grossTotal)}</p>
            <span className="text-[10px] text-slate-400">
              {ipReportSnapshot.pendingTransactions.length} pendente(s) • {ipReportSnapshot.divergentTransactions.length} divergente(s)
            </span>
          </div>
        </div>

        {(ipReportSnapshot.divergentTransactions.length > 0 || ipReportSnapshot.pendingTransactions.length > 0) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="rounded-xl border border-rose-500/25 bg-slate-950/50 overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-800 font-bold text-rose-300 text-[11px]">
                Divergências de Conciliação ({ipReportSnapshot.divergentTransactions.length})
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-slate-800/70">
                {ipReportSnapshot.divergentTransactions.length === 0 ? (
                  <div className="p-3 text-slate-500 text-center">Nenhuma divergência no período.</div>
                ) : (
                  ipReportSnapshot.divergentTransactions.map((t) => (
                    <div key={t.id} className="p-2.5 flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-white">
                          {t.localDate} • {t.method.toUpperCase()} • {t.matchedSaleNumber ? `Venda #${t.matchedSaleNumber}` : t.nsu || 'Sem NSU'}
                        </div>
                        <div className="text-[10px] text-rose-300">
                          {(t.matchedSaleComparison?.divergenceReasons || []).join(' • ') || 'Divergência de conciliação'}
                        </div>
                      </div>
                      <div className="text-right whitespace-nowrap">
                        <div className="font-bold text-white">{maskMoney(t.grossAmount)}</div>
                        <div className="text-[10px] text-amber-300">Taxa: {maskMoney(t.feeAmount)}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-amber-500/25 bg-slate-950/50 overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-800 font-bold text-amber-300 text-[11px]">
                Movimentações Pendentes Não Confirmadas ({ipReportSnapshot.pendingTransactions.length})
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-slate-800/70">
                {ipReportSnapshot.pendingTransactions.length === 0 ? (
                  <div className="p-3 text-slate-500 text-center">Nenhuma pendência no período.</div>
                ) : (
                  ipReportSnapshot.pendingTransactions.slice(0, 25).map((t) => (
                    <div key={t.id} className="p-2.5 flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-white">
                          {t.localDate} • {t.origem.toUpperCase()} • {t.method.toUpperCase()} ({t.installments}x)
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {t.nsu ? `NSU: ${t.nsu}` : `ID: ${t.fingerprint.slice(0, 12)}`}
                        </div>
                      </div>
                      <div className="text-right whitespace-nowrap">
                        <div className="font-bold text-white">{maskMoney(t.grossAmount)}</div>
                        <div className="text-[10px] text-emerald-400">Líq.: {maskMoney(t.netAmount)}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
