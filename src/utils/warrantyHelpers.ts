import { Product, ServiceItem, WorkOrder } from '../types';

export const WARRANTY_PRESET_OPTIONS = [
  { value: 0, label: 'Sem garantia' },
  { value: 7, label: '7 dias' },
  { value: 15, label: '15 dias' },
  { value: 30, label: '30 dias' },
  { value: 60, label: '60 dias' },
  { value: 90, label: '90 dias (Padrão CDC)' },
  { value: 180, label: '180 dias (6 meses)' },
  { value: 365, label: '365 dias (1 ano)' }
] as const;

export const WARRANTY_PRESET_VALUES = new Set<number>(
  WARRANTY_PRESET_OPTIONS.map((o) => o.value)
);

/** Formata o prazo de garantia em texto legível (tratando 0 como "Sem garantia"). */
export function formatWarrantyLabel(days?: number | null): string {
  const num = days === undefined || days === null || Number.isNaN(Number(days))
    ? 90
    : Math.max(0, Math.round(Number(days)));

  if (num === 0) return 'Sem garantia';
  if (num === 365) return '365 dias (1 ano)';
  return `${num} ${num === 1 ? 'dia' : 'dias'}`;
}

/** Formata o prazo de garantia sem presumir 90 dias quando ausente/não informado. */
export function formatWarrantyLabelOptional(days?: number | null): string {
  if (days === undefined || days === null || Number.isNaN(Number(days))) {
    return 'Garantia não informada';
  }
  return formatWarrantyLabel(days);
}

/** Versão curta para badges de tabela e cards. */
export function formatWarrantyShort(days?: number | null): string {
  const num = days === undefined || days === null || Number.isNaN(Number(days))
    ? 90
    : Math.max(0, Math.round(Number(days)));
  if (num === 0) return 'Sem garantia';
  return `${num}d garantia`;
}

/** Versão curta que não presume 90 dias quando a garantia não está informada. */
export function formatWarrantyShortOptional(days?: number | null): string {
  if (days === undefined || days === null || Number.isNaN(Number(days))) {
    return 'Não informada';
  }
  return formatWarrantyShort(days);
}

/**
 * Resolve o prazo de garantia de um item sem presumir 90 dias quando não houver cadastro.
 */
export function resolveItemWarrantyDaysOptional(
  item: {
    warrantyDays?: number | null;
    productId?: string;
    serviceId?: string;
    type?: string;
    productName?: string;
    description?: string;
  },
  products: Product[] = [],
  services: ServiceItem[] = []
): number | undefined {
  if (
    item.warrantyDays !== undefined &&
    item.warrantyDays !== null &&
    String(item.warrantyDays).trim() !== '' &&
    !Number.isNaN(Number(item.warrantyDays))
  ) {
    return Math.max(0, Math.round(Number(item.warrantyDays)));
  }

  if (item.serviceId) {
    const srv = services.find((s) => s.id === item.serviceId);
    if (srv && srv.defaultWarrantyDays !== undefined && srv.defaultWarrantyDays !== null) {
      return Math.max(0, Math.round(Number(srv.defaultWarrantyDays)));
    }
  }

  if (item.productId) {
    const prod = products.find((p) => p.id === item.productId);
    if (prod && prod.warrantyDays !== undefined && prod.warrantyDays !== null) {
      return Math.max(0, Math.round(Number(prod.warrantyDays)));
    }
    const srvByProdId = services.find((s) => s.id === item.productId);
    if (srvByProdId && srvByProdId.defaultWarrantyDays !== undefined && srvByProdId.defaultWarrantyDays !== null) {
      return Math.max(0, Math.round(Number(srvByProdId.defaultWarrantyDays)));
    }
  }

  return undefined;
}

/**
 * Resolve o prazo de garantia de um item (prioriza o campo no item;
 * caso ausente, busca automaticamente no catálogo de serviços ou produtos).
 */
export function resolveItemWarrantyDays(
  item: {
    warrantyDays?: number | null;
    productId?: string;
    serviceId?: string;
    type?: string;
    productName?: string;
    description?: string;
  },
  products: Product[] = [],
  services: ServiceItem[] = []
): number {
  const resolved = resolveItemWarrantyDaysOptional(item, products, services);
  return resolved !== undefined ? resolved : 90;
}

