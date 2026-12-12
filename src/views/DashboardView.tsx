import React, { useState } from 'react';
import {
  DollarSign,
  Wrench,
  CheckCircle2,
  AlertTriangle,
  PlusCircle,
  ShoppingCart,
  FileSpreadsheet,
  ChevronRight,
  BarChart3,
  TrendingDown,
  FileCheck2,
  DatabaseBackup,
  Package
} from 'lucide-react';
import {
  WorkOrder,
  Sale,
  Product,
  Receivable,
  DreContractFinancialEvent,
  BackupSettings,
  StoreSettings,
  DashboardMetrics
} from '../types';
import { NavTab } from '../components/Sidebar';
import { formatCurrencyBrl } from '../utils/receivableHelpers';
import {
  DashboardDetailDrawer,
  DashboardDrawerState,
  DashboardNavigateOptions
} from '../components/dashboard/DashboardDetailDrawer';

export type { DashboardNavigateOptions };

interface DashboardViewProps {
  metrics: DashboardMetrics;
  workOrders?: WorkOrder[];
  recentWorkOrders?: WorkOrder[];
  sales?: Sale[];
  recentSales?: Sale[];
  products?: Product[];
  lowStockProducts: Product[];
  contractEvents?: DreContractFinancialEvent[];
  onFetchReceivables?: () => Promise<Receivable[]>;
  backupSettings?: BackupSettings;
  onNavigate: (tab: NavTab, options?: DashboardNavigateOptions) => void;
  onNewOS?: () => void;
  onNewSale?: () => void;
  onNewQuote?: () => void;
  onNewExpense?: () => void;
  canViewWorkOrders?: boolean;
  canViewPos?: boolean;
  canViewQuotes?: boolean;
  canViewInventory?: boolean;
  canViewBackup?: boolean;
  canViewExpenses?: boolean;
  canViewReports?: boolean;
  onQuickBackup?: () => void;
  onPrintOS?: (os: WorkOrder) => void;
  onPrintSale?: (sale: Sale) => void;
  hideRevenue?: boolean;
  onToggleHideRevenue?: () => void;
  storeName?: string;
  storeSettings?: StoreSettings;
}

interface QuickActionItem {
  id: string;
  label: string;
  onClick: () => void;
  icon: React.ReactNode;
  accentClass: string;
}

interface IndicatorCardItem {
  id: string;
  title: string;
  value: string;
  valueClassName: string;
  subtitle: string;
  icon: React.ReactNode;
  iconContainerClass: string;
  onClick?: () => void;
}

