import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Columns3,
  DollarSign,
  Edit,
  List,
  MessageSquare,
  Phone,
  Plus,
  RotateCcw,
  Search,
  TrendingUp,
  User
} from 'lucide-react';
import { Company, CrmOpportunity } from '../../types';
import { formatCNPJ } from '../../services/cnpj';
import {
  CRM_CLOSED_STAGES,
  CRM_NEXT_ACTION_TYPE_LABELS,
  CRM_ORIGIN_META,
  CRM_PRIORITY_META,
  CRM_SEGMENT_BADGE_CLASSES,
  CRM_SEGMENT_LABELS,
  CRM_STAGE_META,
  CRM_STAGE_ORDER,
  CrmFilters,
  CrmFollowUpFilter,
  CrmOriginFilter,
  CrmStageFilter,
  calculateCrmMetrics,
  buildValidCompanyIdSet,
  createDefaultCrmFilters,
  filterCrmOpportunities,
  formatCurrencyBrl,
  formatIsoDateBr,
  getCrmConversionLinkStatus,
  getCrmFollowUpStatus,
  getTodayIsoDateLocal,
  groupCrmOpportunitiesByStage,
  hasActiveCrmFilters
} from '../../utils/crmHelpers';

export type CrmViewMode = 'kanban' | 'lista';

interface CrmPipelineSectionProps {
  opportunities: CrmOpportunity[];
  companies?: Company[];
  isLoading?: boolean;
  onNewOpportunity: () => void;
  onEditOpportunity: (opportunity: CrmOpportunity) => void;
  onOpenOpportunityDetail: (opportunity: CrmOpportunity) => void;
}

