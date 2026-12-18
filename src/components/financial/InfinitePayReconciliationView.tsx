import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  Search,
  Filter,
  Link2,
  Unlink,
  Ban,
  History,
  BarChart3,
  X,
  RefreshCw
} from 'lucide-react';
import {
  AuthUser,
  InfinitePayCandidateSale,
  InfinitePayConsolidatedReport,
  InfinitePayCsvMethod,
  InfinitePayImportBatch,
  InfinitePayImportedTransaction,
  InfinitePayPreviewResponse,
  InfinitePayReconciliationStatus
} from '../../types';
import { api, generateClientRequestId } from '../../services/api';

interface InfinitePayReconciliationViewProps {
  currentUser?: AuthUser | null;
  hideValues?: boolean;
  onTransactionsChanged?: () => void | Promise<void>;
}

const MAX_CLIENT_CSV_BYTES = 5 * 1024 * 1024;

function formatBrl(value: number | null | undefined, hideValues = false): string {
  if (hideValues) return 'R$ •••••';
  const num = Number(value);
  if (!Number.isFinite(num)) return 'R$ 0,00';
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatPct(value: number | null | undefined): string {
  if (value === undefined || value === null || !Number.isFinite(Number(value))) return '--';
  return `${Number(value).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}%`;
}

function csvMethodLabel(method: InfinitePayCsvMethod | string): string {
  switch (method) {
    case 'pix':
      return 'PIX';
    case 'credit':
      return 'Crédito';
    case 'debit':
      return 'Débito';
    case 'money':
      return 'Dinheiro';
    default:
      return String(method || '-');
  }
}

function statusBadgeMeta(status: InfinitePayReconciliationStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'conciliado_auto':
      return {
        label: 'Conciliado (Auto)',
        classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      };
    case 'conciliado_manual':
      return {
        label: 'Conciliado (Manual)',
        classes: 'bg-blue-500/15 text-blue-300 border-blue-500/30'
      };
    case 'divergente':
      return {
        label: 'Divergente',
        classes: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
      };
    case 'ignorado':
      return {
        label: 'Ignorado',
        classes: 'bg-slate-700/50 text-slate-300 border-slate-600/50'
      };
    default:
      return {
        label: 'Pendente',
        classes: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      };
  }
}

