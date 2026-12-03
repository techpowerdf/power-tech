import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  CalendarClock,
  Eye,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Layers,
  FileCheck2,
  Ban
} from 'lucide-react';
import type {
  Company,
  CompanyContract,
  GenerateReceivablesPayload,
  GenerateReceivablesResponse,
  ReceivablePreviewRequest,
  ReceivablePreviewResponse
} from '../../types';
import { CONTRACT_BILLING_CYCLE_LABELS, CONTRACT_STATUS_LABELS } from '../../utils/contractHelpers';
import {
  formatCurrencyBrl,
  formatIsoDateBr,
  formatReceivableApiError,
  formatReferenceMonthBr,
  fromCents,
  generateReceivableClientRequestId,
  getCurrentYearMonthLocal,
  getTodayIsoDateLocal,
  isValidYearMonth,
  toCents
} from '../../utils/receivableHelpers';

interface ReceivableGenerateModalProps {
  isOpen: boolean;
  companies: Company[];
  contracts: CompanyContract[];
  onClose: () => void;
  onPreview: (payload: ReceivablePreviewRequest) => Promise<ReceivablePreviewResponse>;
  onGenerate: (payload: GenerateReceivablesPayload) => Promise<GenerateReceivablesResponse>;
}

type GenerationMode = 'batch' | 'individual';

