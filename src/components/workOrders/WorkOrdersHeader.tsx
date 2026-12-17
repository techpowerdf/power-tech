import React from 'react';
import { Wrench, Plus, Calendar, BarChart3, Printer, Eye, EyeOff } from 'lucide-react';

export type WorkOrdersMainTab = 'ordens' | 'historico' | 'relatorio';

interface WorkOrdersHeaderProps {
  activeMainTab: WorkOrdersMainTab;
  onSelectTab: (tab: WorkOrdersMainTab) => void;
  totalWorkOrders: number;
  todayCount: number;
  onOpenCreateModal: () => void;
  canCreateWorkOrder?: boolean;
  canViewReports?: boolean;
  hideRevenue?: boolean;
  onToggleHideRevenue?: () => void;
}

export const WorkOrdersHeader: React.FC<WorkOrdersHeaderProps> = ({
  activeMainTab,
  onSelectTab,
  totalWorkOrders,
  todayCount,
  onOpenCreateModal,
  canCreateWorkOrder = true,
  canViewReports = true,
  hideRevenue = false,
  onToggleHideRevenue
}) => {
  return (
    <div className="space-y-4">
      {/* Linha superior: Identidade da tela + Ações principais */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30 shrink-0">
            <Wrench className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black text-white tracking-tight flex items-center gap-2">
              Ordens de Serviço
            </h1>
            <p className="text-xs text-slate-400">
              Controle operacional da bancada, orçamentos, status de reparo e entregas
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {onToggleHideRevenue && (
            <button
              type="button"
              onClick={onToggleHideRevenue}
              className="h-10 w-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center justify-center transition-colors shrink-0"
              title={hideRevenue ? 'Exibir valores financeiros' : 'Ocultar valores financeiros'}
              aria-label={hideRevenue ? 'Exibir valores financeiros' : 'Ocultar valores financeiros'}
            >
              {hideRevenue ? (
                <EyeOff className="w-4 h-4 text-amber-400" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </button>
          )}

          {canViewReports && activeMainTab === 'relatorio' && (
            <button
              type="button"
              onClick={() => window.print()}
              className="h-10 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir Relatório</span>
            </button>
          )}

          {canCreateWorkOrder && (
            <button
              type="button"
              onClick={onOpenCreateModal}
              className="flex-1 sm:flex-initial h-10 px-4 bg-blue-600 hover:bg-blue-500 active:scale-[0.98] text-white font-bold text-xs rounded-xl shadow-lg shadow-blue-600/30 flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all"
              style={{
                fontSize: 'var(--app-tab-font-size, 12px)',
                backgroundColor: 'var(--app-primary-color, #2563eb)'
              }}
            >
              <Plus
                style={{
                  width: 'var(--app-icon-size, 16px)',
                  height: 'var(--app-icon-size, 16px)'
                }}
              />
              <span>Nova Ordem de Serviço</span>
            </button>
          )}
        </div>
      </div>

      {/* Navegação Interna (Ordens / Histórico Diário / Relatório Faturamento) */}
      <div className="flex items-center gap-1.5 border-b border-slate-800 overflow-x-auto whitespace-nowrap pb-1">
        <button
          type="button"
          onClick={() => onSelectTab('ordens')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-t-lg font-bold border-b-2 transition-all shrink-0 ${
            activeMainTab === 'ordens'
              ? 'border-blue-500 shadow-sm'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-500/10'
          }`}
          style={{
            fontSize: 'var(--app-tab-font-size, 12px)',
            backgroundColor:
              activeMainTab === 'ordens' ? 'var(--app-tab-active-color, #2563eb)' : undefined,
            color:
              activeMainTab === 'ordens' ? 'var(--app-tab-active-text, #ffffff)' : undefined
          }}
        >
          <Wrench
            style={{
              width: 'var(--app-icon-size, 16px)',
              height: 'var(--app-icon-size, 16px)'
            }}
          />
          <span>Ordens de Serviço</span>
          <span
            className="px-1.5 py-0.5 rounded-full font-black"
            style={{
              fontSize: 'calc(var(--app-tab-font-size, 12px) - 2px)',
              backgroundColor:
                activeMainTab === 'ordens' ? 'rgba(0,0,0,0.25)' : 'rgba(30,41,59,0.8)',
              color: activeMainTab === 'ordens' ? '#ffffff' : '#94a3b8'
            }}
          >
            {totalWorkOrders}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('historico')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-t-lg font-bold border-b-2 transition-all shrink-0 ${
            activeMainTab === 'historico'
              ? 'border-blue-500 shadow-sm'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-500/10'
          }`}
          style={{
            fontSize: 'var(--app-tab-font-size, 12px)',
            backgroundColor:
              activeMainTab === 'historico' ? 'var(--app-tab-active-color, #2563eb)' : undefined,
            color:
              activeMainTab === 'historico' ? 'var(--app-tab-active-text, #ffffff)' : undefined
          }}
        >
          <Calendar
            style={{
              width: 'var(--app-icon-size, 16px)',
              height: 'var(--app-icon-size, 16px)'
            }}
          />
          <span>Histórico Diário</span>
          <span
            className="px-1.5 py-0.5 rounded-full font-black"
            style={{
              fontSize: 'calc(var(--app-tab-font-size, 12px) - 2px)',
              backgroundColor:
                activeMainTab === 'historico' ? 'rgba(0,0,0,0.25)' : 'rgba(30,41,59,0.8)',
              color: activeMainTab === 'historico' ? '#ffffff' : '#94a3b8'
            }}
          >
            {todayCount} hoje
          </span>
        </button>

        {canViewReports && (
          <button
            type="button"
            onClick={() => onSelectTab('relatorio')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-t-lg font-bold border-b-2 transition-all shrink-0 ${
              activeMainTab === 'relatorio'
                ? 'border-blue-500 shadow-sm'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-500/10'
            }`}
            style={{
              fontSize: 'var(--app-tab-font-size, 12px)',
              backgroundColor:
                activeMainTab === 'relatorio' ? 'var(--app-tab-active-color, #2563eb)' : undefined,
              color:
                activeMainTab === 'relatorio' ? 'var(--app-tab-active-text, #ffffff)' : undefined
            }}
          >
            <BarChart3
              style={{
                width: 'var(--app-icon-size, 16px)',
                height: 'var(--app-icon-size, 16px)'
              }}
            />
            <span>Relatório Faturamento</span>
          </button>
        )}
      </div>
    </div>
  );
};
