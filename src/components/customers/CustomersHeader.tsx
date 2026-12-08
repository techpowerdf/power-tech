import React from 'react';
import { Users, Plus, Eye, EyeOff } from 'lucide-react';

interface CustomersHeaderProps {
  totalCustomers: number;
  onOpenCreateModal: () => void;
  hideRevenue?: boolean;
  onToggleHideRevenue?: () => void;
}

export const CustomersHeader: React.FC<CustomersHeaderProps> = ({
  totalCustomers,
  onOpenCreateModal,
  hideRevenue = false,
  onToggleHideRevenue
}) => {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
      <div className="flex items-center gap-3">
        <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30 shrink-0">
          <Users className="w-6 h-6" />
        </div>
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl md:text-2xl font-black text-white tracking-tight">
              Clientes
            </h1>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/25">
              {totalCustomers} {totalCustomers === 1 ? 'cadastro' : 'cadastros'}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Base unificada de Pessoa Física e Jurídica, ficha cadastral, contatos e histórico cronológico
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
          <span>Novo Cliente</span>
        </button>
      </div>
    </div>
  );
};
