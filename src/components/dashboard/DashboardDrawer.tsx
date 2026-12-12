import React, { useEffect } from 'react';
import { X, AlertTriangle, Inbox } from 'lucide-react';

interface DashboardDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const DashboardDrawer: React.FC<DashboardDrawerProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  icon,
  footer,
  children
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dashboard-drawer-title"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-[1px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over Panel */}
      <aside className="relative z-10 w-full sm:max-w-xl h-full bg-slate-950 border-l border-slate-800 shadow-2xl flex flex-col min-w-0">
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 bg-slate-900 border-b border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            {icon && (
              <div className="p-2 rounded-xl bg-slate-800/80 border border-slate-700/80 shrink-0 mt-0.5">
                {icon}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h2
                id="dashboard-drawer-title"
                className="text-sm sm:text-base font-bold text-white leading-snug break-words"
              >
                {title}
              </h2>
              {subtitle && (
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 leading-snug break-words">{subtitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition shrink-0 cursor-pointer"
            aria-label="Fechar painel"
            title="Fechar painel (ESC)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 min-w-0">
          {children}
        </div>

        {/* Footer */}
        {footer && (
          <div className="px-4 py-3 sm:px-5 sm:py-3.5 bg-slate-900 border-t border-slate-800 flex items-center justify-between gap-3 shrink-0">
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
};

export const DrawerLoadingState: React.FC<{ label?: string }> = ({
  label = 'Carregando registros...'
}) => (
  <div className="py-10 px-4 flex flex-col items-center justify-center text-center gap-3 bg-slate-900/60 border border-slate-800 rounded-xl">
    <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
    <p className="text-xs text-slate-400 font-medium">{label}</p>
  </div>
);

export const DrawerEmptyState: React.FC<{
  title?: string;
  description?: string;
}> = ({
  title = 'Nenhum registro encontrado',
  description = 'Não há itens correspondentes aos critérios selecionados.'
}) => (
  <div className="py-10 px-4 flex flex-col items-center justify-center text-center gap-2 bg-slate-900/60 border border-slate-800 rounded-xl">
    <Inbox className="w-6 h-6 text-slate-500" />
    <p className="text-xs font-semibold text-slate-200">{title}</p>
    <p className="text-[11px] text-slate-400 max-w-xs">{description}</p>
  </div>
);

export const DrawerErrorState: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => (
  <div className="p-4 flex flex-col items-start gap-2.5 bg-rose-950/30 border border-rose-800/60 rounded-xl">
    <div className="flex items-center gap-2 text-rose-300">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <p className="text-xs font-semibold">Não foi possível carregar os detalhes</p>
    </div>
    <p className="text-[11px] text-rose-200/80">{message}</p>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition cursor-pointer"
      >
        Tentar novamente
      </button>
    )}
  </div>
);
