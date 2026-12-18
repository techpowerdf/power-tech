import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Package,
  Search,
  Plus,
  AlertTriangle,
  X,
  CheckCircle2
} from 'lucide-react';
import {
  ManualStockMovementPayload,
  ManualStockMovementType,
  Product
} from '../types';
import { formatStockApiError } from '../services/api';
import { formatWarrantyShort } from '../utils/warrantyHelpers';
import { AdminPasswordModal, useAdminPasswordModal } from '../components/AdminPasswordModal';
import { StockMovementModal } from '../components/inventory/StockMovementModal';
import { StockHistoryModal } from '../components/inventory/StockHistoryModal';
import { InventoryHeader } from '../components/inventory/InventoryHeader';
import { InventorySummaryCards } from '../components/inventory/InventorySummaryCards';
import { ProductActionsMenu } from '../components/inventory/ProductActionsMenu';
import { ProductFormModal } from '../components/inventory/ProductFormModal';
import {
  ProductStatusFilter,
  StockConditionFilter,
  StockSortOption,
  computeInventoryMetrics,
  filterProducts,
  formatCurrencyBRL,
  getProductStockCondition
} from '../components/inventory/inventoryHelpers';
import {
  PRODUCT_CATEGORIES,
  formatProductCategoryLabel
} from '../utils/productFormHelpers';

interface InventoryViewProps {
  products: Product[];
  servicesCount?: number;
  hideRevenue?: boolean;
  canViewFinancial?: boolean;
  onToggleHideRevenue?: () => void;
  canManageInventory?: boolean;
  canAccessServices?: boolean;
  onSaveProduct: (product: Partial<Product>) => Promise<Product | void>;
  onInactivateProduct?: (id: string, clientRequestId?: string) => Promise<void>;
  onReactivateProduct?: (id: string, clientRequestId?: string) => Promise<void>;
  onCreateStockMovement?: (payload: ManualStockMovementPayload) => Promise<void>;
  onDeleteProduct: (id: string, adminPassword?: string) => Promise<void>;
  onOpenServicesModule?: () => void;
  dashboardNavigationTarget?: {
    token: number;
    statusFilter?: ProductStatusFilter;
    sortBy?: StockSortOption;
  } | null;
}

function generateInventoryRequestId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const CONDITION_BADGE_MAP = {
  normal: {
    label: 'Normal',
    className: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
  },
  critico: {
    label: 'Crítico',
    className: 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
  },
  zerado: {
    label: 'Zerado',
    className: 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
  },
  mao_de_obra: {
    label: 'Serviço',
    className: 'bg-slate-800 text-slate-300 border border-slate-700'
  }
} as const;

