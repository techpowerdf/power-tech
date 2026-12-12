import type { StockMovement, StockMovementType } from '../../types';

export type HistoryTypeFilter =
  | 'todos'
  | 'estornos'
  | StockMovementType;

export type HistoryOriginFilter =
  | 'todos'
  | 'manual'
  | 'work_order'
  | 'sale'
  | 'outras';

export type HistoryPeriodFilter =
  | 'todos'
  | 'hoje'
  | '7dias'
  | '30dias'
  | 'personalizado';

export type HistorySortOption =
  | 'mais_recentes'
  | 'mais_antigos'
  | 'maior_qtd'
  | 'menor_qtd';

export interface HistoryFilterCriteria {
  searchTerm: string;
  typeFilter: HistoryTypeFilter;
  originFilter: HistoryOriginFilter;
  periodFilter: HistoryPeriodFilter;
  startDate?: string;
  endDate?: string;
  sortBy?: HistorySortOption;
  referenceNow?: Date;
}

export interface HistoryOption<T extends string = string> {
  value: T;
  label: string;
}

export const MOVEMENT_TYPE_LABELS: Record<StockMovementType, string> = {
  entrada_manual: 'Entrada manual',
  ajuste_positivo: 'Ajuste positivo',
  ajuste_negativo: 'Ajuste negativo',
  saida_os: 'Saída por OS',
  estorno_os: 'Estorno de OS',
  saida_venda: 'Saída por venda',
  estorno_venda: 'Estorno de venda',
  perda_avaria: 'Perda / Avaria',
  ajuste_edicao_cadastro: 'Ajuste de cadastro'
};

export const MOVEMENT_ORIGIN_LABELS: Record<StockMovement['referenceType'], string> = {
  manual: 'Manual',
  work_order: 'Ordem de Serviço',
  sale: 'Venda / PDV',
  quote_conversion: 'Conversão de Orçamento',
  product_edit: 'Edição de Cadastro'
};

export const HISTORY_TYPE_FILTER_OPTIONS: readonly HistoryOption<HistoryTypeFilter>[] = [
  { value: 'todos', label: 'Todos os tipos' },
  { value: 'entrada_manual', label: 'Entrada manual' },
  { value: 'ajuste_positivo', label: 'Ajuste positivo' },
  { value: 'ajuste_negativo', label: 'Ajuste negativo' },
  { value: 'saida_os', label: 'Saída por OS' },
  { value: 'saida_venda', label: 'Saída por venda' },
  { value: 'estornos', label: 'Estornos (OS e Venda)' },
  { value: 'estorno_os', label: 'Estorno de OS' },
  { value: 'estorno_venda', label: 'Estorno de venda' },
  { value: 'perda_avaria', label: 'Perda / Avaria' },
  { value: 'ajuste_edicao_cadastro', label: 'Ajuste de cadastro' }
];

export const HISTORY_ORIGIN_FILTER_OPTIONS: readonly HistoryOption<HistoryOriginFilter>[] = [
  { value: 'todos', label: 'Todas as origens' },
  { value: 'manual', label: 'Manual' },
  { value: 'work_order', label: 'Ordem de Serviço' },
  { value: 'sale', label: 'Venda / PDV' },
  { value: 'outras', label: 'Outras origens' }
];

export const HISTORY_PERIOD_FILTER_OPTIONS: readonly HistoryOption<HistoryPeriodFilter>[] = [
  { value: 'todos', label: 'Todo o período' },
  { value: 'hoje', label: 'Hoje' },
  { value: '7dias', label: 'Últimos 7 dias' },
  { value: '30dias', label: 'Últimos 30 dias' },
  { value: 'personalizado', label: 'Personalizado' }
];

export const HISTORY_SORT_OPTIONS: readonly HistoryOption<HistorySortOption>[] = [
  { value: 'mais_recentes', label: 'Mais recentes primeiro' },
  { value: 'mais_antigos', label: 'Mais antigos primeiro' },
  { value: 'maior_qtd', label: 'Maior quantidade' },
  { value: 'menor_qtd', label: 'Menor quantidade' }
];

export const HISTORY_PAGE_SIZE_OPTIONS: readonly number[] = [25, 50, 100];

export function formatMovementTypeLabel(type?: string | null): string {
  if (!type) return 'Movimentação';
  if (type in MOVEMENT_TYPE_LABELS) {
    return MOVEMENT_TYPE_LABELS[type as StockMovementType];
  }
  return 'Outra movimentação';
}

