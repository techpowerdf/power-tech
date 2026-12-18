import React from 'react';
import {
  Store,
  Search,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Save,
  Wrench,
  ShieldCheck,
  ShoppingCart,
  Printer,
  CreditCard,
  FileSpreadsheet,
  TrendingDown,
  RotateCcw,
  PlusCircle,
  Trash2,
  MessageSquare,
  Star,
  FileDown,
  Folder,
  HardDrive,
  Receipt,
  DatabaseBackup,
  ArrowRight,
  Globe,
  X
} from 'lucide-react';
import { AuthUser, ExpenseCategoryDef, InfinitePayFeeConfig, StoreSettings } from '../../types';
import { NavTab } from '../Sidebar';
import { InfinitePayFeesSection } from './InfinitePayFeesSection';
import { SettingsCategoryId } from './settingsCatalog';
import { resolveCategoryIcon } from '../../views/ExpensesView';
import {
  DEFAULT_OS_DELIVERED_MESSAGE,
  DEFAULT_OS_READY_MESSAGE,
  DEFAULT_OS_REVIEW_MESSAGE,
  DEFAULT_POS_REVIEW_MESSAGE,
  DEFAULT_POS_SALE_MESSAGE
} from '../../services/whatsapp';
import { cleanDigits } from '../../services/cnpj';
import { formatPixSummary } from '../../utils/storeDocumentHelpers';

export interface CategoryPresetItem {
  name: string;
  color: string;
  bgColor: string;
  borderColor: string;
  hex: string;
}

