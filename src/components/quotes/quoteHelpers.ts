import { Customer, Quote, Sale, WorkOrder } from '../../types';

export type QuoteStatusFilter = 'todos' | 'pendente' | 'aprovado' | 'rejeitado' | 'convertido';
export type QuotePeriodFilter = 'todos' | 'hoje' | '7d' | '30d' | 'mes' | 'personalizado';
export type QuoteValidityFilter = 'todas' | 'validos' | 'vencendo' | 'vencidos';
export type QuoteSortOption =
  | 'recentes'
  | 'antigos'
  | 'maior_numero'
  | 'menor_numero'
  | 'maior_valor'
  | 'menor_valor'
  | 'vencimento_proximo';

export interface QuoteFiltersState {
  searchTerm: string;
  statusFilter: QuoteStatusFilter;
  periodFilter: QuotePeriodFilter;
  customStartDate: string;
  customEndDate: string;
  validityFilter: QuoteValidityFilter;
  sortBy: QuoteSortOption;
}

export interface QuoteValidityState {
  isValidityDatePassed: boolean;
  isExpired: boolean;
  isExpiringSoon: boolean;
  daysRemaining: number;
  daysExpired: number;
  badgeLabel: string;
  tone: 'emerald' | 'amber' | 'rose' | 'slate';
}

export interface QuoteConversionLinks {
  isConverted: boolean;
  linkedWorkOrder: WorkOrder | null;
  linkedSale: Sale | null;
  linkedCustomer: Customer | null;
  customerDocument: string;
  situationLabel: string;
  canEdit: boolean;
  canDelete: boolean;
  canApprove: boolean;
  canReject: boolean;
  canConvertOS: boolean;
}

export interface QuoteMetrics {
  totalCount: number;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  expiredCount: number;
  convertedCount: number;
  totalAmount: number;
  pendingAmount: number;
  approvedAmount: number;
  convertedAmount: number;
}

export const QUOTE_STATUS_META: Record<
  Quote['status'],
  { label: string; badgeClass: string }
> = {
  pendente: {
    label: 'Pendente',
    badgeClass: 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
  },
  aprovado: {
    label: 'Aprovado',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
  },
  rejeitado: {
    label: 'Rejeitado',
    badgeClass: 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
  },
  convertido_os: {
    label: 'Convertido em OS',
    badgeClass: 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
  },
  convertido_venda: {
    label: 'Convertido em Venda',
    badgeClass: 'bg-teal-500/20 text-teal-300 border border-teal-500/30'
  }
};

export function formatQuoteCurrency(value: number | undefined | null): string {
  return Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });
}

export function formatQuoteDate(value?: string | null): string {
  if (!value) return '—';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return '—';
  return new Date(parsed).toLocaleDateString('pt-BR');
}

export function formatQuoteDateTime(value?: string | null): string {
  if (!value) return '—';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return '—';
  return new Date(parsed).toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short'
  });
}

export function formatQuoteStatusLabel(status?: string): string {
  if (!status) return 'Pendente';
  return QUOTE_STATUS_META[status as Quote['status']]?.label || status;
}

export function isQuoteConvertedRecord(
  quote: Quote,
  workOrders: WorkOrder[] = [],
  sales: Sale[] = []
): boolean {
  if (!quote) return false;
  if (
    quote.status === 'convertido_os' ||
    quote.status === 'convertido_venda' ||
    Boolean(quote.convertedWorkOrderId) ||
    Boolean(quote.convertedSaleId)
  ) {
    return true;
  }
  const hasLinkedOs = workOrders.some(
    (wo) => wo && (wo.originQuoteId === quote.id || (wo as any).quoteId === quote.id)
  );
  if (hasLinkedOs) return true;
  const hasLinkedSale = sales.some(
    (s) => s && ((s as any).originQuoteId === quote.id || (s as any).quoteId === quote.id)
  );
  return hasLinkedSale;
}

