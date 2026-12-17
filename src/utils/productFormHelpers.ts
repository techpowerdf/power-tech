import type { Product, ServiceItem } from '../types';

export interface ProductCategoryOption {
  id: Product['category'];
  label: string;
  formLabel: string;
}

export const PRODUCT_CATEGORIES: readonly ProductCategoryOption[] = [
  { id: 'pecas', label: 'Peças', formLabel: 'Peças & Hardware (SSD, RAM, Fonte...)' },
  { id: 'notebook', label: 'Notebook', formLabel: 'Notebooks & Acessórios' },
  { id: 'computador', label: 'Computador', formLabel: 'Computadores Montados' },
  { id: 'monitor', label: 'Monitor', formLabel: 'Monitores' },
  { id: 'impressora', label: 'Impressora', formLabel: 'Impressoras' },
  { id: 'suprimentos', label: 'Suprimentos', formLabel: 'Suprimentos (Toners, Tintas...)' },
  { id: 'perifericos', label: 'Periféricos', formLabel: 'Periféricos (Teclado, Mouse...)' },
  { id: 'cabos', label: 'Cabos', formLabel: 'Cabos & Adaptadores' },
  { id: 'mao_de_obra', label: 'Mão de obra', formLabel: 'Mão de Obra' }
];

export interface ServiceCategoryOption {
  id: ServiceItem['category'];
  label: string;
  formLabel: string;
}

export const SERVICE_CATEGORIES: readonly ServiceCategoryOption[] = [
  { id: 'formatacao', label: 'Formatação & Software', formLabel: 'Formatação & Instalação de Sistema' },
  { id: 'limpeza', label: 'Limpeza Térmica', formLabel: 'Limpeza Preventiva & Pasta Térmica' },
  { id: 'hardware', label: 'Placa-Mãe & Hardware', formLabel: 'Hardware & Reparo Eletrônico' },
  { id: 'tela_teclado', label: 'Telas & Teclados', formLabel: 'Troca de Tela / Teclado / Carcaça' },
  { id: 'impressora', label: 'Impressoras', formLabel: 'Manutenção de Impressoras' },
  { id: 'outro', label: 'Outro Serviço', formLabel: 'Outro Serviço Técnico' }
];

export const SERVICE_CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  SERVICE_CATEGORIES.map((cat) => [cat.id, cat.label])
);

export function formatProductCategoryLabel(category?: string | null): string {
  const found = PRODUCT_CATEGORIES.find((c) => c.id === category);
  if (found) return found.label;
  return category ? String(category) : 'Sem categoria';
}

export function formatServiceCategoryLabel(category?: string | null): string {
  if (!category) return 'Outro Serviço';
  return SERVICE_CATEGORY_LABELS[category] || String(category);
}

export interface ProductFormDraft {
  code: string;
  name: string;
  category: Product['category'];
  brand: string;
  costPrice: number;
  sellingPrice: number;
  stock: number;
  minStock: number;
  unit: string;
  ncm: string;
  cfop: string;
  warrantyDays: number;
  imageUrl?: string;
}

export interface ServiceFormDraft {
  code: string;
  name: string;
  description?: string;
  category: ServiceItem['category'];
  costPrice?: number;
  price: number;
  estimatedHours: number;
  defaultWarrantyDays: number;
  serviceCode?: string;
  cnae?: string;
  issRate?: number | string;
  issRetention?: boolean;
  municipalTaxCode?: string;
}

