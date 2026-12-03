import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Edit,
  Eye,
  FileText,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  TrendingUp
} from 'lucide-react';
import {
  Company,
  CompanyContract,
  CompanyPlan,
  ContractBillingCycle,
  ContractStatus
} from '../../types';
import {
  CONTRACT_BILLING_CYCLE_LABELS,
  CONTRACT_STATUS_META,
  CONTRACT_STATUS_TRANSITIONS,
  ContractFilters,
  VALID_BILLING_CYCLES,
  VALID_CONTRACT_STATUSES,
  calculateContractListSummary,
  filterContracts,
  formatBillingCycleLabel,
  formatCurrencyBrl,
  formatIsoDateBr,
  hasActiveContractFilters
} from '../../utils/contractHelpers';

interface ContractsSectionProps {
  contracts: CompanyContract[];
  companies: Company[];
  plans: CompanyPlan[];
  filters: ContractFilters;
  isLoading?: boolean;
  loadError?: string | null;
  onFilterChange: (patch: Partial<ContractFilters>) => void;
  onResetFilters: () => void;
  onNewContract: (companyId?: string) => void;
  onEditContract: (contract: CompanyContract) => void;
  onOpenContractDetail: (contract: CompanyContract) => void;
  onOpenAdjustModal: (contract: CompanyContract) => void;
  onOpenStatusModal: (contract: CompanyContract) => void;
  onDeleteContract: (contract: CompanyContract) => void;
}

