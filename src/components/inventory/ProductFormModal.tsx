import React, { useEffect, useRef, useState } from 'react';
import {
  Package,
  X,
  Camera,
  Image as ImageIcon,
  Upload,
  Trash2,
  Ban,
  RotateCcw,
  AlertTriangle,
  Loader2,
  Lock
} from 'lucide-react';
import { Product } from '../../types';
import { compressImageFileToBase64 } from '../../utils/imageHelper';
import { WarrantySelect } from '../WarrantySelect';
import { formatStockApiError } from '../../services/api';
import { PRODUCT_CATEGORIES, buildProductSavePayload } from '../../utils/productFormHelpers';

interface ProductFormModalProps {
  isOpen: boolean;
  editingProduct: Product | null;
  hideRevenue: boolean;
  canViewFinancial: boolean;
  canManageInventory: boolean;
  canMoveStock: boolean;
  isBusyReactivating?: boolean;
  onClose: () => void;
  onSaveProduct: (product: Partial<Product>) => Promise<Product | void>;
  onReactivateProduct?: (product: Product) => Promise<void>;
  onOpenStockMovement?: (product: Product) => void;
  onSavedSuccess: (message: string) => void;
}

function generateProductFormRequestId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const ProductFormModal: React.FC<ProductFormModalProps> = ({
  isOpen,
  editingProduct,
  hideRevenue,
  canViewFinancial,
  canManageInventory,
  canMoveStock,
  isBusyReactivating = false,
  onClose,
  onSaveProduct,
  onReactivateProduct,
  onOpenStockMovement,
  onSavedSuccess
}) => {
  const [prodCode, setProdCode] = useState<string>('');
  const [prodName, setProdName] = useState<string>('');
  const [prodCategory, setProdCategory] = useState<Product['category']>('pecas');
  const [prodBrand, setProdBrand] = useState<string>('');
  const [prodCostPrice, setProdCostPrice] = useState<number>(0);
  const [prodSellingPrice, setProdSellingPrice] = useState<number>(0);
  const [prodStock, setProdStock] = useState<number>(0);
  const [prodMinStock, setProdMinStock] = useState<number>(2);
  const [prodUnit, setProdUnit] = useState<string>('UN');
  const [prodNcm, setProdNcm] = useState<string>('84717090');
  const [prodCfop, setProdCfop] = useState<string>('5102');
  const [prodWarrantyDays, setProdWarrantyDays] = useState<number>(90);
  const [prodImageUrl, setProdImageUrl] = useState<string>('');
  const [isCompressingImage, setIsCompressingImage] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const requestKeyRef = useRef<string>(generateProductFormRequestId('prd-ui'));

  const resetRequestKey = () => {
    requestKeyRef.current = generateProductFormRequestId('prd-ui');
  };

  useEffect(() => {
    if (!isOpen) return;
    if (editingProduct) {
      setProdCode(editingProduct.code || '');
      setProdName(editingProduct.name || '');
      setProdCategory(editingProduct.category || 'pecas');
      setProdBrand(editingProduct.brand || '');
      setProdCostPrice(hideRevenue || !canViewFinancial ? 0 : editingProduct.costPrice || 0);
      setProdSellingPrice(hideRevenue || !canViewFinancial ? 0 : editingProduct.sellingPrice || 0);
      setProdStock(editingProduct.stock || 0);
      setProdMinStock(editingProduct.minStock ?? 2);
      setProdUnit(editingProduct.unit || 'UN');
      setProdNcm(editingProduct.ncm || '84717090');
      setProdCfop(editingProduct.cfop || '5102');
      setProdWarrantyDays(editingProduct.warrantyDays !== undefined ? editingProduct.warrantyDays : 90);
      setProdImageUrl(editingProduct.imageUrl || '');
    } else {
      setProdCode(`PRD${Date.now().toString().slice(-4)}`);
      setProdName('');
      setProdCategory('pecas');
      setProdBrand('');
      setProdCostPrice(0);
      setProdSellingPrice(0);
      setProdStock(1);
      setProdMinStock(2);
      setProdUnit('UN');
      setProdNcm('84717090');
      setProdCfop('5102');
      setProdWarrantyDays(90);
      setProdImageUrl('');
    }
    setFormError(null);
    setIsSubmitting(false);
    resetRequestKey();
  }, [isOpen, editingProduct, hideRevenue, canViewFinancial]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const shouldProtectFinancialPayload = hideRevenue || !canViewFinancial;

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsCompressingImage(true);
      const base64 = await compressImageFileToBase64(file);
      setProdImageUrl(base64);
      resetRequestKey();
    } catch (err: any) {
      setFormError(err?.message || 'Erro ao processar imagem.');
    } finally {
      setIsCompressingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const profitMarginPercent =
    prodCostPrice > 0
      ? (((prodSellingPrice - prodCostPrice) / prodCostPrice) * 100).toFixed(1)
      : '100.0';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !canManageInventory) return;

    if (!prodName.trim()) {
      setFormError('Informe o nome do produto ou peça.');
      return;
    }
    if (!hideRevenue && canViewFinancial && !editingProduct && Number(prodSellingPrice) <= 0) {
      setFormError('Informe o nome e o preço de venda do produto.');
      return;
    }
    if (!hideRevenue && canViewFinancial && editingProduct && Number(prodSellingPrice) < 0) {
      setFormError('Informe um preço de venda válido (maior ou igual a zero).');
      return;
    }

    setFormError(null);
    setIsSubmitting(true);
    try {
      const payload = buildProductSavePayload({
        editingProduct,
        hideRevenue: shouldProtectFinancialPayload,
        draft: {
          code: prodCode,
          name: prodName,
          category: prodCategory,
          brand: prodBrand,
          costPrice: Number(prodCostPrice),
          sellingPrice: Number(prodSellingPrice),
          stock: Number(prodStock),
          minStock: Number(prodMinStock),
          unit: prodUnit,
          ncm: prodNcm,
          cfop: prodCfop,
          warrantyDays: Number(prodWarrantyDays),
          imageUrl: prodImageUrl || undefined
        },
        clientRequestId: requestKeyRef.current
      });

      await onSaveProduct(payload);
      onSavedSuccess(
        editingProduct
          ? `Produto "${payload.name}" atualizado sem alteração direta de saldo.`
          : `Produto "${payload.name}" cadastrado com sucesso.`
      );
      onClose();
    } catch (err: any) {
      if (err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        resetRequestKey();
      }
      setFormError(formatStockApiError(err, 'Erro ao salvar produto.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Cabeçalho Fixo */}
        <div className="shrink-0 p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30 shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                {editingProduct ? 'Editar Produto / Peça' : 'Cadastrar Produto / Peça'}
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                {editingProduct
                  ? `SKU ${editingProduct.code || 'S/N'} • Atualização cadastral com saldo protegido`
                  : 'Preencha identificação, valores e nível mínimo de estoque'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white disabled:opacity-50 shrink-0"
            aria-label="Fechar formulário"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo com Rolagem Independente */}
        <form
          id="inventory-product-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5"
        >
          {editingProduct && editingProduct.isActive === false && (
            <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Ban className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Este produto está inativo no catálogo e não aceita novas saídas.</span>
              </div>
              {canManageInventory && onReactivateProduct && (
                <button
                  type="button"
                  disabled={isBusyReactivating || isSubmitting}
                  onClick={async () => {
                    await onReactivateProduct(editingProduct);
                    onClose();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] flex items-center gap-1 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reativar Produto</span>
                </button>
              )}
            </div>
          )}

          {/* Grupo 1: Identificação */}
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-800 pb-2">
              Identificação e Classificação
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Código de Barras / SKU *</label>
                <input
                  type="text"
                  required
                  disabled={isSubmitting}
                  value={prodCode}
                  onChange={(e) => {
                    setProdCode(e.target.value);
                    resetRequestKey();
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Categoria *</label>
                <select
                  disabled={isSubmitting}
                  value={prodCategory}
                  onChange={(e) => {
                    setProdCategory(e.target.value as Product['category']);
                    resetRequestKey();
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500"
                >
                  {PRODUCT_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.formLabel}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Nome Completo do Produto / Peça *</label>
              <input
                type="text"
                required
                disabled={isSubmitting}
                value={prodName}
                onChange={(e) => {
                  setProdName(e.target.value);
                  resetRequestKey();
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500"
                placeholder="Ex: SSD Kingston NV2 1TB M.2 NVMe PCIe 4.0"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Marca / Fabricante</label>
                <input
                  type="text"
                  disabled={isSubmitting}
                  value={prodBrand}
                  onChange={(e) => {
                    setProdBrand(e.target.value);
                    resetRequestKey();
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500"
                  placeholder="Ex: Kingston, HP, Epson, Dell..."
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Unidade de Medida</label>
                <input
                  type="text"
                  disabled={isSubmitting}
                  value={prodUnit}
                  onChange={(e) => {
                    setProdUnit(e.target.value);
                    resetRequestKey();
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500"
                  placeholder="UN, PC, M..."
                />
              </div>
            </div>
          </div>

          {/* Grupo 2: Imagem */}
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-blue-400" />
                <span>Foto do Produto (PDV e Catálogo)</span>
              </label>
              {prodImageUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setProdImageUrl('');
                    resetRequestKey();
                  }}
                  className="text-[10px] text-rose-400 hover:text-rose-300 font-semibold flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Remover Foto</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-4">
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl bg-slate-900 border border-slate-700/80 overflow-hidden flex items-center justify-center shrink-0">
                {prodImageUrl ? (
                  <img src={prodImageUrl} alt="Prévia" className="w-full h-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center justify-center text-slate-600 gap-1 text-center p-1">
                    <ImageIcon className="w-5 h-5 text-slate-600" />
                    <span className="text-[8px] font-bold uppercase text-slate-500">Sem foto</span>
                  </div>
                )}
              </div>

              <div className="flex-1 space-y-2 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept="image/*"
                    onChange={handleImageFileChange}
                    className="hidden"
                    id="prod-image-upload"
                  />
                  <label
                    htmlFor="prod-image-upload"
                    className={`cursor-pointer px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition flex items-center gap-1.5 shadow ${
                      isCompressingImage ? 'opacity-50 pointer-events-none' : ''
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {isCompressingImage
                        ? 'Processando...'
                        : prodImageUrl
                        ? 'Trocar Foto'
                        : 'Carregar Foto'}
                    </span>
                  </label>
                  <span className="text-[10px] text-slate-400">JPG, PNG ou WebP</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-slate-500 shrink-0">ou link:</span>
                  <input
                    type="text"
                    placeholder="https://exemplo.com/foto.jpg"
                    value={prodImageUrl}
                    onChange={(e) => {
                      setProdImageUrl(e.target.value);
                      resetRequestKey();
                    }}
                    className="flex-1 min-w-0 bg-slate-900 border border-slate-800 focus:border-blue-500 rounded-lg px-2.5 py-1 text-[11px] text-white focus:outline-none placeholder-slate-600 font-mono"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Grupo 3: Valores Financeiros (respeitando permissão financeira e hideRevenue) */}
          {!canViewFinancial ? (
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 flex items-center gap-2.5 text-xs text-slate-400">
              <Lock className="w-4 h-4 text-slate-500 shrink-0" />
              <span>
                Informações de custo, preço de venda e margem exigem permissão financeira e não são exibidas para este perfil.
              </span>
            </div>
          ) : (
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-800 pb-2">
                Preços e Margem
              </h4>
              {hideRevenue ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <span className="text-[10px] text-slate-400 block mb-1">Preço de Custo (R$)</span>
                      <div className="p-2 bg-slate-900 border border-slate-700 rounded-lg text-xs font-bold text-slate-300 select-none">
                        R$ •••••
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block mb-1">Preço de Venda (R$)</span>
                      <div className="p-2 bg-slate-900 border border-slate-700 rounded-lg text-xs font-bold text-emerald-400 select-none">
                        R$ •••••
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block mb-1">Margem Lucro</span>
                      <div className="p-2 bg-slate-900 border border-slate-700 rounded-lg text-xs font-bold text-blue-400 select-none">
                        •••••
                      </div>
                    </div>
                  </div>
                  <p className="text-[10px] text-amber-300/90">
                    {editingProduct
                      ? 'Modo Faturamento Oculto ativo: valores financeiros estão protegidos e serão preservados ao salvar.'
                      : 'Modo Faturamento Oculto ativo: campos de custo e venda ocultos para privacidade.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Preço de Custo (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      disabled={isSubmitting}
                      value={prodCostPrice}
                      onChange={(e) => {
                        setProdCostPrice(Number(e.target.value));
                        resetRequestKey();
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Preço de Venda (R$) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      disabled={isSubmitting}
                      value={prodSellingPrice}
                      onChange={(e) => {
                        setProdSellingPrice(Number(e.target.value));
                        resetRequestKey();
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-emerald-400 font-bold focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">Margem Lucro</label>
                    <div className="p-2 bg-slate-900 border border-slate-700 rounded-lg text-xs font-bold text-blue-400">
                      +{profitMarginPercent}%
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Grupo 4: Estoque */}
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-800 pb-2">
              Controle de Saldo
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] text-slate-400 block">
                    {editingProduct ? 'Estoque Atual (somente leitura)' : 'Estoque Inicial *'}
                  </label>
                  {editingProduct &&
                    editingProduct.category !== 'mao_de_obra' &&
                    editingProduct.isActive !== false &&
                    canMoveStock &&
                    onOpenStockMovement && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = editingProduct;
                          onClose();
                          onOpenStockMovement(target);
                        }}
                        className="text-[10px] font-bold text-blue-400 hover:text-blue-300"
                      >
                        Movimentar saldo →
                      </button>
                    )}
                </div>
                <input
                  type="number"
                  min="0"
                  step="any"
                  disabled={Boolean(editingProduct) || prodCategory === 'mao_de_obra' || isSubmitting}
                  value={prodCategory === 'mao_de_obra' ? 0 : prodStock}
                  onChange={(e) => {
                    setProdStock(Number(e.target.value));
                    resetRequestKey();
                  }}
                  className={`w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-bold ${
                    editingProduct || prodCategory === 'mao_de_obra' ? 'opacity-60 cursor-not-allowed' : ''
                  }`}
                />
                {editingProduct && (
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    Alterações de saldo exigem Entrada ou Ajuste Manual rastreável.
                  </span>
                )}
              </div>

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Estoque Mínimo (Alerta)</label>
                <input
                  type="number"
                  min="0"
                  disabled={prodCategory === 'mao_de_obra' || isSubmitting}
                  value={prodCategory === 'mao_de_obra' ? 0 : prodMinStock}
                  onChange={(e) => {
                    setProdMinStock(Number(e.target.value));
                    resetRequestKey();
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Grupo 5: Dados Fiscais e Garantia */}
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-800 pb-2">
              Informações Fiscais e Garantia
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">NCM Fiscal (NF-e)</label>
                <input
                  type="text"
                  disabled={isSubmitting}
                  value={prodNcm}
                  onChange={(e) => {
                    setProdNcm(e.target.value);
                    resetRequestKey();
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                  placeholder="84717090"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">CFOP Padrão</label>
                <input
                  type="text"
                  disabled={isSubmitting}
                  value={prodCfop}
                  onChange={(e) => {
                    setProdCfop(e.target.value);
                    resetRequestKey();
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                  placeholder="5102"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Garantia Padrão</label>
                <WarrantySelect
                  value={prodWarrantyDays}
                  onChange={(days) => {
                    setProdWarrantyDays(days);
                    resetRequestKey();
                  }}
                />
              </div>
            </div>
          </div>

          {formError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}
        </form>

        {/* Rodapé Fixo */}
        <div className="shrink-0 p-4 bg-slate-950 border-t border-slate-800 flex flex-col-reverse sm:flex-row justify-end gap-2">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl disabled:opacity-50 transition"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="inventory-product-form"
            disabled={isSubmitting}
            className="w-full sm:w-auto px-6 py-2.5 sm:py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-blue-600/30 disabled:opacity-50 flex items-center justify-center gap-1.5 transition"
          >
            {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{isSubmitting ? 'Salvando...' : 'Salvar Produto'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
