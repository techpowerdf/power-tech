import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  RefreshCw,
  PlusCircle,
  Eye,
  DollarSign,
  RotateCcw,
  Ban,
  AlertCircle,
  CheckCircle2,
  Lock,
  Filter,
  X,
  ChevronLeft,
  ChevronRight,
  Clock,
  Receipt,
  Loader2,
  ShieldAlert
} from 'lucide-react';
import type {
  AuthUser,
  Company,
  CompanyContract,
  GenerateReceivablesPayload,
  GenerateReceivablesResponse,
  Receivable,
  ReceivablePayment,
  ReceivablePreviewRequest,
  ReceivableStatus,
  RecordReceivablePaymentPayload
} from '../../types';
import { api } from '../../services/api';
import { AdminPasswordModal, useAdminPasswordModal } from '../AdminPasswordModal';
import { ReceivablePaymentModal } from './ReceivablePaymentModal';
import { ReceivableGenerateModal } from './ReceivableGenerateModal';
import { ReceivableDetailModal } from './ReceivableDetailModal';
import {
  RECEIVABLE_STATUS_BADGE_CLASSES,
  RECEIVABLE_STATUS_LABELS,
  ReceivableFilterState,
  VALID_RECEIVABLE_STATUSES,
  calculateReceivableKpis,
  computeReceivableEffectiveStatus,
  createDefaultReceivableFilters,
  filterReceivables,
  formatCurrencyBrl,
  formatIsoDateBr,
  formatReceivableApiError,
  formatReferenceMonthBr,
  generateReceivableClientRequestId,
  getReceivablesPermissions,
  getTodayIsoDateLocal,
  hasActiveReceivableFilters,
  paginateItems,
  toCents
} from '../../utils/receivableHelpers';

interface AccountsReceivableViewProps {
  currentUser?: AuthUser | null;
  hideValues?: boolean;
}

type AdminActionState =
  | {
      type: 'reverse_payment';
      receivable: Receivable;
      payment: ReceivablePayment;
    }
  | {
      type: 'cancel_receivable';
      receivable: Receivable;
    };

const PAGE_SIZE = 10;

