import React from 'react';
import {
  TrendingDown,
  LayoutDashboard,
  Receipt,
  Clock,
  DollarSign,
  Repeat,
  FileText,
  Plus,
  Eye,
  EyeOff,
  AlertTriangle
} from 'lucide-react';

export type FinancialTab =
  | 'visao_geral'
  | 'despesas'
  | 'contas_pagar'
  | 'contas_receber'
  | 'recorrentes'
  | 'relatorios';

interface FinancialHeaderProps {
  currentTab: FinancialTab;
  onSelectTab: (tab: FinancialTab) => void;
  onOpenCreateModal: () => void;
  overdueCount?: number;
  recurringActiveCount?: number;
  hideValues?: boolean;
  onToggleHideValues?: () => void;
}

export const FinancialHeader: React.FC<FinancialHeaderProps> = ({
  currentTab,
  onSelectTab,
  onOpenCreateModal,
  overdueCount = 0,
  recurringActiveCount = 0,
  hideValues = false,
  onToggleHideValues
}) => {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm space-y-4">
      {/* Top row: Title and Action Buttons */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/20">
            <TrendingDown className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              Gestão Financeira & Despesas
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Controle de contas a pagar, gastos operacionais, fluxo de caixa e compromissos futuros
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {onToggleHideValues && (
            <button
              onClick={onToggleHideValues}
              className="p-2 rounded-xl text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title={hideValues ? 'Mostrar valores monetários' : 'Ocultar valores monetários'}
            >
              {hideValues ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          )}

          <button
            onClick={onOpenCreateModal}
            className="flex-1 sm:flex-initial h-10 px-4 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold text-xs rounded-xl shadow-md shadow-blue-500/25 flex items-center justify-center gap-2 transition-all"
          >
            <Plus className="w-4 h-4" />
            Nova Despesa / Conta
          </button>
        </div>
      </div>

      {/* Internal Navigation Tabs (5 Areas) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-t border-slate-100 dark:border-slate-800 pt-3">
        {/* Visão Geral */}
        <button
          onClick={() => onSelectTab('visao_geral')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all flex items-center gap-2 ${
            currentTab === 'visao_geral'
              ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <LayoutDashboard className="w-3.5 h-3.5" />
          Visão Geral
        </button>

        {/* Despesas */}
        <button
          onClick={() => onSelectTab('despesas')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all flex items-center gap-2 ${
            currentTab === 'despesas'
              ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Receipt className="w-3.5 h-3.5" />
          Despesas & Lançamentos
        </button>

        {/* Contas a Pagar */}
        <button
          onClick={() => onSelectTab('contas_pagar')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all flex items-center gap-2 ${
            currentTab === 'contas_pagar'
              ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          Contas a Pagar
          {overdueCount > 0 && (
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
              currentTab === 'contas_pagar' ? 'bg-white text-rose-600' : 'bg-rose-500 text-white'
            }`}>
              {overdueCount}
            </span>
          )}
        </button>

        {/* Contas a Receber */}
        <button
          onClick={() => onSelectTab('contas_receber')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all flex items-center gap-2 ${
            currentTab === 'contas_receber'
              ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <DollarSign className="w-3.5 h-3.5" />
          Contas a Receber
        </button>

        {/* Recorrentes */}
        <button
          onClick={() => onSelectTab('recorrentes')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all flex items-center gap-2 ${
            currentTab === 'recorrentes'
              ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Repeat className="w-3.5 h-3.5" />
          Despesas Recorrentes
          {recurringActiveCount > 0 && (
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
              currentTab === 'recorrentes' ? 'bg-white text-blue-600' : 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
            }`}>
              {recurringActiveCount}
            </span>
          )}
        </button>

        {/* Relatórios */}
        <button
          onClick={() => onSelectTab('relatorios')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all flex items-center gap-2 ${
            currentTab === 'relatorios'
              ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          Relatórios & Extratos
        </button>
      </div>
    </div>
  );
};