export const InventoryView: React.FC<InventoryViewProps> = ({
  products,
  servicesCount,
  hideRevenue = false,
  canViewFinancial = true,
  onToggleHideRevenue,
  canManageInventory = true,
  canAccessServices = false,
  onSaveProduct,
  onInactivateProduct,
  onReactivateProduct,
  onCreateStockMovement,
  onDeleteProduct,
  onOpenServicesModule,
  dashboardNavigationTarget = null
}) => {
  const { requestConfirmation: requestAdminConfirmation, modalProps: adminModalProps } = useAdminPasswordModal();

  const [searchTerm, setSearchTerm] = useState<string>('');

  // Filtros e ordenação de Produtos
  const [selectedProductCategory, setSelectedProductCategory] = useState<string>('todas');
  const [statusFilter, setStatusFilter] = useState<ProductStatusFilter>('todos');
  const [conditionFilter, setConditionFilter] = useState<StockConditionFilter>('todos');
  const [sortBy, setSortBy] = useState<StockSortOption>('padrao');

  // Estados de modais e feedback de Produtos
  const [isProductModalOpen, setIsProductModalOpen] = useState<boolean>(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const inactivateRequestKeysRef = useRef<Record<string, string>>({});
  const reactivateRequestKeysRef = useRef<Record<string, string>>({});

  const [movementModalState, setMovementModalState] = useState<{
    isOpen: boolean;
    product: Product | null;
    initialType: ManualStockMovementType;
  }>({
    isOpen: false,
    product: null,
    initialType: 'entrada_manual'
  });

  const [historyModalState, setHistoryModalState] = useState<{
    isOpen: boolean;
    product: Product | null;
  }>({
    isOpen: false,
    product: null
  });

  const activeMovementProduct = useMemo(() => {
    if (!movementModalState.product) return null;
    return products.find((p) => p.id === movementModalState.product!.id) || movementModalState.product;
  }, [products, movementModalState.product]);

  const activeHistoryProduct = useMemo(() => {
    if (!historyModalState.product) return null;
    return products.find((p) => p.id === historyModalState.product!.id) || historyModalState.product;
  }, [products, historyModalState.product]);

  useEffect(() => {
    if (!dashboardNavigationTarget || !dashboardNavigationTarget.token) return;
    setConditionFilter('todos');
    if (dashboardNavigationTarget.statusFilter) {
      setStatusFilter(dashboardNavigationTarget.statusFilter);
    }
    if (dashboardNavigationTarget.sortBy) {
      setSortBy(dashboardNavigationTarget.sortBy);
    }
  }, [dashboardNavigationTarget]);

  const metrics = useMemo(() => computeInventoryMetrics(products), [products]);

  const filteredProducts = useMemo(
    () =>
      filterProducts(products, {
        searchTerm,
        statusFilter,
        categoryFilter: selectedProductCategory,
        conditionFilter,
        sortBy
      }),
    [products, searchTerm, statusFilter, selectedProductCategory, conditionFilter, sortBy]
  );

  const hasActiveProductFilters =
    searchTerm.trim() !== '' ||
    statusFilter !== 'todos' ||
    selectedProductCategory !== 'todas' ||
    conditionFilter !== 'todos' ||
    sortBy !== 'padrao';

  const clearProductFilters = () => {
    setSearchTerm('');
    setStatusFilter('todos');
    setSelectedProductCategory('todas');
    setConditionFilter('todos');
    setSortBy('padrao');
  };

  // Handlers de Produto
  const openNewProductModal = () => {
    if (!canManageInventory) return;
    setEditingProduct(null);
    setIsProductModalOpen(true);
  };

  const openEditProductModal = (p: Product) => {
    if (!canManageInventory) return;
    setEditingProduct(p);
    setIsProductModalOpen(true);
  };

  const handleInactivateClick = async (p: Product) => {
    if (!canManageInventory || busyProductId === p.id || !onInactivateProduct) return;
    if (!window.confirm(`Deseja inativar "${p.name}"? O produto permanecerá no histórico, mas não poderá receber novas saídas.`)) {
      return;
    }
    const reqKey =
      inactivateRequestKeysRef.current[p.id] ||
      (inactivateRequestKeysRef.current[p.id] = generateInventoryRequestId('inact-ui'));
    setBusyProductId(p.id);
    setFeedbackBanner(null);
    try {
      await onInactivateProduct(p.id, reqKey);
      delete inactivateRequestKeysRef.current[p.id];
      setFeedbackBanner({
        type: 'success',
        message: `Produto "${p.name}" inativado com segurança.`
      });
    } catch (err: any) {
      if (err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        delete inactivateRequestKeysRef.current[p.id];
      }
      setFeedbackBanner({
        type: 'error',
        message: formatStockApiError(err, 'Não foi possível inativar o produto.')
      });
    } finally {
      setBusyProductId(null);
    }
  };

  const handleReactivateClick = async (p: Product) => {
    if (!canManageInventory || busyProductId === p.id) return;
    if (
      !window.confirm(
        `Deseja reativar "${p.name}"? O produto voltará a ficar ativo mantendo saldo (${p.stock} ${p.unit || 'UN'}), histórico e preços atuais, sem gerar movimentação de estoque.`
      )
    ) {
      return;
    }
    const reqKey =
      reactivateRequestKeysRef.current[p.id] ||
      (reactivateRequestKeysRef.current[p.id] = generateInventoryRequestId('react-ui'));
    setBusyProductId(p.id);
    setFeedbackBanner(null);
    try {
      if (onReactivateProduct) {
        await onReactivateProduct(p.id, reqKey);
      } else {
        await onSaveProduct({ id: p.id, isActive: true, clientRequestId: reqKey });
      }
      delete reactivateRequestKeysRef.current[p.id];
      setFeedbackBanner({
        type: 'success',
        message: `Produto "${p.name}" reativado com saldo (${p.stock} ${p.unit || 'UN'}) e histórico preservados.`
      });
    } catch (err: any) {
      if (err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        delete reactivateRequestKeysRef.current[p.id];
      }
      setFeedbackBanner({
        type: 'error',
        message: formatStockApiError(err, 'Não foi possível reativar o produto.')
      });
    } finally {
      setBusyProductId(null);
    }
  };

  const handleDeleteProductClick = (p: Product) => {
    if (!canManageInventory || busyProductId === p.id) return;
    setFeedbackBanner(null);
    requestAdminConfirmation({
      title: 'Excluir Produto',
      itemDescription: `Produto "${p.name}" (Código: ${p.code || 'S/N'})`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        try {
          await onDeleteProduct(p.id, adminPassword);
          setFeedbackBanner({
            type: 'success',
            message: `Produto "${p.name}" excluído.`
          });
        } catch (err: any) {
          setFeedbackBanner({
            type: 'error',
            message: formatStockApiError(err, 'Não foi possível excluir o produto.')
          });
          throw err;
        }
      }
    });
  };

  const openMovementModal = (p: Product, initialType: ManualStockMovementType) => {
    if (!canManageInventory) return;
    setFeedbackBanner(null);
    setMovementModalState({
      isOpen: true,
      product: p,
      initialType
    });
  };

  const openHistoryModal = (p: Product | null) => {
    if (!canManageInventory) return;
    setHistoryModalState({
      isOpen: true,
      product: p
    });
  };

  return (
    <div className="space-y-4">
      {/* Cabeçalho Padronizado */}
      <InventoryHeader
        totalProducts={metrics.totalProducts}
        lowStockAttentionCount={metrics.totalAttentionCount}
        totalServices={servicesCount}
        canManageInventory={canManageInventory}
        canAccessServices={canAccessServices}
        canViewFinancial={canViewFinancial}
        hideRevenue={hideRevenue}
        onToggleHideRevenue={onToggleHideRevenue}
        onOpenGeneralHistory={() => openHistoryModal(null)}
        onOpenCreateProduct={openNewProductModal}
        onOpenServicesModule={onOpenServicesModule}
      />

      {/* Feedback Operacional */}
      {feedbackBanner && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedbackBanner.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{feedbackBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="p-1 rounded hover:bg-black/20 shrink-0"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ========================================================= */}
      {/* SEÇÃO: PRODUTOS & PEÇAS */}
      {/* ========================================================= */}
      <div className="space-y-4">
          {/* Indicadores KPI Clicáveis */}
          <InventorySummaryCards
            metrics={metrics}
            statusFilter={statusFilter}
            conditionFilter={conditionFilter}
            canViewFinancial={canViewFinancial}
            hideRevenue={hideRevenue}
            onApplyCardFilter={(nextStatus, nextCondition) => {
              setStatusFilter(nextStatus);
              setConditionFilter(nextCondition);
            }}
          />

          {/* Painel Unificado de Pesquisa e Filtros */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-3 shadow-xl">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div className="relative flex-1 lg:max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Buscar por código, nome, marca ou NCM..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full h-9 bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-8 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5 rounded"
                    title="Limpar pesquisa"
                    aria-label="Limpar pesquisa"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Situação cadastral */}
                <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-xl p-1">
                  {[
                    { id: 'todos' as const, label: 'Todos' },
                    { id: 'ativos' as const, label: 'Ativos' },
                    { id: 'inativos' as const, label: `Inativos (${metrics.inactiveCount})` }
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setStatusFilter(st.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                        statusFilter === st.id
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                {/* Condição de estoque */}
                <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-xl p-1">
                  {[
                    { id: 'todos' as const, label: 'Condição: Todas', activeClass: 'bg-blue-600 text-white' },
                    { id: 'normal' as const, label: 'Normal', activeClass: 'bg-emerald-600 text-white' },
                    { id: 'critico' as const, label: 'Crítico', activeClass: 'bg-amber-600 text-white' },
                    { id: 'zerado' as const, label: 'Zerado', activeClass: 'bg-rose-600 text-white' }
                  ].map((cond) => (
                    <button
                      key={cond.id}
                      type="button"
                      onClick={() => setConditionFilter(cond.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                        conditionFilter === cond.id
                          ? cond.activeClass
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {cond.label}
                    </button>
                  ))}
                </div>

                {/* Ordenação */}
                <select
                  aria-label="Ordenar produtos"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as StockSortOption)}
                  className="h-8 bg-slate-950 border border-slate-800 rounded-xl px-2.5 text-[11px] font-semibold text-slate-300 focus:outline-none focus:border-blue-500"
                >
                  <option value="padrao">Ordenação: Padrão</option>
                  <option value="criticos_primeiro">Críticos e zerados primeiro</option>
                  <option value="nome_az">Nome (A–Z)</option>
                  <option value="menor_saldo">Menor saldo primeiro</option>
                  <option value="maior_saldo">Maior saldo primeiro</option>
                  {canViewFinancial && <option value="maior_preco">Maior preço de venda</option>}
                </select>
              </div>
            </div>

            {/* Filtro de 9 Categorias + Contagem + Limpar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 pt-2 border-t border-slate-800">
              <div className="flex items-center gap-1.5 overflow-x-auto sm:overflow-visible sm:flex-wrap pb-1 sm:pb-0">
                {[{ id: 'todas', label: 'Todas' }, ...PRODUCT_CATEGORIES].map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedProductCategory(c.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                      selectedProductCategory === c.id
                        ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                        : 'text-slate-400 hover:text-white bg-slate-950 border border-slate-800/80'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between md:justify-end gap-2 text-[11px] text-slate-400 shrink-0">
                <span>
                  Exibindo <strong className="text-white">{filteredProducts.length}</strong> de{' '}
                  <strong className="text-slate-200">{products.length}</strong>
                </span>
                {hasActiveProductFilters && (
                  <button
                    type="button"
                    onClick={clearProductFilters}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-blue-400 border border-slate-700 font-semibold transition-colors whitespace-nowrap"
                  >
                    Limpar filtros
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Listagem Híbrida: Tabela Desktop (>= md) e Cards Mobile (< md) */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            {/* Desktop: Tabela Compacta */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950/80 text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-2 xl:px-3 whitespace-nowrap">SKU</th>
                    <th className="py-2.5 px-2 xl:px-3">Produto & Marca</th>
                    <th className="py-2.5 px-2 xl:px-3 whitespace-nowrap">Categoria</th>
                    <th className="py-2.5 px-2 xl:px-3 text-right whitespace-nowrap">Atual</th>
                    <th className="py-2.5 px-2 xl:px-3 text-right whitespace-nowrap">Mín.</th>
                    <th className="py-2.5 px-2 xl:px-3 text-center whitespace-nowrap">Situação</th>
                    {canViewFinancial && <th className="py-2.5 px-2 xl:px-3 text-right whitespace-nowrap">Preços</th>}
                    <th className="py-2.5 px-2 xl:px-3 text-center whitespace-nowrap">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-medium">
                  {filteredProducts.map((p) => {
                    const isPhysical = p.category !== 'mao_de_obra';
                    const isProductActive = p.isActive !== false;
                    const condition = getProductStockCondition(p);
                    const condBadge = CONDITION_BADGE_MAP[condition];
                    const isBusy = busyProductId === p.id;
                    const rowTint = !isProductActive
                      ? 'opacity-65'
                      : condition === 'zerado'
                      ? 'bg-rose-500/[0.03]'
                      : condition === 'critico'
                      ? 'bg-amber-500/[0.03]'
                      : '';

                    return (
                      <tr key={p.id} className={`hover:bg-slate-800/40 transition ${rowTint}`}>
                        <td className="py-2.5 px-2 xl:px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap max-w-[92px] truncate" title={p.code || 'S/N'}>
                          {p.code || 'S/N'}
                        </td>
                        <td className="py-2.5 px-2 xl:px-3 max-w-[180px] lg:max-w-[215px] xl:max-w-[260px]">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 xl:w-9 xl:h-9 rounded-lg bg-slate-950 border border-slate-800 overflow-hidden flex items-center justify-center shrink-0">
                              {p.imageUrl ? (
                                <img src={p.imageUrl} alt={p.name} className="w-full h-full object-cover" />
                              ) : (
                                <Package className="w-4 h-4 text-slate-600" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-white truncate" title={p.name}>
                                  {p.name}
                                </span>
                                {!isProductActive && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-800 text-slate-300 border border-slate-700 uppercase shrink-0">
                                    Inativo
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1 text-[10px] text-slate-400 truncate">
                                <span className="truncate">{p.brand || 'Sem marca'}</span>
                                <span>•</span>
                                <span className="font-mono shrink-0">NCM {p.ncm || '84717090'}</span>
                                <span>•</span>
                                <span
                                  className={`font-semibold shrink-0 ${
                                    p.warrantyDays === 0 ? 'text-amber-400' : 'text-indigo-300'
                                  }`}
                                >
                                  {formatWarrantyShort(p.warrantyDays)}
                                </span>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 xl:px-3 text-slate-300 whitespace-nowrap">
                          {formatProductCategoryLabel(p.category)}
                        </td>
                        <td className="py-2.5 px-2 xl:px-3 text-right whitespace-nowrap">
                          {!isPhysical ? (
                            <span className="text-slate-500">—</span>
                          ) : (
                            <span
                              className={`font-extrabold ${
                                condition === 'zerado'
                                  ? 'text-rose-400'
                                  : condition === 'critico'
                                  ? 'text-amber-400'
                                  : 'text-white'
                              }`}
                            >
                              {p.stock} {p.unit || 'UN'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 xl:px-3 text-right text-slate-400 whitespace-nowrap">
                          {!isPhysical ? '—' : `${p.minStock ?? 0} ${p.unit || 'UN'}`}
                        </td>
                        <td className="py-2.5 px-2 xl:px-3 text-center whitespace-nowrap">
                          {!isProductActive ? (
                            <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
                              Inativo
                            </span>
                          ) : (
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${condBadge.className}`}
                            >
                              {condBadge.label}
                            </span>
                          )}
                        </td>
                        {canViewFinancial && (
                          <td className="py-2.5 px-2 xl:px-3 text-right whitespace-nowrap">
                            <div className="font-bold text-emerald-400">
                              {hideRevenue ? 'R$ •••••' : formatCurrencyBRL(p.sellingPrice)}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              Custo: {hideRevenue ? 'R$ •••••' : formatCurrencyBRL(p.costPrice)}
                            </div>
                          </td>
                        )}
                        <td className="py-2.5 px-2 xl:px-3 text-center whitespace-nowrap">
                          <ProductActionsMenu
                            product={p}
                            canManageInventory={canManageInventory}
                            canDelete={canManageInventory}
                            disabled={isBusy}
                            onStockEntry={
                              onCreateStockMovement
                                ? (item) => openMovementModal(item, 'entrada_manual')
                                : undefined
                            }
                            onStockAdjust={
                              onCreateStockMovement
                                ? (item) => openMovementModal(item, 'ajuste_positivo')
                                : undefined
                            }
                            onViewHistory={(item) => openHistoryModal(item)}
                            onEdit={(item) => openEditProductModal(item)}
                            onInactivate={onInactivateProduct ? handleInactivateClick : undefined}
                            onReactivate={handleReactivateClick}
                            onDelete={handleDeleteProductClick}
                          />
                        </td>
                      </tr>
                    );
                  })}

                  {filteredProducts.length === 0 && (
                    <tr>
                      <td colSpan={canViewFinancial ? 8 : 7} className="py-12 px-4 text-center">
                        <div className="flex flex-col items-center justify-center gap-2 text-slate-400">
                          <Package className="w-8 h-8 text-slate-600" />
                          <p className="text-xs font-semibold text-slate-300">
                            {products.length === 0
                              ? 'Nenhum produto cadastrado no estoque.'
                              : 'Nenhum produto encontrado com os filtros selecionados.'}
                          </p>
                          {hasActiveProductFilters ? (
                            <button
                              type="button"
                              onClick={clearProductFilters}
                              className="mt-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-blue-400 text-xs font-semibold border border-slate-700 transition"
                            >
                              Limpar filtros
                            </button>
                          ) : (
                            canManageInventory && (
                              <button
                                type="button"
                                onClick={openNewProductModal}
                                className="mt-1 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition"
                              >
                                + Cadastrar Primeiro Produto
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile: Cards Responsivos (< md) */}
            <div className="md:hidden app-mobile-record-list p-2.5 space-y-2.5">
              {filteredProducts.length > 0 ? (
                filteredProducts.map((p) => {
                  const isPhysical = p.category !== 'mao_de_obra';
                  const isProductActive = p.isActive !== false;
                  const condition = getProductStockCondition(p);
                  const condBadge = CONDITION_BADGE_MAP[condition];
                  const isBusy = busyProductId === p.id;

                  return (
                    <div
                      key={p.id}
                      className={`app-mobile-record-card rounded-xl border border-slate-800/70 p-3.5 space-y-2.5 ${!isProductActive ? 'opacity-70' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-10 h-10 rounded-lg bg-slate-950 border border-slate-800 overflow-hidden flex items-center justify-center shrink-0">
                            {p.imageUrl ? (
                              <img src={p.imageUrl} alt={p.name} className="w-full h-full object-cover" />
                            ) : (
                              <Package className="w-5 h-5 text-slate-600" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <h4 className="font-bold text-white text-xs truncate" title={p.name}>
                              {p.name}
                            </h4>
                            <p className="text-[10px] text-slate-400 truncate">
                              Cód: <span className="font-mono">{p.code || 'S/N'}</span> •{' '}
                              {formatProductCategoryLabel(p.category)}
                            </p>
                          </div>
                        </div>

                        {!isProductActive ? (
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700 shrink-0">
                            Inativo
                          </span>
                        ) : (
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${condBadge.className}`}
                          >
                            {condBadge.label}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5 text-[11px]">
                        <div>
                          <span className="text-[10px] text-slate-400 block">Saldo atual</span>
                          <span
                            className={`font-extrabold ${
                              !isPhysical
                                ? 'text-slate-400'
                                : condition === 'zerado'
                                ? 'text-rose-400'
                                : condition === 'critico'
                                ? 'text-amber-400'
                                : 'text-white'
                            }`}
                          >
                            {!isPhysical ? 'Não aplicável' : `${p.stock} ${p.unit || 'UN'}`}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">Estoque mínimo</span>
                          <span className="font-semibold text-slate-200">
                            {!isPhysical ? '—' : `${p.minStock ?? 0} ${p.unit || 'UN'}`}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                        {canViewFinancial ? (
                          <div>
                            <span className="font-extrabold text-emerald-400 text-sm block leading-tight">
                              {hideRevenue ? 'R$ •••••' : formatCurrencyBRL(p.sellingPrice)}
                            </span>
                            <span className="text-[10px] text-slate-400 block">
                              Custo: {hideRevenue ? 'R$ •••••' : formatCurrencyBRL(p.costPrice)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-500">
                            {p.brand || 'Sem marca'}
                          </span>
                        )}

                        <ProductActionsMenu
                          compact
                          product={p}
                          canManageInventory={canManageInventory}
                          canDelete={canManageInventory}
                          disabled={isBusy}
                          onStockEntry={
                            onCreateStockMovement
                              ? (item) => openMovementModal(item, 'entrada_manual')
                              : undefined
                          }
                          onStockAdjust={
                            onCreateStockMovement
                              ? (item) => openMovementModal(item, 'ajuste_positivo')
                              : undefined
                          }
                          onViewHistory={(item) => openHistoryModal(item)}
                          onEdit={(item) => openEditProductModal(item)}
                          onInactivate={onInactivateProduct ? handleInactivateClick : undefined}
                          onReactivate={handleReactivateClick}
                          onDelete={handleDeleteProductClick}
                        />
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="py-10 px-4 text-center space-y-2">
                  <p className="text-xs text-slate-400">
                    {products.length === 0
                      ? 'Nenhum produto cadastrado no estoque.'
                      : 'Nenhum produto encontrado com esses filtros.'}
                  </p>
                  {hasActiveProductFilters && (
                    <button
                      type="button"
                      onClick={clearProductFilters}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 text-blue-400 text-xs font-semibold border border-slate-700"
                    >
                      Limpar filtros
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

      {/* MODAL MODERNIZADO DE CADASTRO / EDIÇÃO DE PRODUTO */}
      <ProductFormModal
        isOpen={isProductModalOpen}
        editingProduct={editingProduct}
        hideRevenue={hideRevenue}
        canViewFinancial={canViewFinancial}
        canManageInventory={canManageInventory}
        canMoveStock={Boolean(onCreateStockMovement)}
        isBusyReactivating={Boolean(editingProduct && busyProductId === editingProduct.id)}
        onClose={() => setIsProductModalOpen(false)}
        onSaveProduct={onSaveProduct}
        onReactivateProduct={handleReactivateClick}
        onOpenStockMovement={(target) => openMovementModal(target, 'entrada_manual')}
        onSavedSuccess={(message) =>
          setFeedbackBanner({
            type: 'success',
            message
          })
        }
      />

      {/* MODAIS DE MOVIMENTAÇÃO MANUAL E HISTÓRICO DE ESTOQUE */}
      {onCreateStockMovement && (
        <StockMovementModal
          isOpen={movementModalState.isOpen}
          product={activeMovementProduct}
          initialType={movementModalState.initialType}
          hideRevenue={hideRevenue || !canViewFinancial}
          onClose={() =>
            setMovementModalState((prev) => ({
              ...prev,
              isOpen: false
            }))
          }
          onSubmit={async (payload) => {
            await onCreateStockMovement(payload);
            setFeedbackBanner({
              type: 'success',
              message: `Movimentação de estoque registrada para "${activeMovementProduct?.name || 'produto'}".`
            });
          }}
        />
      )}

      <StockHistoryModal
        isOpen={historyModalState.isOpen}
        product={activeHistoryProduct}
        hideRevenue={hideRevenue}
        canViewFinancial={canViewFinancial}
        canManageInventory={canManageInventory}
        onClose={() =>
          setHistoryModalState((prev) => ({
            ...prev,
            isOpen: false
          }))
        }
      />

      {/* MODAL DE SENHA DO ADMINISTRADOR PARA EXCLUSÃO */}
      <AdminPasswordModal {...adminModalProps} />
    </div>
  );
};