export function formatMovementOriginLabel(origin?: string | null): string {
  if (!origin) return 'Sistema';
  if (origin in MOVEMENT_ORIGIN_LABELS) {
    return MOVEMENT_ORIGIN_LABELS[origin as StockMovement['referenceType']];
  }
  return 'Outra origem';
}

export function getMovementTypeBadgeClasses(
  type?: string | null,
  direction?: 'in' | 'out' | null
): string {
  if (type === 'entrada_manual' || type === 'ajuste_positivo') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  }
  if (type === 'estorno_os' || type === 'estorno_venda') {
    return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
  }
  if (type === 'saida_os' || type === 'saida_venda') {
    return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  }
  if (type === 'ajuste_negativo' || type === 'perda_avaria') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
  if (direction === 'in') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  }
  if (direction === 'out') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
  return 'bg-slate-800 text-slate-300 border-slate-700';
}

export function formatMovementQuantityBR(value: unknown): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4
  });
}

export function formatSignedMovementQuantity(movement: Pick<StockMovement, 'direction' | 'quantity'>): string {
  const sign = movement.direction === 'out' ? '-' : '+';
  return `${sign}${formatMovementQuantityBR(Math.abs(Number(movement.quantity ?? 0)))}`;
}

export function formatMovementDateTimeBR(isoDate?: string | null): string {
  if (!isoDate) return '-';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return '-';
  return parsed.toLocaleString('pt-BR');
}

function parseLocalDateBoundary(dateStr: string | undefined, endOfDay: boolean): number | null {
  const raw = String(dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [yStr, mStr, dStr] = raw.split('-');
  const year = Number(yStr);
  const month = Number(mStr) - 1;
  const day = Number(dStr);
  const date = endOfDay
    ? new Date(year, month, day, 23, 59, 59, 999)
    : new Date(year, month, day, 0, 0, 0, 0);
  const ts = date.getTime();
  return Number.isNaN(ts) ? null : ts;
}

function matchesPeriodFilter(
  createdAt: string | undefined,
  periodFilter: HistoryPeriodFilter,
  startDate: string | undefined,
  endDate: string | undefined,
  referenceNow: Date
): boolean {
  if (periodFilter === 'todos') return true;
  if (!createdAt) return false;
  const ts = new Date(createdAt).getTime();
  if (Number.isNaN(ts)) return false;

  if (periodFilter === 'personalizado') {
    const startMs = parseLocalDateBoundary(startDate, false);
    const endMs = parseLocalDateBoundary(endDate, true);
    if (startMs !== null && ts < startMs) return false;
    if (endMs !== null && ts > endMs) return false;
    return true;
  }

  const endToday = new Date(
    referenceNow.getFullYear(),
    referenceNow.getMonth(),
    referenceNow.getDate(),
    23,
    59,
    59,
    999
  ).getTime();

  const daysOffset = periodFilter === 'hoje' ? 0 : periodFilter === '7dias' ? 6 : 29;
  const startWindow = new Date(
    referenceNow.getFullYear(),
    referenceNow.getMonth(),
    referenceNow.getDate() - daysOffset,
    0,
    0,
    0,
    0
  ).getTime();

  return ts >= startWindow && ts <= endToday;
}

export function matchesHistorySearch(movement: StockMovement, rawSearch: string): boolean {
  const q = String(rawSearch || '').trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    movement.productName,
    movement.productCode,
    movement.referenceLabel,
    movement.referenceId,
    movement.reason,
    movement.userName
  ];
  return haystack.some((field) => String(field || '').toLowerCase().includes(q));
}

export function matchesTypeFilter(
  movement: StockMovement,
  typeFilter: HistoryTypeFilter
): boolean {
  if (typeFilter === 'todos') return true;
  if (typeFilter === 'estornos') {
    return movement.type === 'estorno_os' || movement.type === 'estorno_venda';
  }
  return movement.type === typeFilter;
}

export function matchesOriginFilter(
  movement: StockMovement,
  originFilter: HistoryOriginFilter
): boolean {
  if (originFilter === 'todos') return true;
  if (originFilter === 'outras') {
    return (
      movement.referenceType !== 'manual' &&
      movement.referenceType !== 'work_order' &&
      movement.referenceType !== 'sale'
    );
  }
  return movement.referenceType === originFilter;
}