export const InfinitePayReconciliationView: React.FC<InfinitePayReconciliationViewProps> = ({
  currentUser,
  hideValues = false,
  onTransactionsChanged
}) => {
  const canWrite =
    !currentUser ||
    currentUser.role === 'admin' ||
    !currentUser.permissions ||
    currentUser.permissions.expenses !== false;

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [transactions, setTransactions] = useState<InfinitePayImportedTransaction[]>([]);
  const [imports, setImports] = useState<InfinitePayImportBatch[]>([]);
  const [summary, setSummary] = useState<InfinitePayConsolidatedReport | null>(null);
  const [candidateSales, setCandidateSales] = useState<InfinitePayCandidateSale[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Pré-visualização de CSV antes de confirmar
  const [selectedCsvPayload, setSelectedCsvPayload] = useState<{
    fileName: string;
    csvText: string;
    clientRequestId: string;
  } | null>(null);
  const [previewData, setPreviewData] = useState<InfinitePayPreviewResponse | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState<boolean>(false);
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [previewDetailTab, setPreviewDetailTab] = useState<'valid' | 'duplicates' | 'invalid'>('valid');

  // Filtros
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [startDateFilter, setStartDateFilter] = useState<string>('');
  const [endDateFilter, setEndDateFilter] = useState<string>('');
  const [methodFilter, setMethodFilter] = useState<string>('todas');
  const [originFilter, setOriginFilter] = useState<string>('todas');
  const [installmentsFilter, setInstallmentsFilter] = useState<string>('todas');
  const [statusFilter, setStatusFilter] = useState<string>('todos');

  // Subvisão (lista, relatório consolidado, histórico de importações)
  const [subView, setSubView] = useState<'movimentacoes' | 'relatorio' | 'historico'>('movimentacoes');

  // Modal de conciliação manual
  const [manualTargetTx, setManualTargetTx] = useState<InfinitePayImportedTransaction | null>(null);
  const [manualSaleSearch, setManualSaleSearch] = useState<string>('');
  const [manualNotes, setManualNotes] = useState<string>('');
  const [manualMarkDivergent, setManualMarkDivergent] = useState<boolean>(false);
  const [isReconcilingAction, setIsReconcilingAction] = useState<boolean>(false);

  const loadData = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const filters = {
        startDate: startDateFilter || undefined,
        endDate: endDateFilter || undefined,
        method: methodFilter,
        origin: originFilter,
        installments: installmentsFilter,
        status: statusFilter,
        search: searchFilter || undefined
      };
      const [txList, impList, summaryRes, salesList] = await Promise.all([
        api.getInfinitePayTransactions(filters),
        api.getInfinitePayImports(),
        api.getInfinitePaySummary(filters),
        api.getInfinitePayCandidateSales()
      ]);
      setTransactions(Array.isArray(txList) ? txList : []);
      setImports(Array.isArray(impList) ? impList : []);
      setSummary(summaryRes || null);
      setCandidateSales(Array.isArray(salesList) ? salesList : []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao carregar dados da conciliação InfinitePay.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [startDateFilter, endDateFilter, methodFilter, originFilter, installmentsFilter, statusFilter]);

  const displayedTransactions = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return transactions;
    return transactions.filter((tx) => {
      const matchNsu = String(tx.nsu || '').toLowerCase().includes(q);
      const matchCust = String(tx.customer || '').toLowerCase().includes(q);
      const matchFp = String(tx.fingerprint || '').toLowerCase().includes(q);
      const matchSale = tx.matchedSaleNumber ? String(tx.matchedSaleNumber).includes(q) : false;
      return matchNsu || matchCust || matchFp || matchSale;
    });
  }, [transactions, searchFilter]);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setErrorMsg(null);
    setSuccessMsg(null);
    setPreviewData(null);
    setSelectedCsvPayload(null);

    if (!/\.csv$/i.test(file.name)) {
      setErrorMsg('Arquivo inválido: selecione um relatório em formato .csv.');
      return;
    }
    if (file.size === 0) {
      setErrorMsg('O arquivo selecionado está vazio.');
      return;
    }
    if (file.size > MAX_CLIENT_CSV_BYTES) {
      setErrorMsg('O arquivo excede o tamanho máximo de 5 MB.');
      return;
    }

    try {
      const csvText = await file.text();
      setIsPreviewLoading(true);
      const preview = await api.previewInfinitePayCsv({ fileName: file.name, csvText });
      setSelectedCsvPayload({
        fileName: file.name,
        csvText,
        clientRequestId: generateClientRequestId('ip-import')
      });
      setPreviewData(preview);
      setPreviewDetailTab(
        preview.invalidCount > 0 ? 'invalid' : preview.duplicateCount > 0 ? 'duplicates' : 'valid'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao analisar arquivo CSV.');
    } finally {
      setIsPreviewLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!selectedCsvPayload || isImporting) return;
    setIsImporting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.importInfinitePayCsv(selectedCsvPayload);
      const b = res.batch;
      setPreviewData(null);
      setSelectedCsvPayload(null);
      setSuccessMsg(
        `Importação "${b.fileName}" concluída: ${b.importedCount} nova(s) movimentação(ões), ${b.duplicateCount} duplicidade(s) ignorada(s), ${b.invalidCount} inválida(s) e ${b.autoReconciledCount} conciliada(s) automaticamente.`
      );
      await loadData();
      if (onTransactionsChanged) await onTransactionsChanged();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao confirmar importação do relatório CSV.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleManualReconcileConfirm = async (sale: InfinitePayCandidateSale) => {
    if (!manualTargetTx || isReconcilingAction) return;
    setIsReconcilingAction(true);
    setErrorMsg(null);
    try {
      await api.reconcileInfinitePayTransaction(manualTargetTx.id, {
        saleId: sale.id,
        markDivergent: manualMarkDivergent,
        notes: manualNotes.trim() || undefined
      });
      setManualTargetTx(null);
      setManualNotes('');
      setManualMarkDivergent(false);
      setSuccessMsg(`Movimentação associada à Venda #${sale.number}.`);
      await loadData();
      if (onTransactionsChanged) await onTransactionsChanged();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao realizar conciliação manual.');
    } finally {
      setIsReconcilingAction(false);
    }
  };

  const handleUnreconcile = async (tx: InfinitePayImportedTransaction) => {
    if (isReconcilingAction) return;
    setIsReconcilingAction(true);
    setErrorMsg(null);
    try {
      await api.unreconcileInfinitePayTransaction(tx.id);
      setSuccessMsg('Conciliação desfeita. Movimentação voltou para Pendente.');
      await loadData();
      if (onTransactionsChanged) await onTransactionsChanged();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao desfazer conciliação.');
    } finally {
      setIsReconcilingAction(false);
    }
  };

  const handleStatusChange = async (
    tx: InfinitePayImportedTransaction,
    status: InfinitePayReconciliationStatus
  ) => {
    if (isReconcilingAction) return;
    setIsReconcilingAction(true);
    setErrorMsg(null);
    try {
      await api.updateInfinitePayTransactionStatus(tx.id, { status });
      setSuccessMsg(`Status da movimentação atualizado para ${statusBadgeMeta(status).label}.`);
      await loadData();
      if (onTransactionsChanged) await onTransactionsChanged();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao alterar status da movimentação.');
    } finally {
      setIsReconcilingAction(false);
    }
  };

  const filteredCandidateSales = useMemo(() => {
    const q = manualSaleSearch.trim().toLowerCase();
    return candidateSales
      .filter((s) => {
        if (!q) return true;
        return (
          String(s.number).includes(q) ||
          String(s.customerName || '').toLowerCase().includes(q) ||
          String(s.total).includes(q)
        );
      })
      .slice(0, 30);
  }, [candidateSales, manualSaleSearch]);

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* Aviso de isolamento contábil */}
      <div className="p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-200 text-xs flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong className="text-blue-300">Conciliação InfinitePay isolada da DRE:</strong> A importação registra
          extrato para conferência de recebimentos, taxas efetivas e associação com vendas do PDV — não cria
          vendas novas nem modifica o valor original das vendas ou a DRE.
        </div>
        {!canWrite && (
          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
            Modo somente visualização
          </span>
        )}
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg(null)} className="text-emerald-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Barra de Importação CSV (apenas com permissão financeira) */}
      {canWrite && (
        <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Importar Relatório CSV InfinitePay</h3>
                <p className="text-xs text-slate-400">
                  Colunas esperadas: <code className="text-slate-300">data, metodo, cliente, valor_bruto, valor_liquido, taxa_pct, parcelas, nsu, origem</code>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileSelected}
                className="hidden"
                data-testid="infinitepay-csv-file-input"
              />
              <button
                type="button"
                disabled={isPreviewLoading || isImporting}
                onClick={() => fileInputRef.current?.click()}
                data-testid="infinitepay-select-csv-btn"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isPreviewLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                <span>{isPreviewLoading ? 'Analisando CSV...' : 'Selecionar Arquivo CSV'}</span>
              </button>
            </div>
          </div>

          {/* Painel de Pré-visualização antes da confirmação definitiva */}
          {previewData && selectedCsvPayload && (
            <div
              data-testid="infinitepay-csv-preview-panel"
              className="p-4 rounded-xl bg-slate-950 border border-emerald-500/40 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block">
                    Pré-visualização antes de importar
                  </span>
                  <h4 className="text-sm font-bold text-white">
                    {previewData.fileName} &bull; {previewData.totalDataRows} linha(s) de dados
                  </h4>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => {
                      setPreviewData(null);
                      setSelectedCsvPayload(null);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={handleConfirmImport}
                    data-testid="infinitepay-confirm-import-btn"
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {isImporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>
                      {isImporting
                        ? 'Importando...'
                        : `Confirmar Importação (${previewData.validCount} válidos)`}
                    </span>
                  </button>
                </div>
              </div>

              {/* Resumo da Pré-visualização */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-900 border border-emerald-500/30">
                  <span className="text-[10px] text-slate-400 block">Válidos Novos</span>
                  <strong className="text-base font-black text-emerald-400">{previewData.validCount}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-900 border border-amber-500/30">
                  <span className="text-[10px] text-slate-400 block">Duplicados Ignorados</span>
                  <strong className="text-base font-black text-amber-300">{previewData.duplicateCount}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-900 border border-rose-500/30">
                  <span className="text-[10px] text-slate-400 block">Linhas Inválidas</span>
                  <strong className="text-base font-black text-rose-400">{previewData.invalidCount}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Bruto Válido</span>
                  <strong className="text-sm font-bold text-white">{formatBrl(previewData.summary.grossTotal, hideValues)}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Líquido Válido</span>
                  <strong className="text-sm font-bold text-cyan-300">{formatBrl(previewData.summary.netTotal, hideValues)}</strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Taxas ({formatPct(previewData.summary.weightedEffectiveFeePercent)})</span>
                  <strong className="text-sm font-bold text-amber-300">{formatBrl(previewData.summary.feeTotal, hideValues)}</strong>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300 bg-slate-900/70 p-2.5 rounded-lg border border-slate-800">
                <span>
                  Origem <strong>banking</strong>: {previewData.byOrigin.banking.count} ({formatBrl(previewData.byOrigin.banking.grossTotal, hideValues)})
                </span>
                <span>&bull;</span>
                <span>
                  Origem <strong>pdv</strong>: {previewData.byOrigin.pdv.count} ({formatBrl(previewData.byOrigin.pdv.grossTotal, hideValues)})
                </span>
                <span>&bull;</span>
                <span className="text-emerald-300 font-semibold">
                  Prévia auto-conciliável com vendas PDV: {previewData.autoMatchPreviewCount}
                </span>
              </div>

              {/* Abas da pré-visualização */}
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewDetailTab('valid')}
                  className={`px-3 py-1 rounded-lg font-semibold ${
                    previewDetailTab === 'valid' ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  Amostra Válidos ({previewData.validCount})
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDetailTab('duplicates')}
                  className={`px-3 py-1 rounded-lg font-semibold ${
                    previewDetailTab === 'duplicates' ? 'bg-amber-600 text-white' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  Duplicados ({previewData.duplicateCount})
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDetailTab('invalid')}
                  className={`px-3 py-1 rounded-lg font-semibold ${
                    previewDetailTab === 'invalid' ? 'bg-rose-600 text-white' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  Inválidos ({previewData.invalidCount})
                </button>
              </div>

              {previewDetailTab === 'valid' && (
                <div className="max-h-56 overflow-auto rounded-lg border border-slate-800">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-slate-900 text-slate-300 sticky top-0">
                      <tr>
                        <th className="p-2">Linha</th>
                        <th className="p-2">Data</th>
                        <th className="p-2">Origem</th>
                        <th className="p-2">Método</th>
                        <th className="p-2">NSU</th>
                        <th className="p-2 text-right">Bruto</th>
                        <th className="p-2 text-right">Taxa</th>
                        <th className="p-2 text-right">Líquido</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewData.validRowsSample.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="p-3 text-center text-slate-400">
                            Nenhum registro novo válido nesta seleção.
                          </td>
                        </tr>
                      ) : (
                        previewData.validRowsSample.map((r) => (
                          <tr key={`${r.rowNumber}-${r.nsu || r.localDate}`} className="border-t border-slate-800/80 text-slate-200">
                            <td className="p-2">{r.rowNumber}</td>
                            <td className="p-2">{new Date(r.occurredAt).toLocaleString('pt-BR')}</td>
                            <td className="p-2 uppercase font-semibold">{r.origem}</td>
                            <td className="p-2">
                              {csvMethodLabel(r.method)} {r.installments > 1 ? `(${r.installments}x)` : ''}
                            </td>
                            <td className="p-2 font-mono">{r.nsu || 'Sem NSU'}</td>
                            <td className="p-2 text-right">{formatBrl(r.grossAmount, hideValues)}</td>
                            <td className="p-2 text-right">{formatPct(r.feePercent)}</td>
                            <td className="p-2 text-right text-emerald-300">{formatBrl(r.netAmount, hideValues)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {previewDetailTab === 'duplicates' && (
                <div className="max-h-56 overflow-auto rounded-lg border border-slate-800 p-2 space-y-1.5 text-xs">
                  {previewData.duplicateRows.length === 0 ? (
                    <p className="text-slate-400 p-2 text-center">Nenhuma duplicidade detectada.</p>
                  ) : (
                    previewData.duplicateRows.map((d, idx) => (
                      <div key={idx} className="p-2 rounded bg-slate-900 border border-amber-500/20 flex flex-wrap justify-between gap-2">
                        <span className="text-amber-300 font-semibold">
                          Linha {d.rowNumber} ({d.origem}) — {d.nsu ? `NSU ${d.nsu}` : 'Fingerprint sem NSU'}
                        </span>
                        <span className="text-slate-300">{d.duplicateMessage}</span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {previewDetailTab === 'invalid' && (
                <div className="max-h-56 overflow-auto rounded-lg border border-slate-800 p-2 space-y-1.5 text-xs">
                  {previewData.invalidRows.length === 0 ? (
                    <p className="text-slate-400 p-2 text-center">Nenhuma linha inválida detectada.</p>
                  ) : (
                    previewData.invalidRows.map((inv, idx) => (
                      <div key={idx} className="p-2 rounded bg-slate-900 border border-rose-500/20 space-y-1">
                        <div className="text-rose-300 font-bold">Linha {inv.rowNumber}</div>
                        <div className="text-slate-300">{inv.errors.join(' | ')}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sub-abas internas e KPIs Consolidados */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800">
            <span className="text-[11px] font-semibold text-slate-400 block">Total Bruto Importado</span>
            <strong className="text-lg font-black text-white block mt-0.5">
              {formatBrl(summary.overall.grossTotal, hideValues)}
            </strong>
            <span className="text-[10px] text-slate-400">
              Banking: {summary.byOrigin.banking.count} | PDV: {summary.byOrigin.pdv.count}
            </span>
          </div>

          <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800">
            <span className="text-[11px] font-semibold text-slate-400 block">Total Líquido Informado</span>
            <strong className="text-lg font-black text-emerald-400 block mt-0.5">
              {formatBrl(summary.overall.netTotal, hideValues)}
            </strong>
            <span className="text-[10px] text-slate-400">{summary.totalTransactions} transação(ões)</span>
          </div>

          <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800">
            <span className="text-[11px] font-semibold text-slate-400 block">Total de Taxas (CSV)</span>
            <strong className="text-lg font-black text-amber-300 block mt-0.5">
              {formatBrl(summary.overall.feeTotal, hideValues)}
            </strong>
            <span className="text-[10px] text-slate-400">
              Média ponderada: {formatPct(summary.overall.weightedEffectiveFeePercent)}
            </span>
          </div>

          <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800">
            <span className="text-[11px] font-semibold text-slate-400 block">Conciliação</span>
            <strong className="text-sm font-black text-blue-300 block mt-1">
              {summary.statusCounts.conciliado_auto + summary.statusCounts.conciliado_manual} Conciliada(s)
            </strong>
            <span className="text-[10px] text-amber-300 block mt-0.5">
              {summary.statusCounts.pendente} pend. &bull; {summary.statusCounts.divergente} div. &bull;{' '}
              {summary.statusCounts.ignorado} ign.
            </span>
          </div>

          <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800">
            <span className="text-[11px] font-semibold text-slate-400 block">Estimado vs Realizado</span>
            <strong
              className={`text-sm font-black block mt-1 ${
                summary.feeComparison.feeDiffTotal > 0.01
                  ? 'text-rose-400'
                  : summary.feeComparison.feeDiffTotal < -0.01
                  ? 'text-emerald-400'
                  : 'text-slate-200'
              }`}
            >
              {summary.feeComparison.comparedTransactionsCount > 0
                ? `${summary.feeComparison.feeDiffTotal > 0 ? '+' : ''}${formatBrl(summary.feeComparison.feeDiffTotal, hideValues)}`
                : 'Sem comparação ainda'}
            </strong>
            <span className="text-[10px] text-slate-400">
              {summary.feeComparison.comparedTransactionsCount} venda(s) comparada(s)
            </span>
          </div>
        </div>
      )}

      {/* Navegação interna da aba */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 bg-slate-900 p-1 rounded-xl border border-slate-800 overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setSubView('movimentacoes')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition ${
              subView === 'movimentacoes' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Movimentações ({displayedTransactions.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('relatorio')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition ${
              subView === 'relatorio' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5 shrink-0" />
            <span>Consolidado & Modalidades</span>
          </button>
          <button
            type="button"
            onClick={() => setSubView('historico')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition ${
              subView === 'historico' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5 shrink-0" />
            <span>Importações ({imports.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={isLoading}
          className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 font-semibold inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Atualizar</span>
        </button>
      </div>

      {/* Filtros compartilhados */}
      {subView !== 'historico' && (
        <div className="p-3.5 bg-slate-900 rounded-2xl border border-slate-800 space-y-2.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar por NSU, cliente ou nº venda..."
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-2.5 py-2 text-xs text-white"
              />
            </div>
            <input
              type="date"
              value={startDateFilter}
              onChange={(e) => setStartDateFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white"
              title="Data inicial"
            />
            <input
              type="date"
              value={endDateFilter}
              onChange={(e) => setEndDateFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white"
              title="Data final"
            />
            <select
              value={methodFilter}
              onChange={(e) => setMethodFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white"
              aria-label="Filtrar por modalidade"
            >
              <option value="todas">Todas Modalidades</option>
              <option value="pix">PIX</option>
              <option value="debit">Débito</option>
              <option value="credit">Crédito</option>
              <option value="money">Dinheiro</option>
            </select>
            <select
              value={installmentsFilter}
              onChange={(e) => setInstallmentsFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white"
              aria-label="Filtrar por parcelas"
            >
              <option value="todas">Todas Parcelas</option>
              {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => (
                <option key={n} value={String(n)}>
                  {n}x
                </option>
              ))}
            </select>
            <select
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white"
              aria-label="Filtrar por origem"
            >
              <option value="todas">Todas Origens</option>
              <option value="banking">Banking</option>
              <option value="pdv">PDV</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white"
              aria-label="Filtrar por situação"
            >
              <option value="todos">Todas Situações</option>
              <option value="pendente">Pendente</option>
              <option value="conciliado_auto">Conciliado (Auto)</option>
              <option value="conciliado_manual">Conciliado (Manual)</option>
              <option value="divergente">Divergente</option>
              <option value="ignorado">Ignorado</option>
            </select>
          </div>
          {(searchFilter ||
            startDateFilter ||
            endDateFilter ||
            methodFilter !== 'todas' ||
            installmentsFilter !== 'todas' ||
            originFilter !== 'todas' ||
            statusFilter !== 'todos') && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setSearchFilter('');
                  setStartDateFilter('');
                  setEndDateFilter('');
                  setMethodFilter('todas');
                  setInstallmentsFilter('todas');
                  setOriginFilter('todas');
                  setStatusFilter('todos');
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1"
              >
                <XCircle className="w-3 h-3" />
                <span>Limpar filtros</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* SUBVIEW 1: LISTA DE MOVIMENTAÇÕES */}
      {subView === 'movimentacoes' && (
        <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950 text-slate-300 border-b border-slate-800">
                <tr>
                  <th className="px-2.5 py-2.5">Data / Origem</th>
                  <th className="px-2.5 py-2.5">Modalidade / Parcelas</th>
                  <th className="px-2.5 py-2.5">Cliente / NSU</th>
                  <th className="px-2.5 py-2.5 text-right">Bruto / Taxa / Líquido</th>
                  <th className="px-2.5 py-2.5">Vínculo PDV &amp; Comparação</th>
                  <th className="px-2.5 py-2.5">Situação</th>
                  {canWrite && <th className="px-2.5 py-2.5 text-center">Ações</th>}
                </tr>
              </thead>
              <tbody>
                {displayedTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={canWrite ? 7 : 6} className="p-8 text-center text-slate-400">
                      Nenhuma movimentação importada encontrada para os filtros atuais.
                    </td>
                  </tr>
                ) : (
                  displayedTransactions.map((tx) => {
                    const meta = statusBadgeMeta(tx.reconciliationStatus);
                    const cmp = tx.matchedSaleComparison;
                    return (
                      <tr key={tx.id} className="border-b border-slate-800/70 hover:bg-slate-800/30">
                        <td className="px-2.5 py-2.5 align-top whitespace-nowrap">
                          <div className="font-semibold text-white">
                            {new Date(tx.occurredAt).toLocaleString('pt-BR')}
                          </div>
                          <span
                            className={`mt-1 inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              tx.origem === 'pdv'
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                            }`}
                          >
                            {tx.origem}
                          </span>
                        </td>
                        <td className="px-2.5 py-2.5 align-top whitespace-nowrap">
                          <div className="font-bold text-slate-200">{csvMethodLabel(tx.method)}</div>
                          <div className="text-[11px] text-slate-400">
                            {tx.installments > 1 ? `${tx.installments}x parcelas` : '1x / À vista'}
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 align-top max-w-[160px]">
                          <div className="font-semibold text-white truncate" title={tx.customer}>
                            {tx.customer || 'Não identificado'}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                            {tx.nsu ? `NSU: ${tx.nsu}` : `ID: ${tx.fingerprint.slice(0, 12)}`}
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 align-top text-right whitespace-nowrap">
                          <div className="font-bold text-white">{formatBrl(tx.grossAmount, hideValues)}</div>
                          <div className="text-[11px] text-amber-300">
                            Taxa ({formatPct(tx.feePercent)}): -{formatBrl(tx.feeAmount, hideValues)}
                          </div>
                          <div className="text-[11px] font-bold text-emerald-400">
                            Líq.: {formatBrl(tx.netAmount, hideValues)}
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 align-top text-[11px] max-w-[185px]">
                          {tx.matchedSaleNumber ? (
                            <div className="space-y-0.5">
                              <div className="font-bold text-blue-300">Venda #{tx.matchedSaleNumber}</div>
                              {cmp?.hasEstimatedFee ? (
                                <div className="text-slate-300">
                                  PDV Est.: {formatPct(cmp.estimatedFeePercent)} ({formatBrl(cmp.estimatedFeeAmount, hideValues)})
                                  <span
                                    className={`block font-semibold ${
                                      Number(cmp.feeAmountDiff || 0) > 0.01
                                        ? 'text-rose-400'
                                        : Number(cmp.feeAmountDiff || 0) < -0.01
                                        ? 'text-emerald-400'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    Dif. taxa: {Number(cmp.feeAmountDiff || 0) > 0 ? '+' : ''}
                                    {formatBrl(cmp.feeAmountDiff, hideValues)} ({Number(cmp.feePercentDiff || 0) > 0 ? '+' : ''}
                                    {formatPct(cmp.feePercentDiff)})
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400">Venda sem taxa estimada no PDV</span>
                              )}
                              {cmp?.divergenceReasons?.length ? (
                                <div className="text-[10px] text-rose-300">
                                  {cmp.divergenceReasons.join(' • ')}
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-slate-500">Sem venda vinculada</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 align-top">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap ${meta.classes}`}>
                            {meta.label}
                          </span>
                        </td>
                        {canWrite && (
                          <td className="px-2.5 py-2.5 align-top whitespace-nowrap">
                            <div className="flex flex-wrap items-center justify-center gap-1">
                              <button
                                type="button"
                                disabled={isReconcilingAction}
                                onClick={() => {
                                  setManualTargetTx(tx);
                                  setManualSaleSearch('');
                                  setManualNotes('');
                                  setManualMarkDivergent(false);
                                }}
                                className="px-2 py-1 rounded bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                title="Associar manualmente a uma venda do PDV"
                              >
                                <Link2 className="w-3 h-3" />
                                <span>Conciliar</span>
                              </button>
                              {tx.reconciliationStatus === 'divergente' && tx.matchedSaleId && (
                                <button
                                  type="button"
                                  disabled={isReconcilingAction}
                                  onClick={() => handleStatusChange(tx, 'conciliado_manual')}
                                  className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title="Aprovar divergência como Conciliado (Manual)"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Aprovar</span>
                                </button>
                              )}
                              {tx.matchedSaleId && (
                                <button
                                  type="button"
                                  disabled={isReconcilingAction}
                                  onClick={() => handleUnreconcile(tx)}
                                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title="Desfazer conciliação preservando auditoria"
                                >
                                  <Unlink className="w-3 h-3" />
                                  <span>Desfazer</span>
                                </button>
                              )}
                              {tx.reconciliationStatus !== 'ignorado' ? (
                                <button
                                  type="button"
                                  disabled={isReconcilingAction}
                                  onClick={() => handleStatusChange(tx, 'ignorado')}
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer"
                                  title="Marcar como Ignorado"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isReconcilingAction}
                                  onClick={() => handleStatusChange(tx, 'pendente')}
                                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title="Reabrir como Pendente"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  <span>Reabrir</span>
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBVIEW 2: RELATÓRIO CONSOLIDADO */}
      {subView === 'relatorio' && summary && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              Consolidado por Modalidade (Separado da DRE)
            </h4>
            <div className="space-y-2 text-xs">
              {(['credit', 'debit', 'pix', 'money'] as InfinitePayCsvMethod[]).map((m) => {
                const slice = summary.byMethod[m];
                return (
                  <div
                    key={m}
                    className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div>
                      <strong className="text-white">{csvMethodLabel(m)}</strong>
                      <span className="text-[11px] text-slate-400 block">
                        {slice?.count || 0} transação(ões) &bull; Taxa média: {formatPct(slice?.weightedEffectiveFeePercent)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-white block">{formatBrl(slice?.grossTotal, hideValues)}</span>
                      <span className="text-[11px] text-emerald-400">
                        Líq.: {formatBrl(slice?.netTotal, hideValues)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="p-4 bg-slate-900 rounded-2xl border border-slate-800 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              Consolidado por Período e Origem
            </h4>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[10px] text-sky-300 font-bold uppercase block">Origem Banking</span>
                <strong className="text-white block">{formatBrl(summary.byOrigin.banking.grossTotal, hideValues)}</strong>
                <span className="text-[11px] text-slate-400">
                  {summary.byOrigin.banking.count} mov. &bull; Taxa {formatPct(summary.byOrigin.banking.weightedEffectiveFeePercent)}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[10px] text-amber-300 font-bold uppercase block">Origem PDV</span>
                <strong className="text-white block">{formatBrl(summary.byOrigin.pdv.grossTotal, hideValues)}</strong>
                <span className="text-[11px] text-slate-400">
                  {summary.byOrigin.pdv.count} mov. &bull; Taxa {formatPct(summary.byOrigin.pdv.weightedEffectiveFeePercent)}
                </span>
              </div>
            </div>

            <div className="max-h-56 overflow-auto space-y-1.5 text-xs">
              {summary.byPeriod.map((p) => (
                <div
                  key={p.period}
                  className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
                >
                  <div>
                    <strong className="text-white">{p.period}</strong>
                    <span className="text-[11px] text-slate-400 block">
                      {p.count} mov. &bull; Taxa média {formatPct(p.weightedEffectiveFeePercent)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-white block">{formatBrl(p.grossTotal, hideValues)}</span>
                    <span className="text-[11px] text-emerald-400">Líq.: {formatBrl(p.netTotal, hideValues)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 3: HISTÓRICO DE IMPORTAÇÕES */}
      {subView === 'historico' && (
        <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950 text-slate-300 border-b border-slate-800">
                <tr>
                  <th className="p-3">Arquivo / Data</th>
                  <th className="p-3">Responsável</th>
                  <th className="p-3 text-center">Importadas / Dupl. / Invál.</th>
                  <th className="p-3 text-right">Bruto / Líquido</th>
                  <th className="p-3 text-center">Conciliadas Auto</th>
                </tr>
              </thead>
              <tbody>
                {imports.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-slate-400">
                      Nenhuma importação realizada ainda.
                    </td>
                  </tr>
                ) : (
                  imports.map((b) => (
                    <tr key={b.id} className="border-b border-slate-800/70">
                      <td className="p-3">
                        <div className="font-bold text-white">{b.fileName}</div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(b.importedAt).toLocaleString('pt-BR')}
                        </div>
                      </td>
                      <td className="p-3 text-slate-200">{b.importedByUserName}</td>
                      <td className="p-3 text-center">
                        <span className="text-emerald-400 font-bold">{b.importedCount}</span> /{' '}
                        <span className="text-amber-300 font-bold">{b.duplicateCount}</span> /{' '}
                        <span className="text-rose-400 font-bold">{b.invalidCount}</span>
                      </td>
                      <td className="p-3 text-right">
                        <div className="font-bold text-white">{formatBrl(b.summary.grossTotal, hideValues)}</div>
                        <div className="text-[11px] text-emerald-400">
                          {formatBrl(b.summary.netTotal, hideValues)}
                        </div>
                      </td>
                      <td className="p-3 text-center font-bold text-blue-300">{b.autoReconciledCount}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL DE CONCILIAÇÃO MANUAL */}
      {manualTargetTx && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setManualTargetTx(null);
          }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white">Conciliar Manualmente com Venda PDV</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {csvMethodLabel(manualTargetTx.method)} ({manualTargetTx.installments}x) &bull;{' '}
                  {formatBrl(manualTargetTx.grossAmount, hideValues)} &bull; NSU: {manualTargetTx.nsu || 'Sem NSU'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualTargetTx(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar venda por número, cliente ou valor..."
                  value={manualSaleSearch}
                  onChange={(e) => setManualSaleSearch(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-2 text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Obs. auditoria (opcional)"
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                />
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer px-2">
                  <input
                    type="checkbox"
                    checked={manualMarkDivergent}
                    onChange={(e) => setManualMarkDivergent(e.target.checked)}
                    className="rounded border-slate-700"
                  />
                  <span>Marcar associação como divergente</span>
                </label>
              </div>

              <div className="max-h-64 overflow-auto space-y-1.5">
                {filteredCandidateSales.length === 0 ? (
                  <p className="text-center text-slate-400 py-4">Nenhuma venda candidata encontrada.</p>
                ) : (
                  filteredCandidateSales.map((sale) => (
                    <div
                      key={sale.id}
                      className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-white truncate">
                          Venda #{sale.number} — {sale.customerName}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(sale.createdAt).toLocaleString('pt-BR')} &bull; {sale.paymentMethod}
                          {sale.installments > 1 ? ` (${sale.installments}x)` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <strong className="text-emerald-400">{formatBrl(sale.total, hideValues)}</strong>
                        <button
                          type="button"
                          disabled={isReconcilingAction}
                          onClick={() => handleManualReconcileConfirm(sale)}
                          className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold cursor-pointer disabled:opacity-50"
                        >
                          Associar
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