export interface CategoryIconItem {
  name: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface StoreOperationalSectionsProps {
  activeCategory: 'empresa' | 'os' | 'vendas_orcamentos' | 'financeiro' | 'whatsapp' | 'sistema';
  formData: StoreSettings;
  onChangeField: <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => void;
  onSaveGlobal: (e: React.FormEvent) => Promise<void>;
  isSavingGlobal?: boolean;
  // CNPJ
  isSearchingCnpj: boolean;
  cnpjFeedback: { type: 'success' | 'error' | 'info'; message: string } | null;
  onCnpjChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onLookupCnpj: (digits: string) => Promise<void>;
  // Categorias Financeiras
  expenseCategories: ExpenseCategoryDef[];
  newCatLabel: string;
  newCatShortLabel: string;
  selectedColorIndex: number;
  selectedIconName: string;
  categoryFeedback: { type: 'success' | 'error'; message: string } | null;
  isSavingCategory: boolean;
  colorPresets: CategoryPresetItem[];
  iconPresets: CategoryIconItem[];
  onNewCatLabelChange: (val: string) => void;
  onNewCatShortLabelChange: (val: string) => void;
  onSelectColorIndex: (idx: number) => void;
  onSelectIconName: (name: string) => void;
  onDismissCategoryFeedback: () => void;
  onAddExpenseCategory: () => Promise<void>;
  onRemoveExpenseCategory: (catId: string, label: string) => Promise<void>;
  onRestoreDefaultExpenseCategories: () => Promise<void>;
  // Taxas InfinitePay
  onSaveInfinitePayFees?: (nextConfig: InfinitePayFeeConfig) => Promise<void>;
  onSelectCategory?: (category: SettingsCategoryId) => void;
  // Navegação e permissões
  currentUser?: AuthUser | null;
  onNavigateTab?: (tab: NavTab) => void;
}

export const StoreOperationalSections: React.FC<StoreOperationalSectionsProps> = ({
  activeCategory,
  formData,
  onChangeField,
  onSaveGlobal,
  isSavingGlobal = false,
  isSearchingCnpj,
  cnpjFeedback,
  onCnpjChange,
  onLookupCnpj,
  expenseCategories,
  newCatLabel,
  newCatShortLabel,
  selectedColorIndex,
  selectedIconName,
  categoryFeedback,
  isSavingCategory,
  colorPresets,
  iconPresets,
  onNewCatLabelChange,
  onNewCatShortLabelChange,
  onSelectColorIndex,
  onSelectIconName,
  onDismissCategoryFeedback,
  onAddExpenseCategory,
  onRemoveExpenseCategory,
  onRestoreDefaultExpenseCategories,
  onSaveInfinitePayFees,
  onSelectCategory,
  currentUser,
  onNavigateTab
}) => {
  const canAccessModule = (permKey: 'fiscal' | 'backup' | 'expenses' | 'quotes' | 'workOrders') => {
    if (!currentUser) return false;
    if (currentUser.role === 'admin' || !currentUser.permissions) return true;
    return currentUser.permissions[permKey] !== false;
  };

  const renderGlobalSaveFooter = (label: string) => (
    <div className="flex justify-end pt-2">
      <button
        type="submit"
        disabled={isSavingGlobal}
        className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-lg shadow-blue-600/25 transition active:scale-[0.98] disabled:opacity-50 cursor-pointer"
      >
        {isSavingGlobal ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
        <span>{label}</span>
      </button>
    </div>
  );

  // ============================================================================
  // 1. EMPRESA E LOJA
  // ============================================================================
  if (activeCategory === 'empresa') {
    return (
      <form onSubmit={onSaveGlobal} className="space-y-5">
        <div className="macos-settings-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/30 flex items-center justify-center shrink-0">
                <Store className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Identificação da Empresa e Loja</h3>
                <p className="text-xs font-medium text-slate-400 mt-0.5">
                  Dados cadastrais impressos nos cabeçalhos das OS, orçamentos e comprovantes de venda.
                </p>
              </div>
            </div>
            <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30 font-bold uppercase">
              Configuração Global
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">Razão Social *</label>
              <input
                type="text"
                required
                value={formData.storeName}
                onChange={(e) => onChangeField('storeName', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white uppercase focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">Nome Fantasia (Exibido no sistema e cupom)</label>
              <input
                type="text"
                value={formData.tradeName}
                onChange={(e) => onChangeField('tradeName', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white uppercase focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-200">CNPJ</label>
                {cleanDigits(formData.cnpj).length === 14 && (
                  <button
                    type="button"
                    disabled={isSearchingCnpj}
                    onClick={() => onLookupCnpj(cleanDigits(formData.cnpj))}
                    className="text-[11px] text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1 transition cursor-pointer"
                  >
                    {isSearchingCnpj ? <Loader2 className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}
                    <span>Consultar Dados na Receita</span>
                  </button>
                )}
              </div>
              <input
                type="text"
                placeholder="00.000.000/0000-00"
                value={formData.cnpj}
                onChange={onCnpjChange}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white font-mono focus:outline-none focus:border-blue-500"
              />
              {cnpjFeedback && (
                <div
                  className={`mt-1.5 p-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 ${
                    cnpjFeedback.type === 'success'
                      ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800/60'
                      : cnpjFeedback.type === 'error'
                      ? 'bg-amber-950/60 text-amber-300 border-amber-800/60'
                      : 'bg-blue-950/60 text-blue-300 border-blue-800/60'
                  }`}
                >
                  {cnpjFeedback.type === 'success' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />}
                  {cnpjFeedback.type === 'error' && <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-400" />}
                  {cnpjFeedback.type === 'info' && <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-blue-400" />}
                  <span className="truncate">{cnpjFeedback.message}</span>
                </div>
              )}
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">Inscrição Estadual (IE)</label>
              <input
                type="text"
                value={formData.ie || ''}
                onChange={(e) => onChangeField('ie', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white uppercase focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">Telefone Comercial</label>
              <input
                type="text"
                value={formData.phone}
                onChange={(e) => onChangeField('phone', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">WhatsApp da Loja</label>
              <input
                type="text"
                value={formData.whatsapp}
                onChange={(e) => onChangeField('whatsapp', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">E-mail de Contato</label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => onChangeField('email', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white normal-case focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="border-t border-slate-800/80 pt-4 space-y-4">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider">Endereço Comercial</h4>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">CEP</label>
                <input
                  type="text"
                  value={formData.cep}
                  onChange={(e) => onChangeField('cep', e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white font-mono focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-semibold text-slate-200 block mb-1">Logradouro</label>
                <input
                  type="text"
                  value={formData.street}
                  onChange={(e) => onChangeField('street', e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white uppercase focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Número</label>
                <input
                  type="text"
                  value={formData.number}
                  onChange={(e) => onChangeField('number', e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white uppercase focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Bairro</label>
                <input
                  type="text"
                  value={formData.neighborhood}
                  onChange={(e) => onChangeField('neighborhood', e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white uppercase focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Cidade</label>
                <input
                  type="text"
                  value={formData.city}
                  onChange={(e) => onChangeField('city', e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white uppercase focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Estado (UF)</label>
                <input
                  type="text"
                  maxLength={2}
                  value={formData.state}
                  onChange={(e) => onChangeField('state', e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs text-white uppercase focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>
        </div>

        {renderGlobalSaveFooter('Salvar Dados da Empresa')}
      </form>
    );
  }

  // ============================================================================
  // 2. ORDENS DE SERVIÇO
  // ============================================================================
  if (activeCategory === 'os') {
    return (
      <form onSubmit={onSaveGlobal} className="space-y-5">
        <div className="macos-settings-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-500/15 text-blue-400 border border-blue-500/30 flex items-center justify-center shrink-0">
                <Wrench className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Regras de Ordens de Serviço (OS)</h3>
                <p className="text-xs font-medium text-slate-400 mt-0.5">
                  Padrões de atendimento técnico, vias de impressão e termo legal de garantia da oficina.
                </p>
              </div>
            </div>
            <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30 font-bold uppercase">
              Configuração Global
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="macos-settings-inset rounded-xl p-4 space-y-2">
              <label className="text-xs font-bold text-white block">Técnico Padrão Sugerido nas OS</label>
              <input
                type="text"
                placeholder="Ex: TÉCNICO RESPONSÁVEL ou nome do técnico principal"
                value={formData.defaultTechnicianName || ''}
                onChange={(e) => onChangeField('defaultTechnicianName', e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white uppercase focus:outline-none focus:border-blue-500"
              />
              <p className="text-[11px] font-medium text-slate-400 leading-snug">
                Pré-preenchido automaticamente ao abrir uma nova OS (pode ser alterado livremente em cada atendimento).
              </p>
            </div>

            <div className="macos-settings-inset rounded-xl p-4 space-y-2">
              <label className="text-xs font-bold text-white block">Modo Padrão de Vias na Impressão A4 da OS</label>
              <select
                value={formData.defaultOsCopiesMode || 'inteira'}
                onChange={(e) =>
                  onChangeField('defaultOsCopiesMode', e.target.value as 'inteira' | 'ambas' | 'cliente')
                }
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
              >
                <option value="inteira">1 Via Completa (Folha A4 Inteira)</option>
                <option value="ambas">2 Vias na Mesma Folha (Loja + Cliente)</option>
                <option value="cliente">Somente Via do Cliente (Meia Folha)</option>
              </select>
              <p className="text-[11px] font-medium text-slate-400 leading-snug">
                Define a seleção inicial ao abrir a janela de impressão/PDF da OS.
              </p>
            </div>
          </div>

          <div className="macos-settings-inset rounded-xl p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <label className="text-xs font-bold text-white">
                Termo de Garantia e Responsabilidade Técnica (Impresso na OS)
              </label>
            </div>
            <p className="text-[11px] font-medium text-slate-400 leading-snug">
              Texto jurídico exibido no rodapé das vias impressas e em PDFs enviados ao cliente.
            </p>
            <textarea
              rows={5}
              value={formData.warrantyTerms}
              onChange={(e) => onChangeField('warrantyTerms', e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-xs font-medium text-white font-mono leading-relaxed focus:outline-none focus:border-blue-500 normal-case"
            />
          </div>

          <div className="macos-settings-inset rounded-xl p-4 space-y-2">
            <label className="text-xs font-bold text-white block">
              Rodapé Institucional em Documentos Comerciais <span className="text-slate-400 font-medium">(Opcional)</span>
            </label>
            <input
              type="text"
              placeholder="Ex: Horário de atendimento: Seg a Sex 09h às 18h | Acompanhe pelo WhatsApp"
              value={formData.documentFooterNote || ''}
              onChange={(e) => onChangeField('documentFooterNote', e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white normal-case focus:outline-none focus:border-blue-500"
            />
            <p className="text-[11px] font-medium text-slate-400 leading-snug">
              Exibido discretamente no rodapé de recibos de venda, OS completas e cupons térmicos.
            </p>
          </div>
        </div>

        {renderGlobalSaveFooter('Salvar Configurações de OS')}
      </form>
    );
  }

  // ============================================================================
  // 3. VENDAS (PDV) E ORÇAMENTOS
  // ============================================================================
  if (activeCategory === 'vendas_orcamentos') {
    const pixPreview = formatPixSummary(formData.pixKey, formData.pixType);
    return (
      <div className="space-y-5">
      <form onSubmit={onSaveGlobal} className="space-y-5">
        {/* Bloco PDV & Impressão */}
        <div className="macos-settings-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <ShoppingCart className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Vendas (PDV), Impressão e Recebimento PIX</h3>
                <p className="text-xs font-medium text-slate-400 mt-0.5">
                  Impressora padrão dos comprovantes do PDV, número inicial de vias e identificação da chave PIX.
                </p>
              </div>
            </div>
            <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold uppercase">
              Configuração Global
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="macos-settings-inset rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2 border-b border-slate-800 pb-2">
                <Printer className="w-4 h-4 text-blue-400" />
                <h4 className="text-xs font-bold text-white">Impressora e Vias Padrão do PDV</h4>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Formato Padrão ao Abrir Recibo</label>
                <select
                  value={formData.printerType}
                  onChange={(e) => onChangeField('printerType', e.target.value as StoreSettings['printerType'])}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
                >
                  <option value="termica_80mm">Térmica Não Fiscal 80mm (Bobina Padrão)</option>
                  <option value="termica_58mm">Térmica Compacta 58mm (Mini Bobina)</option>
                  <option value="a4">Folha Padrão A4 (Folha Inteira / Meia Folha / 2 Vias)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Número Padrão de Vias (Modo A4)</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: 1 as const, label: '1 Via (Meia Folha)' },
                    { value: 2 as const, label: '2 Vias (Cliente + Loja)' }
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChangeField('defaultSaleCopies', opt.value)}
                      className={`py-2 px-2.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                        (formData.defaultSaleCopies || 1) === opt.value
                          ? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/60'
                          : 'bg-slate-900 text-slate-300 border-slate-700 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {(formData.defaultSaleCopies || 1) === 1 && (
                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1">
                    Layout Padrão com 1 Via (Modo A4)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: 'meia_folha' as const, label: '1 Via (Meia Folha)' },
                      { value: 'folha_inteira' as const, label: 'Folha Inteira A4' }
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onChangeField('defaultSaleA4Layout', opt.value)}
                        className={`py-2 px-2.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                          (formData.defaultSaleA4Layout || 'meia_folha') === opt.value
                            ? 'bg-blue-600/20 text-blue-300 border-blue-500/60'
                            : 'bg-slate-900 text-slate-300 border-slate-700 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2.5 cursor-pointer pt-2 border-t border-slate-800/80">
                <input
                  type="checkbox"
                  checked={formData.autoPrintAfterSave}
                  onChange={(e) => onChangeField('autoPrintAfterSave', e.target.checked)}
                  className="rounded border-slate-700 text-blue-600 focus:ring-0 w-4 h-4 cursor-pointer"
                />
                <span className="text-xs text-slate-300 font-medium">
                  Abrir impressão automaticamente após concluir venda ou nova OS
                </span>
              </label>
            </div>

            <div className="macos-settings-inset rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2 border-b border-slate-800 pb-2">
                <CreditCard className="w-4 h-4 text-emerald-400" />
                <h4 className="text-xs font-bold text-white">Chave PIX nos Comprovantes e Mensagens</h4>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Tipo da Chave PIX</label>
                <select
                  value={formData.pixType}
                  onChange={(e) => onChangeField('pixType', e.target.value as StoreSettings['pixType'])}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
                >
                  <option value="cnpj">CNPJ</option>
                  <option value="cpf">CPF</option>
                  <option value="telefone">Celular / WhatsApp</option>
                  <option value="email">E-mail</option>
                  <option value="aleatoria">Chave Aleatória (EVP)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Chave PIX Cadastrada</label>
                <input
                  type="text"
                  placeholder="Informe a chave PIX da loja..."
                  value={formData.pixKey}
                  onChange={(e) => onChangeField('pixKey', e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white font-mono normal-case focus:outline-none focus:border-blue-500"
                />
              </div>

              {pixPreview && (
                <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 text-xs text-slate-300">
                  <span className="text-slate-400 block text-[11px] font-medium mb-0.5">Prévia no comprovante:</span>
                  <strong className="font-mono text-emerald-400">PIX ({pixPreview})</strong>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Bloco Padrões de Orçamento */}
        <div className="macos-settings-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 border-b border-slate-800 pb-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Padrões de Orçamentos / Propostas</h3>
              <p className="text-xs font-medium text-slate-400 mt-0.5">
                Prazo de validade e condições comerciais preenchidas ao iniciar um novo orçamento.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">Validade Padrão (Dias)</label>
              <input
                type="number"
                min={1}
                max={365}
                value={formData.quoteDefaultValidDays ?? 10}
                onChange={(e) => onChangeField('quoteDefaultValidDays', Math.max(1, Math.min(365, Number(e.target.value) || 10)))}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs text-white font-bold focus:outline-none focus:border-blue-500"
              />
              <p className="text-[11px] font-medium text-slate-400 mt-1">Entre 1 e 365 dias a partir da emissão.</p>
            </div>

            <div className="md:col-span-2">
              <label className="text-xs font-semibold text-slate-200 block mb-1">Observações & Condições de Pagamento Padrão</label>
              <textarea
                rows={3}
                value={formData.quoteDefaultNotes ?? ''}
                onChange={(e) => onChangeField('quoteDefaultNotes', e.target.value)}
                placeholder="Ex: Condições: Pagamento em até 3x no cartão ou 5% de desconto no PIX."
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white normal-case leading-relaxed focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {renderGlobalSaveFooter('Salvar Configurações de PDV & Orçamentos')}
      </form>

      <InfinitePayFeesSection
        value={formData.infinitePayFees}
        onChange={(nextConfig) => onChangeField('infinitePayFees', nextConfig)}
        onSaveFees={onSaveInfinitePayFees}
        isSaving={isSavingGlobal}
      />
      </div>
    );
  }

  // ============================================================================
  // 4. FINANCEIRO E CATEGORIAS
  // ============================================================================
  if (activeCategory === 'financeiro') {
    return (
      <div className="space-y-5">
        <div className="macos-settings-card rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-600/20 text-rose-400 border border-rose-500/30 flex items-center justify-center shrink-0">
              <TrendingDown className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-white">Categorias de Despesas Integradas ao Financeiro</h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-bold uppercase">
                  Integração Ativa
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Todas as categorias abaixo alimentam lançamentos, filtros, contas a pagar, recorrências e gráficos financeiros.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onSelectCategory && (
              <button
                type="button"
                onClick={() => onSelectCategory('vendas_orcamentos')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 text-blue-300 text-xs font-semibold transition cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Taxas InfinitePay (PDV)</span>
              </button>
            )}
            {canAccessModule('expenses') && onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('despesas')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition cursor-pointer"
              >
                <span>Abrir Financeiro</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onRestoreDefaultExpenseCategories}
              disabled={isSavingCategory}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 text-amber-400" />
              <span>Restaurar Padrões</span>
            </button>
          </div>
        </div>

        {categoryFeedback && (
          <div
            className={`p-3.5 rounded-xl border flex items-center justify-between gap-2 text-xs font-semibold ${
              categoryFeedback.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
            }`}
          >
            <div className="flex items-center gap-2">
              {categoryFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{categoryFeedback.message}</span>
            </div>
            <button type="button" onClick={onDismissCategoryFeedback} className="text-slate-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Adicionar Categoria */}
        <div className="macos-settings-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
            <PlusCircle className="w-5 h-5 text-rose-400" />
            <h4 className="text-sm font-bold text-white">Nova Categoria Financeira</h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs text-slate-300 font-semibold block mb-1">Nome Completo *</label>
              <input
                type="text"
                placeholder="Ex: ALUGUEL, MARKETING, CONTABILIDADE..."
                value={newCatLabel}
                onChange={(e) => onNewCatLabelChange(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500 uppercase font-semibold"
              />
            </div>
            <div>
              <label className="text-xs text-slate-300 font-semibold block mb-1">Nome Curto (Opcional)</label>
              <input
                type="text"
                placeholder="Ex: ALUGUEL"
                value={newCatShortLabel}
                onChange={(e) => onNewCatShortLabelChange(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500 uppercase font-semibold"
              />
            </div>
          </div>

          <div>
            <label className="text-xs text-slate-300 font-semibold block mb-2">Cor da Categoria</label>
            <div className="flex flex-wrap gap-2">
              {colorPresets.map((cp, idx) => (
                <button
                  key={cp.name}
                  type="button"
                  onClick={() => onSelectColorIndex(idx)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition cursor-pointer ${
                    selectedColorIndex === idx
                      ? `${cp.bgColor} ${cp.color} ${cp.borderColor} ring-1 ring-white/30`
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: cp.hex }} />
                  <span>{cp.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs text-slate-300 font-semibold block mb-2">Ícone</label>
            <div className="flex flex-wrap gap-1.5">
              {iconPresets.map((ip) => {
                const IconComp = ip.icon;
                const active = selectedIconName === ip.name;
                return (
                  <button
                    key={ip.name}
                    type="button"
                    onClick={() => onSelectIconName(ip.name)}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition cursor-pointer ${
                      active
                        ? 'bg-rose-600/20 text-rose-300 border-rose-500/50'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <IconComp className="w-3.5 h-3.5" />
                    <span>{ip.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-800">
            <button
              type="button"
              disabled={isSavingCategory || !newCatLabel.trim()}
              onClick={onAddExpenseCategory}
              className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shadow-md shadow-rose-600/25 transition disabled:opacity-50 cursor-pointer"
            >
              {isSavingCategory ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlusCircle className="w-4 h-4" />}
              <span>Adicionar Categoria</span>
            </button>
          </div>
        </div>

        {/* Categorias Ativas */}
        <div className="macos-settings-card rounded-2xl p-6 space-y-3">
          <h4 className="text-sm font-bold text-white">Categorias Ativas ({expenseCategories.length})</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {expenseCategories.map((cat) => {
              const IconComp = resolveCategoryIcon(cat.iconName);
              return (
                <div
                  key={cat.id}
                  className="macos-settings-inset flex items-center justify-between gap-2 p-3 rounded-xl"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${cat.bgColor || 'bg-slate-800'} ${cat.color || 'text-slate-300'} ${cat.borderColor || 'border-slate-700'}`}>
                      <IconComp className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-white block truncate">{cat.label}</span>
                      <span className="text-[10px] text-slate-400 block truncate">ID: {cat.id}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveExpenseCategory(cat.id, cat.label)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition shrink-0 cursor-pointer"
                    title="Remover categoria"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // 5. WHATSAPP, MENSAGENS E AVALIAÇÕES
  // ============================================================================
  if (activeCategory === 'whatsapp') {
    const appendTag = (
      field:
        | 'posSaleMessageTemplate'
        | 'posReviewMessageTemplate'
        | 'osReadyMessageTemplate'
        | 'osDeliveredMessageTemplate'
        | 'osReviewMessageTemplate',
      fallback: string,
      tag: string
    ) => {
      const current = formData[field] ?? fallback;
      onChangeField(field, `${current} ${tag}`);
    };

    return (
      <form onSubmit={onSaveGlobal} className="space-y-5">
        {/* Link Único de Avaliação + Automação PDF */}
        <div className="macos-settings-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 border-b border-slate-800 pb-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Star className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Link de Avaliação & Automação de PDF via WhatsApp</h3>
              <p className="text-xs font-medium text-slate-400 mt-0.5">
                Configuração centralizada utilizada nas mensagens pós-venda (PDV) e pós-serviço (OS).
              </p>
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-200 block mb-1">
              Link de Avaliação da Loja (Google Meu Negócio) <span className="text-slate-400 font-medium">(Opcional)</span>
            </label>
            <input
              type="text"
              value={formData.googleReviewUrl || ''}
              onChange={(e) => onChangeField('googleReviewUrl', e.target.value)}
              placeholder="Ex: https://g.page/r/.../review"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-semibold text-white normal-case focus:outline-none focus:border-amber-500"
            />
            <p className="text-[11px] font-medium text-slate-400 mt-1">
              Substitui automaticamente a tag <code className="text-amber-400 font-mono font-bold">{'{link_avaliacao}'}</code> em qualquer mensagem.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
            <label className="macos-settings-inset flex items-center justify-between gap-3 p-3.5 rounded-xl cursor-pointer">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileDown className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <span className="text-xs font-bold text-white block">PDF automático no WhatsApp (PDV)</span>
                  <span className="text-[11px] font-medium text-slate-400 block">Baixa e anexa o recibo ao finalizar venda.</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={formData.posAutoSendPdfWhatsApp || false}
                onChange={(e) => onChangeField('posAutoSendPdfWhatsApp', e.target.checked)}
                className="rounded border-slate-700 text-emerald-600 focus:ring-0 w-4 h-4 shrink-0"
              />
            </label>

            <label className="macos-settings-inset flex items-center justify-between gap-3 p-3.5 rounded-xl cursor-pointer">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileDown className="w-4 h-4 text-blue-400 shrink-0" />
                <div>
                  <span className="text-xs font-bold text-white block">PDF automático no WhatsApp (OS)</span>
                  <span className="text-[11px] font-medium text-slate-400 block">Baixa o laudo/OS ao acionar envio pelo WhatsApp.</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={formData.osAutoSendPdfWhatsApp || false}
                onChange={(e) => onChangeField('osAutoSendPdfWhatsApp', e.target.checked)}
                className="rounded border-slate-700 text-blue-600 focus:ring-0 w-4 h-4 shrink-0"
              />
            </label>
          </div>
        </div>

        {/* Mensagens de OS */}
        <div className="macos-settings-card rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
            <MessageSquare className="w-4 h-4 text-blue-400" />
            <h4 className="text-sm font-bold text-white">Mensagens de Ordens de Serviço (OS)</h4>
          </div>

          {/* OS Pronto Retirada */}
          <div className="macos-settings-inset p-4 rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-white block">Aviso: Equipamento Pronto para Retirada</span>
                <span className="text-[10px] text-slate-400">Enviada quando a OS passa para &quot;Pronta Retirada&quot;.</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onChangeField('osReadyMessageTemplate', DEFAULT_OS_READY_MESSAGE)}
                  className="text-[10px] text-slate-400 hover:text-emerald-400 underline cursor-pointer"
                >
                  Restaurar padrão
                </button>
                <input
                  type="checkbox"
                  checked={formData.osReadyMessageEnabled ?? true}
                  onChange={(e) => onChangeField('osReadyMessageEnabled', e.target.checked)}
                  className="rounded border-slate-700 text-emerald-600 focus:ring-0 w-4 h-4"
                />
              </div>
            </div>
            <textarea
              rows={3}
              value={formData.osReadyMessageTemplate ?? DEFAULT_OS_READY_MESSAGE}
              onChange={(e) => onChangeField('osReadyMessageTemplate', e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white normal-case leading-relaxed focus:outline-none focus:border-emerald-500"
            />
            <div className="flex flex-wrap gap-1.5">
              {['{cliente}', '{numero_os}', '{equipamento}', '{valor}', '{loja}', '{telefone}'].map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => appendTag('osReadyMessageTemplate', DEFAULT_OS_READY_MESSAGE, tag)}
                  className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-[10px] font-mono text-emerald-400 border border-slate-800 cursor-pointer"
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          {/* OS Entregue */}
          <div className="macos-settings-inset p-4 rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-white block">Aviso: OS Entregue ao Cliente</span>
                <span className="text-[10px] text-slate-400">Enviada automaticamente ao marcar status &quot;Entregue&quot;.</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onChangeField('osDeliveredMessageTemplate', DEFAULT_OS_DELIVERED_MESSAGE)}
                  className="text-[10px] text-slate-400 hover:text-blue-400 underline cursor-pointer"
                >
                  Restaurar padrão
                </button>
                <input
                  type="checkbox"
                  checked={formData.osDeliveredMessageEnabled || false}
                  onChange={(e) => onChangeField('osDeliveredMessageEnabled', e.target.checked)}
                  className="rounded border-slate-700 text-blue-600 focus:ring-0 w-4 h-4"
                />
              </div>
            </div>
            <textarea
              rows={3}
              value={formData.osDeliveredMessageTemplate ?? DEFAULT_OS_DELIVERED_MESSAGE}
              onChange={(e) => onChangeField('osDeliveredMessageTemplate', e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white normal-case leading-relaxed focus:outline-none focus:border-blue-500"
            />
            <div className="flex flex-wrap gap-1.5">
              {['{cliente}', '{numero_os}', '{equipamento}', '{valor}', '{loja}', '{telefone}'].map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => appendTag('osDeliveredMessageTemplate', DEFAULT_OS_DELIVERED_MESSAGE, tag)}
                  className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-[10px] font-mono text-cyan-400 border border-slate-800 cursor-pointer"
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          {/* Avaliação OS */}
          <div className="macos-settings-inset p-4 rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-white block">Avaliação Pós-Serviço (OS)</span>
                <span className="text-[10px] text-slate-400">Habilita envio de avaliação a partir da Ordem de Serviço.</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onChangeField('osReviewMessageTemplate', DEFAULT_OS_REVIEW_MESSAGE)}
                  className="text-[10px] text-slate-400 hover:text-amber-400 underline cursor-pointer"
                >
                  Restaurar padrão
                </button>
                <input
                  type="checkbox"
                  checked={formData.osReviewMessageEnabled !== false}
                  onChange={(e) => onChangeField('osReviewMessageEnabled', e.target.checked)}
                  className="rounded border-slate-700 text-amber-500 focus:ring-0 w-4 h-4"
                />
              </div>
            </div>
            <textarea
              rows={3}
              value={formData.osReviewMessageTemplate ?? DEFAULT_OS_REVIEW_MESSAGE}
              onChange={(e) => onChangeField('osReviewMessageTemplate', e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white normal-case leading-relaxed focus:outline-none focus:border-amber-500"
            />
            <div className="flex flex-wrap gap-1.5">
              {['{cliente}', '{numero_os}', '{equipamento}', '{valor}', '{loja}', '{telefone}', '{link_avaliacao}'].map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => appendTag('osReviewMessageTemplate', DEFAULT_OS_REVIEW_MESSAGE, tag)}
                  className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-[10px] font-mono text-amber-400 border border-slate-800 cursor-pointer"
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Mensagens do PDV */}
        <div className="macos-settings-card rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
            <MessageSquare className="w-4 h-4 text-emerald-400" />
            <h4 className="text-sm font-bold text-white">Mensagens de Vendas (PDV)</h4>
          </div>

          {/* Pós-Venda PDV */}
          <div className="macos-settings-inset p-4 rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-white block">Agradecimento / Pós-Venda junto ao Recibo</span>
                <span className="text-[10px] text-slate-400">Anexada ao texto do recibo enviado via WhatsApp no PDV.</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onChangeField('posSaleMessageTemplate', DEFAULT_POS_SALE_MESSAGE)}
                  className="text-[10px] text-slate-400 hover:text-emerald-400 underline cursor-pointer"
                >
                  Restaurar padrão
                </button>
                <input
                  type="checkbox"
                  checked={formData.posSaleMessageEnabled || false}
                  onChange={(e) => onChangeField('posSaleMessageEnabled', e.target.checked)}
                  className="rounded border-slate-700 text-emerald-600 focus:ring-0 w-4 h-4"
                />
              </div>
            </div>
            <textarea
              rows={3}
              value={formData.posSaleMessageTemplate ?? DEFAULT_POS_SALE_MESSAGE}
              onChange={(e) => onChangeField('posSaleMessageTemplate', e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white normal-case leading-relaxed focus:outline-none focus:border-emerald-500"
            />
            <div className="flex flex-wrap gap-1.5">
              {['{cliente}', '{numero_venda}', '{valor}', '{loja}', '{telefone}'].map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => appendTag('posSaleMessageTemplate', DEFAULT_POS_SALE_MESSAGE, tag)}
                  className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-[10px] font-mono text-emerald-400 border border-slate-800 cursor-pointer"
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          {/* Avaliação PDV */}
          <div className="macos-settings-inset p-4 rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-white block">Avaliação de Venda (Histórico PDV)</span>
                <span className="text-[10px] text-slate-400">Habilita o botão de solicitar avaliação nas vendas do PDV.</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onChangeField('posReviewMessageTemplate', DEFAULT_POS_REVIEW_MESSAGE)}
                  className="text-[10px] text-slate-400 hover:text-amber-400 underline cursor-pointer"
                >
                  Restaurar padrão
                </button>
                <input
                  type="checkbox"
                  checked={formData.posReviewMessageEnabled !== false}
                  onChange={(e) => onChangeField('posReviewMessageEnabled', e.target.checked)}
                  className="rounded border-slate-700 text-amber-500 focus:ring-0 w-4 h-4"
                />
              </div>
            </div>
            <textarea
              rows={3}
              value={formData.posReviewMessageTemplate ?? DEFAULT_POS_REVIEW_MESSAGE}
              onChange={(e) => onChangeField('posReviewMessageTemplate', e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white normal-case leading-relaxed focus:outline-none focus:border-amber-500"
            />
            <div className="flex flex-wrap gap-1.5">
              {['{cliente}', '{numero_venda}', '{valor}', '{loja}', '{telefone}', '{link_avaliacao}'].map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => appendTag('posReviewMessageTemplate', DEFAULT_POS_REVIEW_MESSAGE, tag)}
                  className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-[10px] font-mono text-amber-400 border border-slate-800 cursor-pointer"
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>
        </div>

        {renderGlobalSaveFooter('Salvar Mensagens & Avaliações')}
      </form>
    );
  }

  // ============================================================================
  // 6. SISTEMA, DOCUMENTOS E ATALHOS TÉCNICOS
  // ============================================================================
  return (
    <form onSubmit={onSaveGlobal} className="space-y-5">
      {/* Diretório Único de Documentos */}
      <div className="macos-settings-card rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 flex items-center justify-center shrink-0">
              <Folder className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Diretório Central de Documentos & PDFs</h3>
              <p className="text-xs font-medium text-slate-400 mt-0.5">
                Pasta única no computador utilizada ao salvar e enviar recibos do PDV e Ordens de Serviço em PDF.
              </p>
            </div>
          </div>
        </div>

        <div>
          <label className="text-xs text-slate-200 font-semibold block mb-1.5">
            Caminho da Pasta Local no Servidor / Computador
          </label>
          <input
            type="text"
            placeholder="Ex: C:\InfoTech_Documentos"
            value={formData.documentsDirectory || ''}
            onChange={(e) => onChangeField('documentsDirectory', e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white font-mono normal-case focus:outline-none focus:border-cyan-500"
          />
          <div className="flex items-center gap-2 pt-2 flex-wrap">
            <span className="text-[11px] font-medium text-slate-400">Sugestões rápidas:</span>
            <button
              type="button"
              onClick={() => onChangeField('documentsDirectory', 'C:\\InfoTech_Documentos')}
              className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold font-mono text-emerald-400 border border-slate-800 cursor-pointer"
            >
              C:\InfoTech_Documentos
            </button>
            <button
              type="button"
              onClick={() => onChangeField('documentsDirectory', 'C:\\Users\\Power\\Documents\\InfoTech_Documentos')}
              className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold font-mono text-cyan-400 border border-slate-800 cursor-pointer"
            >
              Documentos do Usuário
            </button>
          </div>
        </div>
      </div>

      {/* Atalhos para Módulos Especializados (sem duplicação) */}
      <div className="macos-settings-card rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2.5 border-b border-slate-800 pb-3">
          <div className="w-9 h-9 rounded-xl bg-slate-800 text-blue-400 border border-slate-700 flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">Módulos Técnicos Dedicados</h3>
            <p className="text-xs font-medium text-slate-400 mt-0.5">
              Para segurança e integridade, Backup e Notas Fiscais mantêm seus painéis próprios. Use os atalhos abaixo conforme suas permissões.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="macos-settings-inset p-4 rounded-xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <DatabaseBackup className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">Backup Diário & Restauração</div>
                <div className="text-[11px] font-medium text-slate-400 mt-0.5">
                  {canAccessModule('backup')
                    ? 'Agendamento automático, pasta e restauração.'
                    : 'Sem permissão de acesso ao módulo de Backup.'}
                </div>
              </div>
            </div>
            {canAccessModule('backup') && onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('backup')}
                className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-bold shrink-0 flex items-center gap-1 cursor-pointer"
              >
                <span>Abrir</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="macos-settings-inset p-4 rounded-xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
                <Receipt className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">Notas Fiscais & Credenciais</div>
                <div className="text-[11px] font-medium text-slate-400 mt-0.5">
                  {canAccessModule('fiscal')
                    ? 'Ambiente fiscal, tokens protegidos e emissão.'
                    : 'Sem permissão de acesso ao módulo Fiscal.'}
                </div>
              </div>
            </div>
            {canAccessModule('fiscal') && onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('fiscal')}
                className="px-3 py-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/30 text-xs font-bold shrink-0 flex items-center gap-1 cursor-pointer"
              >
                <span>Abrir</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Diagnóstico Somente Leitura */}
      <div className="macos-settings-card rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-white">
          <Globe className="w-4 h-4 text-slate-400" />
          <span>Status Técnico do Ambiente (Somente Leitura)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="macos-settings-inset p-3 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 block mb-0.5">IP Local Detectado</span>
            <strong className="font-mono text-white">{formData.detectedLocalIp || '127.0.0.1'}</strong>
          </div>
          <div className="macos-settings-inset p-3 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 block mb-0.5">URL de Rede Local</span>
            <strong className="font-mono text-cyan-400 truncate block">{formData.detectedLocalUrl || 'Ambiente Local'}</strong>
          </div>
          <div className="macos-settings-inset p-3 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 block mb-0.5">Revisão das Configurações</span>
            <strong className="font-mono text-emerald-400">v{Number(formData.settingsVersion || 0)}</strong>
          </div>
        </div>
      </div>

      {renderGlobalSaveFooter('Salvar Configurações do Sistema')}
    </form>
  );
};
