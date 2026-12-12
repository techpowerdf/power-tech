import React, { useEffect, useMemo, useState } from 'react';
import {
  Wrench,
  ShoppingCart,
  DollarSign,
  Package,
  FileCheck2,
  Search,
  ExternalLink,
  Printer,
  Clock,
  AlertTriangle,
  CheckCircle2
} from 'lucide-react';
import {
  WorkOrder,
  Sale,
  Product,
  Receivable,
  DreContractFinancialEvent,
  DashboardMetrics,
  StoreSettings
} from '../../types';
import { NavTab } from '../Sidebar';
import { api } from '../../services/api';
import { formatCurrencyBrl, formatIsoDateBr } from '../../utils/receivableHelpers';
import { getStatusBadgeStyle, STATUS_LABELS } from '../../utils/themeCustomizer';
import {
  DashboardDrawer,
  DrawerEmptyState,
  DrawerErrorState,
  DrawerLoadingState
} from './DashboardDrawer';
import {
  DashboardWorkOrderFilter,
  DashboardContractsFilter,
  filterDashboardWorkOrders,
  getTodaySalesForDrawer,
  computeMonthlyRevenueBreakdown,
  filterLowStockForDrawer,
  summarizeContractsForDrawer
} from './dashboardDrawerHelpers';

export type DashboardDrawerKind =
  | 'work_orders'
  | 'today_sales'
  | 'monthly_revenue'
  | 'low_stock'
  | 'contracts_receivables';

export interface DashboardDrawerState {
  kind: DashboardDrawerKind;
  workOrderFilter?: DashboardWorkOrderFilter;
  contractsFilter?: DashboardContractsFilter;
}

export interface DashboardNavigateOptions {
  workOrderId?: string;
  workOrderStatusFilter?: string;
  pdvTab?: 'pdv' | 'historico';
  financialTab?: 'visao_geral' | 'contas_receber';
  inventorySort?: 'padrao' | 'criticos_primeiro';
  inventoryStatus?: 'todos' | 'ativos' | 'inativos';
}

interface DashboardDetailDrawerProps {
  activeDrawer: DashboardDrawerState | null;
  onClose: () => void;
  metrics: DashboardMetrics;
  workOrders?: WorkOrder[];
  recentWorkOrders?: WorkOrder[];
  sales?: Sale[];
  recentSales?: Sale[];
  products?: Product[];
  lowStockProducts?: Product[];
  contractEvents?: DreContractFinancialEvent[];
  onFetchReceivables?: () => Promise<Receivable[]>;
  onNavigate: (tab: NavTab, options?: DashboardNavigateOptions) => void;
  onPrintOS?: (os: WorkOrder) => void;
  onPrintSale?: (sale: Sale) => void;
  canViewWorkOrders: boolean;
  canViewPos: boolean;
  canViewInventory: boolean;
  canViewExpenses: boolean;
  canViewReports: boolean;
  hideRevenue: boolean;
  storeSettings?: StoreSettings;
}

