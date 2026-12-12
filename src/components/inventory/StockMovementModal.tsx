import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  SlidersHorizontal,
  X,
  AlertTriangle,
  CheckCircle2,
  Loader2
} from 'lucide-react';
import {
  ManualStockMovementPayload,
  ManualStockMovementType,
  Product
} from '../../types';
import { formatStockApiError } from '../../services/api';

interface StockMovementModalProps {
  isOpen: boolean;
  product: Product | null;
  initialType: ManualStockMovementType;
  hideRevenue?: boolean;
  onClose: () => void;
  onSubmit: (payload: ManualStockMovementPayload) => Promise<void>;
}

function generateRequestId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const StockMovementModal: React.FC<StockMovementModalProps> = ({
  isOpen,
  product,
  initialType,
  hideRevenue = false,
  onClose,
  onSubmit
}) => {
  const [movementType, setMovementType] = useState<ManualStockMovementType>(initialType);
  const [quantityStr, setQuantityStr] = useState<string>('1');
  const [reason, setReason] = useState<string>('');
  const [unitCostStr, setUnitCostStr] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const attemptRequestIdRef = useRef<string>(generateRequestId('mov-ui'));

  const activeProductId = product?.id || null;
  const activeProductCost = product?.costPrice ?? 0;

  useEffect(() => {
    if (!isOpen || !activeProductId) return;
    setMovementType(initialType);
    setQuantityStr('1');
    setReason('');
    setUnitCostStr(
      !hideRevenue && initialType === 'entrada_manual' && activeProductCost > 0
        ? String(activeProductCost)
        : ''
    );
    setErrorMsg(null);
    setIsSubmitting(false);
    attemptRequestIdRef.current = generateRequestId('mov-ui');
  }, [isOpen, activeProductId, initialType, hideRevenue]);

  // Gera uma nova chave sempre que os dados do formulário forem alterados,
  // preservando a mesma chave apenas em tentativas repetidas do mesmo envio.
  const resetAttemptKey = () => {
    attemptRequestIdRef.current = generateRequestId('mov-ui');
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  const parsedQty = Number(quantityStr);
  const validQty = Number.isFinite(parsedQty) && parsedQty > 0 ? Math.round(parsedQty * 10000) / 10000 : 0;

  const previewStock = useMemo(() => {
    if (!product) return 0;
    const current = Number(product.stock || 0);
    if (validQty <= 0) return current;
    const delta = movementType === 'ajuste_negativo' ? -validQty : validQty;
    return Math.round((current + delta) * 10000) / 10000;
  }, [product, movementType, validQty]);

  if (!isOpen || !product) return null;

  const isNegativePreview = movementType === 'ajuste_negativo' && previewStock < 0;
  const isInactiveOutBlocked = movementType === 'ajuste_negativo' && product.isActive === false;

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!Number.isFinite(parsedQty) || validQty <= 0) {
      setErrorMsg('Informe uma quantidade válida maior que zero.');
      return;
    }

    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setErrorMsg('Informe o motivo obrigatório para registrar a movimentação.');
      return;
    }

    if (isInactiveOutBlocked) {
      setErrorMsg('Produto inativo não pode sofrer saída ou ajuste negativo de estoque.');
      return;
    }

    if (isNegativePreview) {
      setErrorMsg(`Estoque insuficiente. Saldo disponível: ${product.stock} ${product.unit || 'UN'}.`);
      return;
    }

    let parsedCost: number | undefined;
    if (movementType === 'entrada_manual' && unitCostStr.trim() !== '') {
      const c = Number(unitCostStr);
      if (!Number.isFinite(c) || c < 0) {
        setErrorMsg('Informe um custo unitário válido (maior ou igual a zero).');
        return;
      }
      parsedCost = Math.round(c * 100) / 100;
    }

    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      await onSubmit({
        productId: product.id,
        type: movementType,
        quantity: validQty,
        reason: trimmedReason,
        ...(parsedCost !== undefined ? { unitCost: parsedCost } : {}),
        clientRequestId: attemptRequestIdRef.current
      });
      onClose();
    } catch (err: any) {
      if (err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        resetAttemptKey();
      }
      setErrorMsg(formatStockApiError(err, 'Erro ao registrar movimentação de estoque.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <SlidersHorizontal className="w-5 h-5 text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">Movimentação Manual de Estoque</h3>
              <p className="text-[11px] text-slate-400 truncate">
                {product.name} ({product.code || 'S/N'})
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-5 space-y-4">
          {/* Saldo Atual vs Previsto */}
          <div className="grid grid-cols-2 gap-3 bg-slate-950 border border-slate-800 rounded-xl p-3">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Saldo Atual</span>
              <span className="text-base font-extrabold text-white">
                {product.stock} {product.unit || 'UN'}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Saldo Após Movimentação</span>
              <span
                className={`text-base font-extrabold ${
                  isNegativePreview
                    ? 'text-rose-400'
                    : movementType === 'ajuste_negativo'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              >
                {previewStock} {product.unit || 'UN'}
              </span>
            </div>
          </div>

          {/* Seleção do Tipo */}
          <div>
            <label className="text-[11px] text-slate-400 block mb-1.5">Tipo de Movimentação *</label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setMovementType('entrada_manual');
                  resetAttemptKey();
                }}
                className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border transition flex flex-col items-center gap-1 ${
                  movementType === 'entrada_manual'
                    ? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/60'
                    : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                <ArrowUpCircle className="w-4 h-4" />
                <span>Entrada</span>
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setMovementType('ajuste_positivo');
                  resetAttemptKey();
                }}
                className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border transition flex flex-col items-center gap-1 ${
                  movementType === 'ajuste_positivo'
                    ? 'bg-blue-600/20 text-blue-300 border-blue-500/60'
                    : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Ajuste (+)</span>
              </button>

              <button
                type="button"
                disabled={isSubmitting || product.isActive === false}
                title={product.isActive === false ? 'Produto inativo não permite ajuste negativo' : undefined}
                onClick={() => {
                  setMovementType('ajuste_negativo');
                  resetAttemptKey();
                }}
                className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border transition flex flex-col items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed ${
                  movementType === 'ajuste_negativo'
                    ? 'bg-rose-600/20 text-rose-300 border-rose-500/60'
                    : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                <ArrowDownCircle className="w-4 h-4" />
                <span>Ajuste (-)</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Quantidade ({product.unit || 'UN'}) *
              </label>
              <input
                type="number"
                step="any"
                min="0.0001"
                required
                disabled={isSubmitting}
                value={quantityStr}
                onChange={(e) => {
                  setQuantityStr(e.target.value);
                  resetAttemptKey();
                }}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white font-bold focus:outline-none focus:border-blue-500"
              />
            </div>

            {movementType === 'entrada_manual' && !hideRevenue && (
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Custo Unitário (R$ opcional)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={isSubmitting}
                  value={unitCostStr}
                  onChange={(e) => {
                    setUnitCostStr(e.target.value);
                    resetAttemptKey();
                  }}
                  placeholder={product.costPrice ? String(product.costPrice) : '0.00'}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            )}
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Motivo da Movimentação *</label>
            <textarea
              rows={2}
              required
              disabled={isSubmitting}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                resetAttemptKey();
              }}
              placeholder={
                movementType === 'entrada_manual'
                  ? 'Ex: Nota fiscal #1234 - reposição fornecedor'
                  : movementType === 'ajuste_positivo'
                  ? 'Ex: Conferência física / item localizado na bancada'
                  : 'Ex: Perda, avaria ou correção de contagem'
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
            />
          </div>

          {(errorMsg || isNegativePreview || isInactiveOutBlocked) && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>
                {errorMsg ||
                  (isInactiveOutBlocked
                    ? 'Produto inativo não pode receber ajustes negativos.'
                    : `Saldo insuficiente para baixar ${validQty} ${product.unit || 'UN'} (disponível: ${product.stock}).`)}
              </span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-lg disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isNegativePreview || isInactiveOutBlocked}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-lg shadow-md shadow-blue-600/30 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isSubmitting ? 'Registrando...' : 'Confirmar Movimentação'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