export const ReceivableGenerateModal: React.FC<ReceivableGenerateModalProps> = ({
  isOpen,
  companies,
  contracts,
  onClose,
  onPreview,
  onGenerate
}) => {
  const [mode, setMode] = useState<GenerationMode>('batch');
  const [targetMonth, setTargetMonth] = useState(getCurrentYearMonthLocal());
  const [companyId, setCompanyId] = useState('');
  const [contractId, setContractId] = useState('');
  const [issueDate, setIssueDate] = useState(getTodayIsoDateLocal());
  const [notes, setNotes] = useState('');

  const [preview, setPreview] = useState<ReceivablePreviewResponse | null>(null);
  const [selectedContractIds, setSelectedContractIds] = useState<string[]>([]);
  const [clientRequestId, setClientRequestId] = useState('');

  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setMode('batch');
    setTargetMonth(getCurrentYearMonthLocal());
    setCompanyId('');
    setContractId('');
    setIssueDate(getTodayIsoDateLocal());
    setNotes('');
    setPreview(null);
    setSelectedContractIds([]);
    setClientRequestId(generateReceivableClientRequestId('gen'));
    setIsPreviewLoading(false);
    setIsGenerating(false);
    setErrorMsg('');
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPreviewLoading && !isGenerating) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isPreviewLoading, isGenerating, onClose]);

  const sortedCompanies = useMemo(
    () =>
      [...companies].sort((a, b) =>
        (a.tradeName || a.corporateName || '').localeCompare(
          b.tradeName || b.corporateName || ''
        )
      ),
    [companies]
  );

  const filteredContractsForSelect = useMemo(() => {
    const list = companyId
      ? contracts.filter((c) => c.companyId === companyId)
      : contracts;
    return [...list].sort((a, b) => a.code.localeCompare(b.code));
  }, [contracts, companyId]);

  const selectedEligibleItems = useMemo(() => {
    if (!preview) return [];
    const set = new Set(selectedContractIds);
    return preview.eligibleItems.filter((item) => set.has(item.contractId));
  }, [preview, selectedContractIds]);

  const selectedTotalAmount = useMemo(() => {
    const cents = selectedEligibleItems.reduce((acc, item) => acc + toCents(item.amount), 0);
    return fromCents(cents);
  }, [selectedEligibleItems]);

  if (!isOpen) return null;

  const invalidatePreview = () => {
    setPreview(null);
    setSelectedContractIds([]);
    setClientRequestId(generateReceivableClientRequestId('gen'));
    setErrorMsg('');
  };

  const handleRunPreview = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isPreviewLoading || isGenerating) return;

    const cleanMonth = targetMonth.trim();
    if (!isValidYearMonth(cleanMonth)) {
      setErrorMsg('Informe uma competência válida no formato AAAA-MM (ex: 2026-04).');
      return;
    }

    if (mode === 'individual' && !contractId) {
      setErrorMsg('Selecione o contrato para pré-visualizar a cobrança individual.');
      return;
    }

    setErrorMsg('');
    setIsPreviewLoading(true);
    try {
      const payload: ReceivablePreviewRequest = {
        targetMonth: cleanMonth,
        ...(companyId && mode === 'batch' ? { companyId } : {}),
        ...(mode === 'individual' && contractId ? { contractIds: [contractId] } : {})
      };
      const result = await onPreview(payload);
      setPreview(result);
      setSelectedContractIds(result.eligibleItems.map((item) => item.contractId));
      setClientRequestId(generateReceivableClientRequestId('gen'));
    } catch (err) {
      setPreview(null);
      setErrorMsg(formatReceivableApiError(err, 'Falha ao pré-visualizar cobranças elegíveis.'));
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const handleToggleContractSelection = (cId: string) => {
    setSelectedContractIds((prev) =>
      prev.includes(cId) ? prev.filter((id) => id !== cId) : [...prev, cId]
    );
    setClientRequestId(generateReceivableClientRequestId('gen'));
  };

  const handleToggleSelectAll = () => {
    if (!preview) return;
    if (selectedContractIds.length === preview.eligibleItems.length) {
      setSelectedContractIds([]);
    } else {
      setSelectedContractIds(preview.eligibleItems.map((i) => i.contractId));
    }
    setClientRequestId(generateReceivableClientRequestId('gen'));
  };

  const handleConfirmGenerate = async () => {
    if (!preview || isGenerating || isPreviewLoading) return;
    if (selectedEligibleItems.length === 0) {
      setErrorMsg('Selecione ao menos um contrato elegível para gerar cobrança.');
      return;
    }

    setErrorMsg('');
    setIsGenerating(true);
    try {
      const reqId = clientRequestId || generateReceivableClientRequestId('gen');
      const payload: GenerateReceivablesPayload =
        mode === 'individual' && contractId
          ? {
              targetMonth: preview.targetMonth,
              contractId,
              issueDate: issueDate || undefined,
              notes: notes.trim() || undefined,
              clientRequestId: reqId
            }
          : {
              targetMonth: preview.targetMonth,
              items: selectedEligibleItems.map((item) => ({
                contractId: item.contractId,
                billingPeriodKey: item.billingPeriodKey
              })),
              issueDate: issueDate || undefined,
              notes: notes.trim() || undefined,
              allowPartial: true,
              clientRequestId: reqId
            };

      await onGenerate(payload);
      onClose();
    } catch (err) {
      setErrorMsg(formatReceivableApiError(err, 'Não foi possível gerar as cobranças.'));
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receivable-generate-modal-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl w-full max-w-3xl overflow-hidden animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[90vh]">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 shrink-0">
          <div>
            <h3
              id="receivable-generate-modal-title"
              className="text-base font-bold text-slate-800 dark:text-white flex items-center gap-2"
            >
              <CalendarClock className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Gerar Cobranças Contratuais
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Pré-visualização obrigatória de elegibilidade antes da emissão definitiva.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isPreviewLoading || isGenerating}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
            title="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Corpo */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Parâmetros de Pré-visualização */}
          <form onSubmit={handleRunPreview} className="space-y-3">
            {/* Modo individual vs lote */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode('batch');
                  invalidatePreview();
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-all ${
                  mode === 'batch'
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/60'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Geração em Lote
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('individual');
                  invalidatePreview();
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-all ${
                  mode === 'individual'
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/60'
                }`}
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                Contrato Individual
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="rcv-gen-month"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Competência Alvo (AAAA-MM) *
                </label>
                <input
                  id="rcv-gen-month"
                  type="month"
                  value={targetMonth}
                  onChange={(e) => {
                    setTargetMonth(e.target.value);
                    invalidatePreview();
                  }}
                  required
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>

              <div>
                <label
                  htmlFor="rcv-gen-company"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Filtrar por Empresa (opcional)
                </label>
                <select
                  id="rcv-gen-company"
                  value={companyId}
                  onChange={(e) => {
                    setCompanyId(e.target.value);
                    if (mode === 'individual') {
                      setContractId('');
                    }
                    invalidatePreview();
                  }}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                >
                  <option value="">Todas as empresas</option>
                  {sortedCompanies.map((comp) => (
                    <option key={comp.id} value={comp.id}>
                      {comp.tradeName || comp.corporateName}
                      {comp.active === false ? ' (Inativa)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {mode === 'individual' ? (
                <div>
                  <label
                    htmlFor="rcv-gen-contract"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Contrato *
                  </label>
                  <select
                    id="rcv-gen-contract"
                    value={contractId}
                    onChange={(e) => {
                      setContractId(e.target.value);
                      invalidatePreview();
                    }}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  >
                    <option value="">Selecione um contrato...</option>
                    {filteredContractsForSelect.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.title} ({CONTRACT_STATUS_LABELS[c.status] || c.status})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="rcv-gen-issue-date"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Data de Emissão (opcional)
                  </label>
                  <input
                    id="rcv-gen-issue-date"
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>
              )}
            </div>

            {mode === 'individual' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="rcv-gen-issue-date-ind"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Data de Emissão (opcional)
                  </label>
                  <input
                    id="rcv-gen-issue-date-ind"
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>
                <div>
                  <label
                    htmlFor="rcv-gen-notes-ind"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Observações na Emissão (opcional)
                  </label>
                  <input
                    id="rcv-gen-notes-ind"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Obs. para o histórico da cobrança..."
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>
              </div>
            )}

            {mode === 'batch' && (
              <div>
                <label
                  htmlFor="rcv-gen-notes-batch"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Observações do Lote (opcional)
                </label>
                <input
                  id="rcv-gen-notes-batch"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Obs. registrada nas cobranças emitidas neste lote..."
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isPreviewLoading || isGenerating}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white shadow-sm flex items-center gap-1.5 transition-all disabled:opacity-50"
              >
                {isPreviewLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Calculando Prévia...
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    Pré-visualizar Cobranças
                  </>
                )}
              </button>
            </div>
          </form>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Resultado da Pré-visualização */}
          {preview && (
            <div className="space-y-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              {/* Resumo da Prévia */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-2.5">
                  <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                    Avaliados
                  </div>
                  <div className="text-base font-bold text-slate-800 dark:text-white mt-0.5">
                    {preview.summary.totalEvaluated}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 p-2.5">
                  <div className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                    Elegíveis
                  </div>
                  <div className="text-base font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                    {preview.summary.eligibleCount}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-2.5">
                  <div className="text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-300">
                    Ignorados
                  </div>
                  <div className="text-base font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                    {preview.summary.skippedCount}
                  </div>
                </div>
                <div className="rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-500/10 p-2.5">
                  <div className="text-[10px] font-semibold uppercase text-blue-700 dark:text-blue-300">
                    Total Selecionado
                  </div>
                  <div className="text-base font-bold text-blue-700 dark:text-blue-300 mt-0.5">
                    {formatCurrencyBrl(selectedTotalAmount)}
                  </div>
                </div>
              </div>

              {/* Lista de Elegíveis */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Cobranças Elegíveis ({preview.eligibleItems.length})
                  </h4>
                  {mode === 'batch' && preview.eligibleItems.length > 0 && (
                    <button
                      type="button"
                      onClick={handleToggleSelectAll}
                      className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {selectedContractIds.length === preview.eligibleItems.length
                        ? 'Desmarcar todos'
                        : 'Selecionar todos'}
                    </button>
                  )}
                </div>

                {preview.eligibleItems.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3 text-xs text-slate-600 dark:text-slate-400">
                    Nenhum contrato elegível para a competência{' '}
                    <strong>{formatReferenceMonthBr(preview.targetMonth)}</strong> com os filtros
                    selecionados.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {preview.eligibleItems.map((item) => {
                      const checked = selectedContractIds.includes(item.contractId);
                      return (
                        <label
                          key={item.contractId}
                          className={`flex items-start justify-between gap-3 p-3 rounded-xl border transition-all ${
                            checked
                              ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/50 dark:bg-emerald-500/10'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/40 opacity-75'
                          } ${mode === 'batch' ? 'cursor-pointer' : ''}`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            {mode === 'batch' && (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleContractSelection(item.contractId)}
                                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-800 dark:text-white flex flex-wrap items-center gap-1.5">
                                <span>{item.contractCode}</span>
                                <span className="text-slate-400">•</span>
                                <span className="truncate">{item.companyName}</span>
                                {item.isReissueAfterCancel && (
                                  <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-md bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                    Reemissão após cancelamento
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                                {item.contractTitle}
                                {item.planNameSnapshot ? ` • Plano ${item.planNameSnapshot}` : ''}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                Ciclo:{' '}
                                {CONTRACT_BILLING_CYCLE_LABELS[item.billingCycle] ||
                                  item.billingCycle}{' '}
                                • Comp.: {formatReferenceMonthBr(item.referenceMonth)} •
                                Vencimento: <strong>{formatIsoDateBr(item.dueDate)}</strong>
                              </div>
                            </div>
                          </div>
                          <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                            {formatCurrencyBrl(item.amount)}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Lista de Ignorados com Motivos */}
              {preview.skippedItems.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Ignorados / Não Elegíveis ({preview.skippedItems.length})
                  </h4>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {preview.skippedItems.map((skip) => (
                      <div
                        key={`${skip.contractId}-${skip.reasonCode}`}
                        className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/50 dark:bg-amber-500/5 px-3 py-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                            <Ban className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                            {skip.contractCode} — {skip.companyName}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            {CONTRACT_STATUS_LABELS[skip.contractStatus] || skip.contractStatus}
                          </span>
                        </div>
                        <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-1">
                          {skip.reason}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {preview
              ? `${selectedEligibleItems.length} item(ns) selecionado(s) para emissão.`
              : 'Execute a pré-visualização para habilitar a emissão.'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isPreviewLoading || isGenerating}
              className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
            >
              Fechar
            </button>
            <button
              type="button"
              onClick={handleConfirmGenerate}
              disabled={!preview || selectedEligibleItems.length === 0 || isGenerating || isPreviewLoading}
              className="px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm flex items-center gap-1.5 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Gerando Cobranças...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Confirmar e Gerar ({selectedEligibleItems.length})
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
