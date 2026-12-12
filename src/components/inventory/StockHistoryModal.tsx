import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  History,
  X,
  ArrowDownLeft,
  ArrowUpRight,
  Search,
  RotateCcw,
  RefreshCw,
  Loader2,
  AlertTriangle,
  ShieldCheck,
  Lock,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal
} from 'lucide-react';
import { Product, StockMovement } from '../../types';
import { api, formatStockApiError } from '../../services/api';
import { formatCurrencyBRL } from './inventoryHelpers';
import {
  HISTORY_ORIGIN_FILTER_OPTIONS,
  HISTORY_PAGE_SIZE_OPTIONS,
  HISTORY_PERIOD_FILTER_OPTIONS,
  HISTORY_SORT_OPTIONS,
  HISTORY_TYPE_FILTER_OPTIONS,
  HistoryOriginFilter,
  HistoryPeriodFilter,
  HistorySortOption,
  HistoryTypeFilter,
  computeMovementTotals,
  filterStockMovements,
  formatMovementDateTimeBR,
  formatMovementOriginLabel,
  formatMovementQuantityBR,
  formatMovementTypeLabel,
  formatSignedMovementQuantity,
  getMovementTypeBadgeClasses,
  paginateMovements
} from './stockHistoryHelpers';

interface StockHistoryModalProps {
  isOpen: boolean;
  product: Product | null;
  hideRevenue?: boolean;
  canViewFinancial?: boolean;
  canManageInventory?: boolean;
  onClose: () => void;
  initialMovements?: StockMovement[];
}

