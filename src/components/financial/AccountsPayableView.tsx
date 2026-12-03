import React, { useState, useMemo } from 'react';
import {
  AlertTriangle,
  Clock,
  CheckCircle2,
  Calendar,
  Search,
  Filter,
  DollarSign,
  ArrowUpDown,
  FileText,
  CreditCard,
  Building2,
  ExternalLink,
  ChevronRight,
  Plus,
  Eye,
  Trash2,
  Edit2
} from 'lucide-react';
import { Expense, ExpenseStatus, Seller } from '../../types';
import { DEFAULT_EXPENSE_CATEGORIES, resolveCategoryIcon } from '../../views/ExpensesView';
import { getTodayIsoDateLocal } from '../../utils/receivableHelpers';

interface AccountsPayableViewProps {
  expenses: Expense[];
  sellers: Seller[];
  onOpenPaymentModal: (expense: Expense) => void;
  onOpenEditModal: (expense: Expense) => void;
  onOpenCreateModal: () => void;
  onDeleteExpense: (expense: Expense) => void;
  hideValues?: boolean;
}

export const AccountsPayableView: React.FC<AccountsPayableViewProps> = ({
  expenses,
  sellers,
  onOpenPaymentModal,
  onOpenEditModal,
  onOpenCreateModal,
  onDeleteExpense,
  hideValues = false
}) => {
  const [statusFilter, setStatusFilter] = useState<'todas' | 'atrasadas' | 'pendentes' | 'pagas' | 'canceladas'>('pendentes');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [selectedCostCenter, setSelectedCostCenter] = useState<string>('todos');

  const todayStr = useMemo(() => getTodayIsoDateLocal(), []);

  // Classify and calculate summary metrics
  const summary = useMemo(() => {
    let overdueCount = 0;
    let overdueTotal = 0;
    let pendingCount = 0;
    let pendingTotal = 0;
    let paidThisMonthCount = 0;
    let paidThisMonthTotal = 0;

    const currentMonth = todayStr.substring(0, 7);

    expenses.forEach((e) => {
      const amount = Number(e.amount || 0);
      const isPastDue = (e.dueDate && e.dueDate < todayStr) || e.status === 'atrasado';

      if (e.status === 'pago') {
        const paidMonth = (e.paidDate || e.date || '').substring(0, 7);
        if (paidMonth === currentMonth) {
          paidThisMonthCount++;
          paidThisMonthTotal += Number(e.paidAmount !== undefined ? e.paidAmount : amount);
        }
      } else if (e.status !== 'cancelado') {
        if (isPastDue) {
          overdueCount++;
          overdueTotal += amount;
        } else {
          pendingCount++;
          pendingTotal += amount;
        }
      }
    });

    return {
      overdueCount,
      overdueTotal,
      pendingCount,
      pendingTotal,
      totalPendingCombined: overdueTotal + pendingTotal,
      paidThisMonthCount,
      paidThisMonthTotal
    };
  }, [expenses, todayStr]);

  // Filtered list
  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      const isOverdue = (e.dueDate && e.dueDate < todayStr && e.status !== 'pago' && e.status !== 'cancelado') || e.status === 'atrasado';

      // Status Filter
      if (statusFilter === 'atrasadas' && !isOverdue) return false;
      if (statusFilter === 'pendentes' && (e.status !== 'pendente' || isOverdue)) return false;
      if (statusFilter === 'pagas' && e.status !== 'pago') return false;
      if (statusFilter === 'canceladas' && e.status !== 'cancelado') return false;

      // Category Filter
      if (categoryFilter !== 'todas' && e.category !== categoryFilter) return false;

      // Cost Center Filter
      if (selectedCostCenter !== 'todos' && e.costCenter !== selectedCostCenter) return false;

      // Search Term
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const matchesDesc = (e.description || '').toLowerCase().includes(term);
        const matchesSupplier = (e.supplierName || '').toLowerCase().includes(term);
        const matchesSubcat = (e.subcategory || '').toLowerCase().includes(term);
        const matchesNotes = (e.notes || '').toLowerCase().includes(term);
        if (!matchesDesc && !matchesSupplier && !matchesSubcat && !matchesNotes) return false;
      }

      return true;
    }).sort((a, b) => {
      // Prioridade: contas atrasadas e mais próximas do vencimento primeiro
      const dateA = a.dueDate || a.date || '';
      const dateB = b.dueDate || b.date || '';
      return dateA.localeCompare(dateB);
    });
  }, [expenses, statusFilter, categoryFilter, selectedCostCenter, searchTerm, todayStr]);

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* 4 Cards de Resumo no Topo */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Contas em Atraso */}
        <div
          onClick={() => setStatusFilter('atrasadas')}
          className={`cursor-pointer p-4 rounded-2xl border transition-all ${
            statusFilter === 'atrasadas'
              ? 'bg-rose-500/10 border-rose-500 shadow-sm dark:bg-rose-950/20'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-rose-300 dark:hover:border-rose-800'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-600 dark:text-rose-400 uppercase tracking-wider flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              Contas Vencidas
            </span>
            <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300">
              {summary.overdueCount} {summary.overdueCount === 1 ? 'conta' : 'contas'}
            </span>
          </div>
          <p className="mt-2 text-xl font-black text-rose-600 dark:text-rose-400">
            {hideValues ? '••••••' : `R$ ${summary.overdueTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Requerem liquidação prioritária
          </p>
        </div>

        {/* Pendentes no Prazo */}
        <div
          onClick={() => setStatusFilter('pendentes')}
          className={`cursor-pointer p-4 rounded-2xl border transition-all ${
            statusFilter === 'pendentes'
              ? 'bg-amber-500/10 border-amber-500 shadow-sm dark:bg-amber-950/20'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-300 dark:hover:border-amber-800'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              A Vencer (No Prazo)
            </span>
            <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
              {summary.pendingCount}
            </span>
          </div>
          <p className="mt-2 text-xl font-black text-amber-600 dark:text-amber-400">
            {hideValues ? '••••••' : `R$ ${summary.pendingTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Compromissos agendados futuros
          </p>
        </div>

        {/* Total a Pagar Acumulado */}
        <div
          onClick={() => setStatusFilter('todas')}
          className={`cursor-pointer p-4 rounded-2xl border transition-all ${
            statusFilter === 'todas'
              ? 'bg-blue-500/10 border-blue-500 shadow-sm dark:bg-blue-950/20'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-800'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider flex items-center gap-1.5">
              <DollarSign className="w-3.5 h-3.5" />
              Total Pendente Geral
            </span>
            <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300">
              {summary.overdueCount + summary.pendingCount}
            </span>
          </div>
          <p className="mt-2 text-xl font-black text-blue-600 dark:text-blue-400">
            {hideValues ? '••••••' : `R$ ${summary.totalPendingCombined.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Soma de vencidas e a vencer
          </p>
        </div>

        {/* Pagas no Mês Atual */}
        <div
          onClick={() => setStatusFilter('pagas')}
          className={`cursor-pointer p-4 rounded-2xl border transition-all ${
            statusFilter === 'pagas'
              ? 'bg-emerald-500/10 border-emerald-500 shadow-sm dark:bg-emerald-950/20'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-800'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Pagas Este Mês
            </span>
            <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              {summary.paidThisMonthCount}
            </span>
          </div>
          <p className="mt-2 text-xl font-black text-emerald-600 dark:text-emerald-400">
            {hideValues ? '••••••' : `R$ ${summary.paidThisMonthTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Despesas já liquidadas
          </p>
        </div>
      </div>

      {/* Barra de Filtros e Busca */}
      <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
        {/* Status Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pb-3 border-b border-slate-100 dark:border-slate-800">
          <button
            onClick={() => setStatusFilter('todas')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-all ${
              statusFilter === 'todas'
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Todas as Contas
          </button>
          <button
            onClick={() => setStatusFilter('atrasadas')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 ${
              statusFilter === 'atrasadas'
                ? 'bg-rose-600 text-white shadow-sm shadow-rose-500/20'
                : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            Vencidas ({summary.overdueCount})
          </button>
          <button
            onClick={() => setStatusFilter('pendentes')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 ${
              statusFilter === 'pendentes'
                ? 'bg-amber-600 text-white shadow-sm shadow-amber-500/20'
                : 'text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30'
            }`}
          >
            <Clock className="w-3 h-3" />
            A Vencer ({summary.pendingCount})
          </button>
          <button
            onClick={() => setStatusFilter('pagas')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 ${
              statusFilter === 'pagas'
                ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/20'
                : 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
            }`}
          >
            <CheckCircle2 className="w-3 h-3" />
            Pagas / Baixadas
          </button>
        </div>

        {/* Inputs de Filtro */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por descrição, fornecedor..."
              className="w-full h-10 pl-9 pr-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
            />
          </div>

          <div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full h-10 px-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
            >
              <option value="todas">Todas as Categorias</option>
              {DEFAULT_EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-2">
            <select
              value={selectedCostCenter}
              onChange={(e) => setSelectedCostCenter(e.target.value)}
              className="flex-1 h-10 px-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
            >
              <option value="todos">Todos Centros de Custo</option>
              <option value="LOJA">LOJA</option>
              <option value="OFICINA / TÉCNICA">OFICINA / TÉCNICA</option>
              <option value="ADMINISTRATIVO">ADMINISTRATIVO</option>
              <option value="MARKETING & VENDAS">MARKETING & VENDAS</option>
              <option value="LOGÍSTICA / ENTREGA">LOGÍSTICA / ENTREGA</option>
            </select>

            <button
              onClick={onOpenCreateModal}
              className="h-10 px-3.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold text-xs rounded-xl shadow-sm shadow-blue-500/20 flex items-center gap-1.5 transition-all shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Nova Conta</span>
            </button>
          </div>
        </div>
      </div>

      {/* Tabela de Contas */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
        {filteredExpenses.length === 0 ? (
          <div className="p-12 text-center">
            <Clock className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
            <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300">
              Nenhuma conta encontrada
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-500 mt-1 max-w-sm mx-auto">
              {searchTerm || categoryFilter !== 'todas'
                ? 'Tente ajustar os filtros aplicados para localizar os lançamentos.'
                : 'Não há contas registradas nesta visualização.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Descrição & Fornecedor</th>
                  <th className="py-3 px-4">Categoria / Centro</th>
                  <th className="py-3 px-4">Vencimento</th>
                  <th className="py-3 px-4 text-right">Valor (R$)</th>
                  <th className="py-3 px-4 text-center">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredExpenses.map((expense) => {
                  const catDef = DEFAULT_EXPENSE_CATEGORIES.find((c) => c.id === expense.category);
                  const CatIcon = resolveCategoryIcon(catDef?.iconName);
                  const isPastDue = (expense.dueDate && expense.dueDate < todayStr && expense.status !== 'pago' && expense.status !== 'cancelado') || expense.status === 'atrasado';
                  const isPaid = expense.status === 'pago';

                  return (
                    <tr
                      key={expense.id}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      {/* Status */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        {isPaid ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                            <CheckCircle2 className="w-3 h-3" />
                            Pago
                          </span>
                        ) : isPastDue ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 animate-pulse">
                            <AlertTriangle className="w-3 h-3" />
                            Vencido
                          </span>
                        ) : expense.status === 'cancelado' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500">
                            Cancelado
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                            <Clock className="w-3 h-3" />
                            A Vencer
                          </span>
                        )}
                      </td>

                      {/* Descrição & Fornecedor */}
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                          <span>{expense.description}</span>
                          {expense.isInstallment && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-500/15 text-purple-700 dark:text-purple-300">
                              {expense.installmentNumber}/{expense.totalInstallments}
                            </span>
                          )}
                          {expense.receiptUrl && (
                            <a
                              href={expense.receiptUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Comprovante anexo"
                              className="text-blue-500 hover:text-blue-600 p-0.5"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                          {expense.supplierName && (
                            <span>Fornecedor: <strong className="text-slate-700 dark:text-slate-300">{expense.supplierName}</strong></span>
                          )}
                          {expense.paymentMethod && <span>• {expense.paymentMethod}</span>}
                        </div>
                      </td>

                      {/* Categoria / Centro */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <CatIcon className={`w-3.5 h-3.5 ${catDef?.color || 'text-slate-400'}`} />
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {catDef?.shortLabel || expense.category}
                          </span>
                        </div>
                        {expense.costCenter && (
                          <div className="text-[10px] text-slate-400 dark:text-slate-500 font-semibold uppercase mt-0.5">
                            {expense.costCenter}
                          </div>
                        )}
                      </td>

                      {/* Vencimento */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className={`font-semibold ${isPastDue ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-slate-700 dark:text-slate-300'}`}>
                          {expense.dueDate ? new Date(expense.dueDate + 'T12:00:00').toLocaleDateString('pt-BR') : 'Não definido'}
                        </div>
                        {isPaid && expense.paidDate && (
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                            Pago em: {new Date(expense.paidDate + 'T12:00:00').toLocaleDateString('pt-BR')}
                          </div>
                        )}
                      </td>

                      {/* Valor */}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="font-black text-sm text-slate-900 dark:text-white">
                          {hideValues ? '••••••' : `R$ ${Number(expense.amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </div>
                        {isPaid && expense.paidAmount !== undefined && expense.paidAmount !== expense.amount && (
                          <div className="text-[10px] text-slate-400">
                            Efetivo: R$ {Number(expense.paidAmount).toFixed(2)}
                          </div>
                        )}
                      </td>

                      {/* Ações */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5">
                          {!isPaid && expense.status !== 'cancelado' && (
                            <button
                              onClick={() => onOpenPaymentModal(expense)}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-semibold text-[11px] rounded-lg shadow-sm shadow-emerald-500/20 flex items-center gap-1 transition-all"
                              title="Dar baixa / Marcar como pago"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Pagar
                            </button>
                          )}
                          <button
                            onClick={() => onOpenEditModal(expense)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            title="Editar lançamento"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => onDeleteExpense(expense)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            title="Excluir"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