export function resolveQuoteLinks(
  quote: Quote,
  workOrders: WorkOrder[] = [],
  sales: Sale[] = [],
  customers: Customer[] = []
): QuoteConversionLinks {
  const linkedWorkOrder =
    workOrders.find(
      (wo) =>
        wo &&
        (wo.id === quote.convertedWorkOrderId ||
          wo.originQuoteId === quote.id ||
          (wo as any).quoteId === quote.id)
    ) || null;

  const linkedSale =
    sales.find(
      (s) =>
        s &&
        (s.id === quote.convertedSaleId ||
          (s as any).originQuoteId === quote.id ||
          (s as any).quoteId === quote.id)
    ) || null;

  const linkedCustomer = quote.customerId
    ? customers.find((c) => c && c.id === quote.customerId) || null
    : null;

  const customerDocument = String(
    quote.customerDocument ||
      linkedCustomer?.document ||
      (linkedCustomer as any)?.cpfCnpj ||
      ''
  ).trim();

  const isConverted = Boolean(
    quote.status === 'convertido_os' ||
      quote.status === 'convertido_venda' ||
      quote.convertedWorkOrderId ||
      quote.convertedSaleId ||
      linkedWorkOrder ||
      linkedSale
  );

  let situationLabel = 'Aguardando aprovação';
  if (isConverted) {
    if (linkedWorkOrder) {
      situationLabel = `Convertido na OS #${linkedWorkOrder.number}`;
    } else if (linkedSale) {
      situationLabel = `Convertido na Venda #${linkedSale.number}`;
    } else if (quote.status === 'convertido_venda') {
      situationLabel = 'Convertido em Venda';
    } else {
      situationLabel = 'Convertido em Ordem de Serviço';
    }
  } else if (quote.status === 'aprovado') {
    situationLabel = 'Aprovado (sem conversão)';
  } else if (quote.status === 'rejeitado') {
    situationLabel = 'Rejeitado (conversão bloqueada)';
  }

  return {
    isConverted,
    linkedWorkOrder,
    linkedSale,
    linkedCustomer,
    customerDocument,
    situationLabel,
    canEdit: !isConverted,
    canDelete: !isConverted,
    canApprove: !isConverted && quote.status === 'pendente',
    canReject: !isConverted && (quote.status === 'pendente' || quote.status === 'aprovado'),
    canConvertOS: !isConverted && quote.status === 'aprovado'
  };
}

/**
 * Calcula validade derivada sem mutar `quote.status` (orçamento vencido preserva status original).
 */
export function getQuoteValidityState(
  quote: Quote,
  nowMs: number = Date.now(),
  isConverted: boolean = false
): QuoteValidityState {
  const validUntilMs = quote.validUntil ? Date.parse(quote.validUntil) : NaN;
  if (!Number.isFinite(validUntilMs)) {
    return {
      isValidityDatePassed: false,
      isExpired: false,
      isExpiringSoon: false,
      daysRemaining: 0,
      daysExpired: 0,
      badgeLabel: 'Sem validade',
      tone: 'slate'
    };
  }

  const diffMs = validUntilMs - nowMs;
  const isValidityDatePassed = diffMs < 0;

  if (isConverted || quote.status === 'rejeitado') {
    return {
      isValidityDatePassed,
      isExpired: false,
      isExpiringSoon: false,
      daysRemaining: Math.max(0, Math.ceil(diffMs / 86400000)),
      daysExpired: isValidityDatePassed ? Math.max(1, Math.floor(Math.abs(diffMs) / 86400000)) : 0,
      badgeLabel: isConverted ? 'Encerrado na conversão' : 'Proposta rejeitada',
      tone: 'slate'
    };
  }

  if (isValidityDatePassed) {
    const daysExpired = Math.max(1, Math.floor(Math.abs(diffMs) / 86400000));
    return {
      isValidityDatePassed: true,
      isExpired: true,
      isExpiringSoon: false,
      daysRemaining: 0,
      daysExpired,
      badgeLabel: daysExpired === 1 ? 'Vencido há 1 dia' : `Vencido há ${daysExpired} dias`,
      tone: 'rose'
    };
  }

  const daysRemaining = Math.max(0, Math.ceil(diffMs / 86400000));
  const isExpiringSoon = daysRemaining <= 3;
  return {
    isValidityDatePassed: false,
    isExpired: false,
    isExpiringSoon,
    daysRemaining,
    daysExpired: 0,
    badgeLabel:
      daysRemaining === 0
        ? 'Vence hoje'
        : daysRemaining === 1
        ? 'Vence em 1 dia'
        : isExpiringSoon
        ? `Vence em ${daysRemaining} dias`
        : 'Dentro da validade',
    tone: isExpiringSoon ? 'amber' : 'emerald'
  };
}