export const AccountsReceivableView: React.FC<AccountsReceivableViewProps> = ({
  currentUser,
  hideValues = false
}) => {
  const perms = useMemo(() => getReceivablesPermissions(currentUser), [currentUser]);
  const { modalProps: adminModalProps, requestConfirmation } = useAdminPasswordModal();

  const [receivables, setReceivables] = useState<Receivable[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [contracts, setContracts] = useState<CompanyContract[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [filters, setFilters] = useState<ReceivableFilterState>(createDefaultReceivableFilters);
  const [currentPage, setCurrentPage] = useState(1);

  // Modais principais
  const [isGenerateModalOpen, setIsGenerateModalOpen] = useState(false);
  const [paymentModalReceivable, setPaymentModalReceivable] = useState<Receivable | null>(null);
  const [detailReceivable, setDetailReceivable] = useState<Receivable | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  // Modal de justificativa prévia para Estorno / Cancelamento (seguido de AdminPasswordModal)
  const [pendingAdminAction, setPendingAdminAction] = useState<AdminActionState | null>(null);
  const [adminReason, setAdminReason] = useState('');
  const [adminReversalDate, setAdminReversalDate] = useState(getTodayIsoDateLocal());
  const [adminNotes, setAdminNotes] = useState('');
  const [adminReasonError, setAdminReasonError] = useState('');

  const loadReceivablesData = useCallback(async () => {
    if (!perms.canViewReceivables) return;
    setIsLoading(true);
    setLoadError('');

    try {
      const receivablesPromise = api.getReceivables();
      const companiesPromise = perms.canGenerateBilling
        ? api.getCompanies().catch(() => [] as Company[])
        : Promise.resolve([] as Company[]);
      const contractsPromise = perms.canGenerateBilling
        ? api.getCompanyContracts().catch(() => [] as CompanyContract[])
        : Promise.resolve([] as CompanyContract[]);

      const [rcvList, compList, contractList] = await Promise.all([
        receivablesPromise,
        companiesPromise,
        contractsPromise
      ]);

      setReceivables(Array.isArray(rcvList) ? rcvList : []);
      setCompanies(Array.isArray(compList) ? compList : []);
      setContracts(Array.isArray(contractList) ? contractList : []);
    } catch (err) {
      setLoadError(formatReceivableApiError(err, 'Não foi possível carregar Contas a Receber.'));
    } finally {
      setIsLoading(false);
    }
  }, [perms.canViewReceivables, perms.canGenerateBilling]);

  useEffect(() => {
    loadReceivablesData();
  }, [loadReceivablesData]);

  // Resetar para página 1 sempre que qualquer filtro mudar
  useEffect(() => {
    setCurrentPage(1);
  }, [filters]);

  // Escape para o modal de justificativa administrativa quando AdminPasswordModal estiver fechado
  useEffect(() => {
    if (!pendingAdminAction || adminModalProps.isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPendingAdminAction(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingAdminAction, adminModalProps.isOpen]);

  // Opções de empresas para filtro (usa cadastro completo quando disponível ou snapshots dos recebíveis)
  const companyFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of companies) {
      map.set(c.id, c.tradeName || c.corporateName);
    }
    for (const r of receivables) {
      if (r.companyId && !map.has(r.companyId)) {
        map.set(r.companyId, r.currentCompanyName || r.companyNameSnapshot || r.companyId);
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [companies, receivables]);

  // Opções de contratos para filtro
  const contractFilterOptions = useMemo(() => {
    const map = new Map<string, { id: string; companyId: string; label: string }>();
    for (const c of contracts) {
      map.set(c.id, {
        id: c.id,
        companyId: c.companyId,
        label: `${c.code} — ${c.title}`
      });
    }
    for (const r of receivables) {
      if (r.contractId && !map.has(r.contractId)) {
        map.set(r.contractId, {
          id: r.contractId,
          companyId: r.companyId,
          label: `${r.contractCodeSnapshot} — ${r.contractTitleSnapshot}`
        });
      }
    }
    return Array.from(map.values())
      .filter((opt) => !filters.companyId || opt.companyId === filters.companyId)
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [contracts, receivables, filters.companyId]);

  const filteredReceivables = useMemo(
    () => filterReceivables(receivables, filters),
    [receivables, filters]
  );

  // Ordenação visual: mais recentes por vencimento/emissão preservando previsibilidade
  const sortedFilteredReceivables = useMemo(() => {
    return [...filteredReceivables].sort((a, b) => {
      if (a.dueDate !== b.dueDate) {
        return a.dueDate > b.dueDate ? -1 : 1;
      }
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }, [filteredReceivables]);

  const kpis = useMemo(
    () => calculateReceivableKpis(filteredReceivables),
    [filteredReceivables]
  );

  const paginated = useMemo(
    () => paginateItems(sortedFilteredReceivables, currentPage, PAGE_SIZE),
    [sortedFilteredReceivables, currentPage]
  );

  // Manter modal de detalhes sincronizado quando a lista atualizar
  const syncUpdatedReceivable = useCallback((updated: Receivable) => {
    setReceivables((prev) => {
      const exists = prev.some((item) => item.id === updated.id);
      if (!exists) return [updated, ...prev];
      return prev.map((item) => (item.id === updated.id ? updated : item));
    });
    setDetailReceivable((prev) => (prev && prev.id === updated.id ? updated : prev));
  }, []);

  const handleOpenDetail = async (rcv: Receivable) => {
    setDetailReceivable(rcv);
    setIsLoadingDetail(true);
    try {
      const fresh = await api.getReceivableById(rcv.id);
      syncUpdatedReceivable(fresh);
    } catch {
      // Mantém snapshot já carregado se falhar refresh pontual
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const handlePreviewReceivables = async (payload: ReceivablePreviewRequest) => {
    return api.previewReceivables(payload);
  };

  const handleGenerateReceivables = async (
    payload: GenerateReceivablesPayload
  ): Promise<GenerateReceivablesResponse> => {
    const result = await api.generateReceivables(payload);
    await loadReceivablesData();
    const skippedCount = Array.isArray(result.skipped) ? result.skipped.length : 0;
    const summaryParts = [
      `${result.createdCount} cobrança(s) gerada(s) para ${formatReferenceMonthBr(result.targetMonth)}`
    ];
    if (result.deduplicated) {
      summaryParts.push('(requisição idempotente reutilizada)');
    }
    if (skippedCount > 0) {
      summaryParts.push(`• ${skippedCount} item(ns) ignorado(s)`);
    }
    setActionBanner({
      type: 'success',
      message: summaryParts.join(' ')
    });
    return result;
  };

  const handleSubmitPayment = async (
    receivableId: string,
    payload: RecordReceivablePaymentPayload
  ) => {
    const updated = await api.recordReceivablePayment(receivableId, payload);
    syncUpdatedReceivable(updated);
    const { effectiveStatus } = computeReceivableEffectiveStatus(updated);
    setActionBanner({
      type: 'success',
      message: `Pagamento registrado em ${updated.code} (${RECEIVABLE_STATUS_LABELS[effectiveStatus]}). Saldo pendente: ${formatCurrencyBrl(updated.remainingBalance, hideValues)}.`
    });
  };

  const openReversePaymentPrompt = (receivable: Receivable, payment: ReceivablePayment) => {
    setPendingAdminAction({ type: 'reverse_payment', receivable, payment });
    setAdminReason('');
    setAdminReversalDate(getTodayIsoDateLocal());
    setAdminNotes('');
    setAdminReasonError('');
  };

  const openCancelReceivablePrompt = (receivable: Receivable) => {
    setPendingAdminAction({ type: 'cancel_receivable', receivable });
    setAdminReason('');
    setAdminReversalDate(getTodayIsoDateLocal());
    setAdminNotes('');
    setAdminReasonError('');
  };

  const handleProceedToAdminAuth = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingAdminAction) return;

    const cleanReason = adminReason.trim();
    if (!cleanReason) {
      setAdminReasonError('Informe a justificativa obrigatória antes de prosseguir.');
      return;
    }

    const actionSnapshot = pendingAdminAction;
    const notesSnapshot = adminNotes.trim() || undefined;
    const reversalDateSnapshot = adminReversalDate || undefined;
    const reqId = generateReceivableClientRequestId(
      actionSnapshot.type === 'reverse_payment' ? 'rev' : 'can'
    );

    if (actionSnapshot.type === 'reverse_payment') {
      requestConfirmation({
        title: 'Estornar Pagamento (Autorização Administrativa)',
        itemDescription: `${actionSnapshot.receivable.code} — Pagamento de ${formatCurrencyBrl(actionSnapshot.payment.amount, hideValues)} • Motivo: ${cleanReason}`,
        actionType: 'cancel',
        onConfirm: async (adminPassword) => {
          const updated = await api.reverseReceivablePayment(
            actionSnapshot.receivable.id,
            actionSnapshot.payment.id,
            {
              reason: cleanReason,
              reversalDate: reversalDateSnapshot,
              notes: notesSnapshot,
              clientRequestId: reqId
            },
            adminPassword
          );
          syncUpdatedReceivable(updated);
          setPendingAdminAction(null);
          setActionBanner({
            type: 'success',
            message: `Pagamento estornado em ${updated.code}. Saldo restaurado para ${formatCurrencyBrl(updated.remainingBalance, hideValues)}.`
          });
        }
      });
      return;
    }

    requestConfirmation({
      title: 'Cancelar Cobrança (Autorização Administrativa)',
      itemDescription: `${actionSnapshot.receivable.code} (${formatCurrencyBrl(actionSnapshot.receivable.originalAmount, hideValues)}) • Motivo: ${cleanReason}`,
      actionType: 'cancel',
      onConfirm: async (adminPassword) => {
        const updated = await api.cancelReceivable(
          actionSnapshot.receivable.id,
          {
            reason: cleanReason,
            notes: notesSnapshot,
            clientRequestId: reqId
          },
          adminPassword
        );
        syncUpdatedReceivable(updated);
        setPendingAdminAction(null);
        setActionBanner({
          type: 'success',
          message: `Cobrança ${updated.code} cancelada com histórico preservado.`
        });
      }
    });
  };

  // Sem permissão financeira (expenses)
  if (!perms.canViewReceivables) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h3 className="text-base font-bold text-slate-800 dark:text-white">
          Acesso restrito a Contas a Receber
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Seu usuário não possui permissão do módulo Financeiro/Despesas para consultar ou baixar
          cobranças.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Cabeçalho da Sub-aba */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-800 dark:text-white flex items-center gap-2">
            <Receipt className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            Contas a Receber de Contratos
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Faturamento contratual manual com pré-visualização, pagamentos parciais/totais,
            estornos e histórico auditável.
          </p>
          {!perms.canGenerateBilling && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1 flex items-center gap-1">
              <Lock className="w-3 h-3" />
              Modo Financeiro: geração de novas cobranças requer permissão comercial (Empresas).
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadReceivablesData}
            disabled={isLoading}
            className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>

          {perms.canGenerateBilling && (
            <button
              type="button"
              onClick={() => setIsGenerateModalOpen(true)}
              className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white shadow-sm shadow-blue-500/20 flex items-center gap-1.5 transition-all"
            >
              <PlusCircle className="w-4 h-4" />
              Gerar Cobranças
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner de Ações */}
      {actionBanner && (
        <div
          role={actionBanner.type === 'error' ? 'alert' : 'status'}
          className={`rounded-2xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            actionBanner.type === 'success'
              ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : 'border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            {actionBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{actionBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
            title="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPIs de Contas a Receber (excluindo canceladas) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wide text-blue-600 dark:text-blue-400">
            Total em aberto
          </div>
          <div className="text-xl font-black text-slate-800 dark:text-white mt-1">
            {formatCurrencyBrl(kpis.totalOpenAmount, hideValues)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {kpis.totalOpenCount} cobrança(s) com saldo pendente
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
            Total recebido
          </div>
          <div className="text-xl font-black text-emerald-700 dark:text-emerald-300 mt-1">
            {formatCurrencyBrl(kpis.totalReceivedAmount, hideValues)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {kpis.totalPaidCount} quitada(s) • {kpis.totalPartiallyPaidCount} parcial(is)
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wide text-rose-600 dark:text-rose-400">
            Total vencido
          </div>
          <div className="text-xl font-black text-rose-600 dark:text-rose-400 mt-1">
            {formatCurrencyBrl(kpis.totalOverdueAmount, hideValues)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {kpis.totalOverdueCount} título(s) vencido(s) em aberto
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400">
            Total parcialmente pago
          </div>
          <div className="text-xl font-black text-amber-700 dark:text-amber-300 mt-1">
            {formatCurrencyBrl(kpis.totalPartiallyPaidAmount, hideValues)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {kpis.totalPartiallyPaidCount} título(s) • Restante{' '}
            {formatCurrencyBrl(kpis.totalPartiallyPaidRemainingAmount, hideValues)}
          </div>
        </div>
      </div>

      {/* Filtros */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5" />
            Filtros
          </span>

          {hasActiveReceivableFilters(filters) && (
            <button
              type="button"
              onClick={() => setFilters(createDefaultReceivableFilters())}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              Limpar filtros
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Busca */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filters.searchTerm}
              onChange={(e) => setFilters((prev) => ({ ...prev, searchTerm: e.target.value }))}
              placeholder="Buscar código, empresa ou contrato..."
              aria-label="Buscar cobrança"
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          {/* Empresa */}
          <select
            value={filters.companyId}
            onChange={(e) =>
              setFilters((prev) => ({ ...prev, companyId: e.target.value, contractId: '' }))
            }
            aria-label="Filtrar por empresa"
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">Todas as empresas</option>
            {companyFilterOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          {/* Contrato */}
          <select
            value={filters.contractId}
            onChange={(e) => setFilters((prev) => ({ ...prev, contractId: e.target.value }))}
            aria-label="Filtrar por contrato"
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">Todos os contratos</option>
            {contractFilterOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>

          {/* Situação */}
          <select
            value={filters.status}
            onChange={(e) =>
              setFilters((prev) => ({
                ...prev,
                status: e.target.value as '' | ReceivableStatus
              }))
            }
            aria-label="Filtrar por situação"
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="">Todas as situações</option>
            {VALID_RECEIVABLE_STATUSES.map((st) => (
              <option key={st} value={st}>
                {RECEIVABLE_STATUS_LABELS[st]}
              </option>
            ))}
          </select>

          {/* Competência */}
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
              Competência (AAAA-MM)
            </label>
            <input
              type="month"
              value={filters.referenceMonth}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, referenceMonth: e.target.value }))
              }
              aria-label="Filtrar por competência"
              className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          {/* Vencimento De */}
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
              Vencimento De
            </label>
            <input
              type="date"
              value={filters.dueDateFrom}
              onChange={(e) => setFilters((prev) => ({ ...prev, dueDateFrom: e.target.value }))}
              aria-label="Vencimento inicial"
              className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          {/* Vencimento Até */}
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
              Vencimento Até
            </label>
            <input
              type="date"
              value={filters.dueDateTo}
              onChange={(e) => setFilters((prev) => ({ ...prev, dueDateTo: e.target.value }))}
              aria-label="Vencimento final"
              className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          {/* Somente Vencidas */}
          <div className="flex items-end pb-0.5">
            <label className="w-full flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60 transition-colors">
              <input
                type="checkbox"
                checked={filters.overdueOnly}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, overdueOnly: e.target.checked }))
                }
                className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
              />
              <Clock className="w-3.5 h-3.5 text-rose-500" />
              Somente vencidas
            </label>
          </div>
        </div>
      </div>

      {/* Estado de Erro de Carregamento */}
      {loadError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={loadReceivablesData}
            className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {/* Listagem */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
        {isLoading && receivables.length === 0 ? (
          <div className="p-10 text-center space-y-2 text-slate-500 dark:text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin mx-auto text-blue-600" />
            <p className="text-xs font-medium">Carregando cobranças de Contas a Receber...</p>
          </div>
        ) : paginated.totalItems === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-white">
                {receivables.length === 0
                  ? 'Nenhuma cobrança gerada ainda'
                  : 'Nenhuma cobrança encontrada com os filtros aplicados'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {receivables.length === 0
                  ? 'Utilize a pré-visualização e geração manual de cobranças para faturar contratos ativos.'
                  : 'Ajuste ou limpe os filtros para visualizar os títulos cadastrados.'}
              </p>
            </div>
            {receivables.length === 0 && perms.canGenerateBilling && (
              <button
                type="button"
                onClick={() => setIsGenerateModalOpen(true)}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 text-white inline-flex items-center gap-1.5"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Gerar Cobranças
              </button>
            )}
            {receivables.length > 0 && hasActiveReceivableFilters(filters) && (
              <button
                type="button"
                onClick={() => setFilters(createDefaultReceivableFilters())}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <X className="w-3.5 h-3.5" />
                Limpar filtros
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Tabela Desktop */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-3">Código</th>
                    <th className="px-4 py-3">Empresa / Contrato</th>
                    <th className="px-4 py-3">Competência</th>
                    <th className="px-4 py-3">Emissão / Vencimento</th>
                    <th className="px-4 py-3 text-right">Valor Original</th>
                    <th className="px-4 py-3 text-right">Valor Recebido</th>
                    <th className="px-4 py-3 text-right">Saldo Pendente</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {paginated.items.map((rcv) => {
                    const { effectiveStatus, isOverdue } = computeReceivableEffectiveStatus(rcv);
                    const companyDisplay = rcv.currentCompanyName || rcv.companyNameSnapshot;
                    const remainingCents = toCents(rcv.remainingBalance);
                    const paidCents = toCents(rcv.paidAmount);
                    const isCanceled =
                      effectiveStatus === 'cancelado' || rcv.status === 'cancelado';
                    const canPay = perms.canRecordPayment && !isCanceled && remainingCents > 0;
                    const canCancel = perms.canCancelReceivable && !isCanceled && paidCents === 0;

                    return (
                      <tr
                        key={rcv.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3 font-bold text-slate-800 dark:text-white whitespace-nowrap">
                          {rcv.code}
                        </td>
                        <td className="px-4 py-3 min-w-[200px]">
                          <div className="font-semibold text-slate-800 dark:text-slate-100">
                            {companyDisplay}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {rcv.contractCodeSnapshot} — {rcv.contractTitleSnapshot}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {formatReferenceMonthBr(rcv.referenceMonth)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-800 dark:text-slate-200">
                            Venc: {formatIsoDateBr(rcv.dueDate)}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Emissão: {formatIsoDateBr(rcv.issueDate)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {formatCurrencyBrl(rcv.originalAmount, hideValues)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                          {formatCurrencyBrl(rcv.paidAmount, hideValues)}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-slate-900 dark:text-white whitespace-nowrap">
                          {formatCurrencyBrl(rcv.remainingBalance, hideValues)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-bold rounded-full border ${
                              RECEIVABLE_STATUS_BADGE_CLASSES[effectiveStatus]
                            }`}
                          >
                            {RECEIVABLE_STATUS_LABELS[effectiveStatus]}
                          </span>
                          {isOverdue && effectiveStatus !== 'vencido' && (
                            <span className="ml-1 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                              (Vencida)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(rcv)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold text-[11px] inline-flex items-center gap-1 transition-colors"
                              title="Ver detalhes, histórico e estornos"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Detalhes
                            </button>

                            {canPay && (
                              <button
                                type="button"
                                onClick={() => setPaymentModalReceivable(rcv)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] inline-flex items-center gap-1 shadow-sm transition-all"
                                title="Registrar pagamento"
                              >
                                <DollarSign className="w-3.5 h-3.5" />
                                Pagar
                              </button>
                            )}

                            {canCancel && (
                              <button
                                type="button"
                                onClick={() => openCancelReceivablePrompt(rcv)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors"
                                title="Cancelar cobrança"
                              >
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Cards Responsivos Mobile / Tablet (< lg) */}
            <div className="lg:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.items.map((rcv) => {
                const { effectiveStatus } = computeReceivableEffectiveStatus(rcv);
                const companyDisplay = rcv.currentCompanyName || rcv.companyNameSnapshot;
                const remainingCents = toCents(rcv.remainingBalance);
                const paidCents = toCents(rcv.paidAmount);
                const isCanceled = effectiveStatus === 'cancelado' || rcv.status === 'cancelado';
                const canPay = perms.canRecordPayment && !isCanceled && remainingCents > 0;
                const canCancel = perms.canCancelReceivable && !isCanceled && paidCents === 0;

                return (
                  <div key={rcv.id} className="p-4 space-y-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 dark:text-white">{rcv.code}</div>
                        <div className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                          {companyDisplay}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {rcv.contractCodeSnapshot} — {rcv.contractTitleSnapshot}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 text-[10px] font-bold rounded-full border shrink-0 ${
                          RECEIVABLE_STATUS_BADGE_CLASSES[effectiveStatus]
                        }`}
                      >
                        {RECEIVABLE_STATUS_LABELS[effectiveStatus]}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-2.5 text-[11px]">
                      <div>
                        <span className="text-slate-400 block">Competência</span>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {formatReferenceMonthBr(rcv.referenceMonth)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Vencimento</span>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {formatIsoDateBr(rcv.dueDate)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Original / Recebido</span>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {formatCurrencyBrl(rcv.originalAmount, hideValues)} /{' '}
                          <span className="text-emerald-600 dark:text-emerald-400">
                            {formatCurrencyBrl(rcv.paidAmount, hideValues)}
                          </span>
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Saldo Pendente</span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {formatCurrencyBrl(rcv.remainingBalance, hideValues)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpenDetail(rcv)}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs inline-flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Detalhes
                      </button>

                      {canPay && (
                        <button
                          type="button"
                          onClick={() => setPaymentModalReceivable(rcv)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center gap-1"
                        >
                          <DollarSign className="w-3.5 h-3.5" />
                          Pagar
                        </button>
                      )}

                      {canCancel && (
                        <button
                          type="button"
                          onClick={() => openCancelReceivablePrompt(rcv)}
                          className="px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-500/40 text-rose-600 dark:text-rose-400 font-semibold text-xs inline-flex items-center gap-1"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Cancelar
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Paginação */}
            <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
              <span>
                Mostrando {paginated.startIndex + 1}–{paginated.endIndex} de{' '}
                <strong>{paginated.totalItems}</strong> cobrança(s)
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={paginated.page <= 1}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Anterior
                </button>
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Página {paginated.page} de {paginated.totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(paginated.totalPages, p + 1))}
                  disabled={paginated.page >= paginated.totalPages}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Próxima
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Modal de Geração de Cobranças */}
      <ReceivableGenerateModal
        isOpen={isGenerateModalOpen}
        companies={companies}
        contracts={contracts}
        onClose={() => setIsGenerateModalOpen(false)}
        onPreview={handlePreviewReceivables}
        onGenerate={handleGenerateReceivables}
      />

      {/* Modal de Pagamento */}
      <ReceivablePaymentModal
        isOpen={Boolean(paymentModalReceivable)}
        receivable={paymentModalReceivable}
        onClose={() => setPaymentModalReceivable(null)}
        onSubmitPayment={handleSubmitPayment}
      />

      {/* Modal de Detalhes, Pagamentos, Eventos Financeiros e Histórico */}
      <ReceivableDetailModal
        isOpen={Boolean(detailReceivable)}
        receivable={detailReceivable}
        isLoadingDetail={isLoadingDetail}
        isBlockedByChildModal={
          Boolean(paymentModalReceivable) ||
          Boolean(pendingAdminAction) ||
          adminModalProps.isOpen
        }
        canRecordPayment={perms.canRecordPayment}
        canReversePayment={perms.canReversePayment}
        canCancelReceivable={perms.canCancelReceivable}
        hideValues={hideValues}
        onClose={() => setDetailReceivable(null)}
        onOpenPayment={(rcv) => setPaymentModalReceivable(rcv)}
        onRequestReversePayment={openReversePaymentPrompt}
        onRequestCancelReceivable={openCancelReceivablePrompt}
      />

      {/* Modal de Motivo Obrigatório antes da Autorização Administrativa (Estorno / Cancelamento) */}
      {pendingAdminAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="receivable-reason-modal-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-rose-50/70 dark:bg-rose-500/10">
              <h3
                id="receivable-reason-modal-title"
                className="text-sm font-bold text-rose-800 dark:text-rose-200 flex items-center gap-2"
              >
                {pendingAdminAction.type === 'reverse_payment' ? (
                  <>
                    <RotateCcw className="w-4 h-4" />
                    Estornar Pagamento — {pendingAdminAction.receivable.code}
                  </>
                ) : (
                  <>
                    <Ban className="w-4 h-4" />
                    Cancelar Cobrança — {pendingAdminAction.receivable.code}
                  </>
                )}
              </h3>
              <button
                type="button"
                onClick={() => setPendingAdminAction(null)}
                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-500/20"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleProceedToAdminAuth} className="p-5 space-y-3.5 text-xs">
              <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  {pendingAdminAction.type === 'reverse_payment' ? (
                    <>
                      Estorno do pagamento de{' '}
                      <strong>
                        {formatCurrencyBrl(pendingAdminAction.payment.amount, hideValues)}
                      </strong>{' '}
                      ({formatIsoDateBr(pendingAdminAction.payment.paymentDate)}). O registro
                      original e o evento financeiro de estorno serão preservados no histórico.
                    </>
                  ) : (
                    <>
                      Cancelamento definitivo do título{' '}
                      <strong>{pendingAdminAction.receivable.code}</strong> no valor de{' '}
                      <strong>
                        {formatCurrencyBrl(
                          pendingAdminAction.receivable.originalAmount,
                          hideValues
                        )}
                      </strong>
                      . Nenhum histórico é apagado.
                    </>
                  )}
                </div>
              </div>

              {pendingAdminAction.type === 'reverse_payment' && (
                <div>
                  <label
                    htmlFor="rcv-admin-reversal-date"
                    className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Data Contábil do Estorno
                  </label>
                  <input
                    id="rcv-admin-reversal-date"
                    type="date"
                    value={adminReversalDate}
                    onChange={(e) => setAdminReversalDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/30"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="rcv-admin-reason"
                  className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Motivo / Justificativa Obrigatória *
                </label>
                <textarea
                  id="rcv-admin-reason"
                  rows={3}
                  value={adminReason}
                  onChange={(e) => {
                    setAdminReason(e.target.value);
                    setAdminReasonError('');
                  }}
                  placeholder="Descreva claramente o motivo desta operação..."
                  required
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/30 resize-none"
                />
              </div>

              <div>
                <label
                  htmlFor="rcv-admin-notes"
                  className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Observações Complementares (opcional)
                </label>
                <input
                  id="rcv-admin-notes"
                  type="text"
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  placeholder="Informações extras para auditoria..."
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/30"
                />
              </div>

              {adminReasonError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-300"
                >
                  {adminReasonError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPendingAdminAction(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold shadow-sm flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Autorizar com Senha Admin
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Senha Administrativa para Estorno / Cancelamento */}
      <AdminPasswordModal {...adminModalProps} />
    </div>
  );
};
