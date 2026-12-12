import { Product } from '../../types';

export type ProductStatusFilter = 'todos' | 'ativos' | 'inativos';
export type StockConditionFilter = 'todos' | 'normal' | 'critico' | 'zerado';
export type StockSortOption =
  | 'padrao'
  | 'criticos_primeiro'
  | 'nome_az'
  | 'menor_saldo'
  | 'maior_saldo'
  | 'maior_preco';

export type ProductStockCondition = 'mao_de_obra' | 'normal' | 'critico' | 'zerado';

export interface InventoryMetrics {
  totalProducts: number;
  activeCount: number;
  inactiveCount: number;
  normalCount: number;
  criticalCount: number;
  zeroCount: number;
  totalAttentionCount: number;
  totalCostValue: number;
  totalSellingValue: number;
}

export interface InventoryFilterCriteria {
  searchTerm: string;
  statusFilter: ProductStatusFilter;
  categoryFilter: string;
  conditionFilter: StockConditionFilter;
  sortBy?: StockSortOption;
}

export function getProductStockCondition(product: Product): ProductStockCondition {
  if (!product || product.category === 'mao_de_obra') {
    return 'mao_de_obra';
  }
  const stock = Number(product.stock ?? 0);
  const minStock = Number(product.minStock ?? 0);
  if (stock <= 0) return 'zerado';
  if (stock <= minStock) return 'critico';
  return 'normal';
}

export function computeInventoryMetrics(products: Product[]): InventoryMetrics {
  let activeCount = 0;
  let inactiveCount = 0;
  let normalCount = 0;
  let criticalCount = 0;
  let zeroCount = 0;
  let totalCostValue = 0;
  let totalSellingValue = 0;

  for (const p of products) {
    if (!p) continue;
    const isActive = p.isActive !== false;
    if (isActive) {
      activeCount += 1;
    } else {
      inactiveCount += 1;
    }

    if (isActive && p.category !== 'mao_de_obra') {
      const condition = getProductStockCondition(p);
      if (condition === 'zerado') {
        zeroCount += 1;
      } else if (condition === 'critico') {
        criticalCount += 1;
      } else if (condition === 'normal') {
        normalCount += 1;
      }

      const positiveStock = Math.max(0, Number(p.stock ?? 0));
      const unitCost = Math.max(0, Number(p.costPrice ?? 0));
      const unitSelling = Math.max(0, Number(p.sellingPrice ?? 0));
      if (Number.isFinite(positiveStock) && Number.isFinite(unitCost)) {
        totalCostValue += positiveStock * unitCost;
      }
      if (Number.isFinite(positiveStock) && Number.isFinite(unitSelling)) {
        totalSellingValue += positiveStock * unitSelling;
      }
    }
  }

  return {
    totalProducts: products.length,
    activeCount,
    inactiveCount,
    normalCount,
    criticalCount,
    zeroCount,
    totalAttentionCount: criticalCount + zeroCount,
    totalCostValue: Math.round(totalCostValue * 100) / 100,
    totalSellingValue: Math.round(totalSellingValue * 100) / 100
  };
}

export function matchesProductSearch(product: Product, rawSearch: string): boolean {
  const q = String(rawSearch || '').trim().toLowerCase();
  if (!q) return true;
  return (
    String(product.code || '').toLowerCase().includes(q) ||
    String(product.name || '').toLowerCase().includes(q) ||
    String(product.brand || '').toLowerCase().includes(q) ||
    String(product.ncm || '').toLowerCase().includes(q)
  );
}

export function filterProducts(
  products: Product[],
  criteria: InventoryFilterCriteria
): Product[] {
  const {
    searchTerm,
    statusFilter,
    categoryFilter,
    conditionFilter,
    sortBy = 'padrao'
  } = criteria;

  const filtered = products.filter((p) => {
    if (!p) return false;
    const isActive = p.isActive !== false;

    if (statusFilter === 'ativos' && !isActive) return false;
    if (statusFilter === 'inativos' && isActive) return false;

    if (categoryFilter !== 'todas' && p.category !== categoryFilter) {
      return false;
    }

    if (conditionFilter !== 'todos') {
      const cond = getProductStockCondition(p);
      if (cond !== conditionFilter) {
        return false;
      }
    }

    if (!matchesProductSearch(p, searchTerm)) {
      return false;
    }

    return true;
  });

  if (sortBy === 'padrao') {
    return filtered;
  }

  const copy = [...filtered];
  if (sortBy === 'nome_az') {
    copy.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'));
  } else if (sortBy === 'menor_saldo') {
    copy.sort((a, b) => Number(a.stock ?? 0) - Number(b.stock ?? 0));
  } else if (sortBy === 'maior_saldo') {
    copy.sort((a, b) => Number(b.stock ?? 0) - Number(a.stock ?? 0));
  } else if (sortBy === 'maior_preco') {
    copy.sort((a, b) => Number(b.sellingPrice ?? 0) - Number(a.sellingPrice ?? 0));
  } else if (sortBy === 'criticos_primeiro') {
    const rank = (p: Product) => {
      if (p.isActive === false) return 4;
      const cond = getProductStockCondition(p);
      if (cond === 'zerado') return 0;
      if (cond === 'critico') return 1;
      if (cond === 'normal') return 2;
      return 3;
    };
    copy.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return Number(a.stock ?? 0) - Number(b.stock ?? 0);
    });
  }
  return copy;
}

export function formatCurrencyBRL(value: number): string {
  const num = Number(value || 0);
  return `R$ ${num.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}
