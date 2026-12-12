import {
  WorkOrder,
  Sale,
  Product,
  Receivable,
  DreContractFinancialEvent
} from '../../types';
import {
  getLocalDateStr,
  getLocalMonthStr,
  resolveReportDateIso
} from '../../utils/reportHelpers';
import { getProductStockCondition } from '../inventory/inventoryHelpers';
import { fromCents, toCents } from '../../utils/receivableHelpers';

export const WORK_ORDER_OPEN_STATUS = 'aberta';
export const WORK_ORDER_IN_PROGRESS_STATUSES = new Set([
  'analise',
  'orcamento',
  'aprovada',
  'manutencao',
  'aguardando_peca'
]);
export const WORK_ORDER_READY_STATUS = 'concluida';

export type DashboardWorkOrderFilter = 'ativas' | 'aberta' | 'andamento' | 'concluida' | 'todas';
export type DashboardContractsFilter = 'pendentes' | 'vencidas' | 'em_aberto' | 'todas';

export interface SafeWorkOrderSummary {
  id: string;
  number: number;
  status: string;
  customerName: string;
  equipmentType: string;
  brand: string;
  model: string;
  reportedIssue: string;
  total: number;
  entryDate?: string;
  deliveredDate?: string;
}

export interface SafeSaleSummary {
  id: string;
  number: number;
  customerName: string;
  paymentMethod: string;
  itemsCount: number;
  total: number;
  createdAt: string;
  status?: string;
}

export interface SafeLowStockItem {
  id: string;
  code: string;
  name: string;
  brand: string;
  unit: string;
  stock: number;
  minStock: number;
  deficit: number;
  condition: 'zerado' | 'critico';
}