export const StockHistoryModal: React.FC<StockHistoryModalProps> = ({
  isOpen,
  product,
  hideRevenue = false,
  canViewFinancial = true,
  canManageInventory = true,
  onClose,
  initialMovements
}) => {
  const productId = product?.id;
  const [movements, setMovements] = useState<StockMovement[]>(() => {
    if (!canManageInventory || initialMovements === undefined) return [];
    return productId
      ? initialMovements.filter((m) => m.productId === productId)
      : initialMovements;
  });
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<HistoryTypeFilter>('todos');
  const [originFilter, setOriginFilter] = useState<HistoryOriginFilter>('todos');
  const [periodFilter, setPeriodFilter] = useState<HistoryPeriodFilter>('todos');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [sortBy, setSortBy] = useState<HistorySortOption>('mais_recentes');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);

  const loadMovements = useCallback(async () => {
    if (!canManageInventory) {
      setMovements([]);
      setError('');
      setLoading(false);
      return;
    }

    if (initialMovements !== undefined) {
      const scoped = productId
        ? initialMovements.filter((m) => m.productId === productId)
        : initialMovements;
      setMovements(scoped);
      setError('');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const data = await api.getStockMovements(productId ? { productId } : undefined);
      setMovements(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(formatStockApiError(err, 'Erro ao carregar histórico de movimentações.'));
    } finally {
      setLoading(false);
    }
  }, [canManageInventory, initialMovements, productId]);

  useEffect(() => {
    if (!isOpen) return;
    setSearchTerm('');
    setTypeFilter('todos');
    setOriginFilter('todos');
    setPeriodFilter('todos');
    setStartDate('');
    setEndDate('');
    setSortBy('mais_recentes');
    setPage(1);
    setMobileFiltersOpen(false);
    void loadMovements();
  }, [isOpen, productId, loadMovements]);

  useEffect(() => {
    setPage(1);
  }, [searchTerm, typeFilter, originFilter, periodFilter, startDate, endDate, sortBy, pageSize]);

  const activeAdvancedFiltersCount = [
    typeFilter !== 'todos',
    originFilter !== 'todos',
    periodFilter !== 'todos',
    sortBy !== 'mais_recentes'
  ].filter(Boolean).length;

  const hasActiveFilters =
    searchTerm.trim() !== '' ||
    activeAdvancedFiltersCount > 0 ||
    startDate !== '' ||
    endDate !== '';

  const handleClearFilters = () => {
    setSearchTerm('');
    setTypeFilter('todos');
    setOriginFilter('todos');
    setPeriodFilter('todos');
    setStartDate('');
    setEndDate('');
    setSortBy('mais_recentes');
    setPage(1);
  };

  const filteredMovements = useMemo(
    () =>
      filterStockMovements(movements, {
        searchTerm,
        typeFilter,
        originFilter,
        periodFilter,
        startDate,
        endDate,
        sortBy
      }),
    [movements, searchTerm, typeFilter, originFilter, periodFilter, startDate, endDate, sortBy]
  );

  const overallTotals = useMemo(() => computeMovementTotals(movements), [movements]);
  const filteredTotals = useMemo(() => computeMovementTotals(filteredMovements), [filteredMovements]);
  const pagination = useMemo(
    () => paginateMovements(filteredMovements, page, pageSize),
    [filteredMovements, page, pageSize]
  );

  if (!isOpen) return null;

  const isIndividual = Boolean(product);
  const unitLabel = product?.unit || 'UN';

  const renderUnitCost = (unitCost: unknown) => {
    if (!canViewFinancial) return null;
    if (typeof unitCost !== 'number' || !Number.isFinite(unitCost)) return null;
    return (
      <span className="block text-[10px] font-normal text-slate-400 mt-0.5">
        Custo un.: {hideRevenue ? 'R$ •••••' : formatCurrencyBRL(unitCost)}
      </span>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-6xl max-h-[95vh] sm:max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Cabeçalho */}
        <div className="shrink-0 p-3 sm:px-5 sm:py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="p-1.5 sm:p-2 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30 shrink-0">
              <History className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-white truncate">
                  {product ? `Histórico do Produto: ${product.name}` : 'Histórico Completo de Movimentações'}
                </h3>
                {product && product.isActive === false && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    Inativo
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 truncate mt-0.5">
                {product
                  ? `SKU ${product.code || 'S/N'} • Trilha auditável e imutável`
                  : 'Auditoria completa de entradas, saídas, OS, vendas e ajustes'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {canManageInventory && initialMovements === undefined && (
              <button
                type="button"
                onClick={() => void loadMovements()}
                disabled={loading}
                className="px-2 sm:px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                title="Atualizar histórico"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Atualizar</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white border border-slate-700"
              aria-label="Fechar histórico"
            >
              <X className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
          </div>
        </div>

        {/* Estado de Permissão Restrita */}
        {!canManageInventory ? (
          <div className="flex-1 p-6 sm:p-10 flex flex-col items-center justify-center text-center">
            <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-300 mb-3">
              <Lock className="w-7 h-7" />
            </div>
            <h4 className="text-sm font-bold text-white">Acesso restrito ao histórico de estoque</h4>
            <p className="text-xs text-slate-400 max-w-md mt-1">
              Seu perfil atual não possui permissão para consultar ou auditar as movimentações do estoque.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white border border-slate-700"
            >
              Fechar
            </button>
          </div>
        ) : (
          <>
            {/* Resumo KPI + Pesquisa + Filtros Combináveis (expansível no mobile) */}
            <div className="shrink-0 p-2.5 sm:px-5 sm:py-3 bg-slate-950/60 border-b border-slate-800 space-y-2 sm:space-y-2.5">
              {/* KPIs compactos no mobile */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 sm:gap-2.5">
                {isIndividual && product ? (
                  <div className="bg-slate-900/90 border border-slate-800 rounded-lg sm:rounded-xl px-2.5 py-1.5 sm:px-3.5 sm:py-2">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block leading-tight">
                      Saldo Atual
                    </span>
                    <div className="mt-0.5 flex items-baseline gap-1">
                      <span className="text-sm sm:text-lg font-bold font-mono text-white leading-tight">
                        {formatMovementQuantityBR(product.stock)}
                      </span>
                      <span className="text-[10px] sm:text-[11px] text-slate-400">{unitLabel}</span>
                    </div>
                  </div>
                ) : (
                  <div className="bg-slate-900/90 border border-slate-800 rounded-lg sm:rounded-xl px-2.5 py-1.5 sm:px-3.5 sm:py-2">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block leading-tight">
                      Total de Registros
                    </span>
                    <div className="mt-0.5 flex items-baseline gap-1">
                      <span className="text-sm sm:text-lg font-bold font-mono text-white leading-tight">
                        {overallTotals.totalRecords}
                      </span>
                      <span className="text-[10px] sm:text-[11px] text-slate-400">mov.</span>
                    </div>
                  </div>
                )}

                <div className="bg-slate-900/90 border border-slate-800 rounded-lg sm:rounded-xl px-2.5 py-1.5 sm:px-3.5 sm:py-2">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-emerald-400 block leading-tight">
                    {isIndividual ? 'Total de Entradas' : 'Entradas (no filtro)'}
                  </span>
                  <div className="mt-0.5 flex items-baseline justify-between gap-1.5">
                    <span className="text-sm sm:text-lg font-bold font-mono text-emerald-300 leading-tight">
                      +{formatMovementQuantityBR(
                        isIndividual && !hasActiveFilters
                          ? overallTotals.totalQuantityIn
                          : filteredTotals.totalQuantityIn
                      )}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {isIndividual && !hasActiveFilters
                        ? `${overallTotals.entriesCount} reg.`
                        : `${filteredTotals.entriesCount} reg.`}
                    </span>
                  </div>
                </div>

                <div className="bg-slate-900/90 border border-slate-800 rounded-lg sm:rounded-xl px-2.5 py-1.5 sm:px-3.5 sm:py-2">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-rose-400 block leading-tight">
                    {isIndividual ? 'Total de Saídas' : 'Saídas (no filtro)'}
                  </span>
                  <div className="mt-0.5 flex items-baseline justify-between gap-1.5">
                    <span className="text-sm sm:text-lg font-bold font-mono text-rose-300 leading-tight">
                      -{formatMovementQuantityBR(
                        isIndividual && !hasActiveFilters
                          ? overallTotals.totalQuantityOut
                          : filteredTotals.totalQuantityOut
                      )}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {isIndividual && !hasActiveFilters
                        ? `${overallTotals.exitsCount} reg.`
                        : `${filteredTotals.exitsCount} reg.`}
                    </span>
                  </div>
                </div>

                <div className="bg-slate-900/90 border border-slate-800 rounded-lg sm:rounded-xl px-2.5 py-1.5 sm:px-3.5 sm:py-2">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-blue-400 block leading-tight">
                    {hasActiveFilters ? 'Exibidos no Filtro' : 'Saldo Líquido'}
                  </span>
                  <div className="mt-0.5 flex items-baseline justify-between gap-1.5">
                    {hasActiveFilters ? (
                      <>
                        <span className="text-sm sm:text-lg font-bold font-mono text-white leading-tight">
                          {filteredTotals.totalRecords}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          de {overallTotals.totalRecords}
                        </span>
                      </>
                    ) : (
                      <>
                        <span
                          className={`text-sm sm:text-lg font-bold font-mono leading-tight ${
                            overallTotals.netDelta >= 0 ? 'text-emerald-300' : 'text-amber-300'
                          }`}
                        >
                          {overallTotals.netDelta >= 0 ? '+' : ''}
                          {formatMovementQuantityBR(overallTotals.netDelta)}
                        </span>
                        <span className="text-[10px] text-slate-400 hidden sm:inline">entradas − saídas</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Pesquisa sempre visível + botão expansível de filtros no mobile */}
              <div className="flex items-center gap-1.5 sm:gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-slate-500 absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={
                      isIndividual
                        ? 'Buscar por OS, venda, motivo ou responsável...'
                        : 'Buscar por produto, SKU, OS/venda, motivo ou resp...'
                    }
                    aria-label="Pesquisar no histórico"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 sm:pl-9 pr-7 py-1.5 sm:py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      aria-label="Limpar pesquisa"
                      className="p-0.5 rounded text-slate-400 hover:text-white absolute right-2 top-1/2 -translate-y-1/2"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen((prev) => !prev)}
                  aria-expanded={mobileFiltersOpen}
                  aria-controls="stock-history-filters-panel"
                  className={`md:hidden px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors ${
                    mobileFiltersOpen || activeAdvancedFiltersCount > 0
                      ? 'bg-blue-600/20 border-blue-500/40 text-blue-200'
                      : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Filtros</span>
                  {activeAdvancedFiltersCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-blue-500 text-white text-[10px] font-bold leading-4">
                      {activeAdvancedFiltersCount}
                    </span>
                  )}
                  {mobileFiltersOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="hidden md:inline-flex px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold items-center justify-center gap-1.5 shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Limpar filtros</span>
                  </button>
                )}
              </div>

              {/* Filtros Combináveis + Ordenação (sempre visível no desktop, expansível no mobile) */}
              <div
                id="stock-history-filters-panel"
                className={`${mobileFiltersOpen ? 'block' : 'hidden'} md:block space-y-2 pt-0.5`}
              >
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  <div>
                    <label className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block mb-1">
                      Tipo de Movimentação
                    </label>
                    <select
                      aria-label="Filtrar por tipo de movimentação"
                      value={typeFilter}
                      onChange={(e) => setTypeFilter(e.target.value as HistoryTypeFilter)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                    >
                      {HISTORY_TYPE_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block mb-1">
                      Origem
                    </label>
                    <select
                      aria-label="Filtrar por origem"
                      value={originFilter}
                      onChange={(e) => setOriginFilter(e.target.value as HistoryOriginFilter)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                    >
                      {HISTORY_ORIGIN_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block mb-1">
                      Período
                    </label>
                    <select
                      aria-label="Filtrar por período"
                      value={periodFilter}
                      onChange={(e) => setPeriodFilter(e.target.value as HistoryPeriodFilter)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                    >
                      {HISTORY_PERIOD_FILTER_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block mb-1">
                      Ordenação
                    </label>
                    <select
                      aria-label="Ordenar movimentações"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as HistorySortOption)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                    >
                      {HISTORY_SORT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Período Personalizado */}
                {periodFilter === 'personalizado' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block mb-1">
                        Data Inicial
                      </label>
                      <input
                        type="date"
                        aria-label="Data inicial"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block mb-1">
                        Data Final
                      </label>
                      <input
                        type="date"
                        aria-label="Data final"
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                )}

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="md:hidden w-full py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Limpar filtros</span>
                  </button>
                )}
              </div>
            </div>

            {/* Corpo Rolável: Tabela Desktop + Cards Mobile */}
            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 sm:p-4">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-14 text-slate-400 text-xs gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
                  <span>Carregando histórico completo de movimentações...</span>
                </div>
              ) : error ? (
                <div className="p-4 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                  {initialMovements === undefined && (
                    <button
                      type="button"
                      onClick={() => void loadMovements()}
                      className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-100 font-semibold text-xs shrink-0"
                    >
                      Tentar novamente
                    </button>
                  )}
                </div>
              ) : pagination.items.length === 0 ? (
                <div className="text-center py-12 px-4">
                  <div className="inline-flex p-3 rounded-2xl bg-slate-800/80 border border-slate-700 text-slate-400 mb-3">
                    <SlidersHorizontal className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-slate-200">
                    {movements.length === 0
                      ? 'Nenhuma movimentação registrada ainda.'
                      : 'Nenhuma movimentação encontrada para os filtros selecionados.'}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    {movements.length === 0
                      ? 'Entradas manuais, ajustes, baixas em OS e vendas aparecerão aqui.'
                      : 'Tente ajustar o termo de pesquisa, o tipo, a origem ou o período.'}
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleClearFilters}
                      className="mt-4 px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Limpar filtros</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Tabela Desktop */}
                  <div className="hidden md:block overflow-x-auto border border-slate-800 rounded-xl">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-950/90 text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Data / Hora</th>
                          {!isIndividual && (
                            <th className="py-2 px-2.5 font-semibold">Produto &amp; Código</th>
                          )}
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Tipo</th>
                          <th className="py-2 px-2.5 font-semibold text-right whitespace-nowrap">Qtd.</th>
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Saldo Ant→Pós</th>
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Doc. / Origem</th>
                          <th className="py-2 px-2.5 font-semibold">Motivo</th>
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Responsável</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70 text-xs">
                        {pagination.items.map((m) => {
                          const isOut = m.direction === 'out';
                          return (
                            <tr key={m.id} className="hover:bg-slate-950/40 transition-colors">
                              <td className="py-2 px-2.5 text-slate-300 font-mono text-[11px] leading-snug w-[92px] align-top">
                                {formatMovementDateTimeBR(m.createdAt)}
                              </td>
                              {!isIndividual && (
                                <td className="py-2 px-2.5 align-top max-w-[175px]">
                                  <div className="font-semibold text-white truncate" title={m.productName}>
                                    {m.productName}
                                  </div>
                                  <div className="text-[11px] text-slate-400 font-mono truncate">
                                    SKU {m.productCode || 'S/N'}
                                  </div>
                                </td>
                              )}
                              <td className="py-2 px-2.5 align-top whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getMovementTypeBadgeClasses(
                                    m.type,
                                    m.direction
                                  )}`}
                                >
                                  {isOut ? (
                                    <ArrowDownLeft className="w-3 h-3 shrink-0" />
                                  ) : (
                                    <ArrowUpRight className="w-3 h-3 shrink-0" />
                                  )}
                                  {formatMovementTypeLabel(m.type)}
                                </span>
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold align-top whitespace-nowrap">
                                <span className={isOut ? 'text-rose-300' : 'text-emerald-300'}>
                                  {formatSignedMovementQuantity(m)}
                                </span>
                                {renderUnitCost(m.unitCost)}
                              </td>
                              <td className="py-2 px-2.5 font-mono text-[11px] text-slate-300 whitespace-nowrap align-top">
                                <span className="text-slate-400">
                                  {formatMovementQuantityBR(m.previousStock)}
                                </span>
                                <span className="mx-1 text-slate-500">→</span>
                                <span className="text-white font-semibold">
                                  {formatMovementQuantityBR(m.newStock)}
                                </span>
                              </td>
                              <td className="py-2 px-2.5 align-top max-w-[130px]">
                                <div
                                  className="text-slate-200 font-medium truncate"
                                  title={m.referenceLabel || formatMovementOriginLabel(m.referenceType)}
                                >
                                  {m.referenceLabel || formatMovementOriginLabel(m.referenceType)}
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {formatMovementOriginLabel(m.referenceType)}
                                </div>
                              </td>
                              <td className="py-2 px-2.5 text-slate-300 align-top max-w-[185px]">
                                <span className="line-clamp-2 leading-snug" title={m.reason || ''}>
                                  {m.reason || 'Sem motivo informado'}
                                </span>
                              </td>
                              <td className="py-2 px-2.5 text-slate-300 text-[11px] leading-snug max-w-[125px] break-words align-top">
                                {m.userName || 'Sistema'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Cards Mobile */}
                  <div className="md:hidden space-y-2">
                    {pagination.items.map((m) => {
                      const isOut = m.direction === 'out';
                      return (
                        <div
                          key={m.id}
                          className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getMovementTypeBadgeClasses(
                                  m.type,
                                  m.direction
                                )}`}
                              >
                                {isOut ? (
                                  <ArrowDownLeft className="w-3 h-3 shrink-0" />
                                ) : (
                                  <ArrowUpRight className="w-3 h-3 shrink-0" />
                                )}
                                {formatMovementTypeLabel(m.type)}
                              </span>
                              <div className="text-[11px] text-slate-400 font-mono">
                                {formatMovementDateTimeBR(m.createdAt)}
                              </div>
                            </div>
                            <div className="text-right font-mono font-bold text-sm shrink-0">
                              <span className={isOut ? 'text-rose-300' : 'text-emerald-300'}>
                                {formatSignedMovementQuantity(m)}
                              </span>
                              {renderUnitCost(m.unitCost)}
                            </div>
                          </div>

                          {!isIndividual && (
                            <div className="pt-1 border-t border-slate-800/70">
                              <div className="text-xs font-semibold text-white">{m.productName}</div>
                              <div className="text-[11px] text-slate-400 font-mono">
                                SKU {m.productCode || 'S/N'}
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-2 p-2 rounded-lg bg-slate-900/90 border border-slate-800/80 text-[11px]">
                            <div>
                              <span className="text-slate-400 block">Saldo anterior → atual</span>
                              <span className="font-mono text-white font-semibold">
                                {formatMovementQuantityBR(m.previousStock)} →{' '}
                                {formatMovementQuantityBR(m.newStock)}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-400 block">Documento / Origem</span>
                              <span className="text-slate-200 font-medium block truncate">
                                {m.referenceLabel || formatMovementOriginLabel(m.referenceType)}
                              </span>
                            </div>
                          </div>

                          <div className="text-xs text-slate-300">
                            <span className="text-slate-400">Motivo: </span>
                            {m.reason || 'Sem motivo informado'}
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-800/70">
                            <span>Origem: {formatMovementOriginLabel(m.referenceType)}</span>
                            <span>Resp.: {m.userName || 'Sistema'}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Rodapé Fixo com Paginação e Segurança */}
            <div className="shrink-0 px-3 sm:px-5 py-2 sm:py-2.5 bg-slate-950 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-400">
                <span>
                  Exibindo{' '}
                  <strong className="text-slate-200">
                    {pagination.startItem}–{pagination.endItem}
                  </strong>{' '}
                  de <strong className="text-slate-200">{pagination.totalItems}</strong>{' '}
                  movimentações
                  {hasActiveFilters && overallTotals.totalRecords !== pagination.totalItems
                    ? ` (total no histórico: ${overallTotals.totalRecords})`
                    : ''}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Registro imutável
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">Por página:</span>
                  <select
                    aria-label="Registros por página"
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-blue-500"
                  >
                    {HISTORY_PAGE_SIZE_OPTIONS.map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={pagination.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Página anterior"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-2 text-[11px] text-slate-300 font-medium whitespace-nowrap">
                    Página {pagination.page} de {pagination.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                    aria-label="Próxima página"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700"
                >
                  Fechar
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
