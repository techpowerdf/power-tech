import React from 'react';
import {
  TrendingDown,
  LayoutDashboard,
  Receipt,
  Clock,
  DollarSign,
  Repeat,
  FileText,
  CreditCard,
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
  | 'relatorios'
  | 'conciliacao_infinitepay';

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
    <div className="space-y-4">
      {/* Top row: Title and Action Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30 shrink-0">
            <TrendingDown className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black text-white tracking-tight flex items-center gap-2">
              Gestão Financeira & Despesas
            </h1>
            <p className="text-xs text-slate-400">
              Controle de contas a pagar, gastos operacionais, fluxo de caixa e compromissos futuros
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {onToggleHideValues && (
            <button
              onClick={onToggleHideValues}
              className="h-10 w-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center justify-center transition-colors shrink-0"
              title={hideValues ? 'Mostrar valores monetários' : 'Ocultar valores monetários'}
            >
              {hideValues ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          )}

          <button
            onClick={onOpenCreateModal}
            className="flex-1 sm:flex-initial h-10 px-4 bg-blue-600 hover:bg-blue-500 active:scale-95 text-white font-bold text-xs rounded-xl shadow-lg shadow-blue-600/30 flex items-center justify-center gap-2 transition-all"
          >
            <Plus className="w-4 h-4" />
            Nova Despesa / Conta
          </button>
        </div>
      </div>

      {/* Internal Navigation Tabs (6 Areas) */}
      <div className="flex items-center gap-1 border-b border-slate-800 overflow-x-auto whitespace-nowrap pb-1">
        {/* Visão Geral */}
        <button
          onClick={() => onSelectTab('visao_geral')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all shrink-0 ${
            currentTab === 'visao_geral'
              ? 'border-blue-500 text-blue-400 bg-blue-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/40 rounded-t-lg'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          Visão Geral
        </button>

        {/* Despesas */}
        <button
          onClick={() => onSelectTab('despesas')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all shrink-0 ${
            currentTab === 'despesas'
              ? 'border-blue-500 text-blue-400 bg-blue-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/40 rounded-t-lg'
          }`}
        >
          <Receipt className="w-4 h-4" />
          Despesas & Lançamentos
        </button>

        {/* Contas a Pagar */}
        <button
          onClick={() => onSelectTab('contas_pagar')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all shrink-0 ${
            currentTab === 'contas_pagar'
              ? 'border-blue-500 text-blue-400 bg-blue-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/40 rounded-t-lg'
          }`}
        >
          <Clock className="w-4 h-4" />
          Contas a Pagar
          {overdueCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-400 border border-rose-500/30">
              {overdueCount}
            </span>
          )}
        </button>

        {/* Contas a Receber */}
        <button
          onClick={() => onSelectTab('contas_receber')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all shrink-0 ${
            currentTab === 'contas_receber'
              ? 'border-blue-500 text-blue-400 bg-blue-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/40 rounded-t-lg'
          }`}
        >
          <DollarSign className="w-4 h-4" />
          Contas a Receber
        </button>

        {/* Recorrentes */}
        <button
          onClick={() => onSelectTab('recorrentes')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all shrink-0 ${
            currentTab === 'recorrentes'
              ? 'border-blue-500 text-blue-400 bg-blue-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/40 rounded-t-lg'
          }`}
        >
          <Repeat className="w-4 h-4" />
          Despesas Recorrentes
          {recurringActiveCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-blue-500/20 text-blue-400 border border-blue-500/30">
              {recurringActiveCount}
            </span>
          )}
        </button>

        {/* Relatórios */}
        <button
          onClick={() => onSelectTab('relatorios')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all shrink-0 ${
            currentTab === 'relatorios'
              ? 'border-blue-500 text-blue-400 bg-blue-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/40 rounded-t-lg'
          }`}
        >
          <FileText className="w-4 h-4" />
          Relatórios & Extratos
        </button>

        {/* Conciliação InfinitePay */}
        <button
          onClick={() => onSelectTab('conciliacao_infinitepay')}
          data-testid="financial-tab-conciliacao-infinitepay"
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-all shrink-0 ${
            currentTab === 'conciliacao_infinitepay'
              ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/40 rounded-t-lg'
          }`}
        >
          <CreditCard className="w-4 h-4" />
          Conciliação InfinitePay
        </button>
      </div>
    </div>
  );
};
