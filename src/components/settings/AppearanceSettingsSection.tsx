import React from 'react';
import {
  Palette,
  Moon,
  Sun,
  Contrast,
  Type,
  Sliders,
  Sparkles,
  RotateCcw,
  Image as ImageIcon,
  Store,
  Layout,
  Tag,
  Users,
  Hash,
  DollarSign,
  Eye,
  Laptop,
  PlusCircle,
  MessageSquare,
  ExternalLink,
  Printer,
  Edit,
  Trash2,
  Minus,
  Plus,
  Check,
  Save,
  PanelLeft,
  Rows,
  Globe
} from 'lucide-react';
import {
  FontFamily,
  FontSizeFooter,
  FontSizeHeading,
  FontSizeText,
  StoreSettings,
  ThemeMode,
  UiDensity,
  UserVisualPreferences
} from '../../types';
import {
  COLOR_PALETTES,
  DEFAULT_STATUS_COLORS,
  STATUS_LIST,
  getStatusBadgeStyle
} from '../../utils/themeCustomizer';
import { normalizeHeadingFontScale } from '../../utils/userPreferences';

export const FONT_OPTIONS: Array<{
  id: FontFamily;
  label: string;
  fontName: string;
  desc: string;
}> = [
  { id: 'system', label: 'Sistema / Plus Jakarta', fontName: 'Plus Jakarta Sans', desc: 'Padrão moderna do sistema, limpa e legível em qualquer tela' },
  { id: 'inter', label: 'Inter', fontName: 'Inter', desc: 'Projetada especialmente para interfaces e painéis de alta precisão' },
  { id: 'roboto', label: 'Roboto', fontName: 'Roboto', desc: 'Tipografia clássica, nítida e bem estruturada para tabelas' },
  { id: 'segoe', label: 'Segoe UI', fontName: 'Segoe UI', desc: 'Nativa do ecossistema Windows, familiar e equilibrada' },
  { id: 'poppins', label: 'Poppins', fontName: 'Poppins', desc: 'Geométrica, contemporânea e com contornos suaves' },
  { id: 'opensans', label: 'Open Sans', fontName: 'Open Sans', desc: 'Humanista, neutra e confortável para leitura prolongada' },
  { id: 'fira', label: 'Fira Sans', fontName: 'Fira Sans', desc: 'Técnica, elegante e com excelente contraste numérico' }
];

interface AppearanceSettingsSectionProps {
  formData: StoreSettings;
  onUpdateField: <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => void;
  onUpdateVisualField: <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => void;
  onAdjustNumericVisual: (
    field:
      | 'dashboardLogoSize'
      | 'storeNameFontSize'
      | 'selectionTabFontSize'
      | 'iconSizeGeneral'
      | 'badgeFontSize'
      | 'customerNameFontSize'
      | 'osNumberFontSize'
      | 'actionIconSize',
    delta: number,
    min: number,
    max: number
  ) => void;
  onThemeModeChange: (mode: ThemeMode) => void;
  onFontFamilyChange: (font: FontFamily) => void;
  onFontSizeTextChange: (size: FontSizeText) => void;
  onFontSizeHeadingChange: (size: FontSizeHeading) => void;
  onFontSizeFooterChange: (size: FontSizeFooter) => void;
  onDensityChange: (density: UiDensity) => void;
  onSidebarCollapsedChange: (collapsed: boolean) => void;
  onUpdateStatusColor: (statusKey: string, hexColor: string) => void;
  onResetStatusColor: (statusKey: string) => void;
  onResetAllStatusColors: () => void;
  onResetVisualDefaults: () => void;
  onSavePersonalPreferences: () => Promise<void>;
  onApplyAsGlobalDefault?: () => Promise<void>;
  isSavingPersonal?: boolean;
  canSaveGlobal?: boolean;
  personalFeedback?: string | null;
}

