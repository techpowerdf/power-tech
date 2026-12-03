import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Building2,
  FileText,
  DollarSign,
  RotateCcw,
  Ban,
  Clock,
  ArrowUpDown,
  AlertTriangle,
  CheckCircle2,
  Receipt,
  Loader2,
  Info
} from 'lucide-react';
import type {
  Receivable,
  ReceivableHistoryEventType,
  ReceivablePayment
} from '../../types';
import { CONTRACT_BILLING_CYCLE_LABELS } from '../../utils/contractHelpers';
import {
  RECEIVABLE_PAYMENT_METHOD_LABELS,
  RECEIVABLE_STATUS_BADGE_CLASSES,
  RECEIVABLE_STATUS_LABELS,
  computeReceivableEffectiveStatus,
  formatCurrencyBrl,
  formatIsoDateBr,
  formatIsoDateTimeBr,
  formatReferenceMonthBr,
  sortReceivableHistoryChronological,
  toCents
} from '../../utils/receivableHelpers';

interface ReceivableDetailModalProps {
  isOpen: boolean;
  receivable: Receivable | null;
  isLoadingDetail?: boolean;
  isBlockedByChildModal?: boolean;
  canRecordPayment: boolean;
  canReversePayment: boolean;
  canCancelReceivable: boolean;
  hideValues?: boolean;
  onClose: () => void;
  onOpenPayment: (receivable: Receivable) => void;
  onRequestReversePayment: (receivable: Receivable, payment: ReceivablePayment) => void;
  onRequestCancelReceivable: (receivable: Receivable) => void;
}

const HISTORY_EVENT_LABELS: Record<ReceivableHistoryEventType, string> = {
  emissao: 'Emissão da cobrança',
  pagamento_parcial: 'Pagamento parcial',
  quitacao: 'Quitação do título',
  estorno_pagamento: 'Estorno de pagamento',
  cancelamento: 'Cancelamento da cobrança',
  atualizacao: 'Atualização'
};

