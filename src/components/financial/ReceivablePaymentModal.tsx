import React, { useEffect, useMemo, useState } from 'react';
import { X, DollarSign, Calendar, CreditCard, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import type {
  Receivable,
  ReceivablePaymentMethod,
  RecordReceivablePaymentPayload
} from '../../types';
import {
  RECEIVABLE_PAYMENT_METHOD_LABELS,
  VALID_RECEIVABLE_PAYMENT_METHODS,
  formatCurrencyBrl,
  formatIsoDateBr,
  formatReceivableApiError,
  formatReferenceMonthBr,
  fromCents,
  generateReceivableClientRequestId,
  getTodayIsoDateLocal,
  toCents
} from '../../utils/receivableHelpers';

interface ReceivablePaymentModalProps {
  isOpen: boolean;
  receivable: Receivable | null;
  onClose: () => void;
  onSubmitPayment: (
    receivableId: string,
    payload: RecordReceivablePaymentPayload
  ) => Promise<void>;
}

function parseDecimalInput(raw: string): number {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return NaN;
  // Suporta formatos "1.234,56", "1234,56" ou "1234.56"
  if (cleaned.includes(',') && cleaned.includes('.')) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    return Number(normalized);
  }
  const normalized = cleaned.replace(',', '.');
  return Number(normalized);
}