export const CrmPipelineSection: React.FC<CrmPipelineSectionProps> = ({
  opportunities,
  companies,
  isLoading = false,
  onNewOpportunity,
  onEditOpportunity,
  onOpenOpportunityDetail
}) => {
  const [viewMode, setViewMode] = useState<CrmViewMode>('kanban');
  const [filters, setFilters] = useState<CrmFilters>(() => createDefaultCrmFilters());

  const todayIso = getTodayIsoDateLocal();

  const metrics = useMemo(
    () => calculateCrmMetrics(opportunities, todayIso, companies),
    [opportunities, todayIso, companies]
  );

  const filteredOpportunities = useMemo(
    () => filterCrmOpportunities(opportunities, filters, todayIso),
    [opportunities, filters, todayIso]
  );

  const hasFiltersActive = hasActiveCrmFilters(filters);

  const filteredConvertedCount = useMemo(
    () => calculateCrmMetrics(filteredOpportunities, todayIso, companies).convertedCount,
    [filteredOpportunities, todayIso, companies]
  );

  const validCompanyIds = useMemo(() => buildValidCompanyIdSet(companies), [companies]);

  const renderConversionBadge = (opp: CrmOpportunity, variant: 'card' | 'row') => {
    const status = getCrmConversionLinkStatus(opp, validCompanyIds);
    if (status === 'valid') {
      return (
        <span
          data-testid={variant === 'card' ? `crm-converted-badge-${opp.id}` : `crm-converted-row-badge-${opp.id}`}
          className="px-1.5 py-0.5 rounded text-[10px] font-bold border bg-emerald-500/20 text-emerald-300 border-emerald-500/40 inline-flex items-center gap-1"
        >
          <CheckCircle2 className="w-2.5 h-2.5" />
          <span>Convertida</span>
        </span>
      );
    }
    if (status === 'orphan') {
      return (
        <span
          data-testid={
            variant === 'card'
              ? `crm-converted-orphan-badge-${opp.id}`
              : `crm-converted-orphan-row-badge-${opp.id}`
          }
          title={`Conversão inconsistente: empresa vinculada (${opp.convertedCompanyId}) não encontrada no cadastro.`}
          className="px-1.5 py-0.5 rounded text-[10px] font-semibold border bg-amber-500/15 text-amber-300 border-amber-500/35 inline-flex items-center gap-1"
        >
          <AlertTriangle className="w-2.5 h-2.5" />
          <span>Vínculo ausente</span>
        </span>
      );
    }
    return null;
  };

  const visibleKanbanStages = useMemo(() => {
    if (filters.stageFilter === 'abertas') {
      return CRM_STAGE_ORDER.filter((stage) => !CRM_CLOSED_STAGES.includes(stage));
    }
    if (filters.stageFilter !== 'todos') {
      return [filters.stageFilter];
    }
    return CRM_STAGE_ORDER;
  }, [filters.stageFilter]);

  const kanbanColumns = useMemo(
    () => groupCrmOpportunitiesByStage(filteredOpportunities, visibleKanbanStages),
    [filteredOpportunities, visibleKanbanStages]
  );

  const updateFilters = (patch: Partial<CrmFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  };

  const resetFilters = () => {
    setFilters(createDefaultCrmFilters());
  };

  const renderFollowUpBadge = (opp: CrmOpportunity) => {
    const status = getCrmFollowUpStatus(opp, todayIso);
    const formattedDate = formatIsoDateBr(opp.nextActionDate);
    const actionLabel = opp.nextActionType ? CRM_NEXT_ACTION_TYPE_LABELS[opp.nextActionType] : '';

    if (status === 'fechado') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
          <Clock className="w-3 h-3 text-slate-500 shrink-0" />
          <span>{opp.closedAt ? `Encerrada em ${formatIsoDateBr(opp.closedAt)}` : 'Etapa encerrada'}</span>
        </span>
      );
    }

    if (status === 'atrasado') {
      return (
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40"
          data-followup-status="atrasado"
        >
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span>
            Retorno atrasado • {formattedDate}
            {actionLabel ? ` (${actionLabel})` : ''}
          </span>
        </span>
      );
    }

    if (status === 'hoje') {
      return (
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40"
          data-followup-status="hoje"
        >
          <Clock className="w-3 h-3 shrink-0" />
          <span>
            Retorno hoje • {formattedDate}
            {actionLabel ? ` (${actionLabel})` : ''}
          </span>
        </span>
      );
    }

    if (status === 'futuro' && formattedDate) {
      return (
        <span
          className="inline-flex items-center gap-1 text-[11px] text-slate-300"
          data-followup-status="futuro"
        >
          <Calendar className="w-3 h-3 text-indigo-400 shrink-0" />
          <span>
            {formattedDate}
            {actionLabel ? ` • ${actionLabel}` : ''}
          </span>
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500" data-followup-status="sem_data">
        <Calendar className="w-3 h-3 shrink-0" />
        <span>Sem retorno agendado</span>
      </span>
    );
  };

  return (
    <div className="space-y-4" data-testid="crm-pipeline-section">
      {/* Cabeçalho da Aba CRM */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2 flex-wrap">
            <span>Prospecção Comercial & Pipeline B2B</span>
            <span className="text-xs text-slate-400 font-normal">
              ({filteredOpportunities.length} de {opportunities.length}{' '}
              {opportunities.length === 1 ? 'oportunidade' : 'oportunidades'})
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Acompanhamento de escritórios, contabilidades, imobiliárias e propostas para contratos corporativos.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Alternador Kanban / Lista */}
          <div className="inline-flex items-center bg-slate-950 border border-slate-800 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              aria-pressed={viewMode === 'kanban'}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition ${
                viewMode === 'kanban'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Kanban</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('lista')}
              aria-pressed={viewMode === 'lista'}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition ${
                viewMode === 'lista'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Lista</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onNewOpportunity}
            data-testid="crm-new-opportunity-button"
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg shadow-indigo-600/25 inline-flex items-center gap-1.5 transition active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" />
            <span>+ Nova Oportunidade</span>
          </button>
        </div>
      </div>

      {/* 6 Indicadores Internos do CRM */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
              Oportunidades Abertas
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-black text-white" data-testid="crm-kpi-open">
                {metrics.openCount}
              </span>
              <span className="text-xs text-slate-500">/ {metrics.totalCount} total</span>
            </div>
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              {metrics.wonCount} ganha(s) • {metrics.lostCount} perdida(s)
            </span>
          </div>
          <div className="w-10 h-10 shrink-0 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center border border-indigo-500/20">
            <Briefcase className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
              Em Negociação
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-black text-purple-400" data-testid="crm-kpi-negotiation">
                {metrics.negotiationCount}
              </span>
              <span className="text-xs text-slate-500">ativas</span>
            </div>
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              Etapa final de fechamento
            </span>
          </div>
          <div className="w-10 h-10 shrink-0 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center border border-purple-500/20">
            <TrendingUp className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
              Valor Mensal Potencial
            </span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-xl font-black text-emerald-400 truncate" data-testid="crm-kpi-monthly-value">
                {formatCurrencyBrl(metrics.potentialMonthlyValue)}
              </span>
            </div>
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              MRR estimado do funil aberto
            </span>
          </div>
          <div className="w-10 h-10 shrink-0 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center border border-emerald-500/20">
            <DollarSign className="w-5 h-5" />
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            updateFilters({
              followUpFilter: filters.followUpFilter === 'atrasados' ? 'todos' : 'atrasados'
            })
          }
          className={`text-left rounded-2xl p-4 flex items-center justify-between gap-3 border transition ${
            metrics.overdueFollowUpsCount > 0
              ? 'bg-rose-950/30 border-rose-500/40 hover:border-rose-400'
              : 'bg-slate-950/80 border-slate-800 hover:border-slate-700'
          }`}
          title="Clique para filtrar retornos atrasados"
        >
          <div className="min-w-0">
            <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
              Retornos Atrasados
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className={`text-2xl font-black ${
                  metrics.overdueFollowUpsCount > 0 ? 'text-rose-400' : 'text-slate-300'
                }`}
                data-testid="crm-kpi-overdue"
              >
                {metrics.overdueFollowUpsCount}
              </span>
              <span className="text-xs text-slate-500">pendentes</span>
            </div>
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              {filters.followUpFilter === 'atrasados' ? 'Filtro ativo (clique p/ limpar)' : 'Ações com prazo vencido'}
            </span>
          </div>
          <div
            className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center border ${
              metrics.overdueFollowUpsCount > 0
                ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                : 'bg-slate-900 text-slate-500 border-slate-800'
            }`}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            updateFilters({
              followUpFilter: filters.followUpFilter === 'hoje' ? 'todos' : 'hoje'
            })
          }
          className={`text-left rounded-2xl p-4 flex items-center justify-between gap-3 border transition ${
            metrics.todayFollowUpsCount > 0
              ? 'bg-amber-950/25 border-amber-500/40 hover:border-amber-400'
              : 'bg-slate-950/80 border-slate-800 hover:border-slate-700'
          }`}
          title="Clique para filtrar retornos previstos para hoje"
        >
          <div className="min-w-0">
            <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
              Retornos para Hoje
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className={`text-2xl font-black ${
                  metrics.todayFollowUpsCount > 0 ? 'text-amber-400' : 'text-slate-300'
                }`}
                data-testid="crm-kpi-today"
              >
                {metrics.todayFollowUpsCount}
              </span>
              <span className="text-xs text-slate-500">agendados</span>
            </div>
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              {filters.followUpFilter === 'hoje' ? 'Filtro ativo (clique p/ limpar)' : 'Agenda comercial do dia'}
            </span>
          </div>
          <div
            className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center border ${
              metrics.todayFollowUpsCount > 0
                ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                : 'bg-slate-900 text-slate-500 border-slate-800'
            }`}
          >
            <Clock className="w-5 h-5" />
          </div>
        </button>

        <div
          className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3"
          data-testid="crm-kpi-converted-card"
        >
          <div className="min-w-0">
            <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
              Oportunidades Convertidas
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className={`text-2xl font-black ${
                  metrics.convertedCount > 0 ? 'text-emerald-400' : 'text-slate-300'
                }`}
                data-testid="crm-kpi-converted"
              >
                {metrics.convertedCount}
              </span>
              {metrics.wonCount > 0 && (
                <span className="text-xs text-slate-500">/ {metrics.wonCount} ganhas</span>
              )}
            </div>
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              {hasFiltersActive
                ? `${filteredConvertedCount} no filtro atual`
                : 'Com vínculo válido em Empresas'}
            </span>
          </div>
          <div
            className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center border ${
              metrics.convertedCount > 0
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                : 'bg-slate-900 text-slate-500 border-slate-800'
            }`}
          >
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Barra de Filtros do CRM */}
      <div className="bg-slate-950/70 p-3 rounded-xl border border-slate-800 space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              aria-label="Pesquisar no CRM"
              placeholder="Buscar por nome da empresa, CNPJ (numérico ou alfanumérico), contato ou código..."
              value={filters.searchTerm}
              onChange={(e) => updateFilters({ searchTerm: e.target.value })}
              className="w-full bg-slate-900 border border-slate-700/80 focus:border-indigo-500 rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              aria-label="Filtrar por segmento"
              value={filters.segmentFilter}
              onChange={(e) => updateFilters({ segmentFilter: e.target.value as CrmFilters['segmentFilter'] })}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="todos">Todos os Segmentos</option>
              <option value="escritorio">Escritório</option>
              <option value="contabilidade">Contabilidade</option>
              <option value="imobiliaria">Imobiliária</option>
              <option value="outro">Outro</option>
            </select>

            <select
              aria-label="Filtrar por etapa comercial"
              value={filters.stageFilter}
              onChange={(e) => updateFilters({ stageFilter: e.target.value as CrmStageFilter })}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="todos">Todas as Etapas</option>
              <option value="abertas">Somente Abertas</option>
              {CRM_STAGE_ORDER.map((stage) => (
                <option key={stage} value={stage}>
                  {CRM_STAGE_META[stage].label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por prioridade"
              value={filters.priorityFilter}
              onChange={(e) => updateFilters({ priorityFilter: e.target.value as CrmFilters['priorityFilter'] })}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="todos">Todas as Prioridades</option>
              <option value="alta">Prioridade Alta</option>
              <option value="media">Prioridade Média</option>
              <option value="baixa">Prioridade Baixa</option>
            </select>

            <select
              aria-label="Filtrar por status de retorno"
              value={filters.followUpFilter}
              onChange={(e) => updateFilters({ followUpFilter: e.target.value as CrmFollowUpFilter })}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="todos">Todos os Retornos</option>
              <option value="atrasados">Retornos Atrasados</option>
              <option value="hoje">Retornos de Hoje</option>
              <option value="futuros">Retornos Futuros</option>
              <option value="sem_data">Sem Data Definida</option>
            </select>

            <select
              aria-label="Filtrar por origem"
              value={filters.originFilter}
              onChange={(e) => updateFilters({ originFilter: e.target.value as CrmOriginFilter })}
              className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
            >
              <option value="todos">Prospectos e Cadastradas</option>
              <option value="prospecto">Somente Prospectos</option>
              <option value="empresa_existente">Empresas Cadastradas</option>
            </select>

            {hasActiveCrmFilters(filters) && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Limpar</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Estado de Carregamento ou Vazio */}
      {isLoading ? (
        <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-12 text-center text-xs text-slate-400">
          Carregando pipeline comercial...
        </div>
      ) : opportunities.length === 0 ? (
        <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-12 text-center space-y-2.5">
          <TrendingUp className="w-11 h-11 text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-white">Nenhuma oportunidade registrada no CRM</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            As oportunidades de escritórios, contabilidades e imobiliárias aparecerão aqui em visualização Kanban e Lista.
          </p>
        </div>
      ) : filteredOpportunities.length === 0 ? (
        <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <Search className="w-10 h-10 text-slate-600 mx-auto" />
          <h3 className="text-sm font-bold text-white">Nenhuma oportunidade corresponde aos filtros selecionados</h3>
          <button
            type="button"
            onClick={resetFilters}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Limpar Filtros do CRM</span>
          </button>
        </div>
      ) : viewMode === 'kanban' ? (
        /* VISUALIZAÇÃO KANBAN */
        <div
          className="flex gap-3 overflow-x-auto pb-3 scrollbar-thin scrollbar-thumb-slate-800"
          data-testid="crm-kanban-board"
        >
          {kanbanColumns.map((column) => (
            <div
              key={column.stage}
              data-stage-column={column.stage}
              className={`min-w-[275px] w-[285px] shrink-0 bg-slate-950/85 border border-slate-800 border-t-4 ${column.meta.headerBorderClass} rounded-2xl flex flex-col max-h-[680px]`}
            >
              {/* Cabeçalho da Coluna */}
              <div className="p-3.5 border-b border-slate-800/80 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${column.meta.dotClass}`} />
                    <h3 className="text-xs font-black text-white uppercase tracking-wide truncate">
                      {column.meta.label}
                    </h3>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-900 text-slate-300 border border-slate-700">
                    {column.items.length}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  Potencial:{' '}
                  <span className="text-emerald-400 font-bold">
                    {formatCurrencyBrl(column.monthlyTotal)}
                  </span>
                  <span className="text-slate-500">/mês</span>
                </div>
              </div>

              {/* Cartões da Coluna */}
              <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                {column.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-[11px] text-slate-600">
                    Sem oportunidades nesta etapa
                  </div>
                ) : (
                  column.items.map((opp) => {
                    const followUpStatus = getCrmFollowUpStatus(opp, todayIso);
                    const priorityMeta = CRM_PRIORITY_META[opp.priority] || CRM_PRIORITY_META.media;
                    const originMeta =
                      CRM_ORIGIN_META[opp.originType || (opp.companyId ? 'empresa_existente' : 'prospecto')];
                    const segmentClass =
                      CRM_SEGMENT_BADGE_CLASSES[opp.segment] || CRM_SEGMENT_BADGE_CLASSES.outro;

                    const cardAlertBorder =
                      followUpStatus === 'atrasado'
                        ? 'border-rose-500/60 bg-rose-950/15'
                        : followUpStatus === 'hoje'
                        ? 'border-amber-500/60 bg-amber-950/15'
                        : 'border-slate-800 bg-slate-900/90 hover:border-slate-700';

                    return (
                      <article
                        key={opp.id}
                        data-testid={`crm-card-${opp.id}`}
                        className={`rounded-xl border p-3 space-y-2.5 transition shadow ${cardAlertBorder}`}
                      >
                        {/* Linha superior: Código, Origem e Prioridade */}
                        <div className="flex items-center justify-between gap-1.5 flex-wrap">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {opp.code && (
                              <span className="text-[10px] font-mono font-bold text-slate-400">
                                {opp.code}
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${originMeta.badgeClass}`}
                            >
                              {opp.originType === 'empresa_existente' ? 'Cliente' : 'Prospecto'}
                            </span>
                            {renderConversionBadge(opp, 'card')}
                          </div>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${priorityMeta.badgeClass}`}
                          >
                            {priorityMeta.label}
                          </span>
                        </div>

                        {/* Nome da Empresa, CNPJ e Segmento */}
                        <div className="space-y-1">
                          <h4 className="text-xs font-bold text-white leading-snug line-clamp-2">
                            {opp.companyName}
                          </h4>
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${segmentClass}`}
                            >
                              {CRM_SEGMENT_LABELS[opp.segment] || opp.segment}
                            </span>
                            {opp.cnpj && (
                              <span className="text-[10px] font-mono text-slate-400">
                                {formatCNPJ(opp.cnpj)}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Contato Principal */}
                        <div className="text-[11px] text-slate-300 space-y-1 pt-1 border-t border-slate-800/70">
                          <div className="flex items-center gap-1.5 truncate">
                            <User className="w-3 h-3 text-slate-500 shrink-0" />
                            <span className="truncate font-medium">{opp.contactName}</span>
                          </div>
                          {(opp.contactWhatsapp || opp.contactPhone) && (
                            <div className="flex items-center gap-1.5 text-slate-400 truncate">
                              <Phone className="w-3 h-3 text-slate-500 shrink-0" />
                              <span className="truncate">{opp.contactWhatsapp || opp.contactPhone}</span>
                            </div>
                          )}
                        </div>

                        {/* Potencial Mensal e Próximo Retorno */}
                        <div className="pt-1.5 border-t border-slate-800/70 space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-emerald-400 font-mono font-bold">
                              {formatCurrencyBrl(opp.estimatedMonthlyValue)}
                              <span className="text-[10px] text-slate-500 font-normal">/mês</span>
                            </span>
                            {typeof opp.estimatedEquipmentsCount === 'number' &&
                              opp.estimatedEquipmentsCount > 0 && (
                                <span className="text-[10px] text-slate-400">
                                  ~{opp.estimatedEquipmentsCount} equip.
                                </span>
                              )}
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">{renderFollowUpBadge(opp)}</div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => onOpenOpportunityDetail(opp)}
                                data-testid={`crm-detail-card-${opp.id}`}
                                title="Abrir detalhes e timeline de contatos"
                                className="px-2 py-1 rounded-lg bg-slate-800/80 hover:bg-indigo-600/30 text-slate-300 hover:text-indigo-300 text-[10px] font-bold inline-flex items-center gap-1 transition"
                              >
                                <MessageSquare className="w-3 h-3" />
                                <span>{Array.isArray(opp.activities) ? opp.activities.length : 0}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onEditOpportunity(opp)}
                                data-testid={`crm-edit-card-${opp.id}`}
                                title="Editar oportunidade comercial"
                                className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-indigo-600/30 text-slate-400 hover:text-indigo-300 transition"
                              >
                                <Edit className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        /* VISUALIZAÇÃO EM LISTA */
        <div
          className="bg-slate-950/90 border border-slate-800 rounded-2xl overflow-hidden shadow-lg"
          data-testid="crm-list-table"
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/80 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-3 px-4 font-bold">Empresa</th>
                  <th className="py-3 px-4 font-bold">Contato</th>
                  <th className="py-3 px-4 font-bold">Segmento</th>
                  <th className="py-3 px-4 font-bold">Etapa</th>
                  <th className="py-3 px-4 font-bold">Prioridade</th>
                  <th className="py-3 px-4 font-bold">Potencial Mensal</th>
                  <th className="py-3 px-4 font-bold">Próximo Retorno</th>
                  <th className="py-3 px-4 font-bold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {filteredOpportunities.map((opp) => {
                  const stageMeta = CRM_STAGE_META[opp.stage] || CRM_STAGE_META.prospeccao;
                  const priorityMeta = CRM_PRIORITY_META[opp.priority] || CRM_PRIORITY_META.media;
                  const originMeta =
                    CRM_ORIGIN_META[opp.originType || (opp.companyId ? 'empresa_existente' : 'prospecto')];
                  const segmentClass =
                    CRM_SEGMENT_BADGE_CLASSES[opp.segment] || CRM_SEGMENT_BADGE_CLASSES.outro;
                  const followUpStatus = getCrmFollowUpStatus(opp, todayIso);

                  const rowHighlight =
                    followUpStatus === 'atrasado'
                      ? 'bg-rose-950/15 hover:bg-rose-950/25'
                      : followUpStatus === 'hoje'
                      ? 'bg-amber-950/10 hover:bg-amber-950/20'
                      : 'hover:bg-slate-900/60';

                  return (
                    <tr key={opp.id} data-testid={`crm-row-${opp.id}`} className={`transition ${rowHighlight}`}>
                      <td className="py-3 px-4 align-top">
                        <div className="flex items-start gap-2">
                          <Building2 className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {opp.code && (
                                <span className="text-[10px] font-mono text-slate-500">{opp.code}</span>
                              )}
                              <span className="font-bold text-white">{opp.companyName}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${originMeta.badgeClass}`}
                              >
                                {originMeta.label}
                              </span>
                              {renderConversionBadge(opp, 'row')}
                            </div>
                            {opp.cnpj && (
                              <span className="text-[11px] font-mono text-slate-400 block mt-0.5">
                                {formatCNPJ(opp.cnpj)}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4 align-top">
                        <div className="text-slate-200 font-medium">{opp.contactName}</div>
                        {(opp.contactWhatsapp || opp.contactPhone) && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {opp.contactWhatsapp || opp.contactPhone}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 align-top">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border inline-block ${segmentClass}`}
                        >
                          {CRM_SEGMENT_LABELS[opp.segment] || opp.segment}
                        </span>
                      </td>

                      <td className="py-3 px-4 align-top">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border inline-flex items-center gap-1.5 ${stageMeta.badgeClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${stageMeta.dotClass}`} />
                          <span>{stageMeta.label}</span>
                        </span>
                      </td>

                      <td className="py-3 px-4 align-top">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border inline-block ${priorityMeta.badgeClass}`}
                        >
                          {priorityMeta.label}
                        </span>
                      </td>

                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <span className="font-mono font-bold text-emerald-400">
                          {formatCurrencyBrl(opp.estimatedMonthlyValue)}
                        </span>
                        {typeof opp.estimatedEquipmentsCount === 'number' &&
                          opp.estimatedEquipmentsCount > 0 && (
                            <span className="text-[10px] text-slate-500 block">
                              ~{opp.estimatedEquipmentsCount} equip.
                            </span>
                          )}
                      </td>

                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        {renderFollowUpBadge(opp)}
                      </td>

                      <td className="py-3 px-4 align-top whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenOpportunityDetail(opp)}
                            data-testid={`crm-detail-row-${opp.id}`}
                            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-indigo-600/25 border border-slate-800 text-slate-300 hover:text-indigo-300 text-[11px] font-semibold inline-flex items-center gap-1 transition"
                            title="Abrir detalhes e timeline de contatos"
                          >
                            <MessageSquare className="w-3 h-3" />
                            <span>Timeline ({Array.isArray(opp.activities) ? opp.activities.length : 0})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditOpportunity(opp)}
                            data-testid={`crm-edit-row-${opp.id}`}
                            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-indigo-600/25 border border-slate-800 text-slate-300 hover:text-indigo-300 text-[11px] font-semibold inline-flex items-center gap-1 transition"
                            title="Editar oportunidade comercial"
                          >
                            <Edit className="w-3 h-3" />
                            <span>Editar</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
