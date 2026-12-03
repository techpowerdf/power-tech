import React, { useState, useEffect } from 'react';
import { CheckCircle2, X, DollarSign, Calendar, CreditCard, FileText, AlertCircle } from 'lucide-react';
import { Expense } from '../../types';
import { getTodayIsoDateLocal } from '../../utils/receivableHelpers';

interface PaymentModalProps {
  isOpen: boolean;
  expense: Expense | null;
  onClose: () => void;
  onConfirm: (data: { paidDate: string; paymentMethod: string; paidAmount: number; notes?: string }) => Promise<void>;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  isOpen,
  expense,
  onClose,
  onConfirm
}) => {
  const [paidDate, setPaidDate] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<string>('PIX');
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    if (isOpen && expense) {
      const todayStr = getTodayIsoDateLocal();
      setPaidDate(expense.dueDate || todayStr);
      setPaymentMethod(expense.paymentMethod || 'PIX');
      setPaidAmount(expense.amount ? String(expense.amount) : '');
      setNotes(expense.notes || '');
      setErrorMsg('');
      setIsSubmitting(false);
    }
  }, [isOpen, expense]);

  if (!isOpen || !expense) return null;

  const originalAmount = Number(expense.amount || 0);
  const currentPaidAmount = parseFloat(paidAmount.replace(',', '.')) || 0;
  const difference = currentPaidAmount - originalAmount;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentPaidAmount <= 0) {
      setErrorMsg('O valor pago deve ser maior que zero.');
      return;
    }
    if (!paidDate) {
      setErrorMsg('Informe a data efetiva do pagamento.');
      return;
    }

    try {
      setIsSubmitting(true);
      setErrorMsg('');
      await onConfirm({
        paidDate,
        paymentMethod: paymentMethod.toUpperCase(),
        paidAmount: currentPaidAmount,
        notes: notes ? notes.toUpperCase() : undefined
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Erro ao registrar baixa da despesa.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                Dar Baixa / Registrar Pagamento
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Confirme as informações da liquidação desta conta
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isSubmitting}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Resumo da Despesa */}
        <div className="p-6 space-y-4">
          <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-4 border border-slate-200 dark:border-slate-700/60 flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  Despesa
                </span>
                <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 line-clamp-1">
                  {expense.description}
                </h4>
                {expense.supplierName && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Fornecedor: <span className="font-medium text-slate-700 dark:text-slate-300">{expense.supplierName}</span>
                  </p>
                )}
              </div>
              <div className="text-right">
                <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  Valor Original
                </span>
                <p className="text-base font-black text-slate-900 dark:text-white">
                  R$ {originalAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
              <span>Vencimento: <strong>{expense.dueDate ? new Date(expense.dueDate + 'T12:00:00').toLocaleDateString('pt-BR') : 'Não definido'}</strong></span>
              {expense.costCenter && <span>Centro de Custo: <strong>{expense.costCenter}</strong></span>}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form id="payment-form" onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Data do Pagamento */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-blue-500" />
                  Data da Baixa / Pagamento *
                </label>
                <input
                  type="date"
                  value={paidDate}
                  onChange={(e) => setPaidDate(e.target.value)}
                  required
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
              </div>

              {/* Valor Efetivamente Pago */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                  <DollarSign className="w-3.5 h-3.5 text-emerald-500" />
                  Valor Pago (R$) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                  required
                  className="w-full h-10 px-3 text-sm font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
                {Math.abs(difference) > 0.009 && (
                  <p className={`text-[11px] mt-1 font-medium ${difference > 0 ? 'text-rose-500' : 'text-emerald-500'}`}>
                    {difference > 0
                      ? `+ R$ ${difference.toFixed(2)} (Juros / Multa)`
                      : `- R$ ${Math.abs(difference).toFixed(2)} (Desconto obtido)`}
                  </p>
                )}
              </div>
            </div>

            {/* Forma de Pagamento */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-blue-500" />
                Forma de Pagamento Utilizada *
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
              >
                <option value="PIX">PIX</option>
                <option value="DINHEIRO">DINHEIRO</option>
                <option value="CARTÃO DE DÉBITO">CARTÃO DE DÉBITO</option>
                <option value="CARTÃO DE CRÉDITO">CARTÃO DE CRÉDITO</option>
                <option value="BOLETO">BOLETO BANCÁRIO</option>
                <option value="TRANSFERÊNCIA">TRANSFERÊNCIA BANCÁRIA (TED/DOC)</option>
                <option value="A COMBINAR">A COMBINAR / OUTROS</option>
              </select>
            </div>

            {/* Observações da Liquidação */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-slate-400" />
                Observações da Baixa (Opcional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ex: Pago com desconto no Pix pelo app Santander"
                className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
              />
            </div>
          </form>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-xl transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="payment-form"
            disabled={isSubmitting}
            className="px-5 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 active:scale-95 rounded-xl shadow-md shadow-emerald-500/20 flex items-center gap-2 transition-all disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Registrando...
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                Confirmar Pagamento
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