function getWorkOrderTimestamp(os: WorkOrder): number {
  const raw = os.entryDate || (os as any).createdAt || 0;
  const ts = new Date(raw).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

export function sanitizeWorkOrderSummary(os: WorkOrder): SafeWorkOrderSummary {
  return {
    id: os.id,
    number: Number(os.number || 0),
    status: String(os.status || 'aberta'),
    customerName: String(os.customerName || 'CLIENTE NÃO INFORMADO'),
    equipmentType: String(os.equipmentType || 'outro'),
    brand: String(os.brand || ''),
    model: String(os.model || ''),
    reportedIssue: String(os.reportedIssue || ''),
    total: Number(os.total || 0),
    entryDate: os.entryDate || (os as any).createdAt,
    deliveredDate: os.deliveredDate
  };
}

export function filterDashboardWorkOrders(
  workOrders: WorkOrder[] = [],
  options: { filter?: DashboardWorkOrderFilter; search?: string } = {}
) {
  const list = Array.isArray(workOrders) ? workOrders : [];
  const filter = options.filter || 'ativas';
  const query = String(options.search || '').trim().toLowerCase();

  let openCount = 0;
  let inProgressCount = 0;
  let readyCount = 0;

  for (const os of list) {
    if (!os) continue;
    if (os.status === WORK_ORDER_OPEN_STATUS) openCount += 1;
    else if (WORK_ORDER_IN_PROGRESS_STATUSES.has(os.status)) inProgressCount += 1;
    else if (os.status === WORK_ORDER_READY_STATUS) readyCount += 1;
  }

  const matchesFilter = (os: WorkOrder): boolean => {
    switch (filter) {
      case 'aberta':
        return os.status === WORK_ORDER_OPEN_STATUS;
      case 'andamento':
        return WORK_ORDER_IN_PROGRESS_STATUSES.has(os.status);
      case 'concluida':
        return os.status === WORK_ORDER_READY_STATUS;
      case 'ativas':
        return (
          os.status === WORK_ORDER_OPEN_STATUS ||
          WORK_ORDER_IN_PROGRESS_STATUSES.has(os.status) ||
          os.status === WORK_ORDER_READY_STATUS
        );
      case 'todas':
      default:
        return true;
    }
  };

  const matchesSearch = (os: WorkOrder): boolean => {
    if (!query) return true;
    return (
      String(os.number || '').toLowerCase().includes(query) ||
      String(os.customerName || '').toLowerCase().includes(query) ||
      String(os.brand || '').toLowerCase().includes(query) ||
      String(os.model || '').toLowerCase().includes(query) ||
      String(os.reportedIssue || '').toLowerCase().includes(query)
    );
  };

  const INACTIVE_STATUSES = new Set(['entregue', 'sem_reparo', 'cancelada', 'descarte']);
  const items = list
    .filter((os) => os && matchesFilter(os) && matchesSearch(os))
    .sort((a, b) => {
      const aReady = a.status === WORK_ORDER_READY_STATUS ? 0 : INACTIVE_STATUSES.has(a.status) ? 2 : 1;
      const bReady = b.status === WORK_ORDER_READY_STATUS ? 0 : INACTIVE_STATUSES.has(b.status) ? 2 : 1;
      if (aReady !== bReady) return aReady - bReady;
      const diff = getWorkOrderTimestamp(b) - getWorkOrderTimestamp(a);
      if (diff !== 0) return diff;
      return Number(b.number || 0) - Number(a.number || 0);
    })
    .map(sanitizeWorkOrderSummary);

  return {
    openCount,
    inProgressCount,
    readyCount,
    totalActiveCount: openCount + inProgressCount + readyCount,
    items
  };
}

export function sanitizeSaleSummary(sale: Sale): SafeSaleSummary {
  return {
    id: sale.id,
    number: Number(sale.number || 0),
    customerName: String(sale.customerName || 'Balcão'),
    paymentMethod: String(sale.paymentMethod || 'dinheiro'),
    itemsCount: Array.isArray(sale.items) ? sale.items.length : 0,
    total: Number(sale.total || 0),
    createdAt: String(sale.createdAt || ''),
    status: sale.status
  };
}

export function getTodaySalesForDrawer(
  sales: Sale[] = [],
  asOfDateIso: string = getLocalDateStr(new Date())
): SafeSaleSummary[] {
  const list = Array.isArray(sales) ? sales : [];
  return list
    .filter((s) => {
      if (!s || s.status === 'cancelada' || !s.createdAt) return false;
      return resolveReportDateIso(s.createdAt) === asOfDateIso;
    })
    .sort((a, b) => {
      const diff = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      if (diff !== 0) return diff;
      return Number(b.number || 0) - Number(a.number || 0);
    })
    .map(sanitizeSaleSummary);
}

export function computeMonthlyRevenueBreakdown(
  sales: Sale[] = [],
  workOrders: WorkOrder[] = [],
  asOfMonth: string = getLocalMonthStr(new Date())
) {
  const validSales = (Array.isArray(sales) ? sales : [])
    .filter((s) => {
      if (!s || s.status === 'cancelada' || !s.createdAt) return false;
      const iso = resolveReportDateIso(s.createdAt);
      return Boolean(iso && iso.startsWith(asOfMonth));
    })
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

  const deliveredWorkOrders = (Array.isArray(workOrders) ? workOrders : [])
    .filter((os) => {
      if (!os || os.status !== 'entregue' || !os.deliveredDate) return false;
      const iso = resolveReportDateIso(os.deliveredDate);
      return Boolean(iso && iso.startsWith(asOfMonth));
    })
    .sort(
      (a, b) =>
        new Date(b.deliveredDate || b.entryDate || 0).getTime() -
        new Date(a.deliveredDate || a.entryDate || 0).getTime()
    );

  const salesCents = validSales.reduce((acc, s) => acc + toCents(s.total), 0);
  const workOrdersCents = deliveredWorkOrders.reduce((acc, os) => acc + toCents(os.total), 0);

  return {
    monthKey: asOfMonth,
    salesTotal: fromCents(salesCents),
    salesCount: validSales.length,
    workOrdersTotal: fromCents(workOrdersCents),
    workOrdersCount: deliveredWorkOrders.length,
    combinedTotal: fromCents(salesCents + workOrdersCents),
    salesList: validSales.map(sanitizeSaleSummary),
    workOrdersList: deliveredWorkOrders.map(sanitizeWorkOrderSummary)
  };
}

export function filterLowStockForDrawer(
  products: Product[] = [],
  fallbackLowStockProducts: Product[] = [],
  options: { search?: string; onlyZero?: boolean } = {}
): { totalCount: number; zeroCount: number; criticalCount: number; items: SafeLowStockItem[] } {
  const source =
    Array.isArray(products) && products.length > 0
      ? products
      : Array.isArray(fallbackLowStockProducts)
        ? fallbackLowStockProducts
        : [];
  const query = String(options.search || '').trim().toLowerCase();

  const allLowStock: SafeLowStockItem[] = [];
  for (const p of source) {
    if (!p || p.isActive === false || p.category === 'mao_de_obra') continue;
    const cond = getProductStockCondition(p);
    if (cond !== 'zerado' && cond !== 'critico') continue;
    const stock = Number(p.stock ?? 0);
    const minStock = Number(p.minStock ?? 0);
    allLowStock.push({
      id: p.id,
      code: String(p.code || ''),
      name: String(p.name || 'PRODUTO'),
      brand: String(p.brand || ''),
      unit: String(p.unit || 'UN'),
      stock,
      minStock,
      deficit: Math.max(0, minStock - stock),
      condition: cond
    });
  }

  allLowStock.sort((a, b) => {
    if (a.condition !== b.condition) return a.condition === 'zerado' ? -1 : 1;
    if (b.deficit !== a.deficit) return b.deficit - a.deficit;
    if (a.stock !== b.stock) return a.stock - b.stock;
    return a.name.localeCompare(b.name, 'pt-BR');
  });

  const zeroCount = allLowStock.filter((i) => i.condition === 'zerado').length;
  const criticalCount = allLowStock.filter((i) => i.condition === 'critico').length;

  const items = allLowStock.filter((item) => {
    if (options.onlyZero && item.condition !== 'zerado') return false;
    if (!query) return true;
    return (
      item.name.toLowerCase().includes(query) ||
      item.code.toLowerCase().includes(query) ||
      item.brand.toLowerCase().includes(query)
    );
  });

  return {
    totalCount: allLowStock.length,
    zeroCount,
    criticalCount,
    items
  };
}

export function summarizeContractsForDrawer({
  receivables = [],
  contractEvents = [],
  canViewRealized,
  canViewReceivablesStatus,
  filter = 'pendentes',
  search = '',
  asOfMonth = getLocalMonthStr(new Date())
}: {
  receivables?: Receivable[];
  contractEvents?: DreContractFinancialEvent[];
  canViewRealized: boolean;
  canViewReceivablesStatus: boolean;
  filter?: DashboardContractsFilter;
  search?: string;
  asOfMonth?: string;
}) {
  const query = String(search || '').trim().toLowerCase();

  let realizedEvents: DreContractFinancialEvent[] = [];
  let realizedMonthReceiptsTotal: number | null = null;
  let realizedMonthReversalsTotal: number | null = null;
  let realizedMonthNetTotal: number | null = null;

  if (canViewRealized) {
    const monthEvents = (Array.isArray(contractEvents) ? contractEvents : [])
      .filter((ev) => ev && String(ev.effectiveDate || '').startsWith(asOfMonth))
      .sort((a, b) => String(b.effectiveDate || '').localeCompare(String(a.effectiveDate || '')));

    let recCents = 0;
    let revCents = 0;
    for (const ev of monthEvents) {
      const amtCents = toCents(ev.amount);
      if (ev.eventType === 'estorno' || amtCents < 0) {
        revCents += Math.abs(amtCents);
      } else {
        recCents += amtCents;
      }
    }
    realizedMonthReceiptsTotal = fromCents(recCents);
    realizedMonthReversalsTotal = fromCents(revCents);
    realizedMonthNetTotal = fromCents(recCents - revCents);

    realizedEvents = query
      ? monthEvents.filter(
          (ev) =>
            String(ev.companyNameSnapshot || ev.companyName || '').toLowerCase().includes(query) ||
            String(ev.contractCode || '').toLowerCase().includes(query) ||
            String(ev.contractTitle || '').toLowerCase().includes(query) ||
            String(ev.receivableCode || '').toLowerCase().includes(query)
        )
      : monthEvents;
  }

  let filteredReceivables: Receivable[] = [];
  let overdueCount = 0;
  let openCount = 0;
  let overdueCents = 0;
  let openCents = 0;

  if (canViewReceivablesStatus) {
    const activeReceivables = (Array.isArray(receivables) ? receivables : []).filter(
      (r) => r && r.status !== 'cancelado'
    );

    for (const r of activeReceivables) {
      const remaining = Number(r.remainingBalance ?? Math.max(0, Number(r.originalAmount || 0) - Number(r.paidAmount || 0)));
      const remCents = Math.max(0, toCents(remaining));
      const isOverdue = Boolean(r.isOverdue || r.effectiveStatus === 'vencido' || r.status === 'vencido');
      if (remCents > 0) {
        openCount += 1;
        openCents += remCents;
        if (isOverdue) {
          overdueCount += 1;
          overdueCents += remCents;
        }
      }
    }

    filteredReceivables = activeReceivables
      .filter((r) => {
        const remaining = Number(r.remainingBalance ?? Math.max(0, Number(r.originalAmount || 0) - Number(r.paidAmount || 0)));
        const isOverdue = Boolean(r.isOverdue || r.effectiveStatus === 'vencido' || r.status === 'vencido');
        if (filter === 'vencidas' && !(isOverdue && remaining > 0)) return false;
        if (filter === 'em_aberto' && !(remaining > 0 && !isOverdue)) return false;
        if (filter === 'pendentes' && remaining <= 0) return false;
        if (!query) return true;
        return (
          String(r.code || '').toLowerCase().includes(query) ||
          String(r.currentCompanyName || r.companyNameSnapshot || '').toLowerCase().includes(query) ||
          String(r.contractCodeSnapshot || '').toLowerCase().includes(query) ||
          String(r.contractTitleSnapshot || '').toLowerCase().includes(query)
        );
      })
      .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
  }

  return {
    realizedEvents,
    realizedMonthReceiptsTotal,
    realizedMonthReversalsTotal,
    realizedMonthNetTotal,
    filteredReceivables,
    overdueCount,
    openCount,
    overdueTotal: canViewReceivablesStatus ? fromCents(overdueCents) : null,
    openTotal: canViewReceivablesStatus ? fromCents(openCents) : null
  };
}