export const ReceivableDetailModal: React.FC<ReceivableDetailModalProps> = ({
  isOpen,
  receivable,
  isLoadingDetail = false,
  isBlockedByChildModal = false,
  canRecordPayment,
  canReversePayment,
  canCancelReceivable,
  hideValues = false,
  onClose,
  onOpenPayment,
  onRequestReversePayment,
  onRequestCancelReceivable
}) => {
  const [historyOrder, setHistoryOrder] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    if (!isOpen || isBlockedByChildModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isBlockedByChildModal, onClose]);

  const sortedHistory = useMemo(() => {
    if (!receivable) return [];
    return sortReceivableHistoryChronological(receivable.history || [], historyOrder);
  }, [receivable, historyOrder]);

  if (!isOpen || !receivable) return null;

  const { effectiveStatus, isOverdue } = computeReceivableEffectiveStatus(receivable);
  const companyDisplay = receivable.currentCompanyName || receivable.companyNameSnapshot;
  const hasCompanyRename =
    Boolean(receivable.currentCompanyName) &&
    receivable.currentCompanyName !== receivable.companyNameSnapshot;
  const paidCents = toCents(receivable.paidAmount);
  const remainingCents = toCents(receivable.remainingBalance);
  const isCanceled = effectiveStatus === 'cancelado' || receivable.status === 'cancelado';
  const canPayNow = canRecordPayment && !isCanceled && remainingCents > 0;
  const canCancelNow = canCancelReceivable && !isCanceled && paidCents === 0;

  const sortedPayments = [...(receivable.payments || [])].sort(
    (a, b) => new Date(b.recordedAt || 0).getTime() - new Date(a.recordedAt || 0).getTime()
  );

  const sortedEvents = [...(receivable.financialEvents || [])].sort(
    (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
  );

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receivable-detail-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-200">
        {/* Cabeçalho */}
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="receivable-detail-modal-title"
                className="text-base font-bold text-slate-800 dark:text-white flex items-center gap-2"
              >
                <Receipt className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                {receivable.code}
              </h3>
              <span
                className={`px-2.5 py-0.5 text-[11px] font-bold rounded-full border ${
                  RECEIVABLE_STATUS_BADGE_CLASSES[effectiveStatus]
                }`}
              >
                {RECEIVABLE_STATUS_LABELS[effectiveStatus]}
              </span>
              {isOverdue && (
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-rose-600 text-white">
                  Vencida
                </span>
              )}
              {isLoadingDetail && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-semibold">
                <Building2 className="w-3.5 h-3.5 text-slate-400" />
                {companyDisplay}
              </span>
              <span className="text-slate-400">•</span>
              <span className="inline-flex items-center gap-1">
                <FileText className="w-3.5 h-3.5 text-slate-400" />
                {receivable.contractCodeSnapshot} — {receivable.contractTitleSnapshot}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canPayNow && (
              <button
                type="button"
                onClick={() => onOpenPayment(receivable)}
                className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm flex items-center gap-1.5 transition-all"
              >
                <DollarSign className="w-3.5 h-3.5" />
                Registrar Pagamento
              </button>
            )}
            {canCancelNow && (
              <button
                type="button"
                onClick={() => onRequestCancelReceivable(receivable)}
                className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-rose-200 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 flex items-center gap-1.5 transition-all"
              >
                <Ban className="w-3.5 h-3.5" />
                Cancelar Cobrança
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
              title="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Corpo */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          {/* Alertas de Snapshot / Vínculo Órfão / Regra de Cancelamento */}
          {(receivable.isOrphanCompany ||
            receivable.isOrphanContract ||
            hasCompanyRename ||
            (!isCanceled && paidCents > 0 && canCancelReceivable)) && (
            <div className="space-y-2">
              {hasCompanyRename && (
                <div className="rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-500/10 px-3 py-2 text-xs text-blue-800 dark:text-blue-200 flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Cadastro atual: <strong>{receivable.currentCompanyName}</strong>. Snapshot
                    histórico preservado na emissão:{' '}
                    <strong>{receivable.companyNameSnapshot}</strong>.
                  </span>
                </div>
              )}

              {(receivable.isOrphanCompany || receivable.isOrphanContract) && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {receivable.isOrphanCompany &&
                      'A empresa original não está mais ativa/presente no cadastro, mas o snapshot histórico permanece preservado. '}
                    {receivable.isOrphanContract &&
                      'O contrato vinculado não foi localizado no cadastro atual; os dados originais da cobrança estão preservados.'}
                  </span>
                </div>
              )}

              {!isCanceled && paidCents > 0 && canCancelReceivable && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
                  <span>
                    Título possui recebimentos confirmados. Para cancelar a cobrança, estorne antes
                    os pagamentos ativos (exclusão física nunca é permitida para preservar a
                    auditoria).
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Cancelamento Info */}
          {isCanceled && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <Ban className="w-4 h-4" />
                Cobrança Cancelada
              </div>
              <div>
                Cancelada em {formatIsoDateTimeBr(receivable.canceledAt)} por{' '}
                <strong>{receivable.canceledBy || 'Administrador'}</strong>.
              </div>
              {receivable.cancellationReason && (
                <div>
                  Motivo: <strong>{receivable.cancellationReason}</strong>
                </div>
              )}
            </div>
          )}

          {/* Cards Financeiros e Datas */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Valor Original
              </div>
              <div className="text-lg font-bold text-slate-800 dark:text-white mt-0.5">
                {formatCurrencyBrl(receivable.originalAmount, hideValues)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Comp.: {formatReferenceMonthBr(receivable.referenceMonth)}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                Total Recebido
              </div>
              <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                {formatCurrencyBrl(receivable.paidAmount, hideValues)}
              </div>
              <div className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80 mt-0.5">
                {receivable.lastPaymentDate
                  ? `Último pag.: ${formatIsoDateBr(receivable.lastPaymentDate)}`
                  : paidCents > 0
                  ? 'Pagamento(s) confirmado(s)'
                  : 'Sem recebimento confirmado'}
              </div>
            </div>

            <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/60 dark:bg-amber-500/10 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                Saldo Pendente
              </div>
              <div className="text-lg font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                {formatCurrencyBrl(receivable.remainingBalance, hideValues)}
              </div>
              <div className="text-[11px] text-amber-700/80 dark:text-amber-300/80 mt-0.5">
                {remainingCents === 0 ? 'Sem saldo pendente' : 'Aguardando liquidação'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Emissão & Vencimento
              </div>
              <div className="text-sm font-bold text-slate-800 dark:text-white mt-0.5">
                Venc.: {formatIsoDateBr(receivable.dueDate)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Emissão: {formatIsoDateBr(receivable.issueDate)}
              </div>
            </div>
          </div>

          {/* Metadados do Contrato / Cobrança */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <span className="text-slate-400 block text-[11px]">Plano (Snapshot)</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {receivable.planNameSnapshot || 'Sem plano vinculado'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px]">Periodicidade / Período</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {CONTRACT_BILLING_CYCLE_LABELS[receivable.billingCycleSnapshot] ||
                  receivable.billingCycleSnapshot}{' '}
                • Chave {receivable.billingPeriodKey}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px]">Emitido por / Lote</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {receivable.createdBy || 'Sistema'}
                {receivable.generationBatchId ? ` • Lote ${receivable.generationBatchId}` : ''}
              </span>
            </div>
            {receivable.notes && (
              <div className="sm:col-span-2 lg:col-span-3 pt-1 border-t border-slate-100 dark:border-slate-800">
                <span className="text-slate-400 block text-[11px]">Observações</span>
                <span className="text-slate-700 dark:text-slate-300">{receivable.notes}</span>
              </div>
            )}
          </div>

          {/* Pagamentos Registrados */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 flex items-center justify-between">
              <span>Pagamentos Registrados ({sortedPayments.length})</span>
            </h4>

            {sortedPayments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                Nenhum pagamento registrado para esta cobrança até o momento.
              </div>
            ) : (
              <div className="space-y-2">
                {sortedPayments.map((pay) => {
                  const isReversed = pay.status === 'estornado';
                  return (
                    <div
                      key={pay.id}
                      className={`rounded-xl border p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isReversed
                          ? 'border-rose-200/80 dark:border-rose-500/30 bg-rose-50/40 dark:bg-rose-500/5'
                          : 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-500/5'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold rounded-full border ${
                              isReversed
                                ? 'bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/30'
                                : 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30'
                            }`}
                          >
                            {isReversed ? 'Estornado' : 'Confirmado'}
                          </span>
                          <span className="font-bold text-sm text-slate-800 dark:text-white">
                            {formatCurrencyBrl(pay.amount, hideValues)}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            via{' '}
                            {RECEIVABLE_PAYMENT_METHOD_LABELS[pay.paymentMethod] ||
                              pay.paymentMethod}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            em {formatIsoDateBr(pay.paymentDate)}
                          </span>
                        </div>

                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Registrado por <strong>{pay.recordedBy}</strong> em{' '}
                          {formatIsoDateTimeBr(pay.recordedAt)}
                          {pay.referenceCode ? ` • Ref.: ${pay.referenceCode}` : ''}
                        </div>

                        {pay.notes && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300">
                            Obs.: {pay.notes}
                          </div>
                        )}

                        {isReversed && (
                          <div className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-100/70 dark:bg-rose-500/10 rounded-lg px-2.5 py-1.5 mt-1">
                            Estornado em {formatIsoDateBr(pay.reversalDate)} por{' '}
                            <strong>{pay.reversedBy || 'Administrador'}</strong> — Motivo:{' '}
                            <strong>{pay.reversalReason || 'Não informado'}</strong>
                          </div>
                        )}
                      </div>

                      {!isReversed && canReversePayment && (
                        <button
                          type="button"
                          onClick={() => onRequestReversePayment(receivable, pay)}
                          className="px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-500/40 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 font-semibold text-xs flex items-center gap-1.5 self-start sm:self-center shrink-0 transition-all"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Estornar
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Eventos Financeiros (Ledger) */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Eventos Financeiros ({sortedEvents.length})
            </h4>

            {sortedEvents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                Nenhum evento financeiro de caixa registrado ainda.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Data Efetiva</th>
                      <th className="px-3 py-2">Tipo</th>
                      <th className="px-3 py-2">Forma</th>
                      <th className="px-3 py-2">Responsável</th>
                      <th className="px-3 py-2 text-right">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {sortedEvents.map((evt) => {
                      const isReversal = evt.type === 'estorno' || evt.amount < 0;
                      return (
                        <tr key={evt.id} className="bg-white dark:bg-slate-900">
                          <td className="px-3 py-2 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatIsoDateBr(evt.effectiveDate)}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`font-semibold ${
                                isReversal
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {isReversal ? 'Estorno (-)' : 'Recebimento (+)'}
                            </span>
                            {evt.reason && (
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {evt.reason}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                            {RECEIVABLE_PAYMENT_METHOD_LABELS[evt.paymentMethod] ||
                              evt.paymentMethod}
                          </td>
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                            {evt.actor}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-bold whitespace-nowrap ${
                              isReversal
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {formatCurrencyBrl(evt.amount, hideValues)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Histórico Cronológico */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Histórico Cronológico ({sortedHistory.length})
              </h4>
              <button
                type="button"
                onClick={() => setHistoryOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
              >
                <ArrowUpDown className="w-3 h-3" />
                {historyOrder === 'desc' ? 'Mais recentes primeiro' : 'Mais antigos primeiro'}
              </button>
            </div>

            {sortedHistory.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                Nenhum evento no histórico desta cobrança.
              </div>
            ) : (
              <div className="space-y-2">
                {sortedHistory.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                        {HISTORY_EVENT_LABELS[item.type] || item.type}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatIsoDateTimeBr(item.timestamp)} • {item.actor}
                      </span>
                    </div>

                    <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                      {(item.previousStatus || item.newStatus) && (
                        <div>
                          Status:{' '}
                          {item.previousStatus
                            ? RECEIVABLE_STATUS_LABELS[item.previousStatus] || item.previousStatus
                            : '—'}{' '}
                          →{' '}
                          <strong>
                            {item.newStatus
                              ? RECEIVABLE_STATUS_LABELS[item.newStatus] || item.newStatus
                              : '—'}
                          </strong>
                        </div>
                      )}
                      {typeof item.amountDelta === 'number' && item.amountDelta !== 0 && (
                        <div>
                          Variação recebida:{' '}
                          <strong
                            className={
                              item.amountDelta < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }
                          >
                            {formatCurrencyBrl(item.amountDelta, hideValues)}
                          </strong>
                        </div>
                      )}
                      {item.reason && (
                        <div>
                          Motivo: <strong>{item.reason}</strong>
                        </div>
                      )}
                      {item.notes && <div>Obs.: {item.notes}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Rodapé */}
        <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