export function buildProductSavePayload(params: {
  editingProduct: Product | null;
  hideRevenue: boolean;
  draft: ProductFormDraft;
  clientRequestId?: string;
}): Partial<Product> {
  const { editingProduct, hideRevenue, draft, clientRequestId } = params;
  const isLabor = draft.category === 'mao_de_obra';

  return {
    ...(editingProduct ? { id: editingProduct.id } : {}),
    code: (draft.code || '').trim().toUpperCase(),
    name: draft.name.trim().toUpperCase(),
    category: draft.category,
    brand: (draft.brand || '').trim().toUpperCase(),
    ...(hideRevenue
      ? {}
      : {
          costPrice: Number(draft.costPrice),
          sellingPrice: Number(draft.sellingPrice)
        }),
    ...(editingProduct
      ? {}
      : { stock: isLabor ? 0 : Number(draft.stock) }),
    minStock: isLabor ? 0 : Number(draft.minStock),
    unit: (draft.unit || 'UN').trim().toUpperCase(),
    ncm: (draft.ncm || '').trim().toUpperCase(),
    cfop: (draft.cfop || '').trim().toUpperCase(),
    warrantyDays: Number(draft.warrantyDays),
    imageUrl: draft.imageUrl || undefined,
    isActive: editingProduct ? editingProduct.isActive !== false : true,
    ...(clientRequestId ? { clientRequestId } : {})
  };
}

export function buildServiceSavePayload(params: {
  editingService: ServiceItem | null;
  hideRevenue: boolean;
  canViewCost?: boolean;
  draft: ServiceFormDraft;
  clientRequestId?: string;
}): Partial<ServiceItem> & { clientRequestId?: string } {
  const { editingService, hideRevenue, canViewCost = !hideRevenue, draft, clientRequestId } = params;
  const trimmedName = draft.name.trim().toUpperCase();
  const hasDescription = draft.description !== undefined && draft.description !== null;
  const normalizedDescription = hasDescription ? String(draft.description).trim().toUpperCase() : undefined;
  const includeCost = Boolean(canViewCost) && !hideRevenue;
  const hasValidPrice =
    draft.price !== undefined &&
    draft.price !== null &&
    Number.isFinite(Number(draft.price));

  const normalizedServiceCode =
    draft.serviceCode !== undefined && draft.serviceCode !== null
      ? String(draft.serviceCode).trim().toUpperCase()
      : undefined;
  const normalizedCnae =
    draft.cnae !== undefined && draft.cnae !== null
      ? String(draft.cnae).trim().toUpperCase()
      : undefined;
  const hasIssRate =
    draft.issRate !== undefined &&
    draft.issRate !== null &&
    String(draft.issRate).trim() !== '' &&
    Number.isFinite(Number(draft.issRate));
  const normalizedMunicipalTaxCode =
    draft.municipalTaxCode !== undefined && draft.municipalTaxCode !== null
      ? String(draft.municipalTaxCode).trim().toUpperCase()
      : undefined;

  return {
    ...(editingService ? { id: editingService.id } : {}),
    code: (draft.code || '').trim().toUpperCase(),
    name: trimmedName,
    ...(normalizedDescription !== undefined
      ? normalizedDescription
        ? { description: normalizedDescription }
        : editingService?.description
        ? { description: String(editingService.description).trim().toUpperCase() }
        : {}
      : {}),
    category: draft.category,
    ...(includeCost && draft.costPrice !== undefined && draft.costPrice !== null && Number.isFinite(Number(draft.costPrice))
      ? { costPrice: Number(draft.costPrice) }
      : {}),
    ...(hasValidPrice ? { price: Number(draft.price) } : {}),
    estimatedHours: Number(draft.estimatedHours),
    defaultWarrantyDays: Number(draft.defaultWarrantyDays),
    ...(normalizedServiceCode !== undefined && normalizedServiceCode !== ''
      ? { serviceCode: normalizedServiceCode }
      : {}),
    ...(normalizedCnae !== undefined && normalizedCnae !== ''
      ? { cnae: normalizedCnae }
      : {}),
    ...(hasIssRate ? { issRate: Number(draft.issRate) } : {}),
    ...(draft.issRetention !== undefined ? { issRetention: Boolean(draft.issRetention) } : {}),
    ...(normalizedMunicipalTaxCode !== undefined
      ? { municipalTaxCode: normalizedMunicipalTaxCode }
      : {}),
    ...(clientRequestId ? { clientRequestId } : {})
  };
}
