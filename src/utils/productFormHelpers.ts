import type { Product } from '../types';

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