export interface ItemWarrantyBreakdownEntry {
  index: number;
  description: string;
  warrantyDays?: number;
  label: string;
  shortLabel: string;
}

export interface WorkOrderItemsWarrantySummary {
  mode: 'empty' | 'unspecified' | 'uniform' | 'mixed';
  uniformDays?: number;
  distinctDays: number[];
  itemEntries: ItemWarrantyBreakdownEntry[];
  summaryLabel: string;
  shortLabel: string;
}

/**
 * Analisa os prazos de garantia individuais dos itens de uma OS sem unificar
 * incorretamente prazos diferentes e sem presumir 90 dias quando ausente.
 */
export function summarizeWorkOrderItemsWarranty(
  items: Array<{
    warrantyDays?: number | null;
    productId?: string;
    serviceId?: string;
    type?: string;
    productName?: string;
    description?: string;
  }> = [],
  products: Product[] = [],
  services: ServiceItem[] = []
): WorkOrderItemsWarrantySummary {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      mode: 'empty',
      distinctDays: [],
      itemEntries: [],
      summaryLabel: 'Conforme itens selecionados',
      shortLabel: 'Não definida'
    };
  }

  const itemEntries: ItemWarrantyBreakdownEntry[] = items.map((it, idx) => {
    const resolved = resolveItemWarrantyDaysOptional(it, products, services);
    return {
      index: idx,
      description: String(it.description || it.productName || `Item ${idx + 1}`),
      warrantyDays: resolved,
      label: formatWarrantyLabelOptional(resolved),
      shortLabel: formatWarrantyShortOptional(resolved)
    };
  });

  const definedValues = itemEntries
    .map((entry) => entry.warrantyDays)
    .filter((days): days is number => days !== undefined);
  const distinctDays = Array.from(new Set(definedValues));
  const hasUnspecified = itemEntries.some((entry) => entry.warrantyDays === undefined);

  if (distinctDays.length === 0) {
    return {
      mode: 'unspecified',
      distinctDays: [],
      itemEntries,
      summaryLabel: 'Garantia não informada nos itens',
      shortLabel: 'Não informada'
    };
  }

  if (distinctDays.length === 1 && !hasUnspecified) {
    const uniformDays = distinctDays[0];
    return {
      mode: 'uniform',
      uniformDays,
      distinctDays,
      itemEntries,
      summaryLabel: formatWarrantyLabel(uniformDays),
      shortLabel: formatWarrantyShort(uniformDays)
    };
  }

  return {
    mode: 'mixed',
    distinctDays,
    itemEntries,
    summaryLabel: 'Prazos distintos por item',
    shortLabel: 'Por item (distinta)'
  };
}

export interface EffectiveWorkOrderWarrantySummary {
  hasExplicitOSWarranty: boolean;
  explicitDays?: number;
  itemsSummary: WorkOrderItemsWarrantySummary;
  label: string;
  shortLabel: string;
}

/**
 * Resolve a exibição da garantia de uma OS preservando garantias antigas/manuais explícitas
 * e evitando unificação indevida ou suposição de prazo em novas OS sem garantia definida.
 */
export function resolveWorkOrderEffectiveWarrantySummary(
  os: Pick<WorkOrder, 'warrantyDays' | 'items'>,
  products: Product[] = [],
  services: ServiceItem[] = []
): EffectiveWorkOrderWarrantySummary {
  const itemsSummary = summarizeWorkOrderItemsWarranty(os?.items || [], products, services);
  if (os?.warrantyDays !== undefined && os?.warrantyDays !== null && !Number.isNaN(Number(os.warrantyDays))) {
    const days = Math.max(0, Math.round(Number(os.warrantyDays)));
    return {
      hasExplicitOSWarranty: true,
      explicitDays: days,
      itemsSummary,
      label: formatWarrantyLabel(days),
      shortLabel: formatWarrantyShort(days)
    };
  }

  return {
    hasExplicitOSWarranty: false,
    itemsSummary,
    label: itemsSummary.summaryLabel,
    shortLabel: itemsSummary.shortLabel
  };
}

/**
 * Calcula a garantia consolidada de uma lista de itens (OS ou Venda):
 * - Lista vazia -> 90 dias (padrão)
 * - Todos os itens com 0 -> 0 ("Sem garantia")
 * - Caso haja itens com garantia positiva -> maior prazo aplicável entre eles
 */