export function sortStockMovements(
  movements: StockMovement[],
  sortBy: HistorySortOption = 'mais_recentes'
): StockMovement[] {
  const indexed = movements.map((item, idx) => ({ item, idx }));
  const getTime = (m: StockMovement) => {
    const t = new Date(m.createdAt || '').getTime();
    return Number.isNaN(t) ? 0 : t;
  };

  indexed.sort((a, b) => {
    if (sortBy === 'mais_antigos') {
      const diff = getTime(a.item) - getTime(b.item);
      if (diff !== 0) return diff;
      return a.idx - b.idx;
    }
    if (sortBy === 'maior_qtd') {
      const diff = Number(b.item.quantity ?? 0) - Number(a.item.quantity ?? 0);
      if (diff !== 0) return diff;
      const tDiff = getTime(b.item) - getTime(a.item);
      if (tDiff !== 0) return tDiff;
      return a.idx - b.idx;
    }
    if (sortBy === 'menor_qtd') {
      const diff = Number(a.item.quantity ?? 0) - Number(b.item.quantity ?? 0);
      if (diff !== 0) return diff;
      const tDiff = getTime(b.item) - getTime(a.item);
      if (tDiff !== 0) return tDiff;
      return a.idx - b.idx;
    }
    const diff = getTime(b.item) - getTime(a.item);
    if (diff !== 0) return diff;
    return a.idx - b.idx;
  });

  return indexed.map((entry) => entry.item);
}

export function filterStockMovements(
  movements: StockMovement[],
  criteria: HistoryFilterCriteria
): StockMovement[] {
  const {
    searchTerm,
    typeFilter,
    originFilter,
    periodFilter,
    startDate,
    endDate,
    sortBy = 'mais_recentes',
    referenceNow = new Date()
  } = criteria;

  const filtered = movements.filter((movement) => {
    if (!movement) return false;
    if (!matchesTypeFilter(movement, typeFilter)) return false;
    if (!matchesOriginFilter(movement, originFilter)) return false;
    if (!matchesPeriodFilter(movement.createdAt, periodFilter, startDate, endDate, referenceNow)) {
      return false;
    }
    if (!matchesHistorySearch(movement, searchTerm)) return false;
    return true;
  });

  return sortStockMovements(filtered, sortBy);
}

export interface MovementTotalsSummary {
  totalRecords: number;
  entriesCount: number;
  exitsCount: number;
  totalQuantityIn: number;
  totalQuantityOut: number;
  netDelta: number;
}

export function computeMovementTotals(movements: StockMovement[]): MovementTotalsSummary {
  let entriesCount = 0;
  let exitsCount = 0;
  let totalQuantityIn = 0;
  let totalQuantityOut = 0;

  for (const m of movements) {
    if (!m) continue;
    const qty = Math.max(0, Number(m.quantity ?? 0));
    if (!Number.isFinite(qty)) continue;
    if (m.direction === 'out') {
      exitsCount += 1;
      totalQuantityOut += qty;
    } else {
      entriesCount += 1;
      totalQuantityIn += qty;
    }
  }

  const round4 = (n: number) => Math.round(n * 10000) / 10000;
  const roundedIn = round4(totalQuantityIn);
  const roundedOut = round4(totalQuantityOut);

  return {
    totalRecords: movements.length,
    entriesCount,
    exitsCount,
    totalQuantityIn: roundedIn,
    totalQuantityOut: roundedOut,
    netDelta: round4(roundedIn - roundedOut)
  };
}

export interface PaginatedMovementsResult {
  items: StockMovement[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startItem: number;
  endItem: number;
}

export function paginateMovements(
  movements: StockMovement[],
  requestedPage: number,
  requestedPageSize: number
): PaginatedMovementsResult {
  const pageSize = Math.max(1, Number(requestedPageSize) || 25);
  const totalItems = movements.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, Number(requestedPage) || 1), totalPages);
  const offset = (safePage - 1) * pageSize;
  const items = movements.slice(offset, offset + pageSize);
  const startItem = totalItems === 0 ? 0 : offset + 1;
  const endItem = totalItems === 0 ? 0 : Math.min(offset + items.length, totalItems);

  return {
    items,
    page: safePage,
    pageSize,
    totalItems,
    totalPages,
    startItem,
    endItem
  };
}
