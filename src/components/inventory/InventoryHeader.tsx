import React from 'react';
import { Package, Plus, History, Cpu, Eye, EyeOff } from 'lucide-react';

export type InventoryMainTab = 'produtos' | 'servicos';

interface InventoryHeaderProps {
  activeTab: InventoryMainTab;
  onSelectTab: (tab: InventoryMainTab) => void;
  totalProducts: number;
  lowStockAttentionCount: number;
  totalServices: number;
  canManageInventory: boolean;
  canManageServices: boolean;
  canViewFinancial: boolean;
  hideRevenue: boolean;
  onToggleHideRevenue?: () => void;
  onOpenGeneralHistory: () => void;
  onOpenCreateProduct: () => void;
  onOpenCreateService: () => void;
}

export const InventoryHeader: React.FC<InventoryHeaderProps> = ({
  activeTab,
  onSelectTab,
  totalProducts,
  lowStockAttentionCount,
  totalServices,
  canManageInventory,
  canManageServices,
  canViewFinancial,
  hideRevenue,
  onToggleHideRevenue,
  onOpenGeneralHistory,
  onOpenCreateProduct,
  onOpenCreateService
}) => {
  return (
    <div className="space-y-4">
      {/* Linha superior: Identidade do módulo + Ações principais */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30 shrink-0">
            <Package className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl md:text-2xl font-black text-white tracking-tight">
                Estoque & Produtos
              </h1>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/25">
                {totalProducts} {totalProducts === 1 ? 'produto cadastrado' : 'produtos cadastrados'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Controle de peças, produtos físicos, níveis mínimos de reposição e histórico auditável de movimentações
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap sm:flex-nowrap">
          {canViewFinancial && onToggleHideRevenue && (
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

          {activeTab === 'produtos' ? (
            <>
              {canManageInventory && (
                <button
                  type="button"
                  onClick={onOpenGeneralHistory}
                  className="h-10 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <History className="w-4 h-4 text-blue-400" />
                  <span>Histórico Geral</span>
                </button>
              )}

              {canManageInventory && (
                <button
                  type="button"
                  onClick={onOpenCreateProduct}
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
                  <span>Novo Produto</span>
                </button>
              )}
            </>
          ) : canManageServices ? (
            <button
              type="button"
              onClick={onOpenCreateService}
              className="flex-1 sm:flex-initial h-10 px-4 bg-purple-600 hover:bg-purple-500 active:scale-[0.98] text-white font-bold text-xs rounded-xl shadow-lg shadow-purple-600/30 flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>Cadastrar Serviço (NFS-e)</span>
            </button>
          ) : (
            <span className="text-[11px] font-semibold px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400">
              Visualização (Sem permissão para alterar serviços)
            </span>
          )}
        </div>
      </div>

      {/* Navegação Interna entre Catálogos */}
      <div className="flex items-center gap-1 sm:gap-1.5 border-b border-slate-800 overflow-x-auto sm:overflow-visible whitespace-nowrap pb-1">
        <button
          type="button"
          onClick={() => onSelectTab('produtos')}
          className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-t-lg font-bold border-b-2 transition-all shrink-0 ${
            activeTab === 'produtos'
              ? 'border-blue-500 shadow-sm'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-500/10'
          }`}
          style={{
            fontSize: 'var(--app-tab-font-size, 12px)',
            backgroundColor:
              activeTab === 'produtos' ? 'var(--app-tab-active-color, #2563eb)' : undefined,
            color:
              activeTab === 'produtos' ? 'var(--app-tab-active-text, #ffffff)' : undefined
          }}
        >
          <Package
            className="shrink-0"
            style={{
              width: 'var(--app-icon-size, 16px)',
              height: 'var(--app-icon-size, 16px)'
            }}
          />
          <span>Peças & Produtos</span>
          <span
            className="px-1.5 py-0.5 rounded-full font-black"
            style={{
              fontSize: 'calc(var(--app-tab-font-size, 12px) - 2px)',
              backgroundColor:
                activeTab === 'produtos' ? 'rgba(0,0,0,0.25)' : 'rgba(30,41,59,0.8)',
              color: activeTab === 'produtos' ? '#ffffff' : '#94a3b8'
            }}
          >
            {totalProducts}
          </span>
          {lowStockAttentionCount > 0 && (
            <span className="hidden sm:inline-block text-[10px] px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold">
              {lowStockAttentionCount} atenção
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('servicos')}
          className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-t-lg font-bold border-b-2 transition-all shrink-0 ${
            activeTab === 'servicos'
              ? 'border-purple-500 bg-purple-600 text-white shadow-sm'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-500/10'
          }`}
          style={{
            fontSize: 'var(--app-tab-font-size, 12px)'
          }}
        >
          <Cpu className="w-4 h-4 shrink-0" />
          <span className="sm:hidden">Serviços (NFS-e)</span>
          <span className="hidden sm:inline">Serviços & Mão de Obra (NFS-e)</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
              activeTab === 'servicos' ? 'bg-black/25 text-white' : 'bg-slate-800 text-slate-400'
            }`}
          >
            {totalServices}
          </span>
          <span className="hidden sm:inline-block text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
            Fiscal NFS-e
          </span>
        </button>
      </div>
    </div>
  );
};
