import React from 'react';
import { Package, AlertTriangle, PackageX, Ban, DollarSign } from 'lucide-react';
import {
  InventoryMetrics,
  ProductStatusFilter,
  StockConditionFilter,
  formatCurrencyBRL
} from './inventoryHelpers';

interface InventorySummaryCardsProps {
  metrics: InventoryMetrics;
  statusFilter: ProductStatusFilter;
  conditionFilter: StockConditionFilter;
  canViewFinancial: boolean;
  hideRevenue: boolean;
  onApplyCardFilter: (status: ProductStatusFilter, condition: StockConditionFilter) => void;
}

export const InventorySummaryCards: React.FC<InventorySummaryCardsProps> = ({
  metrics,
  statusFilter,
  conditionFilter,
  canViewFinancial,
  hideRevenue,
  onApplyCardFilter
}) => {
  const isActiveCardSelected = statusFilter === 'ativos' && conditionFilter === 'todos';
  const isCriticalCardSelected = statusFilter === 'ativos' && conditionFilter === 'critico';
  const isZeroCardSelected = statusFilter === 'ativos' && conditionFilter === 'zerado';
  const isInactiveCardSelected = statusFilter === 'inativos' && conditionFilter === 'todos';

  return (
    <div
      className={`grid grid-cols-2 ${
        canViewFinancial ? 'sm:grid-cols-3 lg:grid-cols-5' : 'lg:grid-cols-4'
      } gap-3`}
    >
      {/* 1. Produtos ativos */}
      <button
        type="button"
        onClick={() =>
          isActiveCardSelected
            ? onApplyCardFilter('todos', 'todos')
            : onApplyCardFilter('ativos', 'todos')
        }
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          isActiveCardSelected
            ? 'bg-blue-500/10 border-blue-500 shadow-lg shadow-blue-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-blue-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Produtos ativos
          </span>
          <span className="p-1.5 rounded-lg bg-blue-500/10 text-blue-400 border border-blue-500/20">
            <Package className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-white leading-tight">
          {metrics.activeCount}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
          Disponíveis no catálogo
        </span>
      </button>

      {/* 2. Estoque crítico (ativos físicos com 0 < saldo <= mínimo) */}
      <button
        type="button"
        onClick={() =>
          isCriticalCardSelected
            ? onApplyCardFilter('todos', 'todos')
            : onApplyCardFilter('ativos', 'critico')
        }
        title="Produtos ativos com saldo acima de zero e igual ou inferior ao estoque mínimo"
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          isCriticalCardSelected
            ? 'bg-amber-500/10 border-amber-500 shadow-lg shadow-amber-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-amber-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
            Estoque crítico
          </span>
          <span className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <AlertTriangle className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-amber-400 leading-tight">
          {metrics.criticalCount}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
          Abaixo ou no mínimo
        </span>
      </button>

      {/* 3. Estoque zerado (ativos físicos com saldo <= 0) */}
      <button
        type="button"
        onClick={() =>
          isZeroCardSelected
            ? onApplyCardFilter('todos', 'todos')
            : onApplyCardFilter('ativos', 'zerado')
        }
        title="Produtos ativos físicos sem unidades disponíveis em estoque"
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          isZeroCardSelected
            ? 'bg-rose-500/10 border-rose-500 shadow-lg shadow-rose-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-rose-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-rose-400">
            Estoque zerado
          </span>
          <span className="p-1.5 rounded-lg bg-rose-500/10 text-rose-400 border border-rose-500/20">
            <PackageX className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-rose-400 leading-tight">
          {metrics.zeroCount}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
          Sem unidades disponíveis
        </span>
      </button>

      {/* 4. Produtos inativos */}
      <button
        type="button"
        onClick={() =>
          isInactiveCardSelected
            ? onApplyCardFilter('todos', 'todos')
            : onApplyCardFilter('inativos', 'todos')
        }
        title="Produtos desativados preservando histórico"
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          isInactiveCardSelected
            ? 'bg-slate-500/15 border-slate-400 shadow-lg shadow-slate-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-slate-600 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Inativos
          </span>
          <span className="p-1.5 rounded-lg bg-slate-800 text-slate-400 border border-slate-700">
            <Ban className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-slate-200 leading-tight">
          {metrics.inactiveCount}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
          Desativados do uso
        </span>
      </button>

      {/* 5. Valor total do estoque (somente quando autorizado) */}
      {canViewFinancial && (
        <button
          type="button"
          onClick={() =>
            isActiveCardSelected
              ? onApplyCardFilter('todos', 'todos')
              : onApplyCardFilter('ativos', 'todos')
          }
          title={
            hideRevenue
              ? 'Modo Faturamento Oculto ativo'
              : 'Valor total em estoque calculado pelo custo dos produtos físicos ativos com saldo positivo'
          }
          className="text-left p-3.5 rounded-2xl border bg-slate-900 border-slate-800 hover:border-emerald-500/40 shadow-xl transition-all col-span-2 sm:col-span-1"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
              Valor em estoque
            </span>
            <span className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <DollarSign className="w-3.5 h-3.5" />
            </span>
          </div>
          <p className="mt-1.5 text-lg sm:text-xl font-black text-emerald-400 leading-tight truncate">
            {hideRevenue ? 'R$ •••••' : formatCurrencyBRL(metrics.totalCostValue)}
          </p>
          <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
            {hideRevenue
              ? 'Privacidade ativa'
              : `Venda: ${formatCurrencyBRL(metrics.totalSellingValue)}`}
          </span>
        </button>
      )}
    </div>
  );
};