export function computeQuoteMetrics(
  quotes: Quote[],
  workOrders: WorkOrder[] = [],
  sales: Sale[] = [],
  nowMs: number = Date.now()
): QuoteMetrics {
  const metrics: QuoteMetrics = {
    totalCount: quotes.length,
    pendingCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    expiredCount: 0,
    convertedCount: 0,
    totalAmount: 0,
    pendingAmount: 0,
    approvedAmount: 0,
    convertedAmount: 0
  };

  for (const q of quotes) {
    if (!q) continue;
    const total = Number(q.total || 0);
    metrics.totalAmount += total;
    const isConverted = isQuoteConvertedRecord(q, workOrders, sales);
    const validity = getQuoteValidityState(q, nowMs, isConverted);

    if (isConverted) {
      metrics.convertedCount += 1;
      metrics.convertedAmount += total;
    } else if (q.status === 'aprovado') {
      metrics.approvedCount += 1;
      metrics.approvedAmount += total;
    } else if (q.status === 'rejeitado') {
      metrics.rejectedCount += 1;
    } else {
      metrics.pendingCount += 1;
      metrics.pendingAmount += total;
    }

    if (validity.isExpired) {
      metrics.expiredCount += 1;
    }
  }

  return metrics;
}

function toLocalYmd(dateMs: number): string {
  const d = new Date(dateMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function matchesQuotePeriod(
  quote: Quote,
  periodFilter: QuotePeriodFilter,
  customStartDate: string = '',
  customEndDate: string = '',
  nowMs: number = Date.now()
): boolean {
  if (periodFilter === 'todos') return true;
  const createdMs = quote.createdAt ? Date.parse(quote.createdAt) : NaN;
  if (!Number.isFinite(createdMs)) return false;

  const createdYmd = toLocalYmd(createdMs);
  const todayYmd = toLocalYmd(nowMs);

  if (periodFilter === 'hoje') {
    return createdYmd === todayYmd;
  }
  if (periodFilter === '7d') {
    return createdMs >= nowMs - 7 * 86400000;
  }
  if (periodFilter === '30d') {
    return createdMs >= nowMs - 30 * 86400000;
  }
  if (periodFilter === 'mes') {
    return createdYmd.slice(0, 7) === todayYmd.slice(0, 7);
  }
  if (periodFilter === 'personalizado') {
    if (customStartDate && createdYmd < customStartDate) return false;
    if (customEndDate && createdYmd > customEndDate) return false;
    return true;
  }
  return true;
}

export function filterAndSortQuotes(
  quotes: Quote[],
  filters: QuoteFiltersState,
  context: {
    workOrders?: WorkOrder[];
    sales?: Sale[];
    customers?: Customer[];
    nowMs?: number;
  } = {}
): Quote[] {
  const { workOrders = [], sales = [], customers = [], nowMs = Date.now() } = context;
  const rawSearch = (filters.searchTerm || '').trim().toLowerCase();
  const cleanSearchDigits = rawSearch.replace(/\D/g, '');
  const cleanSearchNumber = rawSearch.replace(/^#/, '');

  const filtered = quotes.filter((quote) => {
    if (!quote) return false;
    const links = resolveQuoteLinks(quote, workOrders, sales, customers);
    const validity = getQuoteValidityState(quote, nowMs, links.isConverted);

    if (filters.statusFilter === 'convertido') {
      if (!links.isConverted) return false;
    } else if (filters.statusFilter !== 'todos') {
      if (links.isConverted || quote.status !== filters.statusFilter) return false;
    }

    if (filters.validityFilter === 'vencidos' && !validity.isExpired) return false;
    if (
      filters.validityFilter === 'vencendo' &&
      (!validity.isExpiringSoon || validity.isExpired || links.isConverted || quote.status === 'rejeitado')
    ) {
      return false;
    }
    if (
      filters.validityFilter === 'validos' &&
      (validity.isExpired || links.isConverted || quote.status === 'rejeitado')
    ) {
      return false;
    }

    if (!matchesQuotePeriod(quote, filters.periodFilter, filters.customStartDate, filters.customEndDate, nowMs)) {
      return false;
    }

    if (rawSearch) {
      const docDigits = links.customerDocument.replace(/\D/g, '');
      const phoneDigits = String(quote.customerPhone || '').replace(/\D/g, '');
      const itemText = Array.isArray(quote.items)
        ? quote.items.map((it) => String(it?.description || '')).join(' ').toLowerCase()
        : '';

      const matchesText =
        String(quote.number).includes(cleanSearchNumber) ||
        (quote.customerName || '').toLowerCase().includes(rawSearch) ||
        (links.customerDocument || '').toLowerCase().includes(rawSearch) ||
        (quote.equipmentDesc || '').toLowerCase().includes(rawSearch) ||
        (quote.reportedIssue || '').toLowerCase().includes(rawSearch) ||
        (quote.notes || '').toLowerCase().includes(rawSearch) ||
        itemText.includes(rawSearch) ||
        (cleanSearchDigits.length >= 3 && (docDigits.includes(cleanSearchDigits) || phoneDigits.includes(cleanSearchDigits))) ||
        (links.linkedWorkOrder && String(links.linkedWorkOrder.number).includes(cleanSearchNumber)) ||
        (links.linkedSale && String(links.linkedSale.number).includes(cleanSearchNumber));

      if (!matchesText) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (filters.sortBy) {
      case 'antigos':
        return Date.parse(a.createdAt || '') - Date.parse(b.createdAt || '');
      case 'maior_numero':
        return Number(b.number || 0) - Number(a.number || 0);
      case 'menor_numero':
        return Number(a.number || 0) - Number(b.number || 0);
      case 'maior_valor':
        return Number(b.total || 0) - Number(a.total || 0);
      case 'menor_valor':
        return Number(a.total || 0) - Number(b.total || 0);
      case 'vencimento_proximo':
        return Date.parse(a.validUntil || '') - Date.parse(b.validUntil || '');
      case 'recentes':
      default:
        return Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '');
    }
  });

  return sorted;
}

export function calculateQuoteFinancialsCents(
  items: Array<{ quantity?: number; unitPrice?: number }>,
  rawDiscount: number
): {
  subtotal: number;
  discount: number;
  total: number;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
} {
  const subtotalCents = (Array.isArray(items) ? items : []).reduce((acc, it) => {
    const qty = Math.max(0, Number(it?.quantity || 0));
    const priceCents = Math.max(0, Math.round(Number(it?.unitPrice || 0) * 100));
    return acc + Math.round(qty * priceCents);
  }, 0);

  const safeDiscountCents = Number.isFinite(Number(rawDiscount))
    ? Math.max(0, Math.round(Number(rawDiscount) * 100))
    : 0;
  const totalCents = Math.max(0, subtotalCents - safeDiscountCents);

  return {
    subtotal: subtotalCents / 100,
    discount: safeDiscountCents / 100,
    total: totalCents / 100,
    subtotalCents,
    discountCents: safeDiscountCents,
    totalCents
  };
}

export function buildQuoteEditablePayload(params: {
  isEditing: boolean;
  customerId: string;
  customerName: string;
  customerPhone: string;
  equipmentDesc: string;
  reportedIssue: string;
  items: any[];
  discount: number;
  validDays: number;
  notes: string;
  canViewReports: boolean;
  hideRevenue: boolean;
  clientRequestId?: string;
}): Partial<Quote> & { clientRequestId?: string } {
  const {
    isEditing,
    customerId,
    customerName,
    customerPhone,
    equipmentDesc,
    reportedIssue,
    items,
    discount,
    validDays,
    notes,
    canViewReports,
    hideRevenue,
    clientRequestId
  } = params;

  const canIncludeCost = canViewReports && !hideRevenue;
  const normalizedItems = items.map((it) => {
    const qty = Math.max(1, Number(it.quantity || 1));
    const unitPriceCents = Math.max(0, Math.round(Number(it.unitPrice || 0) * 100));
    const itemTotalCents = Math.round(qty * unitPriceCents);

    const hasWarranty =
      it.warrantyDays !== undefined &&
      it.warrantyDays !== null &&
      String(it.warrantyDays).trim() !== '' &&
      !Number.isNaN(Number(it.warrantyDays));

    const cleanItem: any = {
      id: it.id,
      type: it.type === 'peca' ? 'peca' : 'servico',
      description: String(it.description || '').trim().toUpperCase(),
      quantity: qty,
      unitPrice: unitPriceCents / 100,
      total: itemTotalCents / 100,
      ...(hasWarranty ? { warrantyDays: Math.max(0, Math.round(Number(it.warrantyDays))) } : {}),
      ...(it.productId ? { productId: it.productId } : {}),
      ...(it.serviceId ? { serviceId: it.serviceId } : {}),
      ...(it.isCustom ? { isCustom: true } : {})
    };

    if (canIncludeCost && it.costPrice !== undefined && it.costPrice !== null) {
      cleanItem.costPrice = Math.max(0, Number(it.costPrice) || 0);
    }

    return cleanItem;
  });

  const financials = calculateQuoteFinancialsCents(normalizedItems, discount);

  return {
    customerId: customerId.trim(),
    customerName: customerName.trim().toUpperCase(),
    customerPhone: customerPhone.trim(),
    equipmentDesc: equipmentDesc.trim().toUpperCase(),
    reportedIssue: reportedIssue.trim().toUpperCase(),
    items: normalizedItems,
    subtotal: financials.subtotal,
    discount: financials.discount,
    total: financials.total,
    validDays: Math.max(1, Math.round(Number(validDays) || 10)),
    notes: notes.trim().toUpperCase(),
    ...(!isEditing && clientRequestId ? { clientRequestId } : {})
  };
}
