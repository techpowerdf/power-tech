import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Package,
  Search,
  Plus,
  AlertTriangle,
  Edit,
  Trash2,
  X,
  Receipt,
  CheckCircle2,
  Loader2,
  Lock
} from 'lucide-react';
import {
  ManualStockMovementPayload,
  ManualStockMovementType,
  Product,
  ServiceItem
} from '../types';
import { formatStockApiError } from '../services/api';
import { WarrantySelect } from '../components/WarrantySelect';
import { formatWarrantyLabel, formatWarrantyShort } from '../utils/warrantyHelpers';
import { AdminPasswordModal, useAdminPasswordModal } from '../components/AdminPasswordModal';
import { StockMovementModal } from '../components/inventory/StockMovementModal';
import { StockHistoryModal } from '../components/inventory/StockHistoryModal';
import { InventoryHeader, InventoryMainTab } from '../components/inventory/InventoryHeader';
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
  buildServiceSavePayload,
  formatProductCategoryLabel,
  formatServiceCategoryLabel
} from '../utils/productFormHelpers';

interface InventoryViewProps {
  products: Product[];
  services: ServiceItem[];
  hideRevenue?: boolean;
  canViewFinancial?: boolean;
  onToggleHideRevenue?: () => void;
  canManageInventory?: boolean;
  canManageServices?: boolean;
  onSaveProduct: (product: Partial<Product>) => Promise<Product | void>;
  onInactivateProduct?: (id: string, clientRequestId?: string) => Promise<void>;
  onReactivateProduct?: (id: string, clientRequestId?: string) => Promise<void>;
  onCreateStockMovement?: (payload: ManualStockMovementPayload) => Promise<void>;
  onDeleteProduct: (id: string, adminPassword?: string) => Promise<void>;
  onSaveService: (service: Partial<ServiceItem>) => Promise<ServiceItem | void>;
  onDeleteService: (id: string, adminPassword?: string) => Promise<void>;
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
  services,
  hideRevenue = false,
  canViewFinancial = true,
  onToggleHideRevenue,
  canManageInventory = true,
  canManageServices = true,
  onSaveProduct,
  onInactivateProduct,
  onReactivateProduct,
  onCreateStockMovement,
  onDeleteProduct,
  onSaveService,
  onDeleteService,
  dashboardNavigationTarget = null
}) => {
  const { requestConfirmation: requestAdminConfirmation, modalProps: adminModalProps } = useAdminPasswordModal();

  const [activeTab, setActiveTab] = useState<InventoryMainTab>('produtos');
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

  // Estados de Serviços
  const [selectedServiceCategory, setSelectedServiceCategory] = useState<string>('todas');
  const [isServiceModalOpen, setIsServiceModalOpen] = useState<boolean>(false);
  const [editingService, setEditingService] = useState<ServiceItem | null>(null);
  const [isSubmittingService, setIsSubmittingService] = useState<boolean>(false);
  const [serviceFormError, setServiceFormError] = useState<string | null>(null);

  const [servCode, setServCode] = useState<string>('');
  const [servName, setServName] = useState<string>('');
  const [servDescription, setServDescription] = useState<string>('');
  const [servCategory, setServCategory] = useState<ServiceItem['category']>('formatacao');
  const [servCostPrice, setServCostPrice] = useState<number>(0);
  const [servPrice, setServPrice] = useState<number>(120);
  const [servEstimatedHours, setServEstimatedHours] = useState<number>(2);
  const [servDefaultWarrantyDays, setServDefaultWarrantyDays] = useState<number>(90);
  const [servServiceCode, setServServiceCode] = useState<string>('14.01');
  const [servCnae, setServCnae] = useState<string>('9511-8/00');
  const [servIssRate, setServIssRate] = useState<number>(3.5);
  const [servIssRetention, setServIssRetention] = useState<boolean>(false);
  const [servMunicipalTaxCode, setServMunicipalTaxCode] = useState<string>('');

  useEffect(() => {
    if (!dashboardNavigationTarget || !dashboardNavigationTarget.token) return;
    setActiveTab('produtos');
    setConditionFilter('todos');
    if (dashboardNavigationTarget.statusFilter) {
      setStatusFilter(dashboardNavigationTarget.statusFilter);
    }
    if (dashboardNavigationTarget.sortBy) {
      setSortBy(dashboardNavigationTarget.sortBy);
    }
  }, [dashboardNavigationTarget]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isServiceModalOpen && !isSubmittingService) {
        setIsServiceModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isServiceModalOpen, isSubmittingService]);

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

  const filteredServices = useMemo(() => {
    return services.filter((s) => {
      const matchesCategory = selectedServiceCategory === 'todas' || s.category === selectedServiceCategory;
      const q = searchTerm.trim().toLowerCase();
      const matchesSearch =
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        (s.description && s.description.toLowerCase().includes(q)) ||
        (s.serviceCode && s.serviceCode.toLowerCase().includes(q));

      return matchesCategory && matchesSearch;
    });
  }, [services, selectedServiceCategory, searchTerm]);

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

  // Handlers de Serviço
  const openNewServiceModal = () => {
    if (!canManageServices) return;
    setEditingService(null);
    setServCode(`SRV${Date.now().toString().slice(-4)}`);
    setServName('');
    setServDescription('');
    setServCategory('formatacao');
    setServCostPrice(0);
    setServPrice(hideRevenue || !canViewFinancial ? 0 : 120);
    setServEstimatedHours(2);
    setServDefaultWarrantyDays(90);
    setServServiceCode('14.01');
    setServCnae('9511-8/00');
    setServIssRate(3.5);
    setServIssRetention(false);
    setServMunicipalTaxCode('');
    setServiceFormError(null);
    setIsSubmittingService(false);
    setIsServiceModalOpen(true);
  };

  const openEditServiceModal = (s: ServiceItem) => {
    if (!canManageServices) return;
    setEditingService(s);
    setServCode(s.code);
    setServName(s.name);
    setServDescription(s.description || '');
    setServCategory(s.category);
    setServCostPrice(hideRevenue || !canViewFinancial ? 0 : s.costPrice || 0);
    setServPrice(hideRevenue || !canViewFinancial ? 0 : s.price);
    setServEstimatedHours(s.estimatedHours);
    setServDefaultWarrantyDays(s.defaultWarrantyDays !== undefined ? s.defaultWarrantyDays : 90);
    setServServiceCode(s.serviceCode || '14.01');
    setServCnae(s.cnae || '9511-8/00');
    setServIssRate(s.issRate !== undefined ? s.issRate : 3.5);
    setServIssRetention(Boolean(s.issRetention));
    setServMunicipalTaxCode(s.municipalTaxCode || '');
    setServiceFormError(null);
    setIsSubmittingService(false);
    setIsServiceModalOpen(true);
  };

  const handleServiceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingService || !canManageServices) return;
    if (!servName.trim()) {
      setServiceFormError('Informe o nome do serviço.');
      return;
    }
    if (!hideRevenue && canViewFinancial && Number(servPrice) <= 0) {
      setServiceFormError('Informe um preço válido maior que zero para o serviço.');
      return;
    }

    setServiceFormError(null);
    setIsSubmittingService(true);
    try {
      const payload = buildServiceSavePayload({
        editingService,
        hideRevenue: hideRevenue || !canViewFinancial,
        draft: {
          code: servCode,
          name: servName,
          description: servDescription,
          category: servCategory,
          costPrice: Number(servCostPrice || 0),
          price: Number(servPrice),
          estimatedHours: Number(servEstimatedHours),
          defaultWarrantyDays: Number(servDefaultWarrantyDays),
          serviceCode: servServiceCode,
          cnae: servCnae,
          issRate: Number(servIssRate),
          issRetention: servIssRetention,
          municipalTaxCode: servMunicipalTaxCode
        }
      });

      await onSaveService(payload);
      setIsServiceModalOpen(false);
      setFeedbackBanner({
        type: 'success',
        message: editingService
          ? `Serviço "${payload.name}" atualizado com sucesso.`
          : `Serviço "${payload.name}" cadastrado com sucesso.`
      });
    } catch (err: any) {
      setServiceFormError(formatStockApiError(err, 'Erro ao salvar serviço.'));
    } finally {
      setIsSubmittingService(false);
    }
  };

  const handleDeleteServiceClick = (s: ServiceItem) => {
    if (!canManageServices) return;
    setFeedbackBanner(null);
    requestAdminConfirmation({
      title: 'Excluir Serviço',
      itemDescription: `Serviço "${s.name}" (Código: ${s.code || 'S/N'})`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        try {
          await onDeleteService(s.id, adminPassword);
          setFeedbackBanner({
            type: 'success',
            message: `Serviço "${s.name}" excluído.`
          });
        } catch (err: any) {
          setFeedbackBanner({
            type: 'error',
            message: formatStockApiError(err, 'Não foi possível excluir o serviço.')
          });
          throw err;
        }
      }
    });
  };

  const shouldProtectServiceFinancialPayload = hideRevenue || !canViewFinancial;

  return (
    <div className="space-y-4">
      {/* Cabeçalho Padronizado */}
      <InventoryHeader
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          setSearchTerm('');
        }}
        totalProducts={metrics.totalProducts}
        lowStockAttentionCount={metrics.totalAttentionCount}
        totalServices={services.length}
        canManageInventory={canManageInventory}
        canManageServices={canManageServices}
        canViewFinancial={canViewFinancial}
        hideRevenue={hideRevenue}
        onToggleHideRevenue={onToggleHideRevenue}
        onOpenGeneralHistory={() => openHistoryModal(null)}
        onOpenCreateProduct={openNewProductModal}
        onOpenCreateService={openNewServiceModal}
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
      {/* SEÇÃO 1: PRODUTOS & PEÇAS */}
      {/* ========================================================= */}
      {activeTab === 'produtos' && (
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
            <div className="md:hidden divide-y divide-slate-800/80">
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
                      className={`p-3.5 space-y-2.5 ${!isProductActive ? 'opacity-70' : ''}`}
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
      )}

      {/* ========================================================= */}
      {/* SEÇÃO 2: SERVIÇOS & MÃO DE OBRA (COM DADOS FISCAIS NFS-E) */}
      {/* ========================================================= */}
      {activeTab === 'servicos' && (
        <div className="space-y-4">
          {/* Banner Informativo NFS-e */}
          <div className="bg-purple-950/40 border border-purple-800/60 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-purple-600/20 text-purple-400 rounded-xl shrink-0">
                <Receipt className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-xs font-bold text-purple-200">
                  Catálogo de Serviços com Tributação de NFS-e (Nota de Serviços Municipal)
                </h4>
                <p className="text-[11px] text-purple-300/80">
                  Serviços cadastrados com Código da Lista LC 116/03, CNAE, Alíquota de ISS e retenção fiscal para emissão automática.
                </p>
              </div>
            </div>
            {canManageServices ? (
              <button
                type="button"
                onClick={openNewServiceModal}
                className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold shrink-0 shadow-md shadow-purple-600/30 transition"
              >
                + Adicionar Novo Serviço
              </button>
            ) : (
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-400 shrink-0">
                Somente consulta
              </span>
            )}
          </div>

          {/* Barra de Pesquisa e Filtros de Serviços */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-xl">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar serviço por código, nome, descrição ou código fiscal..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full h-9 bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto pb-1">
              {[
                { id: 'todas', label: 'Todos os Serviços' },
                { id: 'formatacao', label: 'Formatação & Software' },
                { id: 'limpeza', label: 'Limpeza Térmica' },
                { id: 'hardware', label: 'Placa-Mãe & Hardware' },
                { id: 'tela_teclado', label: 'Telas & Teclados' },
                { id: 'impressora', label: 'Impressoras' }
              ].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedServiceCategory(c.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition shrink-0 ${
                    selectedServiceCategory === c.id
                      ? 'bg-purple-600/20 text-purple-300 border border-purple-500/40'
                      : 'text-slate-400 hover:text-white bg-slate-950 border border-slate-800/80'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          {/* Tabela e Cards de Serviços */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950/80 text-[11px] font-bold uppercase text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">Código</th>
                    <th className="py-2.5 px-3">Serviço & Descrição Técnica</th>
                    <th className="py-2.5 px-3">Categoria</th>
                    <th className="py-2.5 px-3 text-center">Tributação NFS-e</th>
                    <th className="py-2.5 px-3 text-center">Garantia</th>
                    {canViewFinancial && <th className="py-2.5 px-3 text-right">Custo</th>}
                    {canViewFinancial && <th className="py-2.5 px-3 text-right">Tabela</th>}
                    <th className="py-2.5 px-3 text-center">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-medium">
                  {filteredServices.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-800/40 transition">
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400">{s.code}</td>
                      <td className="py-2.5 px-3 max-w-sm">
                        <span className="font-bold text-white block">{s.name}</span>
                        <span className="text-[11px] text-slate-400 line-clamp-1">
                          {s.description || 'Sem descrição complementar'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">{formatServiceCategoryLabel(s.category)}</td>
                      <td className="py-2.5 px-3 text-center">
                        <div className="inline-flex flex-col items-center">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                            LC 116: {s.serviceCode || '14.01'}
                          </span>
                          <span className="text-[10px] text-slate-500 mt-0.5">
                            ISS: {s.issRate ?? 3.5}% {s.issRetention ? '(Retido)' : ''}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`text-[11px] font-semibold ${
                            s.defaultWarrantyDays === 0 ? 'text-amber-400' : 'text-slate-300'
                          }`}
                        >
                          {formatWarrantyLabel(s.defaultWarrantyDays)}
                        </span>
                      </td>
                      {canViewFinancial && (
                        <td className="py-2.5 px-3 text-right font-semibold text-amber-400 whitespace-nowrap">
                          {hideRevenue ? 'R$ •••••' : formatCurrencyBRL(s.costPrice || 0)}
                        </td>
                      )}
                      {canViewFinancial && (
                        <td className="py-2.5 px-3 text-right font-bold text-emerald-400 whitespace-nowrap">
                          {hideRevenue ? 'R$ •••••' : formatCurrencyBRL(s.price)}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {canManageServices ? (
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditServiceModal(s)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                              title="Editar Serviço"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteServiceClick(s)}
                              className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400"
                              title="Excluir Serviço"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-500">Somente consulta</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredServices.length === 0 && (
                    <tr>
                      <td colSpan={canViewFinancial ? 8 : 6} className="py-8 text-center text-slate-500">
                        Nenhum serviço cadastrado com esses filtros.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-slate-800/80">
              {filteredServices.length > 0 ? (
                filteredServices.map((s) => (
                  <div key={s.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <h4 className="font-bold text-white text-xs truncate" title={s.name}>
                          {s.name}
                        </h4>
                        <p className="text-[10px] text-slate-400 truncate">
                          Cód: {s.code || 'S/N'} • {formatServiceCategoryLabel(s.category)}
                        </p>
                      </div>
                      {canViewFinancial && (
                        <span className="font-extrabold text-emerald-400 text-sm shrink-0">
                          {hideRevenue ? 'R$ •••••' : formatCurrencyBRL(s.price)}
                        </span>
                      )}
                    </div>

                    {s.description && (
                      <p className="text-[10px] text-slate-400 line-clamp-2 bg-slate-950/40 p-2 rounded-lg border border-slate-800/60">
                        {s.description}
                      </p>
                    )}

                    <div className="flex items-center justify-between pt-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                          NFS-e: {s.serviceCode || '14.01'}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          Garantia: {formatWarrantyLabel(s.defaultWarrantyDays)}
                        </span>
                      </div>
                      {canManageServices && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditServiceModal(s)}
                            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1 active:scale-95 transition"
                          >
                            <Edit className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteServiceClick(s)}
                            className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 active:scale-95 transition"
                            title="Excluir"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <div className="py-8 text-center text-xs text-slate-500">
                  Nenhum serviço cadastrado com esses filtros.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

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

      {/* MODAL: CADASTRO / EDIÇÃO DE SERVIÇO (COM DADOS NFS-E) */}
      {isServiceModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmittingService) setIsServiceModalOpen(false);
          }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="shrink-0 p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Receipt className="w-5 h-5 text-purple-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {editingService ? 'Editar Serviço Técnico' : 'Cadastrar Serviço / Mão de Obra'}
                  </h3>
                  <p className="text-[11px] text-slate-400">Parâmetros operacionais e tributação de NFS-e</p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSubmittingService}
                onClick={() => setIsServiceModalOpen(false)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              id="inventory-service-form"
              onSubmit={handleServiceSubmit}
              className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Código do Serviço *</label>
                  <input
                    type="text"
                    required
                    value={servCode}
                    onChange={(e) => setServCode(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Categoria de Atuação *</label>
                  <select
                    value={servCategory}
                    onChange={(e) => setServCategory(e.target.value as ServiceItem['category'])}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                  >
                    <option value="formatacao">Formatação & Instalação de Sistema</option>
                    <option value="limpeza">Limpeza Preventiva & Pasta Térmica</option>
                    <option value="hardware">Reparo Eletrônico / Placa-Mãe</option>
                    <option value="tela_teclado">Troca de Tela / Teclado / Carcaça</option>
                    <option value="impressora">Manutenção de Impressora & Cabeça</option>
                    <option value="outro">Outro Serviço Técnico</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Nome do Serviço / Produto *</label>
                <input
                  type="text"
                  required
                  value={servName}
                  onChange={(e) => setServName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                  placeholder="Ex: Formatação Completa com Backup e Instalação de Softwares"
                />
              </div>

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Descrição Detalhada do Serviço (Impresso na NFS-e) *
                </label>
                <textarea
                  rows={2}
                  required
                  value={servDescription}
                  onChange={(e) => setServDescription(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                  placeholder="Ex: Prestação de serviços de manutenção técnica em equipamento de informática..."
                />
              </div>

              {!canViewFinancial ? (
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-3">
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>Campos financeiros restritos ao perfil autorizado.</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Tempo Médio (Horas)</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        disabled={isSubmittingService}
                        value={servEstimatedHours}
                        onChange={(e) => setServEstimatedHours(Number(e.target.value))}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Garantia Padrão</label>
                      <WarrantySelect
                        value={servDefaultWarrantyDays}
                        onChange={setServDefaultWarrantyDays}
                      />
                    </div>
                  </div>
                </div>
              ) : shouldProtectServiceFinancialPayload ? (
                <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <span className="text-[10px] text-slate-400 block mb-1">Preço de Custo (R$)</span>
                      <div className="p-2 bg-slate-900 border border-slate-700 rounded-lg text-xs font-bold text-slate-300 select-none">
                        R$ •••••
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block mb-1">Preço do Serviço (R$)</span>
                      <div className="p-2 bg-slate-900 border border-slate-700 rounded-lg text-xs font-bold text-emerald-400 select-none">
                        R$ •••••
                      </div>
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Tempo Médio (Horas)</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        disabled={isSubmittingService}
                        value={servEstimatedHours}
                        onChange={(e) => setServEstimatedHours(Number(e.target.value))}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Garantia Padrão</label>
                      <WarrantySelect
                        value={servDefaultWarrantyDays}
                        onChange={setServDefaultWarrantyDays}
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-amber-300/90">
                    {editingService
                      ? 'Modo Faturamento Oculto ativo: valores de custo e preço estão protegidos e serão preservados ao salvar.'
                      : 'Modo Faturamento Oculto ativo: campos de custo e preço do serviço ocultos para privacidade.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Preço de Custo (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      disabled={isSubmittingService}
                      value={servCostPrice}
                      onChange={(e) => setServCostPrice(Number(e.target.value))}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-amber-400 font-bold"
                      placeholder="0.00"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Preço do Serviço (R$) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      required
                      disabled={isSubmittingService}
                      value={servPrice}
                      onChange={(e) => setServPrice(Number(e.target.value))}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-emerald-400 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Tempo Médio (Horas)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      disabled={isSubmittingService}
                      value={servEstimatedHours}
                      onChange={(e) => setServEstimatedHours(Number(e.target.value))}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Garantia Padrão</label>
                    <WarrantySelect
                      value={servDefaultWarrantyDays}
                      onChange={setServDefaultWarrantyDays}
                    />
                  </div>
                </div>
              )}

              <div className="bg-slate-950 p-4 rounded-xl border border-purple-900/60 space-y-3">
                <div className="flex items-center gap-2 text-purple-400 border-b border-purple-900/40 pb-2">
                  <Receipt className="w-4 h-4" />
                  <h4 className="text-xs font-bold uppercase tracking-wider">
                    Informações Fiscais para Emissão de NFS-e (Prefeitura)
                  </h4>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">
                      Código LC 116/03 (Item Lista de Serviços) *
                    </label>
                    <select
                      value={servServiceCode}
                      onChange={(e) => setServServiceCode(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                    >
                      <option value="14.01">14.01 - Manutenção, conserto, restauração e revisão de computadores</option>
                      <option value="1.07">1.07 - Suporte técnico em informática, configuração de programas</option>
                      <option value="1.03">1.03 - Processamento, armazenamento ou hospedagem de dados</option>
                      <option value="14.02">14.02 - Assistência técnica em equipamentos eletrônicos</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">CNAE de Serviço Fiscal *</label>
                    <input
                      type="text"
                      required
                      value={servCnae}
                      onChange={(e) => setServCnae(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                      placeholder="9511-8/00"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Alíquota ISS (%) *</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="10"
                      value={servIssRate}
                      onChange={(e) => setServIssRate(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                      placeholder="3.5"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Cód. Tributação Municipal</label>
                    <input
                      type="text"
                      value={servMunicipalTaxCode}
                      onChange={(e) => setServMunicipalTaxCode(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                      placeholder="Opcional (ex: 140101)"
                    />
                  </div>

                  <div className="flex items-center pt-5">
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
                      <input
                        type="checkbox"
                        checked={servIssRetention}
                        onChange={(e) => setServIssRetention(e.target.checked)}
                        className="rounded border-slate-700 text-purple-600 focus:ring-0"
                      />
                      <span>ISS Retido na Fonte</span>
                    </label>
                  </div>
                </div>
              </div>

              {serviceFormError && (
                <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{serviceFormError}</span>
                </div>
              )}
            </form>

            <div className="shrink-0 p-4 bg-slate-950 border-t border-slate-800 flex flex-col-reverse sm:flex-row justify-end gap-2">
              <button
                type="button"
                disabled={isSubmittingService}
                onClick={() => setIsServiceModalOpen(false)}
                className="w-full sm:w-auto px-4 py-2 bg-slate-800 text-slate-300 text-xs font-semibold rounded-xl disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="inventory-service-form"
                disabled={isSubmittingService}
                className="w-full sm:w-auto px-6 py-2 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-xl shadow-md shadow-purple-600/30 disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                {isSubmittingService && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isSubmittingService ? 'Salvando...' : 'Salvar Serviço (NFS-e)'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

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