export const AppearanceSettingsSection: React.FC<AppearanceSettingsSectionProps> = ({
  formData,
  onUpdateVisualField,
  onAdjustNumericVisual,
  onThemeModeChange,
  onFontFamilyChange,
  onFontSizeTextChange,
  onFontSizeHeadingChange,
  onFontSizeFooterChange,
  onDensityChange,
  onSidebarCollapsedChange,
  onUpdateStatusColor,
  onResetStatusColor,
  onResetAllStatusColors,
  onResetVisualDefaults,
  onSavePersonalPreferences,
  onApplyAsGlobalDefault,
  isSavingPersonal = false,
  canSaveGlobal = false,
  personalFeedback
}) => {
  const effectiveHeadingScale = normalizeHeadingFontScale(formData.fontSizeHeading);

  const extractPersonalPrefs = (): Partial<UserVisualPreferences> => ({
    themeMode: formData.themeMode,
    fontFamily: formData.fontFamily,
    fontSizeText: formData.fontSizeText,
    fontSizeHeading: effectiveHeadingScale,
    fontSizeFooter: formData.fontSizeFooter,
    uiDensity: formData.uiDensity,
    sidebarCollapsed: Boolean(formData.sidebarCollapsed)
  });
  void extractPersonalPrefs;

  return (
    <div className="space-y-5">
      {/* Banner explicativo: Preferências Individuais vs Padrão Global */}
      <div className="macos-settings-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-500/15 text-purple-400 border border-purple-500/30 flex items-center justify-center shrink-0">
              <Palette className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-white">Aparência, Tipografia e Preferências da Interface</h3>
                <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30 font-bold uppercase">
                  Preferência Individual
                </span>
              </div>
              <p className="text-xs font-medium text-slate-400 mt-1 leading-relaxed">
                Tema, fonte, densidade e barra lateral são salvos para a sua conta e navegador sem interferir nos outros operadores.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onResetVisualDefaults}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold border border-slate-700 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
              <span>Restaurar Padrões Visuais</span>
            </button>
          </div>
        </div>

        {personalFeedback && (
          <div className="p-2.5 px-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{personalFeedback}</span>
          </div>
        )}
      </div>

      {/* Bloco 1: Tema, Densidade e Barra Lateral */}
      <div className="macos-settings-card rounded-2xl p-5 space-y-5">
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Sun className="w-4 h-4 text-amber-400" />
            <h4 className="text-xs font-bold text-white uppercase tracking-wider">Tema Visual do Sistema</h4>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                id: 'escuro' as ThemeMode,
                title: 'Modo Escuro',
                desc: 'Visual noturno elegante para conforto visual em bancada',
                icon: Moon,
                iconCls: 'bg-slate-800 text-blue-400'
              },
              {
                id: 'claro' as ThemeMode,
                title: 'Modo Claro',
                desc: 'Superfícies claras para lojas com alta iluminação',
                icon: Sun,
                iconCls: 'bg-amber-500/15 text-amber-400'
              },
              {
                id: 'misto' as ThemeMode,
                title: 'Modo Misto',
                desc: 'Menu lateral escuro com área operacional clara',
                icon: Contrast,
                iconCls: 'bg-cyan-500/15 text-cyan-400'
              }
            ].map((item) => {
              const Icon = item.icon;
              const active = (formData.themeMode || 'escuro') === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onThemeModeChange(item.id)}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between gap-2 outline-none focus:outline-none ${
                    active
                      ? 'bg-blue-600/15 border-blue-500 ring-1 ring-blue-500/40'
                      : 'macos-settings-inset border-slate-700/60 hover:border-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${item.iconCls}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    {active && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-600 text-white">
                        Ativo
                      </span>
                    )}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-white">{item.title}</div>
                    <p className="text-[11px] font-medium text-slate-400 mt-0.5 leading-snug">{item.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Densidade e Barra Lateral */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-800/80">
          <div className="macos-settings-inset rounded-xl p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <Rows className="w-4 h-4 text-emerald-400" />
              <div>
                <h5 className="text-xs font-bold text-white">Densidade da Interface</h5>
                <p className="text-[11px] font-medium text-slate-400 mt-0.5">Ajusta espaçamentos de cartões e linhas das tabelas.</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'padrao' as UiDensity, label: 'Padrão Confortável' },
                { id: 'compacta' as UiDensity, label: 'Compacta (Mais Dados)' }
              ].map((d) => {
                const active = (formData.uiDensity || 'padrao') === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onDensityChange(d.id)}
                    className={`py-2 px-2.5 rounded-lg text-xs font-bold border transition cursor-pointer outline-none ${
                      active
                        ? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/60'
                        : 'macos-settings-card text-slate-300 border-slate-700/60 hover:border-slate-500'
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="macos-settings-inset rounded-xl p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <PanelLeft className="w-4 h-4 text-cyan-400" />
              <div>
                <h5 className="text-xs font-bold text-white">Barra Lateral (Desktop)</h5>
                <p className="text-[11px] font-medium text-slate-400 mt-0.5">Exibe rótulos completos ou apenas ícones no menu lateral.</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { collapsed: false, label: 'Expandida Completa' },
                { collapsed: true, label: 'Recolhida (Ícones)' }
              ].map((opt) => {
                const active = Boolean(formData.sidebarCollapsed) === opt.collapsed;
                return (
                  <button
                    key={String(opt.collapsed)}
                    type="button"
                    onClick={() => onSidebarCollapsedChange(opt.collapsed)}
                    className={`py-2 px-2.5 rounded-lg text-xs font-bold border transition cursor-pointer outline-none ${
                      active
                        ? 'bg-cyan-600/20 text-cyan-300 border-cyan-500/60'
                        : 'macos-settings-card text-slate-300 border-slate-700/60 hover:border-slate-500'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bloco 2: Tipografia */}
      <div className="macos-settings-card rounded-2xl p-5 space-y-5">
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Type className="w-4 h-4 text-sky-400" />
            <h4 className="text-xs font-bold text-white uppercase tracking-wider">Família de Fonte e Escalas</h4>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {FONT_OPTIONS.map((font) => {
              const isSelected = (formData.fontFamily || 'system') === font.id;
              return (
                <button
                  key={font.id}
                  type="button"
                  onClick={() => onFontFamilyChange(font.id)}
                  className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-blue-600/15 border-blue-500 ring-1 ring-blue-500/40'
                      : 'macos-settings-inset hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-xs text-white" style={{ fontFamily: font.fontName }}>
                      {font.label}
                    </span>
                    {isSelected && (
                      <span className="w-4 h-4 rounded-full bg-blue-500 text-white flex items-center justify-center">
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-medium text-slate-400 leading-snug">{font.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-4 border-t border-slate-800/80">
          <div className="macos-settings-inset p-3.5 rounded-xl space-y-2">
            <label className="text-xs font-semibold text-white block">Tamanho da Fonte de Texto</label>
            <select
              value={formData.fontSizeText || 'padrao'}
              onChange={(e) => onFontSizeTextChange(e.target.value as FontSizeText)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
            >
              <option value="pequeno">Pequeno (11px)</option>
              <option value="padrao">Padrão (12px - 14px)</option>
              <option value="medio">Médio (13px - 15px)</option>
              <option value="grande">Grande (14px - 16px)</option>
              <option value="extra_grande">Extra Grande (15px - 17px)</option>
            </select>
          </div>

          <div className="macos-settings-inset p-3.5 rounded-xl space-y-2">
            <label className="text-xs font-semibold text-white block">Tamanho da Fonte de Títulos</label>
            <select
              value={effectiveHeadingScale}
              onChange={(e) => onFontSizeHeadingChange(e.target.value as FontSizeHeading)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
            >
              <option value="compacto">Compacto (16px - 20px)</option>
              <option value="padrao">Padrão (18px - 24px)</option>
              <option value="grande">Grande (20px - 28px)</option>
              <option value="destaque">Destaque (22px - 32px)</option>
            </select>
          </div>

          <div className="macos-settings-inset p-3.5 rounded-xl space-y-2">
            <label className="text-xs font-semibold text-white block">Fonte de Rodapés / Legendas</label>
            <select
              value={formData.fontSizeFooter || 'padrao'}
              onChange={(e) => onFontSizeFooterChange(e.target.value as FontSizeFooter)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
            >
              <option value="pequeno">Pequeno (10.5px)</option>
              <option value="padrao">Padrão (11.5px)</option>
              <option value="medio">Médio (12.5px)</option>
              <option value="grande">Grande (14px)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Bloco 3: Identidade Visual, Cores, Marca & Listagens */}
      <div className="macos-settings-card rounded-2xl p-5 space-y-5">
        <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3">
          <Sparkles className="w-4 h-4 text-amber-400" />
          <div>
            <h4 className="text-xs font-bold text-white uppercase tracking-wider">
              Marca, Navegação, Cores de Preços e Tabelas de OS
            </h4>
            <p className="text-xs font-medium text-slate-400 mt-0.5">
              Ajustes visuais de logo, menus, botões primários, destaque de valores e listagens de Ordens de Serviço.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Logo */}
          <div className="macos-settings-inset p-4 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-white flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-sky-400" />
                <span>Tamanho da Logo no Menu</span>
              </label>
              <span className="px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-400 border border-sky-500/20 text-xs font-mono font-bold">
                {formData.dashboardLogoSize || 44}px
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onAdjustNumericVisual('dashboardLogoSize', -4, 28, 96)}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min="28"
                max="96"
                step="2"
                value={formData.dashboardLogoSize || 44}
                onChange={(e) => onUpdateVisualField('dashboardLogoSize', Number(e.target.value))}
                className="flex-1 accent-sky-500 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => onAdjustNumericVisual('dashboardLogoSize', 4, 28, 96)}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Nome da Loja */}
          <div className="macos-settings-inset p-4 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-white flex items-center gap-2">
                <Store className="w-4 h-4 text-blue-400" />
                <span>Nome da Loja (Tamanho & Cor)</span>
              </label>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 text-xs font-mono font-bold">
                  {formData.storeNameFontSize || 14}px
                </span>
                <input
                  type="color"
                  value={formData.storeNameColor || '#ffffff'}
                  onChange={(e) => onUpdateVisualField('storeNameColor', e.target.value)}
                  className="w-5 h-5 rounded cursor-pointer border border-slate-700 bg-transparent p-0"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onAdjustNumericVisual('storeNameFontSize', -1, 12, 32)}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min="12"
                max="32"
                step="1"
                value={formData.storeNameFontSize || 14}
                onChange={(e) => onUpdateVisualField('storeNameFontSize', Number(e.target.value))}
                className="flex-1 accent-blue-500 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => onAdjustNumericVisual('storeNameFontSize', 1, 12, 32)}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Menu lateral */}
          <div className="macos-settings-inset p-4 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-white flex items-center gap-2">
                <Layout className="w-4 h-4 text-indigo-400" />
                <span>Menus & Abas de Seleção</span>
              </label>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 text-xs font-mono font-bold">
                  {formData.selectionTabFontSize || 12}px
                </span>
                <input
                  type="color"
                  value={formData.selectionTabActiveColor || '#2563eb'}
                  onChange={(e) => onUpdateVisualField('selectionTabActiveColor', e.target.value)}
                  className="w-5 h-5 rounded cursor-pointer border border-slate-700 bg-transparent p-0"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onAdjustNumericVisual('selectionTabFontSize', -1, 10, 22)}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min="10"
                max="22"
                step="1"
                value={formData.selectionTabFontSize || 12}
                onChange={(e) => onUpdateVisualField('selectionTabFontSize', Number(e.target.value))}
                className="flex-1 accent-indigo-500 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => onAdjustNumericVisual('selectionTabFontSize', 1, 10, 22)}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Ícones & Cor Primária & Preços */}
          <div className="macos-settings-inset p-4 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-white flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-emerald-400" />
                <span>Destaque de Preços e Ícones Gerais</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  title="Cor de destaque de valores"
                  value={formData.priceHighlightColor || '#34d399'}
                  onChange={(e) => onUpdateVisualField('priceHighlightColor', e.target.value)}
                  className="w-5 h-5 rounded cursor-pointer border border-slate-700 bg-transparent p-0"
                />
                <input
                  type="color"
                  title="Cor primária dos botões"
                  value={formData.primaryColor || '#2563eb'}
                  onChange={(e) => onUpdateVisualField('primaryColor', e.target.value)}
                  className="w-5 h-5 rounded cursor-pointer border border-slate-700 bg-transparent p-0"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">Ícones:</span>
              <button
                type="button"
                onClick={() => onAdjustNumericVisual('iconSizeGeneral', -2, 12, 34)}
                className="p-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="range"
                min="12"
                max="34"
                step="2"
                value={formData.iconSizeGeneral || 18}
                onChange={(e) => onUpdateVisualField('iconSizeGeneral', Number(e.target.value))}
                className="flex-1 accent-emerald-500 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => onAdjustNumericVisual('iconSizeGeneral', 2, 12, 34)}
                className="p-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
              >
                <Plus className="w-3 h-3" />
              </button>
              <span className="text-[11px] font-mono font-bold text-emerald-400">{formData.iconSizeGeneral || 18}px</span>
            </div>
          </div>
        </div>

        {/* Controles Visuais da Tabela de OS (antes misturados na aba OS) */}
        <div className="border-t border-slate-800/80 pt-4 space-y-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-cyan-400" />
            <h5 className="text-xs font-bold text-white">Tipografia & Badges da Tabela de Ordens de Serviço</h5>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Badges */}
            <div className="macos-settings-inset p-3.5 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Tamanho Status</span>
                </span>
                <span className="text-[11px] font-mono text-cyan-400 font-bold">{formData.badgeFontSize || 10}px</span>
              </div>
              <input
                type="range"
                min="8"
                max="18"
                step="0.5"
                value={formData.badgeFontSize || 10}
                onChange={(e) => onUpdateVisualField('badgeFontSize', Number(e.target.value))}
                className="w-full accent-cyan-500 cursor-pointer"
              />
              <div className="grid grid-cols-2 gap-1">
                {(['compacto', 'padrao', 'amplo', 'destaque'] as const).map((pad) => (
                  <button
                    key={pad}
                    type="button"
                    onClick={() => onUpdateVisualField('badgePadding', pad)}
                    className={`py-1 px-1.5 rounded-lg text-[10px] font-bold border capitalize transition ${
                      (formData.badgePadding || 'padrao') === pad
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                    }`}
                  >
                    {pad}
                  </button>
                ))}
              </div>
            </div>

            {/* Nome do Cliente */}
            <div className="macos-settings-inset p-3.5 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-blue-400" />
                  <span>Cliente na OS</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono text-blue-400 font-bold">{formData.customerNameFontSize || 13}px</span>
                  <input
                    type="color"
                    value={formData.customerNameColor || '#e2e8f0'}
                    onChange={(e) => onUpdateVisualField('customerNameColor', e.target.value)}
                    className="w-4 h-4 rounded cursor-pointer border border-slate-700 bg-transparent p-0"
                  />
                </div>
              </div>
              <input
                type="range"
                min="10"
                max="22"
                step="1"
                value={formData.customerNameFontSize || 13}
                onChange={(e) => onUpdateVisualField('customerNameFontSize', Number(e.target.value))}
                className="w-full accent-blue-500 cursor-pointer"
              />
              <div className="flex flex-wrap gap-1">
                {COLOR_PALETTES.customer.slice(0, 6).map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => onUpdateVisualField('customerNameColor', c.hex)}
                    className="w-4 h-4 rounded-full border border-slate-700"
                    style={{ backgroundColor: c.hex }}
                    title={c.label}
                  />
                ))}
              </div>
            </div>

            {/* Número OS */}
            <div className="macos-settings-inset p-3.5 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Hash className="w-3.5 h-3.5 text-sky-400" />
                  <span>Número OS</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono text-sky-400 font-bold">{formData.osNumberFontSize || 14}px</span>
                  <input
                    type="color"
                    value={formData.osNumberColor || '#38bdf8'}
                    onChange={(e) => onUpdateVisualField('osNumberColor', e.target.value)}
                    className="w-4 h-4 rounded cursor-pointer border border-slate-700 bg-transparent p-0"
                  />
                </div>
              </div>
              <input
                type="range"
                min="10"
                max="24"
                step="1"
                value={formData.osNumberFontSize || 14}
                onChange={(e) => onUpdateVisualField('osNumberFontSize', Number(e.target.value))}
                className="w-full accent-sky-500 cursor-pointer"
              />
              <div className="flex flex-wrap gap-1">
                {COLOR_PALETTES.osNumber.slice(0, 6).map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => onUpdateVisualField('osNumberColor', c.hex)}
                    className="w-4 h-4 rounded-full border border-slate-700"
                    style={{ backgroundColor: c.hex }}
                    title={c.label}
                  />
                ))}
              </div>
            </div>

            {/* Ícones de Ação */}
            <div className="macos-settings-inset p-3.5 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>Ícones de Ação</span>
                </span>
                <span className="text-[11px] font-mono text-amber-400 font-bold">{formData.actionIconSize || 14}px</span>
              </div>
              <input
                type="range"
                min="12"
                max="24"
                step="1"
                value={formData.actionIconSize || 14}
                onChange={(e) => onUpdateVisualField('actionIconSize', Number(e.target.value))}
                className="w-full accent-amber-500 cursor-pointer"
              />
              <div className="flex flex-wrap gap-1">
                {[12, 14, 16, 18].map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => onUpdateVisualField('actionIconSize', sz)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                      (formData.actionIconSize || 14) === sz
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-slate-900 text-slate-400 border-slate-800'
                    }`}
                  >
                    {sz}px
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Cores dos Status */}
        <div className="border-t border-slate-800/80 pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h5 className="text-xs font-bold text-white">Cores dos Status das Ordens de Serviço</h5>
              <p className="text-[11px] font-medium text-slate-400 mt-0.5">Personalize cada etiqueta de situação em tempo real.</p>
            </div>
            <button
              type="button"
              onClick={onResetAllStatusColors}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white text-[11px] font-semibold border border-slate-700 transition cursor-pointer"
            >
              <RotateCcw className="w-3 h-3 text-purple-400" />
              <span>Restaurar Cores dos Status</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {STATUS_LIST.map((st) => {
              const currentColor = formData.statusColors?.[st.key] || DEFAULT_STATUS_COLORS[st.key] || '#64748b';
              return (
                <div key={st.key} className="macos-settings-inset p-2.5 rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      style={getStatusBadgeStyle(st.key, formData.statusColors, formData.badgeFontSize, formData.badgePadding)}
                      className="app-status-badge"
                    >
                      {st.label}
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="color"
                        value={currentColor}
                        onChange={(e) => onUpdateStatusColor(st.key, e.target.value)}
                        className="w-5 h-5 rounded cursor-pointer border border-slate-700 bg-transparent p-0"
                        title={`Alterar cor de ${st.label}`}
                      />
                      <button
                        type="button"
                        onClick={() => onResetStatusColor(st.key)}
                        className="text-slate-400 hover:text-amber-400 p-0.5 transition"
                        title="Restaurar cor padrão"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Simulador ao vivo da OS */}
        <div className="border-t border-slate-800/80 pt-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <Eye className="w-4 h-4 text-blue-400" />
            <span>Simulador em Tempo Real</span>
          </div>
          <div className="macos-settings-inset p-3.5 rounded-xl flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
                <Laptop className="w-4 h-4 text-blue-400" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="font-extrabold"
                    style={{ fontSize: `${formData.osNumberFontSize || 14}px`, color: formData.osNumberColor || '#38bdf8' }}
                  >
                    #1048
                  </span>
                  <span
                    style={getStatusBadgeStyle('manutencao', formData.statusColors, formData.badgeFontSize, formData.badgePadding)}
                    className="app-status-badge"
                  >
                    Na Bancada
                  </span>
                </div>
                <div
                  className="font-bold truncate mt-0.5"
                  style={{
                    fontSize: `${formData.customerNameFontSize || 13}px`,
                    color:
                      (formData.themeMode === 'claro' || formData.themeMode === 'misto') &&
                      (!formData.customerNameColor ||
                        formData.customerNameColor.toLowerCase() === '#e2e8f0' ||
                        formData.customerNameColor.toLowerCase() === '#ffffff')
                        ? '#1e293b'
                        : formData.customerNameColor || '#e2e8f0'
                  }}
                >
                  João Paulo Silva &bull; Notebook Dell Inspiron 15
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-extrabold text-sm" style={{ color: formData.priceHighlightColor || '#34d399' }}>
                R$ 480,00
              </span>
              <div className="flex items-center gap-1">
                {[Eye, PlusCircle, MessageSquare, ExternalLink, Printer, Edit, Trash2].map((Icon, i) => (
                  <div key={i} className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
                    <Icon style={{ width: `${formData.actionIconSize || 14}px`, height: `${formData.actionIconSize || 14}px` }} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Rodapé de Ações Separando Individual vs Global */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        {canSaveGlobal && onApplyAsGlobalDefault ? (
          <button
            type="button"
            onClick={onApplyAsGlobalDefault}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs border border-slate-700 transition cursor-pointer"
          >
            <Globe className="w-4 h-4 text-blue-400" />
            <span>Definir este Visual como Padrão Global da Loja</span>
          </button>
        ) : (
          <span />
        )}

        <button
          type="button"
          disabled={isSavingPersonal}
          onClick={onSavePersonalPreferences}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-lg shadow-blue-600/25 transition active:scale-[0.98] disabled:opacity-50 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>Salvar Minhas Preferências Visuais</span>
        </button>
      </div>
    </div>
  );
};
