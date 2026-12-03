import React, { useEffect, useState } from 'react';
import { AlertCircle, Calendar, DollarSign, TrendingUp, X } from 'lucide-react';
import { CompanyContract, ContractBillingCycle } from '../../types';
import { api } from '../../services/api';
import {
  CONTRACT_BILLING_CYCLE_LABELS,
  VALID_BILLING_CYCLES,
  formatApiErrorMessage,
  formatBillingCycleLabel,
  formatCurrencyBrl,
  generateContractClientRequestId,
  getTodayIsoDateLocal
} from '../../utils/contractHelpers';

interface ContractAdjustModalProps {
  contract: CompanyContract | null;
  onClose: () => void;
  onAdjusted: (contract: CompanyContract) => void | Promise<void>;
}

export const ContractAdjustModal: React.FC<ContractAdjustModalProps> = ({
  contract,
  onClose,
  onAdjusted
}) => {
  const [billingAmount, setBillingAmount] = useState<string>('0');
  const [billingCycle, setBillingCycle] = useState<ContractBillingCycle>('mensal');
  const [customCycleMonths, setCustomCycleMonths] = useState<string>('2');
  const [effectiveDate, setEffectiveDate] = useState<string>(() => getTodayIsoDateLocal());
  const [reason, setReason] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [clientRequestId, setClientRequestId] = useState<string>(() =>
    generateContractClientRequestId('ctr-adjust')
  );
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!contract) return;
    setBillingAmount(String(contract.billingAmount ?? 0));
    setBillingCycle(contract.billingCycle || 'mensal');
    setCustomCycleMonths(String(contract.customCycleMonths || 2));
    setEffectiveDate(getTodayIsoDateLocal());
    setReason('');
    setNotes('');
    setClientRequestId(generateContractClientRequestId('ctr-adjust'));
    setErrorMessage(null);
  }, [contract]);

  if (!contract) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMessage(null);

    const parsedAmount = Number(billingAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      setErrorMessage('Informe um valor de cobrança válido (>= 0).');
      return;
    }
    if (!reason.trim()) {
      setErrorMessage('A justificativa do reajuste é obrigatória.');
      return;
    }

    setIsSaving(true);
    try {
      const updated = await api.adjustCompanyContract(contract.id, {
        billingAmount: parsedAmount,
        billingCycle,
        ...(billingCycle === 'personalizado'
          ? { customCycleMonths: Number(customCycleMonths) }
          : {}),
        effectiveDate,
        reason: reason.trim(),
        notes: notes.trim() || undefined,
        clientRequestId
      });
      await onAdjusted(updated);
      onClose();
    } catch (err: any) {
      setErrorMessage(
        formatApiErrorMessage(err, 'Não foi possível registrar o reajuste contratual.')
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      data-testid="contract-adjust-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="contract-adjust-title"
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl my-auto"
      >
        <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 to-orange-500" />
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="contract-adjust-title" className="text-base font-black text-white truncate">
                Reajustar Contrato — {contract.code}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {contract.currentCompanyName || contract.companyNameSnapshot}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Fechar modal de reajuste"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {errorMessage && (
            <div
              data-testid="contract-adjust-error"
              role="alert"
              className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Valores atuais */}
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-[10px] uppercase text-slate-500 font-bold block">
                Condição Atual
              </span>
              <strong className="text-white">
                {formatCurrencyBrl(contract.billingAmount)} •{' '}
                {formatBillingCycleLabel(contract.billingCycle, contract.customCycleMonths)}
              </strong>
            </div>
            <span className="text-[11px] text-amber-300 font-semibold">
              Gera evento imutável em history
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5 flex items-center gap-1">
                <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
                <span>Novo Valor (R$) *</span>
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                data-testid="contract-adjust-amount"
                value={billingAmount}
                onChange={(e) => setBillingAmount(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Nova Periodicidade *
              </label>
              <select
                data-testid="contract-adjust-cycle"
                value={billingCycle}
                onChange={(e) => setBillingCycle(e.target.value as ContractBillingCycle)}
                className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
              >
                {VALID_BILLING_CYCLES.map((cycle) => (
                  <option key={cycle} value={cycle}>
                    {CONTRACT_BILLING_CYCLE_LABELS[cycle]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {billingCycle === 'personalizado' && (
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  Meses do Ciclo Personalizado *
                </label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  step={1}
                  data-testid="contract-adjust-custom-months"
                  value={customCycleMonths}
                  onChange={(e) => setCustomCycleMonths(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                />
              </div>
            )}

            <div className={billingCycle === 'personalizado' ? '' : 'sm:col-span-2'}>
              <label className="block text-xs font-bold text-slate-300 mb-1.5 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-amber-400" />
                <span>Data de Vigência do Reajuste *</span>
              </label>
              <input
                type="date"
                data-testid="contract-adjust-effective-date"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">
              Justificativa Obrigatória *
            </label>
            <textarea
              data-testid="contract-adjust-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex: Reajuste anual IPCA, ampliação de parque coberto ou alteração de ciclo negociada com o cliente..."
              className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">
              Observações Adicionais (Opcional)
            </label>
            <input
              type="text"
              data-testid="contract-adjust-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anotações internas de apoio..."
              className="w-full bg-slate-950 border border-slate-700 focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              data-testid="contract-adjust-submit"
              disabled={isSaving}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow-lg shadow-amber-600/25 transition disabled:opacity-60"
            >
              {isSaving ? 'Aplicando...' : 'Confirmar Reajuste'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