export const ContractsSection: React.FC<ContractsSectionProps> = ({
  contracts,
  companies,
  plans,
  filters,
  isLoading = false,
  loadError = null,
  onFilterChange,
  onResetFilters,
  onNewContract,
  onEditContract,
  onOpenContractDetail,
  onOpenAdjustModal,
  onOpenStatusModal,
  onDeleteContract
}) => {
  const summary = useMemo(() => calculateContractListSummary(contracts), [contracts]);
  const filteredContracts = useMemo(
    () => filterContracts(contracts, filters),
    [contracts, filters]
  );
  const filtersActive = hasActiveContractFilters(filters);
  const hasOrphanCompany = useMemo(() => contracts.some((c) => c.isOrphanCompany), [contracts]);
  const hasOrphanPlan = useMemo(() => contracts.some((c) => c.isOrphanPlan), [contracts]);

  return (
    <div data-testid="contracts-section" className="space-y-4">
      {/* Cabeçalho da Aba */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2">
            <span>Contratos Corporativos por Empresa</span>
            <span className="text-xs text-slate-400 font-normal">
              ({filteredContracts.length} exibidos de {contracts.length})
            </span>
          </h2>
          <p className="text-xs text-slate-400">
            Administre múltiplos contratos ativos por empresa com reajustes auditados, transições de ciclo e histórico imutável.
          </p>
        </div>

        <button
          type="button"
          data-testid="contracts-new-btn"
          onClick={() =>
            onNewContract(
              filters.companyFilter !== 'todos' && filters.companyFilter !== '__orpha__'
                ? filters.companyFilter
                : undefined
            )
          }
          className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs shadow-lg shadow-cyan-600/25 inline-flex items-center gap-1.5 transition active:scale-[0.98] self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>+ Novo Contrato</span>
        </button>
      </div>

      {/* Cards de Resumo da Aba Contratos (separado do MRR legado) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">
            Total de Contratos
          </span>
          <strong className="text-lg font-black text-white">{summary.total}</strong>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/90 border border-emerald-500/25">
          <span className="text-[10px] uppercase font-bold text-emerald-300/80 block">
            Ativos
          </span>
          <strong className="text-lg font-black text-emerald-400">{summary.active}</strong>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/90 border border-amber-500/25">
          <span className="text-[10px] uppercase font-bold text-amber-300/80 block">
            Em Negociação
          </span>
          <strong className="text-lg font-black text-amber-300">{summary.negotiation}</strong>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-950/90 border border-rose-500/25">
          <span className="text-[10px] uppercase font-bold text-rose-300/80 block">
            Suspensos
          </span>
          <strong className="text-lg font-black text-rose-400">{summary.suspended}</strong>
        </div>

        <div className="col-span-2 lg:col-span-1 p-3.5 rounded-xl bg-slate-950/90 border border-cyan-500/25">
          <span className="text-[10px] uppercase font-bold text-cyan-300/80 block">
            Equiv. Mensal (Ativos)
          </span>
          <strong
            data-testid="contracts-monthly-equivalent-summary"
            className="text-lg font-black text-cyan-300"
          >
            {formatCurrencyBrl(summary.activeMonthlyEquivalentTotal)}
          </strong>
        </div>
      </div>

      {/* Aviso de erro de carregamento (ex.: 403) */}
      {loadError && (
        <div
          data-testid="contracts-load-error"
          role="alert"
          className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Aviso não destrutivo para contratos com vínculo órfão */}
      {summary.orphanCount > 0 && (
        <div
          data-testid="contracts-orphan-banner"
          className="p-3 rounded-xl bg-amber-950/30 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Existem <strong>{summary.orphanCount} contrato(s)</strong> com vínculo órfão (empresa ou plano ausente). Os registros históricos permanecem preservados para consulta e auditoria.
          </span>
        </div>
      )}

      {/* Barra de Filtros */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-2.5 bg-slate-950/70 p-3 rounded-xl border border-slate-800">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            data-testid="contracts-filter-search"
            value={filters.searchTerm}
            onChange={(e) => onFilterChange({ searchTerm: e.target.value })}
            placeholder="Buscar por código (CTR-...), descrição, empresa ou plano..."
            className="w-full bg-slate-900 border border-slate-700/80 focus:border-cyan-500 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            data-testid="contracts-filter-company"
            value={filters.companyFilter}
            onChange={(e) => onFilterChange({ companyFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="todos">Todas as Empresas</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.tradeName || c.corporateName}
              </option>
            ))}
            {hasOrphanCompany && (
              <option value="__orpha__">Vínculo Órfão (Empresa ausente)</option>
            )}
          </select>

          <select
            data-testid="contracts-filter-plan"
            value={filters.planFilter}
            onChange={(e) => onFilterChange({ planFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="todos">Todos os Planos</option>
            <option value="__sem_plano__">Sem Plano (Personalizado)</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            {hasOrphanPlan && (
              <option value="__orpha_plano__">Plano Original Ausente</option>
            )}
          </select>

          <select
            data-testid="contracts-filter-status"
            value={filters.statusFilter}
            onChange={(e) => onFilterChange({ statusFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="todos">Todas as Situações</option>
            {VALID_CONTRACT_STATUSES.map((st: ContractStatus) => (
              <option key={st} value={st}>
                {CONTRACT_STATUS_META[st].label}
              </option>
            ))}
          </select>

          <select
            data-testid="contracts-filter-cycle"
            value={filters.cycleFilter}
            onChange={(e) => onFilterChange({ cycleFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
          >
            <option value="todos">Todas as Periodicidades</option>
            {VALID_BILLING_CYCLES.map((cy: ContractBillingCycle) => (
              <option key={cy} value={cy}>
                {CONTRACT_BILLING_CYCLE_LABELS[cy]}
              </option>
            ))}
          </select>

          {filtersActive && (
            <button
              type="button"
              data-testid="contracts-filter-reset"
              onClick={onResetFilters}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold inline-flex items-center gap-1 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Limpar</span>
            </button>
          )}
        </div>
      </div>

      {/* Estado vazio / Carregando */}
      {isLoading && contracts.length === 0 ? (
        <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-400">
          Carregando contratos corporativos...
        </div>
      ) : filteredContracts.length === 0 ? (
        <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-12 text-center space-y-3">
          <FileText className="w-12 h-12 text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-white">
            {contracts.length === 0
              ? 'Nenhum contrato cadastrado até o momento'
              : 'Nenhum contrato encontrado para os filtros aplicados'}
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            {contracts.length === 0
              ? 'Cadastre contratos individuais ou vinculados a planos corporativos mantendo vários contratos ativos simultâneos por empresa.'
              : 'Ajuste ou limpe os filtros para visualizar todos os contratos cadastrados.'}
          </p>
          {contracts.length === 0 ? (
            <button
              type="button"
              onClick={() => onNewContract()}
              className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Cadastrar Primeiro Contrato</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onResetFilters}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Limpar Filtros</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Tabela Desktop */}
          <div className="hidden lg:block bg-slate-950/90 border border-slate-800 rounded-2xl overflow-hidden shadow-lg">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-900/90 border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                    <th className="py-3 px-4">Código</th>
                    <th className="py-3 px-4">Empresa</th>
                    <th className="py-3 px-4">Contrato / Plano</th>
                    <th className="py-3 px-4">Valor & Periodicidade</th>
                    <th className="py-3 px-4">Vencimento</th>
                    <th className="py-3 px-4">Situação</th>
                    <th className="py-3 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-xs">
                  {filteredContracts.map((ctr) => {
                    const isClosed = ctr.status === 'cancelado' || ctr.status === 'encerrado';
                    const hasTransitions =
                      (CONTRACT_STATUS_TRANSITIONS[ctr.status] || []).length > 0;
                    const companyRenamed = Boolean(
                      ctr.currentCompanyName &&
                        ctr.currentCompanyName !== ctr.companyNameSnapshot
                    );

                    return (
                      <tr
                        key={ctr.id}
                        data-testid={`contract-row-${ctr.id}`}
                        className="hover:bg-slate-900/50 transition"
                      >
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenContractDetail(ctr)}
                            className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-cyan-300 border border-slate-700 font-mono font-bold text-[11px]"
                          >
                            {ctr.code}
                          </button>
                        </td>

                        <td className="py-3 px-4 align-top max-w-[220px]">
                          <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                            <Building2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                            <span className="truncate">
                              {ctr.currentCompanyName || ctr.companyNameSnapshot}
                            </span>
                          </div>
                          {companyRenamed && (
                            <span className="text-[10px] text-slate-400 block mt-0.5">
                              Snapshot: {ctr.companyNameSnapshot}
                            </span>
                          )}
                          {ctr.isOrphanCompany && (
                            <span
                              data-testid={`contract-orphan-company-${ctr.id}`}
                              className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              <span>Empresa órfã</span>
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top max-w-[260px]">
                          <button
                            type="button"
                            onClick={() => onOpenContractDetail(ctr)}
                            className="font-bold text-white hover:text-cyan-300 text-left block transition"
                          >
                            {ctr.title}
                          </button>
                          {ctr.description && (
                            <p className="text-[11px] text-slate-400 line-clamp-1">
                              {ctr.description}
                            </p>
                          )}
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            {ctr.planNameSnapshot ? (
                              <span className="inline-flex items-center gap-1 text-[10px] text-amber-300 font-semibold">
                                <ShieldCheck className="w-3 h-3" />
                                <span>{ctr.planNameSnapshot}</span>
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-500">
                                Contrato personalizado
                              </span>
                            )}
                            {ctr.isOrphanPlan && (
                              <span
                                data-testid={`contract-orphan-plan-${ctr.id}`}
                                className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-orange-500/15 text-orange-300 border border-orange-500/30"
                              >
                                Plano ausente
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <strong className="text-emerald-400 font-mono font-bold block">
                            {formatCurrencyBrl(ctr.billingAmount)}
                          </strong>
                          <span className="text-[11px] text-slate-300 block">
                            {formatBillingCycleLabel(ctr.billingCycle, ctr.customCycleMonths)}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            Equiv.: {formatCurrencyBrl(ctr.monthlyEquivalentValue ?? 0)}/mês
                          </span>
                        </td>

                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <span className="text-slate-200 font-medium flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                            <span>{formatIsoDateBr(ctr.nextDueDate)}</span>
                          </span>
                          <span className="text-[10px] text-slate-400 block mt-0.5">
                            Dia {ctr.billingDay} • Início {formatIsoDateBr(ctr.startDate)}
                          </span>
                        </td>

                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              CONTRACT_STATUS_META[ctr.status].badgeClass
                            }`}
                          >
                            {CONTRACT_STATUS_META[ctr.status].label}
                          </span>
                        </td>

                        <td className="py-3 px-4 align-top whitespace-nowrap text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              data-testid={`contract-view-btn-${ctr.id}`}
                              onClick={() => onOpenContractDetail(ctr)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-cyan-300 transition"
                              title="Ver detalhes e histórico"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              data-testid={`contract-edit-btn-${ctr.id}`}
                              disabled={isClosed}
                              onClick={() => onEditContract(ctr)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed transition"
                              title={
                                isClosed
                                  ? 'Contrato encerrado/cancelado não permite edição'
                                  : 'Editar campos operacionais'
                              }
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              data-testid={`contract-adjust-btn-${ctr.id}`}
                              disabled={isClosed}
                              onClick={() => onOpenAdjustModal(ctr)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-amber-300 disabled:opacity-35 disabled:cursor-not-allowed transition"
                              title="Reajustar valor ou periodicidade"
                            >
                              <TrendingUp className="w-3.5 h-3.5" />
                            </button>
                            {hasTransitions && (
                              <button
                                type="button"
                                data-testid={`contract-status-btn-${ctr.id}`}
                                onClick={() => onOpenStatusModal(ctr)}
                                className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-indigo-300 transition"
                                title="Alterar situação do contrato"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {ctr.canDeletePhysically && (
                              <button
                                type="button"
                                data-testid={`contract-delete-btn-${ctr.id}`}
                                onClick={() => onDeleteContract(ctr)}
                                className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 transition"
                                title="Excluir rascunho em negociação"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
          </div>

          {/* Cards Mobile / Tablet */}
          <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredContracts.map((ctr) => {
              const isClosed = ctr.status === 'cancelado' || ctr.status === 'encerrado';
              const hasTransitions = (CONTRACT_STATUS_TRANSITIONS[ctr.status] || []).length > 0;
              return (
                <div
                  key={ctr.id}
                  data-testid={`contract-card-${ctr.id}`}
                  className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-slate-900 text-cyan-300 font-mono text-[11px] font-bold border border-slate-700">
                          {ctr.code}
                        </span>
                        {ctr.isOrphanCompany && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            Empresa órfã
                          </span>
                        )}
                        {ctr.isOrphanPlan && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-orange-500/15 text-orange-300 border border-orange-500/30">
                            Plano ausente
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-black text-white mt-1">{ctr.title}</h3>
                      <p className="text-xs text-slate-400 truncate">
                        {ctr.currentCompanyName || ctr.companyNameSnapshot}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                        CONTRACT_STATUS_META[ctr.status].badgeClass
                      }`}
                    >
                      {CONTRACT_STATUS_META[ctr.status].label}
                    </span>
                  </div>

                  {ctr.description && (
                    <p className="text-xs text-slate-300 line-clamp-2">{ctr.description}</p>
                  )}

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between text-xs gap-2">
                    <div>
                      <span className="text-[10px] uppercase text-slate-500 block font-bold">
                        Valor / Ciclo
                      </span>
                      <strong className="text-emerald-400 font-mono font-bold">
                        {formatCurrencyBrl(ctr.billingAmount)}
                      </strong>
                      <span className="text-slate-400 text-[11px] block">
                        {formatBillingCycleLabel(ctr.billingCycle, ctr.customCycleMonths)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] uppercase text-slate-500 block font-bold">
                        Vencimento
                      </span>
                      <strong className="text-cyan-300 block">
                        {formatIsoDateBr(ctr.nextDueDate)}
                      </strong>
                      <span className="text-slate-400 text-[11px]">Dia {ctr.billingDay}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-800 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onOpenContractDetail(ctr)}
                      className="px-2.5 py-1.5 rounded-lg bg-cyan-600/15 hover:bg-cyan-600/30 text-cyan-300 text-xs font-bold inline-flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Detalhes</span>
                    </button>

                    <div className="flex items-center gap-1 flex-wrap">
                      <button
                        type="button"
                        disabled={isClosed}
                        onClick={() => onEditContract(ctr)}
                        className="px-2 py-1.5 rounded-lg bg-slate-900 text-slate-200 disabled:opacity-35 text-[11px] font-semibold"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        disabled={isClosed}
                        onClick={() => onOpenAdjustModal(ctr)}
                        className="px-2 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 disabled:opacity-35 text-[11px] font-semibold"
                      >
                        Reajustar
                      </button>
                      {hasTransitions && (
                        <button
                          type="button"
                          onClick={() => onOpenStatusModal(ctr)}
                          className="px-2 py-1.5 rounded-lg bg-indigo-500/15 text-indigo-300 text-[11px] font-semibold"
                        >
                          Status
                        </button>
                      )}
                      {ctr.canDeletePhysically && (
                        <button
                          type="button"
                          onClick={() => onDeleteContract(ctr)}
                          className="p-1.5 rounded-lg bg-rose-500/15 text-rose-300"
                          title="Excluir Rascunho"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
