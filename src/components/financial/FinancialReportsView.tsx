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
  ArrowUpDown
} from 'lucide-react';
import { Expense, StoreSettings } from '../../types';
import { DEFAULT_EXPENSE_CATEGORIES } from '../../views/ExpensesView';
import { COST_CENTERS } from './ExpenseModal';
import { getTodayIsoDateLocal } from '../../utils/receivableHelpers';

interface FinancialReportsViewProps {
  expenses: Expense[];
  storeSettings?: StoreSettings;
  hideValues?: boolean;
}

export const FinancialReportsView: React.FC<FinancialReportsViewProps> = ({
  expenses = [],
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
      <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3.5 print:hidden">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-600" />
              Relatórios e Extratos Financeiros
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Filtre lançamentos por competência, status e centro de custo para auditoria e prestação de contas
            </p>
          </div>

          {/* Botões de Ação: CSV e Imprimir */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              onClick={handleExportCSV}
              disabled={filteredExpenses.length === 0}
              className="flex-1 sm:flex-initial h-9 px-3.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
              title="Exportar para Excel (CSV compatível com separador ponto-e-vírgula)"
            >
              <Download className="w-3.5 h-3.5 text-blue-600" />
              Exportar Excel
            </button>
            <button
              onClick={handlePrint}
              disabled={filteredExpenses.length === 0}
              className="flex-1 sm:flex-initial h-9 px-3.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm shadow-blue-500/20 flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimir Extrato
            </button>
          </div>
        </div>

        {/* Linha 1: Seletores de Período */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Tipo de Período
            </label>
            <select
              value={periodType}
              onChange={(e) => setPeriodType(e.target.value as any)}
              className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
            >
              <option value="mes">Mensal</option>
              <option value="ano">Anual</option>
              <option value="personalizado">Personalizado (De/Até)</option>
            </select>
          </div>

          {periodType === 'mes' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Mês de Referência
              </label>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
              />
            </div>
          )}

          {periodType === 'ano' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Ano de Referência
              </label>
              <input
                type="number"
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
              />
            </div>
          )}

          {periodType === 'personalizado' && (
            <>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Data Inicial
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-9 px-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Data Final
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-9 px-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
            </>
          )}

          {/* Status */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Status do Pagamento
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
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
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/60">
          <div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
            >
              <option value="todas">Todas as Categorias</option>
              {DEFAULT_EXPENSE_CATEGORIES.map((cat) => (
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
              className="w-full h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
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
              className="w-full h-9 pl-8 pr-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400"
            />
          </div>
        </div>
      </div>

      {/* Resumo do Relatório (Exibido no ecrã e na impressão) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
          <span className="text-[10px] font-bold uppercase text-slate-400">Total do Período</span>
          <p className="text-base font-black text-slate-900 dark:text-white mt-0.5">
            {hideValues ? '••••••' : `R$ ${totals.totalGeneral.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400">{totals.count} lançamentos</span>
        </div>

        <div className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
          <span className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">Total Pago</span>
          <p className="text-base font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
            {hideValues ? '••••••' : `R$ ${totals.totalPaid.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400">Baixadas no caixa</span>
        </div>

        <div className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
          <span className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">Total Pendente</span>
          <p className="text-base font-black text-amber-600 dark:text-amber-400 mt-0.5">
            {hideValues ? '••••••' : `R$ ${totals.totalPending.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <span className="text-[10px] text-slate-400">A liquidar</span>
        </div>

        <div className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
          <span className="text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">Taxa de Liquidação</span>
          <p className="text-base font-black text-blue-600 dark:text-blue-400 mt-0.5">
            {totals.totalGeneral > 0 ? `${((totals.totalPaid / totals.totalGeneral) * 100).toFixed(0)}%` : '0%'}
          </p>
          <span className="text-[10px] text-slate-400">Percentual liquidado</span>
        </div>
      </div>

      {/* Tabela do Extrato Analítico */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
        {filteredExpenses.length === 0 ? (
          <div className="p-12 text-center">
            <FileText className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
            <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300">
              Nenhum registro para os filtros selecionados
            </h4>
            <p className="text-xs text-slate-500 mt-1">
              Altere o período ou os critérios de busca para visualizar os lançamentos.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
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
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredExpenses.map((exp) => (
                  <tr key={exp.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3 whitespace-nowrap text-slate-500">
                      {exp.date ? new Date(exp.date + 'T12:00:00').toLocaleDateString('pt-BR') : '-'}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300 font-medium">
                      {exp.dueDate ? new Date(exp.dueDate + 'T12:00:00').toLocaleDateString('pt-BR') : '-'}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {exp.description}
                        {exp.isInstallment && (
                          <span className="ml-1 text-[10px] font-bold text-purple-600">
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
                    <td className="py-2 px-3 whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {exp.category}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap text-slate-500 text-[11px] uppercase">
                      {exp.costCenter || 'LOJA'}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        exp.status === 'pago'
                          ? 'bg-emerald-500/10 text-emerald-600'
                          : exp.status === 'atrasado'
                          ? 'bg-rose-500/10 text-rose-600'
                          : exp.status === 'cancelado'
                          ? 'bg-slate-100 text-slate-400'
                          : 'bg-amber-500/10 text-amber-600'
                      }`}>
                        {(exp.status || 'pago').toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap font-bold text-slate-900 dark:text-white">
                      {hideValues ? '••••••' : `R$ ${Number(exp.amount || 0).toFixed(2)}`}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap text-emerald-600 dark:text-emerald-400 font-semibold">
                      {hideValues ? '••••••' : exp.status === 'pago' ? `R$ ${Number(exp.paidAmount !== undefined ? exp.paidAmount : exp.amount).toFixed(2)}` : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