export function computeAggregateWarrantyDays(
  items: Array<{
    warrantyDays?: number | null;
    productId?: string;
    serviceId?: string;
    type?: string;
    productName?: string;
    description?: string;
  }> = [],
  products: Product[] = [],
  services: ServiceItem[] = []
): number {
  if (!items || items.length === 0) return 90;

  const resolved = items.map((it) => resolveItemWarrantyDays(it, products, services));
  const maxDays = Math.max(...resolved);
  return Math.max(0, maxDays);
}

/**
 * Gera o texto de termo de garantia adaptado exatamente ao prazo configurado.
 */
export function formatDynamicWarrantyTerms(
  warrantyDays: number | undefined | null,
  storeWarrantyTerms?: string,
  mode: 'os' | 'sale' = 'os'
): string {
  const days = warrantyDays === undefined || warrantyDays === null || Number.isNaN(Number(warrantyDays))
    ? 90
    : Math.max(0, Math.round(Number(warrantyDays)));

  if (days === 0) {
    return mode === 'sale'
      ? 'Produto(s)/serviço(s) vendido(s) sem garantia conforme acordado entre as partes.'
      : 'Serviço/equipamento sem garantia conforme acordado entre as partes.';
  }

  const dayWord = `${days} ${days === 1 ? 'dia' : 'dias'}`;

  if (mode === 'sale') {
    const cdcSuffix = days === 90 ? ' (Art. 26 do Código de Defesa do Consumidor)' : '';
    return `Garantia de ${dayWord} para peças, produtos e serviços contra defeitos de fabricação${cdcSuffix}. Guarde este comprovante para efeito de troca ou assistência técnica. Agradecemos a sua preferência!`;
  }

  const baseTerms =
    storeWarrantyTerms && storeWarrantyTerms.trim()
      ? storeWarrantyTerms.trim()
      : '1. A garantia cobre exclusivamente os serviços executados e peças substituídas pelo prazo de 90 dias (conforme Art. 26 do Código de Defesa do Consumidor).\n2. A garantia é automaticamente invalidada em caso de violação dos lacres internos, queda física, derramamento de líquidos, descargas elétricas ou intervenção de terceiros.\n3. O cliente tem o prazo máximo de 90 dias para retirar o equipamento pronto ou com orçamento recusado, sob pena de cobrança de taxa de guarda ou descarte conforme a lei.';

  if (days === 90) {
    return baseTerms;
  }

  if (/pelo prazo de\s+90\s+dias/i.test(baseTerms)) {
    return baseTerms.replace(/pelo prazo de\s+90\s+dias/i, `pelo prazo de ${dayWord}`);
  }

  return `Prazo de garantia concedido nesta OS: ${dayWord}.\n${baseTerms}`;
}

/**
 * Gera os termos de garantia para uma Ordem de Serviço considerando prazos individuais por item
 * quando não houver garantia manual/única definida no cabeçalho da OS.
 */
export function formatDynamicWorkOrderWarrantyTerms(
  os: Pick<WorkOrder, 'warrantyDays' | 'items'>,
  storeWarrantyTerms?: string,
  products: Product[] = [],
  services: ServiceItem[] = []
): string {
  const effective = resolveWorkOrderEffectiveWarrantySummary(os, products, services);
  if (effective.hasExplicitOSWarranty && effective.explicitDays !== undefined) {
    return formatDynamicWarrantyTerms(effective.explicitDays, storeWarrantyTerms, 'os');
  }

  if (effective.itemsSummary.mode === 'uniform' && effective.itemsSummary.uniformDays !== undefined) {
    return formatDynamicWarrantyTerms(effective.itemsSummary.uniformDays, storeWarrantyTerms, 'os');
  }

  if (effective.itemsSummary.mode === 'mixed') {
    const breakdownLines = effective.itemsSummary.itemEntries
      .map((entry) => `• ${entry.description}: ${entry.label}`)
      .join('\n');
    return `Prazos de garantia individuais por item/serviço nesta OS:\n${breakdownLines}\nA garantia cobre exclusivamente os itens e serviços nos respectivos prazos indicados acima e perde validade em caso de violação de lacres, mau uso, queda, líquidos ou intervenção de terceiros.`;
  }

  return 'Garantia não especificada para os itens desta Ordem de Serviço (consulte as condições gerais da loja ou discriminação técnica).';
}