interface PendingAlertItem {
  id: string;
  message: string;
  detail?: string;
  actionLabel: string;
  icon: React.ReactNode;
  iconClassName: string;
  onClick: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  metrics,
  workOrders = [],
  recentWorkOrders = [],
  sales = [],
  recentSales = [],
  products = [],
  lowStockProducts = [],
  contractEvents = [],
  onFetchReceivables,
  backupSettings,
  onNavigate,
  onNewOS,
  onNewSale,
  onNewQuote,
  onNewExpense,
  canViewWorkOrders = true,
  canViewPos = true,
  canViewQuotes = true,
  canViewInventory = true,
  canViewBackup = true,
  canViewExpenses = true,
  canViewReports = true,
  onPrintOS,
  onPrintSale,
  hideRevenue = false,
  storeSettings
}) => {
  const [activeDrawer, setActiveDrawer] = useState<DashboardDrawerState | null>(null);

  const openOSCount = Number(metrics?.openOSCount ?? 0);
  const readyOSCount = Number(metrics?.readyOSCount ?? 0);
  const todaySalesCount = Number(metrics?.todaySalesCount ?? 0);
  const lowStockCount = Number(metrics?.lowStockCount ?? lowStockProducts.length ?? 0);

  const canViewContractsRealized = Boolean(metrics?.contractsAccess?.canViewRealized);
  const canViewReceivablesStatus = Boolean(metrics?.contractsAccess?.canViewReceivablesStatus);
  const hasContractsAccess = canViewContractsRealized || canViewReceivablesStatus;

  // A. Ações Rápidas (exibir somente quando o usuário possuir permissão e ação)
  const quickActions: QuickActionItem[] = [
    ...(canViewWorkOrders && onNewOS
      ? [
          {
            id: 'nova-os',
            label: 'Nova OS',
            onClick: onNewOS,
            icon: <PlusCircle className="w-4 h-4" />,
            accentClass: 'bg-blue-600/15 text-blue-400 border-blue-500/25'
          }
        ]
      : []),
    ...(canViewPos && onNewSale
      ? [
          {
            id: 'venda-balcao',
            label: 'Venda Balcão',
            onClick: onNewSale,
            icon: <ShoppingCart className="w-4 h-4" />,
            accentClass: 'bg-emerald-600/15 text-emerald-400 border-emerald-500/25'
          }
        ]
      : []),
    ...(canViewQuotes && onNewQuote
      ? [
          {
            id: 'novo-orcamento',
            label: 'Novo Orçamento',
            onClick: onNewQuote,
            icon: <FileSpreadsheet className="w-4 h-4" />,
            accentClass: 'bg-purple-600/15 text-purple-400 border-purple-500/25'
          }
        ]
      : []),
    ...(canViewExpenses && onNewExpense
      ? [
          {
            id: 'inserir-gasto',
            label: 'Inserir Gasto',
            onClick: onNewExpense,
            icon: <TrendingDown className="w-4 h-4" />,
            accentClass: 'bg-rose-600/15 text-rose-400 border-rose-500/25'
          }
        ]
      : [])
  ];

  // B. Indicadores Principais (máximo 4 cartões compactos; cliques abrem Drawers detalhados)
  const hasTodaySalesTotal = canViewReports && typeof metrics?.todaySalesTotal === 'number';
  const hasMonthRevenueTotal = canViewReports && typeof metrics?.monthRevenueTotal === 'number';

  const getContractsCardConfig = (): IndicatorCardItem | null => {
    if (!hasContractsAccess) return null;

    let value = 'Restrito';
    let valueClassName = 'text-sm font-bold text-slate-500 uppercase tracking-wider mt-1.5';
    let subtitle = 'Indicador contratual protegido';

    if (canViewContractsRealized && typeof metrics?.contractsRealizedMonthTotal === 'number') {
      const monthTotal = metrics.contractsRealizedMonthTotal;
      value = formatCurrencyBrl(monthTotal, hideRevenue);
      valueClassName = `text-xl sm:text-2xl font-black tracking-tight mt-1 ${
        monthTotal < 0 && !hideRevenue ? 'text-rose-400' : 'text-white'
      }`;
      if (canViewReceivablesStatus) {
        const overdueCount = Number(metrics?.contractsOverdueCount ?? 0);
        const openTotal = metrics?.contractsOpenTotal;
        subtitle =
          overdueCount > 0
            ? `${overdueCount} ${overdueCount === 1 ? 'cobrança vencida' : 'cobranças vencidas'}`
            : `Em aberto: ${
                typeof openTotal === 'number' ? formatCurrencyBrl(openTotal, hideRevenue) : '—'
              }`;
      } else {
        const todayTotal = typeof metrics?.contractsRealizedTodayTotal === 'number' ? metrics.contractsRealizedTodayTotal : 0;
        subtitle = `Hoje: ${formatCurrencyBrl(todayTotal, hideRevenue)}`;
      }
    } else if (canViewReceivablesStatus && typeof metrics?.contractsOpenTotal === 'number') {
      const overdueCount = Number(metrics?.contractsOverdueCount ?? 0);
      const openCount = Number(metrics?.contractsOpenCount ?? 0);
      value = formatCurrencyBrl(metrics.contractsOpenTotal, hideRevenue);
      valueClassName = 'text-xl sm:text-2xl font-black tracking-tight text-white mt-1';
      subtitle =
        overdueCount > 0
          ? `${overdueCount} vencida(s) · ${openCount} em aberto`
          : `${openCount} cobrança(s) em aberto`;
    }

    return {
      id: 'contratos-recebiveis',
      title: 'Contratos e Recebíveis',
      value,
      valueClassName,
      subtitle,
      icon: <FileCheck2 className="w-4 h-4" />,
      iconContainerClass: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
      onClick: () =>
        setActiveDrawer({
          kind: 'contracts_receivables',
          contractsFilter: 'pendentes'
        })
    };
  };

  const indicatorCards: IndicatorCardItem[] = [];

  if (canViewWorkOrders) {
    indicatorCards.push({
      id: 'operacao-os',
      title: 'Operação OS',
      value: String(openOSCount),
      valueClassName: 'text-xl sm:text-2xl font-black tracking-tight text-white mt-1',
      subtitle:
        readyOSCount > 0
          ? `${readyOSCount} ${readyOSCount === 1 ? 'pronta para retirada' : 'prontas para retirada'}`
          : 'Ordens em andamento',
      icon: <Wrench className="w-4 h-4" />,
      iconContainerClass: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
      onClick: () =>
        setActiveDrawer({
          kind: 'work_orders',
          workOrderFilter: 'ativas'
        })
    });
  }

  if (canViewPos || canViewReports) {
    indicatorCards.push({
      id: 'vendas-hoje',
      title: 'Vendas Hoje',
      value: hasTodaySalesTotal
        ? formatCurrencyBrl(metrics.todaySalesTotal, hideRevenue)
        : 'Restrito',
      valueClassName: hasTodaySalesTotal
        ? 'text-xl sm:text-2xl font-black tracking-tight text-white mt-1'
        : 'text-sm font-bold text-slate-500 uppercase tracking-wider mt-1.5',
      subtitle: `${todaySalesCount} ${todaySalesCount === 1 ? 'venda realizada' : 'vendas realizadas'}`,
      icon: <ShoppingCart className="w-4 h-4" />,
      iconContainerClass: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
      onClick: () => setActiveDrawer({ kind: 'today_sales' })
    });
  }

  indicatorCards.push({
    id: 'faturamento-mensal',
    title: 'Faturamento Mensal',
    value: hasMonthRevenueTotal
      ? formatCurrencyBrl(metrics.monthRevenueTotal, hideRevenue)
      : 'Restrito',
    valueClassName: hasMonthRevenueTotal
      ? 'text-xl sm:text-2xl font-black tracking-tight text-white mt-1'
      : 'text-sm font-bold text-slate-500 uppercase tracking-wider mt-1.5',
    subtitle: hasMonthRevenueTotal ? 'Vendas + OS entregues' : 'Indicador financeiro protegido',
    icon: <DollarSign className="w-4 h-4" />,
    iconContainerClass: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
    onClick: canViewReports ? () => setActiveDrawer({ kind: 'monthly_revenue' }) : undefined
  });

  const contractsCard = getContractsCardConfig();
  if (contractsCard && indicatorCards.length < 4) {
    indicatorCards.push(contractsCard);
  }

  const gridColsClass =
    indicatorCards.length >= 4
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
      : indicatorCards.length === 3
        ? 'grid-cols-1 sm:grid-cols-3'
        : indicatorCards.length === 2
          ? 'grid-cols-1 sm:grid-cols-2'
          : 'grid-cols-1 sm:max-w-sm';

  // C. Pendências e Atenção (abrem o Drawer correspondente ou módulo autorizado)
  const pendingAlerts: PendingAlertItem[] = [];

  if (canViewWorkOrders && readyOSCount > 0) {
    pendingAlerts.push({
      id: 'os-prontas',
      message: `${readyOSCount} ${readyOSCount === 1 ? 'OS pronta para retirada' : 'OS prontas para retirada'}`,
      detail: 'Equipamentos concluídos aguardando entrega',
      actionLabel: 'Listar OS',
      icon: <CheckCircle2 className="w-4 h-4" />,
      iconClassName: 'text-emerald-400 bg-emerald-500/10',
      onClick: () =>
        setActiveDrawer({
          kind: 'work_orders',
          workOrderFilter: 'concluida'
        })
    });
  }

  if (canViewInventory && lowStockCount > 0) {
    const productPreview = (lowStockProducts || [])
      .slice(0, 2)
      .map((p) => p?.name)
      .filter(Boolean)
      .join(', ');
    pendingAlerts.push({
      id: 'estoque-baixo',
      message: `${lowStockCount} ${lowStockCount === 1 ? 'produto com estoque baixo' : 'produtos com estoque baixo'}`,
      detail: productPreview || 'Itens abaixo do estoque mínimo',
      actionLabel: 'Ver Itens',
      icon: <Package className="w-4 h-4" />,
      iconClassName: 'text-rose-400 bg-rose-500/10',
      onClick: () => setActiveDrawer({ kind: 'low_stock' })
    });
  }

  const overdueCount = Number(metrics?.contractsOverdueCount ?? 0);
  if (canViewExpenses && canViewReceivablesStatus && overdueCount > 0) {
    const overdueTotalText =
      typeof metrics?.contractsOverdueTotal === 'number'
        ? formatCurrencyBrl(metrics.contractsOverdueTotal, hideRevenue)
        : null;
    pendingAlerts.push({
      id: 'cobrancas-vencidas',
      message: `${overdueCount} ${overdueCount === 1 ? 'cobrança vencida' : 'cobranças vencidas'}${
        overdueTotalText ? ` · ${overdueTotalText}` : ''
      }`,
      detail: 'Contratos aguardando regularização',
      actionLabel: 'Ver Vencidas',
      icon: <AlertTriangle className="w-4 h-4" />,
      iconClassName: 'text-amber-400 bg-amber-500/10',
      onClick: () =>
        setActiveDrawer({
          kind: 'contracts_receivables',
          contractsFilter: 'vencidas'
        })
    });
  }

  if (canViewBackup && backupSettings && backupSettings.lastBackupStatus !== 'sucesso') {
    pendingAlerts.push({
      id: 'backup-pendente',
      message: 'Backup diário pendente',
      detail: 'Execute ou verifique a cópia de segurança do sistema',
      actionLabel: 'Abrir Backup',
      icon: <DatabaseBackup className="w-4 h-4" />,
      iconClassName: 'text-rose-400 bg-rose-500/10',
      onClick: () => onNavigate('backup')
    });
  }

  return (
    <div className="space-y-5 sm:space-y-6 max-w-full min-w-0">
      {/* A. Barra Compacta de Ações Rápidas */}
      {quickActions.length > 0 && (
        <section aria-label="Ações rápidas" className="min-w-0">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
            {quickActions.map((action) => (
              <button
                key={action.id}
                type="button"
                onClick={action.onClick}
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 hover:bg-slate-800/70 transition text-left cursor-pointer active:scale-[0.99] min-w-0"
              >
                <span className={`p-1.5 rounded-lg border shrink-0 ${action.accentClass}`}>
                  {action.icon}
                </span>
                <span className="text-xs font-semibold text-white truncate">{action.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* B. Indicadores Principais */}
      <section aria-label="Indicadores principais" className="space-y-3 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Indicadores Principais
          </h3>
          {canViewReports && (
            <button
              type="button"
              onClick={() => onNavigate('relatorios')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white bg-slate-900 border border-slate-800 hover:border-slate-700 transition shrink-0 cursor-pointer"
              title="Abrir Relatório de Faturamento Geral"
            >
              <BarChart3 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span>Relatório Geral</span>
            </button>
          )}
        </div>

        <div className={`grid ${gridColsClass} gap-3`}>
          {indicatorCards.map((card) => {
            const inner = (
              <div className="flex items-start justify-between gap-3 min-w-0">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-slate-400 truncate">{card.title}</p>
                  <h3 className={`${card.valueClassName} truncate`}>{card.value}</h3>
                  <p className="text-[11px] text-slate-400 mt-1.5 truncate">{card.subtitle}</p>
                </div>
                <div className={`p-2 rounded-lg border shrink-0 ${card.iconContainerClass}`}>
                  {card.icon}
                </div>
              </div>
            );

            if (card.onClick) {
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={card.onClick}
                  className="w-full text-left bg-slate-900 border border-slate-800 hover:border-slate-700 hover:bg-slate-900/90 p-4 rounded-xl transition cursor-pointer min-w-0"
                >
                  {inner}
                </button>
              );
            }

            return (
              <div
                key={card.id}
                className="w-full bg-slate-900 border border-slate-800 p-4 rounded-xl min-w-0"
              >
                {inner}
              </div>
            );
          })}
        </div>
      </section>

      {/* C. Pendências e Atenção */}
      <section aria-label="Pendências e atenção" className="space-y-3 min-w-0">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
          Pendências e Atenção
        </h3>

        {pendingAlerts.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs text-slate-400">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Tudo em dia no momento</span>
          </div>
        ) : (
          <div className="bg-slate-900 border border-slate-800 rounded-xl divide-y divide-slate-800/80 overflow-hidden">
            {pendingAlerts.map((alert) => (
              <button
                key={alert.id}
                type="button"
                onClick={alert.onClick}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-800/50 transition text-left cursor-pointer min-w-0"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className={`p-1.5 rounded-lg shrink-0 ${alert.iconClassName}`}>
                    {alert.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white leading-snug break-words">{alert.message}</p>
                    {alert.detail && (
                      <p className="text-[11px] text-slate-400 leading-snug break-words mt-0.5">{alert.detail}</p>
                    )}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 shrink-0">
                  <span className="hidden xs:inline sm:inline">{alert.actionLabel}</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Drawer Lateral de Detalhamento Sob Demanda */}
      <DashboardDetailDrawer
        activeDrawer={activeDrawer}
        onClose={() => setActiveDrawer(null)}
        metrics={metrics}
        workOrders={canViewWorkOrders ? workOrders : []}
        recentWorkOrders={canViewWorkOrders ? recentWorkOrders : []}
        sales={canViewPos || canViewReports ? sales : []}
        recentSales={canViewPos || canViewReports ? recentSales : []}
        products={canViewInventory ? products : []}
        lowStockProducts={canViewInventory ? lowStockProducts : []}
        contractEvents={canViewContractsRealized ? contractEvents : []}
        onFetchReceivables={canViewExpenses && canViewReceivablesStatus ? onFetchReceivables : undefined}
        onNavigate={onNavigate}
        onPrintOS={canViewWorkOrders ? onPrintOS : undefined}
        onPrintSale={canViewPos || canViewReports ? onPrintSale : undefined}
        canViewWorkOrders={canViewWorkOrders}
        canViewPos={canViewPos}
        canViewInventory={canViewInventory}
        canViewExpenses={canViewExpenses}
        canViewReports={canViewReports}
        hideRevenue={hideRevenue}
        storeSettings={storeSettings}
      />
    </div>
  );
};
