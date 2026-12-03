import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, RefreshCw, X } from 'lucide-react';
import { CompanyContract, ContractStatus } from '../../types';
import { api } from '../../services/api';
import {
  CONTRACT_STATUS_META,
  CONTRACT_STATUS_TRANSITIONS,
  formatApiErrorMessage,
  generateContractClientRequestId,
  getTodayIsoDateLocal
} from '../../utils/contractHelpers';

interface ContractStatusModalProps {
  contract: CompanyContract | null;
  onClose: () => void;
  onStatusUpdated: (contract: CompanyContract) => void | Promise<void>;
}

export const ContractStatusModal: React.FC<ContractStatusModalProps> = ({
  contract,
  onClose,
  onStatusUpdated
}) => {
  const allowedTargets = useMemo(
    () => (contract ? CONTRACT_STATUS_TRANSITIONS[contract.status] || [] : []),
    [contract]
  );

  const [targetStatus, setTargetStatus] = useState<ContractStatus | ''>('');
  const [effectiveDate, setEffectiveDate] = useState<string>(() => getTodayIsoDateLocal());
  const [reason, setReason] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [clientRequestId, setClientRequestId] = useState<string>(() =>
    generateContractClientRequestId('ctr-status')
  );
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!contract) return;
    const targets = CONTRACT_STATUS_TRANSITIONS[contract.status] || [];
    setTargetStatus(targets[0] || '');
    setEffectiveDate(getTodayIsoDateLocal());
    setReason('');
    setNotes('');
    setClientRequestId(generateContractClientRequestId('ctr-status'));
    setErrorMessage(null);
  }, [contract]);

  if (!contract) return null;

  const isReasonRequired = targetStatus === 'suspenso' || targetStatus === 'cancelado';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || !targetStatus) return;
    setErrorMessage(null);

    if (isReasonRequired && !reason.trim()) {
      setErrorMessage('Informe o motivo para suspender ou cancelar o contrato.');
      return;
    }

    setIsSaving(true);
    try {
      const updated = await api.transitionCompanyContractStatus(contract.id, {
        status: targetStatus,
        effectiveDate,
        reason: reason.trim() || undefined,
        notes: notes.trim() || undefined,
        clientRequestId
      });
      await onStatusUpdated(updated);
      onClose();
    } catch (err: any) {
      setErrorMessage(
        formatApiErrorMessage(err, 'Não foi possível alterar a situação do contrato.')
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      data-testid="contract-status-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="contract-status-modal-title"
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl my-auto"
      >
        <div className="h-1.5 w-full bg-gradient-to-r from-indigo-500 to-cyan-500" />
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
              <RefreshCw className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="contract-status-modal-title" className="text-base font-black text-white truncate">
                Alterar Status — {contract.code}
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
            aria-label="Fechar modal de status"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {errorMessage && (
            <div
              data-testid="contract-status-error"
              role="alert"
              className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">Status Atual:</span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                CONTRACT_STATUS_META[contract.status].badgeClass
              }`}
            >
              {CONTRACT_STATUS_META[contract.status].label}
            </span>
          </div>

          {allowedTargets.length === 0 ? (
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300">
              Este contrato encontra-se em estado terminal (
              <strong>{CONTRACT_STATUS_META[contract.status].label}</strong>) e não permite novas transições.
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  Novo Status Permitido *
                </label>
                <select
                  data-testid="contract-status-target"
                  value={targetStatus}
                  onChange={(e) => setTargetStatus(e.target.value as ContractStatus)}
                  className="w-full bg-slate-950 border border-slate-700 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                  required
                >
                  {allowedTargets.map((statusKey) => (
                    <option key={statusKey} value={statusKey}>
                      {CONTRACT_STATUS_META[statusKey].label}
                    </option>
                  ))}
                </select>
                {targetStatus && (
                  <p className="mt-1 text-[11px] text-slate-400">
                    {CONTRACT_STATUS_META[targetStatus].description}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  Data Efetiva *
                </label>
                <input
                  type="date"
                  data-testid="contract-status-effective-date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  {isReasonRequired ? 'Motivo / Justificativa *' : 'Motivo / Justificativa (Opcional)'}
                </label>
                <textarea
                  data-testid="contract-status-reason"
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={
                    isReasonRequired
                      ? 'Obrigatório informar o motivo para suspensão ou cancelamento...'
                      : 'Descreva o motivo da alteração de situação...'
                  }
                  className="w-full bg-slate-950 border border-slate-700 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  Observações Adicionais (Opcional)
                </label>
                <input
                  type="text"
                  data-testid="contract-status-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Detalhes complementares registrados no histórico..."
                  className="w-full bg-slate-950 border border-slate-700 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                />
              </div>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition disabled:opacity-50"
            >
              Cancelar
            </button>
            {allowedTargets.length > 0 && (
              <button
                type="submit"
                data-testid="contract-status-submit"
                disabled={isSaving}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-lg shadow-indigo-600/25 transition disabled:opacity-60"
              >
                {isSaving ? 'Atualizando...' : 'Confirmar Mudança'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
