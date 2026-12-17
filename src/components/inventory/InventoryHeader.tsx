import React from 'react';
import { Package, Plus, History, Cpu, Eye, EyeOff, ArrowUpRight } from 'lucide-react';

interface InventoryHeaderProps {
  totalProducts: number;
  lowStockAttentionCount: number;
  totalServices?: number;
  canManageInventory: boolean;
  canAccessServices?: boolean;
  canViewFinancial: boolean;
  hideRevenue: boolean;
  onToggleHideRevenue?: () => void;
  onOpenGeneralHistory: () => void;
  onOpenCreateProduct: () => void;
  onOpenServicesModule?: () => void;
}

export const InventoryHeader: React.FC<InventoryHeaderProps> = ({
  totalProducts,
  lowStockAttentionCount,
  totalServices,
  canManageInventory,
  canAccessServices = false,
  canViewFinancial,
  hideRevenue,
  onToggleHideRevenue,
  onOpenGeneralHistory,
  onOpenCreateProduct,
  onOpenServicesModule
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
        </div>
      </div>

      {/* Navegação de Catálogo + Atalho Oficial para Mão de Obra */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 overflow-x-auto sm:overflow-visible whitespace-nowrap pb-1">
        <div className="flex items-center gap-1 sm:gap-1.5">
          <div
            className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-t-lg font-bold border-b-2 border-blue-500 shadow-sm shrink-0"
            style={{
              fontSize: 'var(--app-tab-font-size, 12px)',
              backgroundColor: 'var(--app-tab-active-color, #2563eb)',
              color: 'var(--app-tab-active-text, #ffffff)'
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
                backgroundColor: 'rgba(0,0,0,0.25)',
                color: '#ffffff'
              }}
            >
              {totalProducts}
            </span>
            {lowStockAttentionCount > 0 && (
              <span className="hidden sm:inline-block text-[10px] px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold">
                {lowStockAttentionCount} atenção
              </span>
            )}
          </div>

          {canAccessServices && onOpenServicesModule && (
            <button
              type="button"
              onClick={onOpenServicesModule}
              title="O gerenciamento de serviços foi centralizado no módulo oficial Mão de Obra"
              className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-t-lg font-bold border-b-2 border-transparent text-slate-300 hover:text-white hover:bg-blue-600/15 hover:border-blue-500/40 transition-all shrink-0"
              style={{
                fontSize: 'var(--app-tab-font-size, 12px)'
              }}
            >
              <Cpu className="w-4 h-4 text-blue-400 shrink-0" />
              <span className="sm:hidden">Mão de Obra</span>
              <span className="hidden sm:inline">Mão de Obra (Módulo Oficial)</span>
              {typeof totalServices === 'number' && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-slate-800 text-slate-300">
                  {totalServices}
                </span>
              )}
              <span className="hidden md:inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30 font-bold">
                Centralizado
                <ArrowUpRight className="w-3 h-3" />
              </span>
              <ArrowUpRight className="w-3.5 h-3.5 text-blue-400 md:hidden shrink-0" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
