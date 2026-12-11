import React, { useEffect, useState } from 'react';
import {
  History,
  X,
  ArrowUpCircle,
  ArrowDownCircle,
  Loader2,
  AlertTriangle,
  User,
  Calendar
} from 'lucide-react';
import { Product, StockMovement, StockMovementType } from '../../types';
import { api } from '../../services/api';

interface StockHistoryModalProps {
  isOpen: boolean;
  product: Product | null;
  hideRevenue?: boolean;
  onClose: () => void;
}

const MOVEMENT_LABELS: Record<StockMovementType, string> = {
  entrada_manual: 'Entrada Manual',
  ajuste_positivo: 'Ajuste Positivo',
  ajuste_negativo: 'Ajuste Negativo',
  perda_avaria: 'Perda / Avaria',
  ajuste_edicao_cadastro: 'Ajuste de Cadastro',
  saida_os: 'Saída em OS',
  estorno_os: 'Estorno de OS',
  saida_venda: 'Saída em Venda',
  estorno_venda: 'Estorno de Venda'
};

export const StockHistoryModal: React.FC<StockHistoryModalProps> = ({
  isOpen,
  product,
  hideRevenue = false,
  onClose
}) => {
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>('todos');

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setTypeFilter('todos');

    api
      .getStockMovements({
        ...(product ? { productId: product.id } : {}),
        limit: 200
      })
      .then((data) => {
        if (!cancelled) {
          setMovements(Array.isArray(data) ? data : []);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setErrorMsg(err?.message || 'Erro ao carregar histórico de movimentações.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, product]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const visibleMovements =
    typeFilter === 'todos' ? movements : movements.filter((m) => m.type === typeFilter);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <History className="w-5 h-5 text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                {product ? `Histórico de Estoque — ${product.name}` : 'Histórico Geral de Movimentações'}
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                {product
                  ? `Código: ${product.code || 'S/N'} • Saldo atual: ${product.stock} ${product.unit || 'UN'}`
                  : 'Registro auditável de entradas, ajustes e movimentações do estoque'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2.5 bg-slate-950/60 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: 'todos', label: 'Todos' },
              { id: 'entrada_manual', label: 'Entradas' },
              { id: 'ajuste_positivo', label: 'Ajustes (+)' },
              { id: 'ajuste_negativo', label: 'Ajustes (-)' }
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTypeFilter(opt.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                  typeFilter === opt.id
                    ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                    : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-slate-400">
            {visibleMovements.length} {visibleMovements.length === 1 ? 'registro' : 'registros'}
          </span>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-2.5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
              <span>Carregando movimentações...</span>
            </div>
          ) : errorMsg ? (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          ) : visibleMovements.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Nenhuma movimentação registrada para este filtro.
            </div>
          ) : (
            visibleMovements.map((mov) => {
              const isIncoming = mov.direction === 'in';
              const dateText = mov.createdAt
                ? new Date(mov.createdAt).toLocaleString('pt-BR')
                : '-';
              return (
                <div
                  key={mov.id}
                  className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {isIncoming ? (
                        <ArrowUpCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <ArrowDownCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          isIncoming
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                        }`}
                      >
                        {MOVEMENT_LABELS[mov.type] || mov.type}
                      </span>
                      {!product && (
                        <span className="text-xs font-bold text-white truncate">
                          {mov.productName} ({mov.productCode || 'S/N'})
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={`font-extrabold ${
                          isIncoming ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {isIncoming ? '+' : '-'}{mov.quantity}
                      </span>
                      <span className="text-[11px] text-slate-400 bg-slate-900 border border-slate-800 px-2 py-0.5 rounded-md font-mono">
                        {mov.previousStock} → {mov.newStock}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-200">{mov.reason}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400 pt-0.5">
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3 h-3 text-slate-500" />
                        <span>{mov.userName || 'Sistema'}</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-500" />
                        <span>{dateText}</span>
                      </span>
                      {mov.referenceLabel && (
                        <span className="px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">
                          {mov.referenceLabel}
                        </span>
                      )}
                    </div>

                    {mov.unitCost !== undefined && (
                      <span className="font-mono text-slate-400">
                        Custo un.: {hideRevenue ? 'R$ •••••' : `R$ ${Number(mov.unitCost).toFixed(2)}`}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