export const ReceivablePaymentModal: React.FC<ReceivablePaymentModalProps> = ({
  isOpen,
  receivable,
  onClose,
  onSubmitPayment
}) => {
  const [amountInput, setAmountInput] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayIsoDateLocal());
  const [paymentMethod, setPaymentMethod] = useState<ReceivablePaymentMethod>('pix');
  const [referenceCode, setReferenceCode] = useState('');
  const [notes, setNotes] = useState('');
  const [clientRequestId, setClientRequestId] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen || !receivable) return;
    const balance = Number(receivable.remainingBalance ?? 0);
    setAmountInput(balance > 0 ? balance.toFixed(2).replace('.', ',') : '');
    setPaymentDate(getTodayIsoDateLocal());
    setPaymentMethod('pix');
    setReferenceCode('');
    setNotes('');
    setClientRequestId(generateReceivableClientRequestId('pay'));
    setErrorMsg('');
    setIsSubmitting(false);
  }, [isOpen, receivable?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  const remainingCents = useMemo(
    () => toCents(receivable?.remainingBalance ?? 0),
    [receivable?.remainingBalance]
  );

  const parsedAmount = useMemo(() => parseDecimalInput(amountInput), [amountInput]);
  const parsedCents = useMemo(() => {
    if (!Number.isFinite(parsedAmount)) return 0;
    return toCents(parsedAmount);
  }, [parsedAmount]);

  const isOverpayment = parsedCents > remainingCents;
  const isInvalidAmount = !Number.isFinite(parsedAmount) || parsedCents <= 0;
  const postPaymentRemainingCents = Math.max(0, remainingCents - parsedCents);

  if (!isOpen || !receivable) return null;

  const companyDisplay = receivable.currentCompanyName || receivable.companyNameSnapshot;

  const handleAmountChange = (val: string) => {
    setAmountInput(val);
    setErrorMsg('');
    setClientRequestId(generateReceivableClientRequestId('pay'));
  };

  const handleFillFullBalance = () => {
    const val = fromCents(remainingCents).toFixed(2).replace('.', ',');
    handleAmountChange(val);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (isInvalidAmount) {
      setErrorMsg('Informe um valor de pagamento válido maior que zero.');
      return;
    }

    if (isOverpayment) {
      setErrorMsg(
        `O valor informado (${formatCurrencyBrl(fromCents(parsedCents))}) excede o saldo pendente (${formatCurrencyBrl(fromCents(remainingCents))}).`
      );
      return;
    }

    if (!paymentDate) {
      setErrorMsg('Informe a data do pagamento.');
      return;
    }

    setErrorMsg('');
    setIsSubmitting(true);
    try {
      await onSubmitPayment(receivable.id, {
        amount: fromCents(parsedCents),
        paymentDate,
        paymentMethod,
        referenceCode: referenceCode.trim() || undefined,
        notes: notes.trim() || undefined,
        clientRequestId: clientRequestId || generateReceivableClientRequestId('pay')
      });
      onClose();
    } catch (err) {
      setErrorMsg(formatReceivableApiError(err, 'Não foi possível registrar o pagamento.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receivable-payment-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <div>
            <h3
              id="receivable-payment-modal-title"
              className="text-base font-bold text-slate-800 dark:text-white flex items-center gap-2"
            >
              <DollarSign className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Registrar Pagamento — {receivable.code}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {companyDisplay} • {receivable.contractCodeSnapshot} • Comp.{' '}
              {formatReferenceMonthBr(receivable.referenceMonth)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
            title="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Resumo de Saldos */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Original
              </div>
              <div className="text-sm font-bold text-slate-800 dark:text-white mt-0.5">
                {formatCurrencyBrl(receivable.originalAmount)}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                Já Recebido
              </div>
              <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                {formatCurrencyBrl(receivable.paidAmount)}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                Saldo Pendente
              </div>
              <div className="text-sm font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                {formatCurrencyBrl(receivable.remainingBalance)}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between px-1">
            <span>Vencimento: {formatIsoDateBr(receivable.dueDate)}</span>
            <button
              type="button"
              onClick={handleFillFullBalance}
              className="text-blue-600 dark:text-blue-400 hover:underline font-semibold"
            >
              Preencher saldo total ({formatCurrencyBrl(receivable.remainingBalance)})
            </button>
          </div>

          {/* Valor e Data */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="rcv-pay-amount"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Valor Recebido (R$) *
              </label>
              <input
                id="rcv-pay-amount"
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => handleAmountChange(e.target.value)}
                placeholder="0,00"
                required
                className={`w-full px-3 py-2 text-sm rounded-xl border bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 ${
                  isOverpayment
                    ? 'border-rose-400 focus:ring-rose-500/30'
                    : 'border-slate-200 dark:border-slate-700 focus:ring-blue-500/30'
                }`}
              />
            </div>

            <div>
              <label
                htmlFor="rcv-pay-date"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" />
                  Data do Pagamento *
                </span>
              </label>
              <input
                id="rcv-pay-date"
                type="date"
                value={paymentDate}
                onChange={(e) => {
                  setPaymentDate(e.target.value);
                  setClientRequestId(generateReceivableClientRequestId('pay'));
                }}
                required
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>
          </div>

          {/* Feedback imediato parcial vs total vs excesso */}
          {!isInvalidAmount && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs flex items-center gap-2 ${
                isOverpayment
                  ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300'
                  : postPaymentRemainingCents === 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                  : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300'
              }`}
            >
              {isOverpayment ? (
                <>
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    Valor acima do saldo pendente ({formatCurrencyBrl(fromCents(remainingCents))}).
                    Não é permitido registrar pagamento superior ao saldo.
                  </span>
                </>
              ) : postPaymentRemainingCents === 0 ? (
                <>
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Este lançamento realizará a quitação total do título.</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Pagamento parcial — restará{' '}
                    <strong>{formatCurrencyBrl(fromCents(postPaymentRemainingCents))}</strong> em
                    aberto.
                  </span>
                </>
              )}
            </div>
          )}

          {/* Forma de Pagamento e Código de Referência */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="rcv-pay-method"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                <span className="inline-flex items-center gap-1">
                  <CreditCard className="w-3.5 h-3.5" />
                  Forma de Pagamento *
                </span>
              </label>
              <select
                id="rcv-pay-method"
                value={paymentMethod}
                onChange={(e) => {
                  setPaymentMethod(e.target.value as ReceivablePaymentMethod);
                  setClientRequestId(generateReceivableClientRequestId('pay'));
                }}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                {VALID_RECEIVABLE_PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {RECEIVABLE_PAYMENT_METHOD_LABELS[method]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="rcv-pay-ref"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Comprovante / Referência (opcional)
              </label>
              <input
                id="rcv-pay-ref"
                type="text"
                value={referenceCode}
                onChange={(e) => setReferenceCode(e.target.value)}
                placeholder="Ex: E2E PIX, NSU, nº boleto..."
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>
          </div>

          {/* Observações */}
          <div>
            <label
              htmlFor="rcv-pay-notes"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
            >
              Observações (opcional)
            </label>
            <textarea
              id="rcv-pay-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Detalhes do recebimento..."
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-none"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Ações */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isInvalidAmount || isOverpayment}
              className="px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm flex items-center gap-1.5 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Registrando...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Confirmar Pagamento
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