export const DashboardDetailDrawer: React.FC<DashboardDetailDrawerProps> = ({
  activeDrawer,
  onClose,
  metrics,
  workOrders = [],
  recentWorkOrders = [],
  sales = [],
  recentSales = [],
  products = [],
  lowStockProducts = [],
  contractEvents = [],
  onFetchReceivables,
  onNavigate,
  onPrintOS,
  onPrintSale,
  canViewWorkOrders,
  canViewPos,
  canViewInventory,
  canViewExpenses,
  canViewReports,
  hideRevenue,
  storeSettings
}) => {
  const [woFilter, setWoFilter] = useState<DashboardWorkOrderFilter>('ativas');
  const [woSearch, setWoSearch] = useState<string>('');
  const [lowStockSearch, setLowStockSearch] = useState<string>('');
  const [onlyZeroStock, setOnlyZeroStock] = useState<boolean>(false);
  const [contractsFilter, setContractsFilter] = useState<DashboardContractsFilter>('pendentes');
  const [contractsSearch, setContractsSearch] = useState<string>('');

  const [receivables, setReceivables] = useState<Receivable[]>([]);
  const [receivablesLoading, setReceivablesLoading] = useState<boolean>(false);
  const [receivablesError, setReceivablesError] = useState<string | null>(null);
  const [receivablesFetchTrigger, setReceivablesFetchTrigger] = useState<number>(0);

  const canViewRealized = Boolean(metrics?.contractsAccess?.canViewRealized);
  const canViewReceivablesStatus = Boolean(metrics?.contractsAccess?.canViewReceivablesStatus);

  // Sincroniza estado inicial ao abrir/trocar o Drawer
  useEffect(() => {
    if (!activeDrawer) return;
    if (activeDrawer.kind === 'work_orders') {
      setWoFilter(activeDrawer.workOrderFilter || 'ativas');
      setWoSearch('');
    } else if (activeDrawer.kind === 'low_stock') {
      setLowStockSearch('');
      setOnlyZeroStock(false);
    } else if (activeDrawer.kind === 'contracts_receivables') {
      setContractsFilter(activeDrawer.contractsFilter || 'pendentes');
      setContractsSearch('');
    }
  }, [activeDrawer]);

  // Carregamento sob demanda de cobranças apenas quando autorizado e Drawer de Contratos aberto
  useEffect(() => {
    if (
      !activeDrawer ||
      activeDrawer.kind !== 'contracts_receivables' ||
      !canViewExpenses ||
      !canViewReceivablesStatus
    ) {
      return;
    }

    let cancelled = false;
    const loader = onFetchReceivables || (() => api.getReceivables());

    setReceivablesLoading(true);
    setReceivablesError(null);

    loader()
      .then((list) => {
        if (cancelled) return;
        setReceivables(Array.isArray(list) ? list : []);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setReceivablesError(err?.message || 'Falha ao consultar cobranças contratuais.');
      })
      .finally(() => {
        if (!cancelled) setReceivablesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeDrawer, canViewExpenses, canViewReceivablesStatus, receivablesFetchTrigger, onFetchReceivables]);

  const effectiveWorkOrders = useMemo(
    () => (workOrders.length > 0 ? workOrders : recentWorkOrders),
    [workOrders, recentWorkOrders]
  );

  const effectiveSales = useMemo(
    () => (sales.length > 0 ? sales : recentSales),
    [sales, recentSales]
  );

  const woSummary = useMemo(
    () =>
      canViewWorkOrders
        ? filterDashboardWorkOrders(effectiveWorkOrders, { filter: woFilter, search: woSearch })
        : { openCount: 0, inProgressCount: 0, readyCount: 0, totalActiveCount: 0, items: [] },
    [canViewWorkOrders, effectiveWorkOrders, woFilter, woSearch]
  );

  const todaySalesList = useMemo(
    () => (canViewPos || canViewReports ? getTodaySalesForDrawer(effectiveSales) : []),
    [canViewPos, canViewReports, effectiveSales]
  );

  const monthlyRevenue = useMemo(
    () =>
      canViewReports
        ? computeMonthlyRevenueBreakdown(effectiveSales, effectiveWorkOrders)
        : null,
    [canViewReports, effectiveSales, effectiveWorkOrders]
  );

  const lowStockSummary = useMemo(
    () =>
      canViewInventory
        ? filterLowStockForDrawer(products, lowStockProducts, {
            search: lowStockSearch,
            onlyZero: onlyZeroStock
          })
        : { totalCount: 0, zeroCount: 0, criticalCount: 0, items: [] },
    [canViewInventory, products, lowStockProducts, lowStockSearch, onlyZeroStock]
  );

  const contractsSummary = useMemo(
    () =>
      canViewRealized || canViewReceivablesStatus
        ? summarizeContractsForDrawer({
            receivables,
            contractEvents,
            canViewRealized,
            canViewReceivablesStatus: canViewExpenses && canViewReceivablesStatus,
            filter: contractsFilter,
            search: contractsSearch
          })
        : null,
    [
      canViewRealized,
      canViewReceivablesStatus,
      canViewExpenses,
      receivables,
      contractEvents,
      contractsFilter,
      contractsSearch
    ]
  );

  if (!activeDrawer) return null;

  // Bloqueio estrito por permissão na origem do Drawer
  if (activeDrawer.kind === 'work_orders' && !canViewWorkOrders) return null;
  if (activeDrawer.kind === 'today_sales' && !canViewPos && !canViewReports) return null;
  if (activeDrawer.kind === 'monthly_revenue' && !canViewReports) return null;
  if (activeDrawer.kind === 'low_stock' && !canViewInventory) return null;
  if (activeDrawer.kind === 'contracts_receivables' && !canViewRealized && !canViewReceivablesStatus) {
    return null;
  }

  const formatMoney = (value: number) => formatCurrencyBrl(value, hideRevenue);

  const renderStatusBadge = (status: string) => {
    const style = getStatusBadgeStyle(
      status,
      storeSettings?.statusColors,
      storeSettings?.badgeFontSize,
      storeSettings?.badgePadding
    );
    return (
      <span style={style} className="app-status-badge">
        {STATUS_LABELS[status] || status}
      </span>
    );
  };

  // 1. Drawer de Ordens de Serviço
  if (activeDrawer.kind === 'work_orders') {
    const filterButtons: Array<{ id: DashboardWorkOrderFilter; label: string }> = [
      { id: 'ativas', label: 'Ativas' },
      { id: 'aberta', label: 'Abertas' },
      { id: 'andamento', label: 'Em andamento' },
      { id: 'concluida', label: 'Prontas' },
      { id: 'todas', label: 'Todas' }
    ];

    return (
      <DashboardDrawer
        isOpen
        onClose={onClose}
        title="Ordens de Serviço"
        subtitle="Acompanhamento de entrada, bancada e retirada"
        icon={<Wrench className="w-4 h-4 text-amber-400" />}
        footer={
          <>
            <span className="text-[11px] text-slate-400">
              {woSummary.items.length === 0
                ? 'Nenhum registro exibido'
                : woSummary.items.length === 1
                  ? '1 registro exibido'
                  : `${woSummary.items.length} registros exibidos`}
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('os', {
                  workOrderStatusFilter: woFilter === 'concluida' ? 'concluida' : 'todas'
                });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition cursor-pointer"
            >
              <span>Abrir módulo de OS</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </>
        }
      >
        {/* Contadores compactos */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <p className="text-[11px] text-slate-400">Abertas</p>
            <p className="text-lg font-black text-white mt-0.5">{woSummary.openCount}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <p className="text-[11px] text-slate-400">Em andamento</p>
            <p className="text-lg font-black text-amber-300 mt-0.5">{woSummary.inProgressCount}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <p className="text-[11px] text-slate-400">Prontas</p>
            <p className="text-lg font-black text-emerald-400 mt-0.5">{woSummary.readyCount}</p>
          </div>
        </div>

        {/* Busca e filtro de situação */}
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={woSearch}
              onChange={(e) => setWoSearch(e.target.value)}
              placeholder="Buscar por OS, cliente ou equipamento..."
              className="normal-case w-full bg-slate-900 border border-slate-800 focus:border-blue-500 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {filterButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setWoFilter(btn.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                  woFilter === btn.id
                    ? 'bg-blue-600/20 text-blue-300 border-blue-500/40'
                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* Lista de OS */}
        {woSummary.items.length === 0 ? (
          <DrawerEmptyState
            title="Nenhuma OS encontrada"
            description="Ajuste os filtros ou a pesquisa para localizar outras ordens de serviço."
          />
        ) : (
          <div className="space-y-2">
            {woSummary.items.map((os) => {
              const rawOs = effectiveWorkOrders.find((item) => item.id === os.id);
              return (
                <div
                  key={os.id}
                  className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-extrabold text-sky-400">OS #{os.number}</span>
                      {renderStatusBadge(os.status)}
                    </div>
                    <p className="text-xs font-semibold text-white truncate">{os.customerName}</p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {[os.brand, os.model].filter(Boolean).join(' ') || os.reportedIssue || 'Equipamento'}
                      {' · '}
                      <span className="text-emerald-400 font-semibold">{formatMoney(os.total)}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onPrintOS && rawOs && (
                      <button
                        type="button"
                        onClick={() => onPrintOS(rawOs)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                        title="Imprimir OS"
                        aria-label={`Imprimir OS ${os.number}`}
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('os', {
                          workOrderId: os.id,
                          workOrderStatusFilter: woFilter === 'concluida' ? 'concluida' : 'todas'
                        });
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-blue-600 text-xs font-semibold text-slate-200 hover:text-white transition cursor-pointer"
                    >
                      Ver OS
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DashboardDrawer>
    );
  }

  // 2. Drawer de Vendas do Dia
  if (activeDrawer.kind === 'today_sales') {
    const hasTotalPermission = canViewReports && typeof metrics?.todaySalesTotal === 'number';
    const dayTotalCount = todaySalesList.length > 0 ? todaySalesList.length : Number(metrics?.todaySalesCount ?? 0);

    return (
      <DashboardDrawer
        isOpen
        onClose={onClose}
        title="Vendas de Hoje"
        subtitle="Operações registradas no PDV na data atual"
        icon={<ShoppingCart className="w-4 h-4 text-emerald-400" />}
        footer={
          <>
            <span className="text-[11px] text-slate-400">
              {dayTotalCount} {dayTotalCount === 1 ? 'venda no dia' : 'vendas no dia'}
            </span>
            {canViewPos && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate('pdv', { pdvTab: 'historico' });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition cursor-pointer"
              >
                <span>Histórico do PDV</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        }
      >
        <div className="grid grid-cols-2 gap-2.5">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <p className="text-[11px] text-slate-400">Quantidade de Vendas</p>
            <p className="text-lg font-black text-white mt-0.5">{dayTotalCount}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <p className="text-[11px] text-slate-400">Total Vendido Hoje</p>
            <p className={`mt-0.5 ${hasTotalPermission ? 'text-lg font-black text-emerald-400' : 'text-xs font-bold uppercase text-slate-500 pt-1.5'}`}>
              {hasTotalPermission ? formatMoney(Number(metrics.todaySalesTotal)) : 'Restrito'}
            </p>
          </div>
        </div>

        {todaySalesList.length === 0 ? (
          <DrawerEmptyState
            title="Nenhuma venda registrada hoje"
            description="As vendas concluídas no caixa aparecerão listadas aqui."
          />
        ) : (
          <div className="space-y-2">
            {todaySalesList.map((sale) => {
              const rawSale = effectiveSales.find((item) => item.id === sale.id);
              return (
                <div
                  key={sale.id}
                  className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-white">Venda #{sale.number}</span>
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                        {sale.paymentMethod}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-1">
                      {sale.itemsCount} {sale.itemsCount === 1 ? 'item' : 'itens'} · {sale.customerName}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-bold text-emerald-400">
                      {formatMoney(sale.total)}
                    </span>
                    {onPrintSale && rawSale && (
                      <button
                        type="button"
                        onClick={() => onPrintSale(rawSale)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                        title="Imprimir cupom"
                        aria-label={`Imprimir venda ${sale.number}`}
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DashboardDrawer>
    );
  }

  // 3. Drawer de Faturamento Mensal
  if (activeDrawer.kind === 'monthly_revenue') {
    const breakdown = monthlyRevenue!;
    const hasItemizedData = breakdown.salesList.length > 0 || breakdown.workOrdersList.length > 0;
    const totalShown = hasItemizedData
      ? breakdown.combinedTotal
      : Number(metrics?.monthRevenueTotal ?? 0);

    return (
      <DashboardDrawer
        isOpen
        onClose={onClose}
        title="Faturamento Mensal"
        subtitle={`Composição do mês (${breakdown.monthKey}) — Vendas e OS entregues`}
        icon={<DollarSign className="w-4 h-4 text-blue-400" />}
        footer={
          <>
            <span className="text-[11px] text-slate-400">Não inclui contratos nem recebíveis</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('relatorios');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition cursor-pointer"
            >
              <span>Abrir Relatório Geral</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </>
        }
      >
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-400">Faturamento Mensal Consolidado</p>
          <p className="text-2xl font-black text-white mt-0.5">{formatMoney(totalShown)}</p>
          <p className="text-[11px] text-slate-400 mt-1">
            Calculado exclusivamente por vendas concluídas e ordens de serviço entregues.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <p className="text-[11px] text-slate-400">Vendas no Mês (PDV)</p>
            <p className="text-base font-black text-emerald-400 mt-0.5">
              {formatMoney(breakdown.salesTotal)}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              {breakdown.salesCount} {breakdown.salesCount === 1 ? 'venda' : 'vendas'}
            </p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <p className="text-[11px] text-slate-400">OS Entregues no Mês</p>
            <p className="text-base font-black text-sky-400 mt-0.5">
              {formatMoney(breakdown.workOrdersTotal)}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              {breakdown.workOrdersCount} {breakdown.workOrdersCount === 1 ? 'OS entregue' : 'OS entregues'}
            </p>
          </div>
        </div>

        {!hasItemizedData ? (
          <DrawerEmptyState
            title="Sem movimentações faturadas no mês"
            description="Vendas concluídas e ordens entregues no mês atual serão detalhadas aqui."
          />
        ) : (
          <div className="space-y-3">
            {breakdown.salesList.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Vendas do Mês ({breakdown.salesList.length})
                </h4>
                <div className="space-y-1.5">
                  {breakdown.salesList.slice(0, 8).map((s) => (
                    <div
                      key={s.id}
                      className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          Venda #{s.number} · {s.customerName}
                        </p>
                        <p className="text-[10px] text-slate-400 uppercase">{s.paymentMethod}</p>
                      </div>
                      <span className="text-xs font-bold text-emerald-400 shrink-0">
                        {formatMoney(s.total)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {breakdown.workOrdersList.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  OS Entregues no Mês ({breakdown.workOrdersList.length})
                </h4>
                <div className="space-y-1.5">
                  {breakdown.workOrdersList.slice(0, 8).map((os) => (
                    <div
                      key={os.id}
                      className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          OS #{os.number} · {os.customerName}
                        </p>
                        <p className="text-[10px] text-slate-400 truncate">
                          {[os.brand, os.model].filter(Boolean).join(' ') || 'Serviço'}
                          {os.deliveredDate ? ` · Entregue ${formatIsoDateBr(os.deliveredDate.slice(0, 10))}` : ''}
                        </p>
                      </div>
                      <span className="text-xs font-bold text-sky-400 shrink-0">
                        {formatMoney(os.total)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </DashboardDrawer>
    );
  }

  // 4. Drawer de Estoque Baixo
  if (activeDrawer.kind === 'low_stock') {
    return (
      <DashboardDrawer
        isOpen
        onClose={onClose}
        title="Produtos com Estoque Baixo"
        subtitle="Itens físicos abaixo ou no limite do estoque mínimo"
        icon={<Package className="w-4 h-4 text-rose-400" />}
        footer={
          <>
            <span className="text-[11px] text-slate-400">
              {lowStockSummary.zeroCount} zerado(s) · {lowStockSummary.criticalCount} crítico(s)
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('produtos', {
                  inventoryStatus: 'ativos',
                  inventorySort: 'criticos_primeiro'
                });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition cursor-pointer"
            >
              <span>Abrir Estoque</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-2.5">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <p className="text-[11px] text-slate-400">Estoque Zerado</p>
            <p className="text-lg font-black text-rose-400 mt-0.5">{lowStockSummary.zeroCount}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
            <p className="text-[11px] text-slate-400">Abaixo / No Mínimo</p>
            <p className="text-lg font-black text-amber-300 mt-0.5">{lowStockSummary.criticalCount}</p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={lowStockSearch}
              onChange={(e) => setLowStockSearch(e.target.value)}
              placeholder="Buscar por nome, código ou marca..."
              className="normal-case w-full bg-slate-900 border border-slate-800 focus:border-rose-500 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none"
            />
          </div>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setOnlyZeroStock(false)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                !onlyZeroStock
                  ? 'bg-rose-600/20 text-rose-300 border-rose-500/40'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              Todos críticos ({lowStockSummary.totalCount})
            </button>
            <button
              type="button"
              onClick={() => setOnlyZeroStock(true)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                onlyZeroStock
                  ? 'bg-rose-600/20 text-rose-300 border-rose-500/40'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              Somente zerados ({lowStockSummary.zeroCount})
            </button>
          </div>
        </div>

        {lowStockSummary.items.length === 0 ? (
          <DrawerEmptyState
            title="Nenhum item crítico encontrado"
            description="Todos os produtos filtrados estão acima do estoque mínimo."
          />
        ) : (
          <div className="space-y-2">
            {lowStockSummary.items.map((item) => (
              <div
                key={item.id}
                className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                        item.condition === 'zerado'
                          ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {item.condition === 'zerado' ? 'Zerado' : 'Crítico'}
                    </span>
                    {item.code && (
                      <span className="text-[10px] font-mono text-slate-400">{item.code}</span>
                    )}
                  </div>
                  <p className="text-xs font-semibold text-white truncate mt-1">{item.name}</p>
                  {item.brand && (
                    <p className="text-[11px] text-slate-400 truncate">{item.brand}</p>
                  )}
                </div>

                <div className="text-right shrink-0">
                  <p className="text-xs font-extrabold text-white">
                    {item.stock} {item.unit}
                  </p>
                  <p className="text-[11px] text-slate-400">Mín.: {item.minStock}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </DashboardDrawer>
    );
  }

  // 5. Drawer de Contratos e Recebíveis
  const canOpenReceivablesModule = canViewExpenses && canViewReceivablesStatus;
  const contractsFilterOptions: Array<{ id: DashboardContractsFilter; label: string }> = [
    { id: 'pendentes', label: 'Pendentes' },
    { id: 'vencidas', label: 'Vencidas' },
    { id: 'em_aberto', label: 'Em aberto' },
    { id: 'todas', label: 'Todas' }
  ];

  const realizedMonthVal =
    typeof metrics?.contractsRealizedMonthTotal === 'number'
      ? metrics.contractsRealizedMonthTotal
      : contractsSummary?.realizedMonthNetTotal ?? 0;

  const openTotalVal =
    typeof metrics?.contractsOpenTotal === 'number'
      ? metrics.contractsOpenTotal
      : contractsSummary?.openTotal ?? 0;

  const overdueTotalVal =
    typeof metrics?.contractsOverdueTotal === 'number'
      ? metrics.contractsOverdueTotal
      : contractsSummary?.overdueTotal ?? 0;

  return (
    <DashboardDrawer
      isOpen
      onClose={onClose}
      title="Contratos e Recebíveis"
      subtitle="Receitas realizadas separadas de pendências e vencimentos"
      icon={<FileCheck2 className="w-4 h-4 text-cyan-400" />}
      footer={
        <>
          <span className="text-[11px] text-slate-400">
            Não somado ao faturamento comercial
          </span>
          {canOpenReceivablesModule ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('despesas', { financialTab: 'contas_receber' });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold transition cursor-pointer"
            >
              <span>Contas a Receber</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          ) : (
            canViewReports && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate('relatorios');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition cursor-pointer"
              >
                <span>Abrir Relatório Geral</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </>
      }
    >
      {/* Bloco separado: Realizado no Mês */}
      {canViewRealized && (
        <div className="bg-slate-900 border border-cyan-500/30 rounded-xl p-3.5 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">
              Recebido no Mês (Realizado)
            </span>
            <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
          </div>
          <p className="text-xl font-black text-cyan-300">
            {formatCurrencyBrl(realizedMonthVal, hideRevenue)}
          </p>
          <p className="text-[11px] text-slate-400">
            Hoje:{' '}
            <strong className="text-slate-200">
              {formatCurrencyBrl(metrics?.contractsRealizedTodayTotal ?? 0, hideRevenue)}
            </strong>
            {(metrics?.contractsRealizedMonthReversalsTotal ?? 0) > 0 && (
              <>
                {' · '}Estornos:{' '}
                <strong className="text-rose-300">
                  {formatCurrencyBrl(metrics?.contractsRealizedMonthReversalsTotal ?? 0, hideRevenue)}
                </strong>
              </>
            )}
          </p>
        </div>
      )}

      {/* Bloco separado: Em aberto & Vencidos (somente com permissão de contas a receber) */}
      {canOpenReceivablesModule && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-slate-400">Em Aberto</p>
                <Clock className="w-3.5 h-3.5 text-blue-400" />
              </div>
              <p className="text-base font-black text-white mt-0.5">
                {formatCurrencyBrl(openTotalVal, hideRevenue)}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                {metrics?.contractsOpenCount ?? contractsSummary?.openCount ?? 0} cobrança(s)
              </p>
            </div>
            <div className="bg-slate-900 border border-rose-500/30 rounded-xl p-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-slate-400">Vencidas</p>
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
              </div>
              <p className="text-base font-black text-rose-400 mt-0.5">
                {formatCurrencyBrl(overdueTotalVal, hideRevenue)}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                {metrics?.contractsOverdueCount ?? contractsSummary?.overdueCount ?? 0} vencida(s)
              </p>
            </div>
          </div>

          {/* Filtros e busca das cobranças */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={contractsSearch}
                onChange={(e) => setContractsSearch(e.target.value)}
                placeholder="Buscar por empresa, contrato ou código..."
                className="normal-case w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {contractsFilterOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setContractsFilter(opt.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                    contractsFilter === opt.id
                      ? 'bg-cyan-600/20 text-cyan-300 border-cyan-500/40'
                      : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {receivablesLoading ? (
            <DrawerLoadingState label="Carregando cobranças de contratos..." />
          ) : receivablesError ? (
            <DrawerErrorState
              message={receivablesError}
              onRetry={() => setReceivablesFetchTrigger((n) => n + 1)}
            />
          ) : !contractsSummary || contractsSummary.filteredReceivables.length === 0 ? (
            <DrawerEmptyState
              title="Nenhuma cobrança encontrada"
              description="Não há títulos contratuais correspondentes ao filtro selecionado."
            />
          ) : (
            <div className="space-y-2">
              {contractsSummary.filteredReceivables.map((r) => {
                const isOverdue = Boolean(
                  r.isOverdue || r.effectiveStatus === 'vencido' || r.status === 'vencido'
                );
                const balance = Number(
                  r.remainingBalance ?? Math.max(0, Number(r.originalAmount || 0) - Number(r.paidAmount || 0))
                );
                return (
                  <div
                    key={r.id}
                    className={`bg-slate-900 border rounded-xl p-3 flex items-center justify-between gap-3 ${
                      isOverdue ? 'border-rose-500/35' : 'border-slate-800'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-white">{r.code}</span>
                        <span
                          className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                            isOverdue
                              ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                              : balance <= 0
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                          }`}
                        >
                          {isOverdue ? 'Vencida' : balance <= 0 ? 'Paga' : 'Em aberto'}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-200 truncate mt-1">
                        {r.currentCompanyName || r.companyNameSnapshot}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {r.contractTitleSnapshot || r.contractCodeSnapshot} · Venc.{' '}
                        {r.dueDate ? formatIsoDateBr(r.dueDate) : '—'}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`text-xs font-extrabold ${isOverdue ? 'text-rose-400' : 'text-white'}`}>
                        {formatCurrencyBrl(balance > 0 ? balance : r.originalAmount, hideRevenue)}
                      </p>
                      <p className="text-[10px] text-slate-400">{r.referenceMonth}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Visão somente realizados (ex: perfil Relatórios sem permissão Financeiro) */}
      {!canOpenReceivablesModule && canViewRealized && (
        <div className="space-y-2">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Pagamentos Confirmados no Mês
          </h4>
          {!contractsSummary || contractsSummary.realizedEvents.length === 0 ? (
            <DrawerEmptyState
              title="Sem recebimentos confirmados no mês"
              description="Eventos financeiros realizados em contratos aparecerão aqui."
            />
          ) : (
            <div className="space-y-1.5">
              {contractsSummary.realizedEvents.slice(0, 10).map((ev) => (
                <div
                  key={ev.eventId}
                  className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {ev.companyNameSnapshot || ev.companyName}
                    </p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {ev.contractTitle} · {ev.effectiveDate ? formatIsoDateBr(ev.effectiveDate) : '—'}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-bold shrink-0 ${
                      ev.eventType === 'estorno' ? 'text-rose-400' : 'text-cyan-300'
                    }`}
                  >
                    {formatCurrencyBrl(ev.amount, hideRevenue)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </DashboardDrawer>
  );
};
