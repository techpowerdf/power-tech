import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  DollarSign,
  Edit,
  FileText,
  History,
  RefreshCw,
  ShieldCheck,
  Trash2,
  TrendingUp,
  X
} from 'lucide-react';
import { CompanyContract, ContractHistoryEvent } from '../../types';
import { api } from '../../services/api';
import {
  CONTRACT_HISTORY_EVENT_META,
  CONTRACT_STATUS_META,
  CONTRACT_STATUS_TRANSITIONS,
  formatApiErrorMessage,
  formatBillingCycleLabel,
  formatCurrencyBrl,
  formatIsoDateBr,
  formatIsoDateTimeBr,
  sortContractHistoryChronological
} from '../../utils/contractHelpers';

interface ContractDetailModalProps {
  contract: CompanyContract | null;
  onClose: () => void;
  onEditContract: (contract: CompanyContract) => void;
  onOpenAdjustModal: (contract: CompanyContract) => void;
  onOpenStatusModal: (contract: CompanyContract) => void;
  onDeleteContract: (contract: CompanyContract) => void;
  onOpenCompanyDetail?: (companyId: string) => void;
}

export const ContractDetailModal: React.FC<ContractDetailModalProps> = ({
  contract,
  onClose,
  onEditContract,
  onOpenAdjustModal,
  onOpenStatusModal,
  onDeleteContract,
  onOpenCompanyDetail
}) => {
  const [historyOrder, setHistoryOrder] = useState<'asc' | 'desc'>('desc');
  const [historyItems, setHistoryItems] = useState<ContractHistoryEvent[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    if (!contract) return;
    let active = true;
    setHistoryError(null);
    setHistoryItems(sortContractHistoryChronological(contract.history || [], historyOrder));
    setIsLoadingHistory(true);

    api
      .getCompanyContractHistory(contract.id, historyOrder)
      .then((res) => {
        if (!active) return;
        setHistoryItems(Array.isArray(res.history) ? res.history : []);
      })
      .catch((err: any) => {
        if (!active) return;
        setHistoryError(formatApiErrorMessage(err, 'Erro ao carregar histórico do contrato.'));
      })
      .finally(() => {
        if (active) setIsLoadingHistory(false);
      });

    return () => {
      active = false;
    };
  }, [contract, historyOrder]);

  if (!contract) return null;

  const isClosed = contract.status === 'cancelado' || contract.status === 'encerrado';
  const hasAllowedTransitions = (CONTRACT_STATUS_TRANSITIONS[contract.status] || []).length > 0;
  const companyWasRenamed = Boolean(
    contract.currentCompanyName &&
      contract.currentCompanyName !== contract.companyNameSnapshot
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      data-testid="contract-detail-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="contract-detail-title"
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl overflow-hidden shadow-2xl my-auto flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-xs font-bold border border-slate-700">
                  {contract.code}
                </span>
                <span
                  data-testid="contract-detail-status-badge"
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                    CONTRACT_STATUS_META[contract.status].badgeClass
                  }`}
                >
                  {CONTRACT_STATUS_META[contract.status].label}
                </span>
                {contract.isOrphanCompany && (
                  <span
                    data-testid="contract-detail-orphan-company-badge"
                    className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 inline-flex items-center gap-1"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>Vínculo Empresa Órfão</span>
                  </span>
                )}
                {contract.isOrphanPlan && (
                  <span
                    data-testid="contract-detail-orphan-plan-badge"
                    className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500/15 text-orange-300 border border-orange-500/30 inline-flex items-center gap-1"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>Plano Original Ausente</span>
                  </span>
                )}
              </div>
              <h2 id="contract-detail-title" className="text-base font-black text-white mt-1">
                {contract.title}
              </h2>
              <p className="text-xs text-slate-400">
                Snapshot Empresa: <strong className="text-slate-200">{contract.companyNameSnapshot}</strong>
                {companyWasRenamed && (
                  <span>
                    {' '}
                    • Cadastro atual: <strong className="text-cyan-300">{contract.currentCompanyName}</strong>
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
            {!contract.isOrphanCompany && onOpenCompanyDetail && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCompanyDetail(contract.companyId);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1 transition"
              >
                <Building2 className="w-3.5 h-3.5 text-blue-400" />
                <span>Ver Empresa</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar detalhes do contrato"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Alertas de integridade / vínculos órfãos preservados */}
          {(contract.isOrphanCompany || contract.isOrphanPlan || companyWasRenamed) && (
            <div className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-500/30 text-xs text-amber-200 space-y-1">
              {contract.isOrphanCompany && (
                <p>
                  <strong>Empresa vinculada não localizada:</strong> o cadastro da empresa (ID{' '}
                  <code className="text-amber-300">{contract.companyId}</code>) foi removido ou não existe mais. O snapshot histórico{' '}
                  <strong>{contract.companyNameSnapshot}</strong> permanece preservado integralmente.
                </p>
              )}
              {contract.isOrphanPlan && (
                <p>
                  <strong>Plano de referência ausente:</strong> o plano original (
                  <strong>{contract.planNameSnapshot || contract.planId}</strong>) não está mais ativo/presente, mas as condições e serviços do contrato continuam preservados por snapshot.
                </p>
              )}
              {companyWasRenamed && !contract.isOrphanCompany && (
                <p>
                  <strong>Empresa renomeada após criação do contrato:</strong> o nome histórico original do contrato permanece{' '}
                  <strong>{contract.companyNameSnapshot}</strong>, enquanto o cadastro atual da empresa é{' '}
                  <strong>{contract.currentCompanyName}</strong>.
                </p>
              )}
            </div>
          )}

          {/* Barra de ações permitidas pelo estado atual */}
          <div className="flex items-center gap-2 flex-wrap bg-slate-950/80 border border-slate-800 rounded-xl p-3">
            <button
              type="button"
              data-testid="contract-detail-edit-btn"
              disabled={isClosed}
              onClick={() => onEditContract(contract)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 transition"
              title={
                isClosed
                  ? 'Contratos cancelados ou encerrados não permitem edição'
                  : 'Editar dados operacionais (título, dia, vigência, escopo, notas)'
              }
            >
              <Edit className="w-3.5 h-3.5 text-cyan-400" />
              <span>Editar Dados Operacionais</span>
            </button>

            <button
              type="button"
              data-testid="contract-detail-adjust-btn"
              disabled={isClosed}
              onClick={() => onOpenAdjustModal(contract)}
              className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 disabled:cursor-not-allowed text-amber-300 border border-amber-500/30 text-xs font-bold inline-flex items-center gap-1.5 transition"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Reajustar Valor / Ciclo</span>
            </button>

            {hasAllowedTransitions && (
              <button
                type="button"
                data-testid="contract-detail-status-btn"
                onClick={() => onOpenStatusModal(contract)}
                className="px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 text-xs font-bold inline-flex items-center gap-1.5 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Alterar Status</span>
              </button>
            )}

            {contract.canDeletePhysically && (
              <button
                type="button"
                data-testid="contract-detail-delete-btn"
                onClick={() => onDeleteContract(contract)}
                className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-bold inline-flex items-center gap-1.5 transition ml-auto"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir Rascunho</span>
              </button>
            )}
          </div>

          {/* Grid resumo financeiro e datas */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-1.5 text-xs">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
                <span>Valores & Periodicidade</span>
              </span>
              <p className="text-lg font-black text-emerald-400">
                {formatCurrencyBrl(contract.billingAmount)}
              </p>
              <p className="text-slate-300">
                Ciclo: <strong>{formatBillingCycleLabel(contract.billingCycle, contract.customCycleMonths)}</strong>
              </p>
              <p className="text-slate-400 text-[11px]">
                Equiv. mensal (backend):{' '}
                <strong className="text-slate-200">
                  {formatCurrencyBrl(contract.monthlyEquivalentValue ?? 0)}
                </strong>
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-1.5 text-xs">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                <span>Vigência & Vencimento</span>
              </span>
              <p className="text-slate-300">
                Dia de vencimento: <strong className="text-white">Dia {contract.billingDay}</strong>
              </p>
              <p className="text-slate-300">
                Próximo vencimento:{' '}
                <strong className="text-cyan-300">{formatIsoDateBr(contract.nextDueDate)}</strong>
              </p>
              <p className="text-slate-400 text-[11px]">
                Vigência: {formatIsoDateBr(contract.startDate)} até{' '}
                {contract.endDate ? formatIsoDateBr(contract.endDate) : 'Prazo indeterminado'}
              </p>
              <p className="text-slate-400 text-[11px]">
                Renovação automática: <strong className="text-slate-200">{contract.autoRenew ? 'Sim' : 'Não'}</strong>
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-1.5 text-xs">
              <span className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                <span>Plano & Marcos de Ciclo</span>
              </span>
              <p className="text-slate-300">
                Plano base:{' '}
                <strong className="text-white">
                  {contract.planNameSnapshot || 'Contrato Personalizado'}
                </strong>
              </p>
              {contract.activatedAt && (
                <p className="text-slate-400 text-[11px]">
                  Ativado em: {formatIsoDateTimeBr(contract.activatedAt)}
                </p>
              )}
              {contract.suspendedAt && (
                <p className="text-slate-400 text-[11px]">
                  Última suspensão: {formatIsoDateTimeBr(contract.suspendedAt)}
                </p>
              )}
              {contract.canceledAt && (
                <p className="text-rose-300 text-[11px]">
                  Cancelado em: {formatIsoDateTimeBr(contract.canceledAt)}
                </p>
              )}
              {contract.endedAt && (
                <p className="text-indigo-300 text-[11px]">
                  Encerrado em: {formatIsoDateTimeBr(contract.endedAt)}
                </p>
              )}
            </div>
          </div>

          {/* Descrição e Observações */}
          {(contract.description || contract.notes) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {contract.description && (
                <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1">
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">
                    Descrição / Objeto
                  </span>
                  <p className="text-slate-200 whitespace-pre-wrap">{contract.description}</p>
                </div>
              )}
              {contract.notes && (
                <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1">
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">
                    Observações Internas
                  </span>
                  <p className="text-slate-200 whitespace-pre-wrap">{contract.notes}</p>
                </div>
              )}
            </div>
          )}

          {/* Serviços contratados (Snapshot) */}
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>
                Serviços Incluídos no Contrato ({contract.includedServicesSnapshot?.length || 0})
              </span>
            </h3>

            {!contract.includedServicesSnapshot || contract.includedServicesSnapshot.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nenhum item de serviço detalhado neste contrato.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {contract.includedServicesSnapshot.map((srv) => (
                  <div
                    key={srv.id}
                    className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-xs flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">{srv.name}</p>
                      {srv.description && (
                        <p className="text-[11px] text-slate-400">{srv.description}</p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-[11px] font-bold text-cyan-300 block">
                        Qtd: {srv.quantity}
                      </span>
                      {srv.unitPrice !== undefined && (
                        <span className="text-[10px] text-slate-400 block">
                          {formatCurrencyBrl(srv.unitPrice)}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Histórico cronológico e imutável */}
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
                <History className="w-4 h-4 text-purple-400" />
                <span>Histórico Cronológico e Imutável ({historyItems.length} eventos)</span>
              </h3>

              <button
                type="button"
                data-testid="contract-history-order-toggle"
                onClick={() => setHistoryOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-300 inline-flex items-center gap-1 self-start sm:self-auto"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-cyan-400" />
                <span>
                  {historyOrder === 'desc' ? 'Mais recentes primeiro' : 'Mais antigos primeiro'}
                </span>
              </button>
            </div>

            {historyError && (
              <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-200">
                {historyError}
              </div>
            )}

            {isLoadingHistory && historyItems.length === 0 ? (
              <p className="text-xs text-slate-400">Carregando histórico...</p>
            ) : historyItems.length === 0 ? (
              <p className="text-xs text-slate-400">Nenhum evento registrado até o momento.</p>
            ) : (
              <div data-testid="contract-detail-history-list" className="space-y-2.5">
                {historyItems.map((evt) => {
                  const meta = CONTRACT_HISTORY_EVENT_META[evt.type] || {
                    label: evt.type,
                    badgeClass: 'bg-slate-800 text-slate-300 border-slate-700'
                  };
                  return (
                    <div
                      key={evt.id}
                      className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          <span className="text-slate-400 flex items-center gap-1 text-[11px]">
                            <Clock className="w-3 h-3" />
                            <span>{formatIsoDateTimeBr(evt.timestamp)}</span>
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400">
                          Por: <strong className="text-slate-200">{evt.changedBy}</strong>
                        </span>
                      </div>

                      {evt.reason && (
                        <p className="text-slate-200">
                          <span className="text-slate-400">Motivo:</span> {evt.reason}
                        </p>
                      )}

                      {(evt.previousBillingAmount !== undefined ||
                        evt.newBillingAmount !== undefined) && (
                        <p className="text-amber-300 font-medium">
                          {evt.previousBillingAmount !== undefined
                            ? `${formatCurrencyBrl(evt.previousBillingAmount)} (${
                                evt.previousBillingCycle
                                  ? formatBillingCycleLabel(
                                      evt.previousBillingCycle,
                                      evt.previousCustomCycleMonths ?? undefined
                                    )
                                  : ''
                              }) -> `
                            : 'Inicial: '}
                          <strong>
                            {formatCurrencyBrl(evt.newBillingAmount)} (
                            {evt.newBillingCycle
                              ? formatBillingCycleLabel(
                                  evt.newBillingCycle,
                                  evt.newCustomCycleMonths ?? undefined
                                )
                              : ''}
                            )
                          </strong>
                        </p>
                      )}

                      {(evt.previousStatus || evt.newStatus) && (
                        <p className="text-indigo-300 font-medium">
                          {evt.previousStatus
                            ? `${CONTRACT_STATUS_META[evt.previousStatus]?.label || evt.previousStatus} -> `
                            : 'Situação inicial: '}
                          <strong>
                            {evt.newStatus
                              ? CONTRACT_STATUS_META[evt.newStatus]?.label || evt.newStatus
                              : ''}
                          </strong>
                        </p>
                      )}

                      {evt.effectiveDate && (
                        <p className="text-[11px] text-slate-400">
                          Vigência efetiva: {formatIsoDateBr(evt.effectiveDate)}
                        </p>
                      )}

                      {evt.notes && (
                        <p className="text-[11px] text-slate-400 italic">{evt.notes}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
