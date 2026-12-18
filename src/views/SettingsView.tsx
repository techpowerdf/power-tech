import React, { useState, useEffect, useMemo } from 'react';
import {
  Sliders,
  Search,
  CheckCircle2,
  AlertCircle,
  X,
  Building2,
  ShoppingBag,
  Wrench,
  Utensils,
  Zap,
  Wifi,
  Droplets,
  Fuel,
  FileText,
  DollarSign,
  Briefcase,
  Tag,
  Sparkles,
  Receipt
} from 'lucide-react';
import {
  AuthUser,
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_OPERATOR_PERMISSIONS,
  ExpenseCategoryDef,
  FontFamily,
  FontSizeFooter,
  FontSizeHeading,
  FontSizeText,
  Seller,
  StoreSettings,
  SystemUser,
  ThemeMode,
  UiDensity,
  UserVisualPreferences
} from '../types';
import { NavTab } from '../components/Sidebar';
import { DEFAULT_EXPENSE_CATEGORIES } from './ExpensesView';
import {
  DEFAULT_OS_DELIVERED_MESSAGE,
  DEFAULT_OS_READY_MESSAGE,
  DEFAULT_OS_REVIEW_MESSAGE,
  DEFAULT_POS_REVIEW_MESSAGE,
  DEFAULT_POS_SALE_MESSAGE
} from '../services/whatsapp';
import { cleanDigits, formatCNPJ, lookupCNPJ } from '../services/cnpj';
import { api, setAuthToken } from '../services/api';
import {
  DEFAULT_STATUS_COLORS,
  DEFAULT_VISUAL_OPTIONS,
  VisualCustomizationOptions,
  applyVisualCustomizations
} from '../utils/themeCustomizer';
import {
  normalizeHeadingFontScale,
  resolveEffectiveUserPreferences
} from '../utils/userPreferences';
import { AdminPasswordModal, useAdminPasswordModal } from '../components/AdminPasswordModal';
import {
  SETTINGS_CATEGORIES,
  SettingsCategoryId,
  filterSettingsCategories,
  migrateLegacySettingsTabId
} from '../components/settings/settingsCatalog';
import { AppearanceSettingsSection } from '../components/settings/AppearanceSettingsSection';
import {
  SellerFormDataState,
  TeamAndUsersSection,
  UserFormDataState
} from '../components/settings/TeamAndUsersSection';
import { StoreOperationalSections } from '../components/settings/StoreOperationalSections';
import { InfinitePayFeeConfig } from '../types';

export type SettingsModuleTab = SettingsCategoryId;

interface SettingsViewProps {
  settings: StoreSettings;
  onSaveSettings: (settings: Partial<StoreSettings>) => Promise<void>;
  onSavePreferences?: (prefs: Partial<UserVisualPreferences>) => Promise<void>;
  onLivePreviewSettings?: (preview: Partial<StoreSettings>) => void;
  currentUser?: AuthUser | null;
  onUpdateCurrentUser?: (user: AuthUser) => void;
  sellers?: Seller[];
  onSaveSeller?: (seller: Partial<Seller>) => Promise<any>;
  onDeleteSeller?: (id: string, adminPassword?: string) => Promise<void>;
  onNavigateTab?: (tab: NavTab) => void;
}

const buildInitialFormData = (
  settings: StoreSettings,
  currentUser?: AuthUser | null
): StoreSettings => {
  const effectivePrefs = resolveEffectiveUserPreferences(currentUser, settings);
  return {
    ...settings,
    themeMode: effectivePrefs.themeMode || 'escuro',
    fontFamily: effectivePrefs.fontFamily || 'system',
    fontSizeText: effectivePrefs.fontSizeText || 'padrao',
    fontSizeHeading: normalizeHeadingFontScale(effectivePrefs.fontSizeHeading),
    fontSizeFooter: effectivePrefs.fontSizeFooter || 'padrao',
    uiDensity: effectivePrefs.uiDensity || 'padrao',
    sidebarCollapsed: Boolean(effectivePrefs.sidebarCollapsed),
    pixType: settings.pixType || 'cnpj',
    printerType: settings.printerType || 'termica_80mm',
    defaultSaleCopies: settings.defaultSaleCopies === 2 ? 2 : 1,
    defaultOsCopiesMode: settings.defaultOsCopiesMode || 'inteira',
    defaultTechnicianName: settings.defaultTechnicianName || '',
    quoteDefaultValidDays: settings.quoteDefaultValidDays ?? 10,
    quoteDefaultNotes:
      settings.quoteDefaultNotes ??
      'Condições: Pagamento em até 3x no cartão ou 5% de desconto no PIX.',
    documentFooterNote: settings.documentFooterNote || '',
    systemUrl: settings.systemUrl || '',
    publicTrackingUrl: settings.publicTrackingUrl || '',
    dashboardLogoSize:
      settings.dashboardLogoSize ??
      Number(localStorage.getItem('powertech_logo_size') || DEFAULT_VISUAL_OPTIONS.dashboardLogoSize),
    storeNameFontSize:
      settings.storeNameFontSize ??
      Number(localStorage.getItem('powertech_store_name_size') || DEFAULT_VISUAL_OPTIONS.storeNameFontSize),
    storeNameColor:
      settings.storeNameColor ||
      localStorage.getItem('powertech_store_name_color') ||
      DEFAULT_VISUAL_OPTIONS.storeNameColor,
    selectionTabFontSize:
      settings.selectionTabFontSize ??
      Number(localStorage.getItem('powertech_tab_font_size') || DEFAULT_VISUAL_OPTIONS.selectionTabFontSize),
    selectionTabActiveColor:
      settings.selectionTabActiveColor ||
      localStorage.getItem('powertech_tab_active_color') ||
      DEFAULT_VISUAL_OPTIONS.selectionTabActiveColor,
    selectionTabTextColor:
      settings.selectionTabTextColor ||
      localStorage.getItem('powertech_tab_text_color') ||
      DEFAULT_VISUAL_OPTIONS.selectionTabTextColor,
    iconSizeGeneral:
      settings.iconSizeGeneral ??
      Number(localStorage.getItem('powertech_icon_size') || DEFAULT_VISUAL_OPTIONS.iconSizeGeneral),
    iconColorGeneral: settings.iconColorGeneral ?? (localStorage.getItem('powertech_icon_color') || ''),
    badgeFontSize:
      settings.badgeFontSize ??
      Number(localStorage.getItem('powertech_badge_font_size') || DEFAULT_VISUAL_OPTIONS.badgeFontSize),
    badgePadding:
      settings.badgePadding ||
      (localStorage.getItem('powertech_badge_padding') as StoreSettings['badgePadding']) ||
      DEFAULT_VISUAL_OPTIONS.badgePadding,
    priceHighlightColor:
      settings.priceHighlightColor ||
      localStorage.getItem('powertech_price_color') ||
      DEFAULT_VISUAL_OPTIONS.priceHighlightColor,
    primaryColor:
      settings.primaryColor ||
      localStorage.getItem('powertech_primary_color') ||
      DEFAULT_VISUAL_OPTIONS.primaryColor,
    customerNameFontSize:
      settings.customerNameFontSize ??
      Number(localStorage.getItem('powertech_customer_name_size') || DEFAULT_VISUAL_OPTIONS.customerNameFontSize),
    customerNameColor:
      settings.customerNameColor ||
      localStorage.getItem('powertech_customer_name_color') ||
      DEFAULT_VISUAL_OPTIONS.customerNameColor,
    osNumberFontSize:
      settings.osNumberFontSize ??
      Number(localStorage.getItem('powertech_os_number_size') || DEFAULT_VISUAL_OPTIONS.osNumberFontSize),
    osNumberColor:
      settings.osNumberColor ||
      localStorage.getItem('powertech_os_number_color') ||
      DEFAULT_VISUAL_OPTIONS.osNumberColor,
    actionIconSize:
      settings.actionIconSize ??
      Number(localStorage.getItem('powertech_action_icon_size') || DEFAULT_VISUAL_OPTIONS.actionIconSize),
    statusColors:
      settings.statusColors ||
      (() => {
        try {
          const st = localStorage.getItem('powertech_status_colors');
          return st ? { ...DEFAULT_STATUS_COLORS, ...JSON.parse(st) } : { ...DEFAULT_STATUS_COLORS };
        } catch {
          return { ...DEFAULT_STATUS_COLORS };
        }
      })(),
    osReadyMessageEnabled: settings.osReadyMessageEnabled ?? true,
    osReadyMessageTemplate: settings.osReadyMessageTemplate ?? DEFAULT_OS_READY_MESSAGE,
    osDeliveredMessageEnabled: settings.osDeliveredMessageEnabled ?? false,
    osDeliveredMessageTemplate: settings.osDeliveredMessageTemplate ?? DEFAULT_OS_DELIVERED_MESSAGE,
    osReviewMessageEnabled: settings.osReviewMessageEnabled !== false,
    osReviewMessageTemplate: settings.osReviewMessageTemplate ?? DEFAULT_OS_REVIEW_MESSAGE,
    posSaleMessageEnabled: settings.posSaleMessageEnabled ?? false,
    posSaleMessageTemplate: settings.posSaleMessageTemplate ?? DEFAULT_POS_SALE_MESSAGE,
    posReviewMessageEnabled: settings.posReviewMessageEnabled !== false,
    posReviewMessageTemplate: settings.posReviewMessageTemplate ?? DEFAULT_POS_REVIEW_MESSAGE,
    googleReviewUrl: settings.googleReviewUrl || '',
    autoSendPdfWhatsApp: settings.autoSendPdfWhatsApp ?? false,
    posAutoSendPdfWhatsApp: settings.posAutoSendPdfWhatsApp ?? false,
    osAutoSendPdfWhatsApp: settings.osAutoSendPdfWhatsApp ?? false,
    documentsDirectory: settings.documentsDirectory || 'C:\\InfoTech_Documentos'
  };
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onSaveSettings,
  onSavePreferences,
  onLivePreviewSettings,
  currentUser,
  onUpdateCurrentUser,
  sellers = [],
  onSaveSeller,
  onDeleteSeller,
  onNavigateTab
}) => {
  const { modalProps: adminModalProps, requestConfirmation: requestAdminConfirmation } = useAdminPasswordModal();

  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(() => {
    try {
      const saved = localStorage.getItem('powertech_settings_active_tab');
      return migrateLegacySettingsTabId(saved);
    } catch {
      return 'empresa';
    }
  });
  const [searchQuery, setSearchQuery] = useState<string>('');

  const handleSelectCategory = (catId: SettingsCategoryId) => {
    setActiveCategory(catId);
    try {
      localStorage.setItem('powertech_settings_active_tab', catId);
    } catch {}
  };

  const [formData, setFormData] = useState<StoreSettings>(() =>
    buildInitialFormData(settings, currentUser)
  );

  useEffect(() => {
    setFormData(buildInitialFormData(settings, currentUser));
  }, [settings, currentUser]);

  const [isSaved, setIsSaved] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [isSavingGlobal, setIsSavingGlobal] = useState(false);
  const [isSavingPersonal, setIsSavingPersonal] = useState(false);
  const [personalFeedback, setPersonalFeedback] = useState<string | null>(null);

  const [isSearchingCnpj, setIsSearchingCnpj] = useState(false);
  const [cnpjFeedback, setCnpjFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  const updateFormField = <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
  };

  const updateVisualField = <K extends keyof StoreSettings>(field: K, value: StoreSettings[K]) => {
    const updated = { ...formData, [field]: value };
    setFormData(updated);
    applyVisualCustomizations(updated);
    onLivePreviewSettings?.(updated);
  };

  const adjustNumericVisual = (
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
  ) => {
    const current = Number(formData[field]) || (DEFAULT_VISUAL_OPTIONS[field as keyof VisualCustomizationOptions] as number);
    const next = Math.min(max, Math.max(min, current + delta));
    updateVisualField(field, next);
  };

  const updateStatusColor = (statusKey: string, hexColor: string) => {
    const updatedColors = {
      ...(formData.statusColors || DEFAULT_STATUS_COLORS),
      [statusKey]: hexColor
    };
    const updated = { ...formData, statusColors: updatedColors };
    setFormData(updated);
    applyVisualCustomizations(updated);
    onLivePreviewSettings?.(updated);
  };

  const handleResetStatusColor = (statusKey: string) => {
    const defColor = DEFAULT_STATUS_COLORS[statusKey] || '#64748b';
    updateStatusColor(statusKey, defColor);
  };

  const handleResetAllStatusColors = () => {
    if (!window.confirm('Deseja restaurar todas as cores dos status de OS para os padrões de fábrica?')) {
      return;
    }
    const updated = { ...formData, statusColors: { ...DEFAULT_STATUS_COLORS } };
    setFormData(updated);
    applyVisualCustomizations(updated);
    onLivePreviewSettings?.(updated);
  };

  const handleResetVisualDefaults = () => {
    if (!window.confirm('Deseja restaurar tema, fontes, densidade, barra lateral e cores para os padrões de fábrica?')) {
      return;
    }
    const updated: StoreSettings = {
      ...formData,
      ...DEFAULT_VISUAL_OPTIONS,
      statusColors: { ...DEFAULT_STATUS_COLORS },
      themeMode: 'escuro',
      fontFamily: 'system',
      fontSizeText: 'padrao',
      fontSizeHeading: 'padrao',
      fontSizeFooter: 'padrao',
      uiDensity: 'padrao',
      sidebarCollapsed: false
    };
    setFormData(updated);
    applyVisualCustomizations(updated);
    onLivePreviewSettings?.(updated);
  };

  const handleThemeModeChange = (mode: ThemeMode) => {
    const updated = { ...formData, themeMode: mode };
    setFormData(updated);
    document.documentElement.setAttribute('data-theme', mode);
    localStorage.setItem('powertech_theme', mode);
    onLivePreviewSettings?.(updated);
  };

  const handleFontFamilyChange = (font: FontFamily) => {
    const updated = { ...formData, fontFamily: font };
    setFormData(updated);
    // Corrige atributo oficial esperado por src/index.css e src/App.tsx
    document.documentElement.setAttribute('data-font-family', font);
    localStorage.setItem('powertech_font_family', font);
    onLivePreviewSettings?.(updated);
  };

  const handleFontSizeTextChange = (size: FontSizeText) => {
    const updated = { ...formData, fontSizeText: size };
    setFormData(updated);
    document.documentElement.setAttribute('data-font-size-text', size);
    localStorage.setItem('powertech_font_size_text', size);
    onLivePreviewSettings?.(updated);
  };

  const handleFontSizeHeadingChange = (size: FontSizeHeading) => {
    const normalized = normalizeHeadingFontScale(size);
    const updated = { ...formData, fontSizeHeading: normalized };
    setFormData(updated);
    document.documentElement.setAttribute('data-font-size-heading', normalized);
    localStorage.setItem('powertech_font_size_heading', normalized);
    onLivePreviewSettings?.(updated);
  };

  const handleFontSizeFooterChange = (size: FontSizeFooter) => {
    const updated = { ...formData, fontSizeFooter: size };
    setFormData(updated);
    document.documentElement.setAttribute('data-font-size-footer', size);
    localStorage.setItem('powertech_font_size_footer', size);
    onLivePreviewSettings?.(updated);
  };

  const handleDensityChange = (density: UiDensity) => {
    const updated = { ...formData, uiDensity: density };
    setFormData(updated);
    document.documentElement.setAttribute('data-density', density);
    localStorage.setItem('powertech_ui_density', density);
    onLivePreviewSettings?.(updated);
  };

  const handleSidebarCollapsedChange = (collapsed: boolean) => {
    const updated = { ...formData, sidebarCollapsed: collapsed };
    setFormData(updated);
    localStorage.setItem('powertech_sidebar_collapsed', String(collapsed));
    onLivePreviewSettings?.(updated);
  };

  const performCnpjLookup = async (digits: string) => {
    if (digits.length !== 14) return;
    setIsSearchingCnpj(true);
    setCnpjFeedback({ type: 'info', message: 'Buscando dados cadastrais da empresa...' });

    try {
      const data = await lookupCNPJ(digits);
      if (data) {
        setFormData((prev) => ({
          ...prev,
          storeName: (data.razaoSocial || prev.storeName).toUpperCase(),
          tradeName: (data.nomeFantasia || data.razaoSocial || prev.tradeName).toUpperCase(),
          phone: data.phone || prev.phone,
          whatsapp: data.whatsapp || prev.whatsapp,
          email: data.email || prev.email,
          cep: data.cep || prev.cep,
          street: (data.street || prev.street).toUpperCase(),
          number: (data.number || prev.number).toUpperCase(),
          neighborhood: (data.neighborhood || prev.neighborhood).toUpperCase(),
          city: (data.city || prev.city).toUpperCase(),
          state: (data.state || prev.state).toUpperCase()
        }));
        setCnpjFeedback({
          type: 'success',
          message: `Empresa encontrada: ${data.nomeFantasia || data.razaoSocial}`
        });
      } else {
        setCnpjFeedback({
          type: 'error',
          message: 'CNPJ não encontrado na base pública. Preencha manualmente.'
        });
      }
    } catch (err: any) {
      setCnpjFeedback({
        type: 'error',
        message: err.message || 'Erro ao consultar CNPJ. Preencha manualmente.'
      });
    } finally {
      setIsSearchingCnpj(false);
    }
  };

  const handleCnpjChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = formatCNPJ(e.target.value);
    setFormData((prev) => ({ ...prev, cnpj: formatted }));
    const clean = cleanDigits(formatted);
    if (clean.length === 14) {
      performCnpjLookup(clean);
    } else {
      setCnpjFeedback(null);
    }
  };

  // Persistência separada de Preferências Individuais vs Configurações Globais
  const collectVisualPreferencesPayload = (): Partial<UserVisualPreferences> => ({
    themeMode: formData.themeMode || 'escuro',
    fontFamily: formData.fontFamily || 'system',
    fontSizeText: formData.fontSizeText || 'padrao',
    fontSizeHeading: normalizeHeadingFontScale(formData.fontSizeHeading),
    fontSizeFooter: formData.fontSizeFooter || 'padrao',
    uiDensity: formData.uiDensity || 'padrao',
    sidebarCollapsed: Boolean(formData.sidebarCollapsed),
    dashboardLogoSize: Number(formData.dashboardLogoSize) || DEFAULT_VISUAL_OPTIONS.dashboardLogoSize,
    storeNameFontSize: Number(formData.storeNameFontSize) || DEFAULT_VISUAL_OPTIONS.storeNameFontSize,
    storeNameColor: formData.storeNameColor || DEFAULT_VISUAL_OPTIONS.storeNameColor,
    selectionTabFontSize: Number(formData.selectionTabFontSize) || DEFAULT_VISUAL_OPTIONS.selectionTabFontSize,
    selectionTabActiveColor: formData.selectionTabActiveColor || DEFAULT_VISUAL_OPTIONS.selectionTabActiveColor,
    selectionTabTextColor: formData.selectionTabTextColor || DEFAULT_VISUAL_OPTIONS.selectionTabTextColor,
    iconSizeGeneral: Number(formData.iconSizeGeneral) || DEFAULT_VISUAL_OPTIONS.iconSizeGeneral,
    iconColorGeneral: formData.iconColorGeneral || '',
    badgeFontSize: Number(formData.badgeFontSize) || DEFAULT_VISUAL_OPTIONS.badgeFontSize,
    badgePadding: formData.badgePadding || DEFAULT_VISUAL_OPTIONS.badgePadding,
    priceHighlightColor: formData.priceHighlightColor || DEFAULT_VISUAL_OPTIONS.priceHighlightColor,
    primaryColor: formData.primaryColor || DEFAULT_VISUAL_OPTIONS.primaryColor,
    customerNameFontSize: Number(formData.customerNameFontSize) || DEFAULT_VISUAL_OPTIONS.customerNameFontSize,
    customerNameColor: formData.customerNameColor || DEFAULT_VISUAL_OPTIONS.customerNameColor,
    osNumberFontSize: Number(formData.osNumberFontSize) || DEFAULT_VISUAL_OPTIONS.osNumberFontSize,
    osNumberColor: formData.osNumberColor || DEFAULT_VISUAL_OPTIONS.osNumberColor,
    actionIconSize: Number(formData.actionIconSize) || DEFAULT_VISUAL_OPTIONS.actionIconSize,
    statusColors: formData.statusColors || DEFAULT_STATUS_COLORS
  });

  const handleSavePersonalPreferences = async () => {
    setGlobalError(null);
    setPersonalFeedback(null);
    setIsSavingPersonal(true);
    try {
      const prefsPayload = collectVisualPreferencesPayload();
      if (onSavePreferences) {
        await onSavePreferences(prefsPayload);
      } else {
        await api.updatePreferences(prefsPayload);
      }
      setPersonalFeedback('Preferências visuais salvas para sua conta com sucesso!');
      setTimeout(() => setPersonalFeedback(null), 3500);
    } catch (err: any) {
      setGlobalError(err?.message || 'Erro ao salvar preferências individuais.');
    } finally {
      setIsSavingPersonal(false);
    }
  };

  const handleApplyVisualAsGlobalDefault = async () => {
    if (
      !window.confirm(
        'Deseja definir estas configurações de tema, fontes e cores como padrão global para novos acessos e usuários sem preferência individual?'
      )
    ) {
      return;
    }
    setGlobalError(null);
    setIsSavingGlobal(true);
    try {
      await onSaveSettings({
        ...collectVisualPreferencesPayload(),
        _expectedVersion: settings.settingsVersion
      });
      setIsSaved(true);
      setTimeout(() => setIsSaved(false), 3000);
    } catch (err: any) {
      setGlobalError(err?.message || 'Erro ao definir padrão visual global.');
    } finally {
      setIsSavingGlobal(false);
    }
  };

  const handleSubmitGlobal = async (e: React.FormEvent) => {
    e.preventDefault();
    setGlobalError(null);

    const warrantyChanged =
      (formData.warrantyTerms || '').trim() !== (settings.warrantyTerms || '').trim();
    if (
      warrantyChanged &&
      !window.confirm(
        'Você alterou o Termo de Garantia Legal impresso nas Ordens de Serviço e Vendas. Confirma salvar essa alteração global?'
      )
    ) {
      return;
    }

    const formatted: Partial<StoreSettings> = {
      storeName: formData.storeName.trim().toUpperCase(),
      tradeName: (formData.tradeName || '').trim().toUpperCase(),
      cnpj: (formData.cnpj || '').trim(),
      ie: (formData.ie || '').trim().toUpperCase(),
      phone: (formData.phone || '').trim(),
      whatsapp: (formData.whatsapp || '').trim(),
      email: (formData.email || '').trim(),
      street: (formData.street || '').trim().toUpperCase(),
      number: (formData.number || '').trim().toUpperCase(),
      neighborhood: (formData.neighborhood || '').trim().toUpperCase(),
      city: (formData.city || '').trim().toUpperCase(),
      state: (formData.state || '').trim().toUpperCase(),
      cep: (formData.cep || '').trim(),
      pixKey: (formData.pixKey || '').trim(),
      pixType: formData.pixType || 'cnpj',
      warrantyTerms: (formData.warrantyTerms || '').trim(),
      printerType: formData.printerType || 'termica_80mm',
      autoPrintAfterSave: Boolean(formData.autoPrintAfterSave),
      defaultSaleCopies: formData.defaultSaleCopies === 2 ? 2 : 1,
      defaultSaleA4Layout: formData.defaultSaleA4Layout || 'meia_folha',
      defaultOsCopiesMode: formData.defaultOsCopiesMode || 'inteira',
      ...(formData.infinitePayFees ? { infinitePayFees: formData.infinitePayFees } : {}),
      defaultTechnicianName: (formData.defaultTechnicianName || '').trim().toUpperCase(),
      quoteDefaultValidDays: Math.max(1, Math.min(365, Number(formData.quoteDefaultValidDays) || 10)),
      quoteDefaultNotes: (formData.quoteDefaultNotes || '').trim(),
      documentFooterNote: (formData.documentFooterNote || '').trim(),
      osDeliveredMessageEnabled: Boolean(formData.osDeliveredMessageEnabled),
      osDeliveredMessageTemplate: formData.osDeliveredMessageTemplate ?? DEFAULT_OS_DELIVERED_MESSAGE,
      osReadyMessageEnabled: formData.osReadyMessageEnabled ?? true,
      osReadyMessageTemplate: formData.osReadyMessageTemplate ?? DEFAULT_OS_READY_MESSAGE,
      osReviewMessageEnabled: formData.osReviewMessageEnabled !== false,
      osReviewMessageTemplate: formData.osReviewMessageTemplate ?? DEFAULT_OS_REVIEW_MESSAGE,
      posSaleMessageEnabled: Boolean(formData.posSaleMessageEnabled),
      posSaleMessageTemplate: formData.posSaleMessageTemplate ?? DEFAULT_POS_SALE_MESSAGE,
      posReviewMessageEnabled: formData.posReviewMessageEnabled !== false,
      posReviewMessageTemplate: formData.posReviewMessageTemplate ?? DEFAULT_POS_REVIEW_MESSAGE,
      googleReviewUrl: (formData.googleReviewUrl || '').trim(),
      autoSendPdfWhatsApp: Boolean(formData.autoSendPdfWhatsApp),
      posAutoSendPdfWhatsApp: Boolean(formData.posAutoSendPdfWhatsApp),
      osAutoSendPdfWhatsApp: Boolean(formData.osAutoSendPdfWhatsApp),
      documentsDirectory: (formData.documentsDirectory || '').trim(),
      _expectedVersion: settings.settingsVersion
    };

    setIsSavingGlobal(true);
    try {
      await onSaveSettings(formatted);
      setIsSaved(true);
      setTimeout(() => setIsSaved(false), 3000);
    } catch (err: any) {
      setGlobalError(err?.message || 'Erro ao salvar configurações no servidor.');
    } finally {
      setIsSavingGlobal(false);
    }
  };

  const handleSaveInfinitePayFees = async (nextConfig: InfinitePayFeeConfig) => {
    setGlobalError(null);
    setFormData((prev) => ({ ...prev, infinitePayFees: nextConfig }));
    setIsSavingGlobal(true);
    try {
      await onSaveSettings({
        infinitePayFees: nextConfig,
        _expectedVersion: settings.settingsVersion
      });
      setIsSaved(true);
      setTimeout(() => setIsSaved(false), 3000);
    } catch (err: any) {
      setGlobalError(err?.message || 'Erro ao salvar taxas InfinitePay.');
      throw err;
    } finally {
      setIsSavingGlobal(false);
    }
  };

  // ============================================================================
  // CREDENCIAIS DO PRÓPRIO USUÁRIO CONECTADO
  // ============================================================================
  const [profileName, setProfileName] = useState<string>(currentUser?.name || '');
  const [profileUsername, setProfileUsername] = useState<string>(currentUser?.username || '');
  const [profileCurrentPassword, setProfileCurrentPassword] = useState<string>('');
  const [profileNewPassword, setProfileNewPassword] = useState<string>('');
  const [profileConfirmPassword, setProfileConfirmPassword] = useState<string>('');
  const [showCurrentPass, setShowCurrentPass] = useState<boolean>(false);
  const [showNewPass, setShowNewPass] = useState<boolean>(false);
  const [profileFeedback, setProfileFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [profileLoading, setProfileLoading] = useState<boolean>(false);

  useEffect(() => {
    if (currentUser) {
      setProfileName(currentUser.name);
      setProfileUsername(currentUser.username);
    }
  }, [currentUser]);

  const handleSaveProfileCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileFeedback(null);

    if (!profileName.trim() || !profileUsername.trim()) {
      setProfileFeedback({ type: 'error', message: 'Nome e usuário de login são obrigatórios.' });
      return;
    }

    if (profileNewPassword && profileNewPassword !== profileConfirmPassword) {
      setProfileFeedback({ type: 'error', message: 'A nova senha e a confirmação não coincidem.' });
      return;
    }

    if (profileNewPassword && profileNewPassword.length < 6) {
      setProfileFeedback({ type: 'error', message: 'A nova senha deve possuir no mínimo 6 caracteres.' });
      return;
    }

    setProfileLoading(true);
    try {
      const res = await api.updateProfile({
        name: profileName.trim(),
        username: profileUsername.trim(),
        currentPassword: profileCurrentPassword || undefined,
        newPassword: profileNewPassword || undefined
      });
      if (res.token) setAuthToken(res.token);
      if (res.user && onUpdateCurrentUser) onUpdateCurrentUser(res.user);
      setProfileCurrentPassword('');
      setProfileNewPassword('');
      setProfileConfirmPassword('');
      setProfileFeedback({ type: 'success', message: res.message || 'Credenciais atualizadas com sucesso!' });
      setTimeout(() => setProfileFeedback(null), 4000);
    } catch (err: any) {
      setProfileFeedback({
        type: 'error',
        message: err.response?.data?.error || err.message || 'Erro ao atualizar credenciais.'
      });
    } finally {
      setProfileLoading(false);
    }
  };

  // ============================================================================
  // GESTÃO DE USUÁRIOS (ADMIN)
  // ============================================================================
  const [usersList, setUsersList] = useState<SystemUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState<boolean>(false);
  const [userModalOpen, setUserModalOpen] = useState<boolean>(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [userFormData, setUserFormData] = useState<UserFormDataState>({
    name: '',
    username: '',
    password: '',
    role: 'operador',
    active: true,
    permissions: { ...DEFAULT_OPERATOR_PERMISSIONS }
  });
  const [userModalFeedback, setUserModalFeedback] = useState<string | null>(null);
  const [userListFeedback, setUserListFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [savingUser, setSavingUser] = useState<boolean>(false);

  const fetchUsers = async () => {
    setLoadingUsers(true);
    try {
      const res = await api.getUsers();
      setUsersList(res.users || []);
    } catch (err: any) {
      console.error('Erro ao buscar usuários:', err);
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => {
    if (currentUser?.role === 'admin') {
      fetchUsers();
    }
  }, [currentUser]);

  const handleOpenNewUser = () => {
    setEditingUserId(null);
    setUserFormData({
      name: '',
      username: '',
      password: '',
      role: 'operador',
      active: true,
      permissions: { ...DEFAULT_OPERATOR_PERMISSIONS }
    });
    setUserModalFeedback(null);
    setUserModalOpen(true);
  };

  const handleOpenEditUser = (u: SystemUser) => {
    setEditingUserId(u.id);
    setUserFormData({
      name: u.name,
      username: u.username,
      password: '',
      role: u.role,
      active: u.active !== false,
      permissions: {
        ...(u.role === 'admin' ? DEFAULT_ADMIN_PERMISSIONS : DEFAULT_OPERATOR_PERMISSIONS),
        ...(u.permissions || {})
      }
    });
    setUserModalFeedback(null);
    setUserModalOpen(true);
  };

  const handleApplyPermissionPreset = (preset: 'admin' | 'balcao' | 'tecnico') => {
    if (preset === 'admin') {
      setUserFormData((prev) => ({
        ...prev,
        role: 'admin',
        permissions: { ...DEFAULT_ADMIN_PERMISSIONS }
      }));
    } else if (preset === 'balcao') {
      setUserFormData((prev) => ({
        ...prev,
        role: 'operador',
        permissions: {
          dashboard: true,
          workOrders: true,
          workOrdersDelete: false,
          pos: true,
          quotes: true,
          inventory: false,
          services: false,
          customers: true,
          companies: true,
          expenses: false,
          fiscal: false,
          backup: false,
          settings: false,
          reports: true
        }
      }));
    } else if (preset === 'tecnico') {
      setUserFormData((prev) => ({
        ...prev,
        role: 'operador',
        permissions: {
          dashboard: true,
          workOrders: true,
          workOrdersDelete: false,
          pos: false,
          quotes: true,
          inventory: false,
          services: true,
          customers: true,
          companies: true,
          expenses: false,
          fiscal: false,
          backup: false,
          settings: false,
          reports: false
        }
      }));
    }
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserModalFeedback(null);

    if (!userFormData.name.trim() || !userFormData.username.trim()) {
      setUserModalFeedback('Nome e usuário de login são obrigatórios.');
      return;
    }

    if (!editingUserId && (!userFormData.password || userFormData.password.length < 6)) {
      setUserModalFeedback('Para novo usuário, a senha deve ter no mínimo 6 caracteres.');
      return;
    }

    if (editingUserId && userFormData.password && userFormData.password.length < 6) {
      setUserModalFeedback('A nova senha deve ter no mínimo 6 caracteres.');
      return;
    }

    setSavingUser(true);
    try {
      const payload: any = {
        name: userFormData.name.trim(),
        username: userFormData.username.trim(),
        role: userFormData.role,
        active: userFormData.active,
        permissions: userFormData.role === 'admin' ? DEFAULT_ADMIN_PERMISSIONS : userFormData.permissions
      };
      if (userFormData.password) payload.password = userFormData.password;

      if (editingUserId) {
        await api.updateUser(editingUserId, payload);
        setUserListFeedback({ type: 'success', message: 'Usuário atualizado com sucesso!' });
      } else {
        await api.createUser(payload);
        setUserListFeedback({ type: 'success', message: 'Novo usuário cadastrado com sucesso!' });
      }

      setUserModalOpen(false);
      await fetchUsers();
      setTimeout(() => setUserListFeedback(null), 4000);
    } catch (err: any) {
      setUserModalFeedback(err.response?.data?.error || err.message || 'Erro ao salvar dados do usuário.');
    } finally {
      setSavingUser(false);
    }
  };

  const handleToggleUserActive = async (u: SystemUser) => {
    if (u.id === currentUser?.id) {
      alert('Você não pode desativar seu próprio usuário em uso.');
      return;
    }
    const newActive = u.active === false;
    try {
      await api.updateUser(u.id, { active: newActive });
      setUserListFeedback({
        type: 'success',
        message: `Usuário "${u.name}" ${newActive ? 'ativado' : 'desativado'} com sucesso.`
      });
      await fetchUsers();
      setTimeout(() => setUserListFeedback(null), 3000);
    } catch (err: any) {
      setUserListFeedback({
        type: 'error',
        message: err.response?.data?.error || 'Erro ao alterar status do usuário.'
      });
    }
  };

  const handleDeleteUser = (u: SystemUser) => {
    if (u.id === currentUser?.id) {
      alert('Você não pode excluir sua própria conta enquanto estiver conectado.');
      return;
    }
    requestAdminConfirmation({
      title: 'Excluir Usuário do Sistema',
      itemDescription: `Usuário "${u.name}" (Login: ${u.username})`,
      actionType: 'delete',
      onConfirm: async (adminPassword: string) => {
        try {
          await api.deleteUser(u.id, adminPassword);
          setUserListFeedback({ type: 'success', message: `Usuário "${u.name}" excluído com sucesso.` });
          await fetchUsers();
          setTimeout(() => setUserListFeedback(null), 3000);
        } catch (err: any) {
          setUserListFeedback({
            type: 'error',
            message: err.message || err.response?.data?.error || 'Erro ao excluir usuário.'
          });
        }
      }
    });
  };

  // ============================================================================
  // GESTÃO DE VENDEDORES
  // ============================================================================
  const [sellerModalOpen, setSellerModalOpen] = useState<boolean>(false);
  const [editingSeller, setEditingSeller] = useState<Seller | null>(null);
  const [sellerFormData, setSellerFormData] = useState<SellerFormDataState>({
    name: '',
    phone: '',
    commissionRate: 0,
    active: true
  });
  const [sellerFeedback, setSellerFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [sellerListFeedback, setSellerListFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [savingSeller, setSavingSeller] = useState<boolean>(false);

  const handleOpenNewSeller = () => {
    setEditingSeller(null);
    setSellerFormData({ name: '', phone: '', commissionRate: 0, active: true });
    setSellerFeedback(null);
    setSellerModalOpen(true);
  };

  const handleOpenEditSeller = (s: Seller) => {
    setEditingSeller(s);
    setSellerFormData({
      name: s.name,
      phone: s.phone || '',
      commissionRate: Number(s.commissionRate || 0),
      active: s.active !== false
    });
    setSellerFeedback(null);
    setSellerModalOpen(true);
  };

  const handleSaveSellerForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sellerFormData.name.trim()) {
      setSellerFeedback({ type: 'error', message: 'Nome do vendedor é obrigatório.' });
      return;
    }

    setSavingSeller(true);
    try {
      const payload: Partial<Seller> = {
        name: sellerFormData.name.trim().toUpperCase(),
        phone: sellerFormData.phone.trim(),
        commissionRate: Number(sellerFormData.commissionRate) || 0,
        active: sellerFormData.active
      };
      if (editingSeller) payload.id = editingSeller.id;

      if (onSaveSeller) {
        await onSaveSeller(payload);
      } else if (editingSeller) {
        await api.updateSeller(editingSeller.id, payload);
      } else {
        await api.createSeller(payload);
      }

      setSellerListFeedback({
        type: 'success',
        message: editingSeller ? 'Vendedor atualizado com sucesso!' : 'Novo vendedor cadastrado com sucesso!'
      });
      setSellerModalOpen(false);
      setTimeout(() => setSellerListFeedback(null), 3500);
    } catch (err: any) {
      setSellerFeedback({
        type: 'error',
        message: err.response?.data?.error || err.message || 'Erro ao salvar vendedor.'
      });
    } finally {
      setSavingSeller(false);
    }
  };

  const handleToggleSellerActive = async (s: Seller) => {
    try {
      const payload: Partial<Seller> = { id: s.id, active: s.active === false };
      if (onSaveSeller) {
        await onSaveSeller(payload);
      } else {
        await api.updateSeller(s.id, { active: s.active === false });
      }
      setSellerListFeedback({
        type: 'success',
        message: `Vendedor "${s.name}" ${s.active === false ? 'ativado' : 'desativado'} com sucesso.`
      });
      setTimeout(() => setSellerListFeedback(null), 3000);
    } catch (err: any) {
      setSellerListFeedback({
        type: 'error',
        message: err.response?.data?.error || 'Erro ao alterar status do vendedor.'
      });
    }
  };

  const handleDeleteSellerClick = (s: Seller) => {
    requestAdminConfirmation({
      title: 'Excluir Vendedor',
      itemDescription: `Vendedor "${s.name}"`,
      actionType: 'delete',
      onConfirm: async (adminPassword: string) => {
        try {
          if (onDeleteSeller) {
            await onDeleteSeller(s.id, adminPassword);
          } else {
            await api.deleteSeller(s.id, adminPassword);
          }
          setSellerListFeedback({ type: 'success', message: `Vendedor "${s.name}" excluído com sucesso.` });
          setTimeout(() => setSellerListFeedback(null), 3000);
        } catch (err: any) {
          setSellerListFeedback({
            type: 'error',
            message: err.message || err.response?.data?.error || 'Erro ao excluir vendedor.'
          });
        }
      }
    });
  };

  // ============================================================================
  // CATEGORIAS DE DESPESAS (FINANCEIRO)
  // ============================================================================
  const [expenseCategories, setExpenseCategories] = useState<ExpenseCategoryDef[]>(() =>
    settings.expenseCategories && settings.expenseCategories.length > 0
      ? settings.expenseCategories
      : DEFAULT_EXPENSE_CATEGORIES
  );

  useEffect(() => {
    if (settings.expenseCategories && settings.expenseCategories.length > 0) {
      setExpenseCategories(settings.expenseCategories);
    } else {
      setExpenseCategories(DEFAULT_EXPENSE_CATEGORIES);
    }
  }, [settings.expenseCategories]);

  const [newCatLabel, setNewCatLabel] = useState<string>('');
  const [newCatShortLabel, setNewCatShortLabel] = useState<string>('');
  const [selectedColorIndex, setSelectedColorIndex] = useState<number>(3);
  const [selectedIconName, setSelectedIconName] = useState<string>('Receipt');
  const [categoryFeedback, setCategoryFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isSavingCategory, setIsSavingCategory] = useState<boolean>(false);

  const CATEGORY_COLOR_PRESETS = [
    { name: 'Azul', color: 'text-blue-400', bgColor: 'bg-blue-500/15', borderColor: 'border-blue-500/30', hex: '#3b82f6' },
    { name: 'Índigo', color: 'text-indigo-400', bgColor: 'bg-indigo-500/15', borderColor: 'border-indigo-500/30', hex: '#6366f1' },
    { name: 'Ciano', color: 'text-cyan-400', bgColor: 'bg-cyan-500/15', borderColor: 'border-cyan-500/30', hex: '#06b6d4' },
    { name: 'Céu', color: 'text-sky-400', bgColor: 'bg-sky-500/15', borderColor: 'border-sky-500/30', hex: '#0ea5e9' },
    { name: 'Esmeralda', color: 'text-emerald-400', bgColor: 'bg-emerald-500/15', borderColor: 'border-emerald-500/30', hex: '#10b981' },
    { name: 'Verde', color: 'text-green-400', bgColor: 'bg-green-500/15', borderColor: 'border-green-500/30', hex: '#22c55e' },
    { name: 'Âmbar', color: 'text-amber-400', bgColor: 'bg-amber-500/15', borderColor: 'border-amber-500/30', hex: '#f59e0b' },
    { name: 'Laranja', color: 'text-orange-400', bgColor: 'bg-orange-500/15', borderColor: 'border-orange-500/30', hex: '#f97316' },
    { name: 'Vermelho', color: 'text-rose-400', bgColor: 'bg-rose-500/15', borderColor: 'border-rose-500/30', hex: '#f43f5e' },
    { name: 'Roxo', color: 'text-purple-400', bgColor: 'bg-purple-500/15', borderColor: 'border-purple-500/30', hex: '#a855f7' },
    { name: 'Pink', color: 'text-pink-400', bgColor: 'bg-pink-500/15', borderColor: 'border-pink-500/30', hex: '#ec4899' },
    { name: 'Cinza', color: 'text-slate-400', bgColor: 'bg-slate-500/15', borderColor: 'border-slate-500/30', hex: '#64748b' }
  ];

  const CATEGORY_ICON_PRESETS = [
    { name: 'Receipt', label: 'Recibo', icon: Receipt },
    { name: 'Building2', label: 'Empresa', icon: Building2 },
    { name: 'ShoppingBag', label: 'Mercadoria', icon: ShoppingBag },
    { name: 'Wrench', label: 'Equipamento', icon: Wrench },
    { name: 'Utensils', label: 'Alimentação', icon: Utensils },
    { name: 'Zap', label: 'Energia', icon: Zap },
    { name: 'Wifi', label: 'Internet', icon: Wifi },
    { name: 'Droplets', label: 'Água', icon: Droplets },
    { name: 'Fuel', label: 'Combustível', icon: Fuel },
    { name: 'FileText', label: 'Imposto', icon: FileText },
    { name: 'DollarSign', label: 'Taxa / Banco', icon: DollarSign },
    { name: 'Briefcase', label: 'Serviços', icon: Briefcase },
    { name: 'Tag', label: 'Etiqueta', icon: Tag },
    { name: 'Sparkles', label: 'Limpeza', icon: Sparkles }
  ];

  const handleAddExpenseCategory = async () => {
    const clean = newCatLabel.trim().toUpperCase();
    if (!clean) {
      setCategoryFeedback({ type: 'error', message: 'Informe o nome da categoria.' });
      return;
    }

    const generatedId =
      clean
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '') || `cat_${Date.now()}`;

    if (expenseCategories.some((c) => c.id === generatedId || c.label.toUpperCase() === clean)) {
      setCategoryFeedback({ type: 'error', message: 'Já existe uma categoria cadastrada com este nome.' });
      return;
    }

    const colorPreset = CATEGORY_COLOR_PRESETS[selectedColorIndex] || CATEGORY_COLOR_PRESETS[0];
    const newCategory: ExpenseCategoryDef = {
      id: generatedId,
      label: clean,
      shortLabel: newCatShortLabel.trim().toUpperCase() || clean,
      iconName: selectedIconName,
      color: colorPreset.color,
      bgColor: colorPreset.bgColor,
      borderColor: colorPreset.borderColor,
      isCustom: true
    };

    const updated = [...expenseCategories, newCategory];
    setExpenseCategories(updated);
    setNewCatLabel('');
    setNewCatShortLabel('');

    setIsSavingCategory(true);
    try {
      await onSaveSettings({ expenseCategories: updated, _expectedVersion: settings.settingsVersion });
      setCategoryFeedback({ type: 'success', message: `Categoria "${clean}" adicionada e integrada ao Financeiro!` });
      setTimeout(() => setCategoryFeedback(null), 3500);
    } catch (err: any) {
      setCategoryFeedback({ type: 'error', message: `Erro ao salvar: ${err.message}` });
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleRemoveExpenseCategory = async (catId: string, label: string) => {
    if (expenseCategories.length <= 1) {
      alert('O sistema precisa manter pelo menos uma categoria cadastrada.');
      return;
    }

    if (
      !window.confirm(
        `Deseja remover a categoria "${label}"?\n\nLançamentos históricos antigos continuarão preservados.`
      )
    ) {
      return;
    }

    const updated = expenseCategories.filter((c) => c.id !== catId);
    setExpenseCategories(updated);

    setIsSavingCategory(true);
    try {
      await onSaveSettings({ expenseCategories: updated, _expectedVersion: settings.settingsVersion });
      setCategoryFeedback({ type: 'success', message: `Categoria "${label}" removida com sucesso.` });
      setTimeout(() => setCategoryFeedback(null), 3500);
    } catch (err: any) {
      setCategoryFeedback({ type: 'error', message: `Erro ao remover: ${err.message}` });
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleRestoreDefaultExpenseCategories = async () => {
    if (!window.confirm('Deseja restaurar as 10 categorias padrão de despesas do sistema?')) {
      return;
    }

    setExpenseCategories(DEFAULT_EXPENSE_CATEGORIES);
    setIsSavingCategory(true);
    try {
      await onSaveSettings({
        expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
        _expectedVersion: settings.settingsVersion
      });
      setCategoryFeedback({ type: 'success', message: 'Categorias padrão restauradas com sucesso!' });
      setTimeout(() => setCategoryFeedback(null), 3500);
    } catch (err: any) {
      setCategoryFeedback({ type: 'error', message: `Erro ao restaurar: ${err.message}` });
    } finally {
      setIsSavingCategory(false);
    }
  };

  const filteredCategories = useMemo(() => filterSettingsCategories(searchQuery), [searchQuery]);
  const activeMeta = useMemo(
    () => SETTINGS_CATEGORIES.find((c) => c.id === activeCategory) || SETTINGS_CATEGORIES[0],
    [activeCategory]
  );

  const canSaveGlobalSettings =
    !currentUser || currentUser.role === 'admin' || !currentUser.permissions || currentUser.permissions.settings !== false;

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Cabeçalho estilo Ajustes do Sistema (macOS) */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center shrink-0">
            <Sliders className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white tracking-tight">Ajustes & Configurações</h2>
            <p className="text-xs font-medium text-slate-400 mt-0.5">
              Central organizada entre preferências individuais da sua conta e configurações globais da empresa.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isSaved && (
            <div className="p-2 px-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Configurações salvas com sucesso!</span>
            </div>
          )}
        </div>
      </div>

      {globalError && (
        <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{globalError}</span>
          </div>
          <button type="button" onClick={() => setGlobalError(null)} className="text-rose-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Janela principal dividida macOS: Barra lateral esquerda + Conteúdo direito */}
      <div className="macos-settings-shell rounded-2xl overflow-hidden shadow-2xl flex flex-col lg:flex-row min-h-[640px]">
        {/* Navegação Lateral Interna (Desktop) + Busca */}
        <aside className="macos-settings-sidebar w-full lg:w-80 border-b lg:border-b-0 lg:border-r p-3.5 space-y-3 shrink-0">
          {/* Busca de Configurações */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                const nextQ = e.target.value;
                setSearchQuery(nextQ);
                const matches = filterSettingsCategories(nextQ);
                if (matches.length > 0 && !matches.some((m) => m.id === activeCategory)) {
                  setActiveCategory(matches[0].id);
                }
              }}
              placeholder="Buscar ajuste (ex: PIX, tema, vias)..."
              className="w-full bg-slate-900/90 border border-slate-700/80 rounded-xl pl-8 pr-8 py-2 text-xs font-semibold text-white placeholder-slate-400 normal-case focus:outline-none focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white"
                title="Limpar busca"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Lista de Categorias */}
          <nav className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-x-visible pb-1 lg:pb-0">
            {filteredCategories.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">
                Nenhuma categoria encontrada para &quot;{searchQuery}&quot;.
              </div>
            ) : (
              filteredCategories.map((cat) => {
                const Icon = cat.icon;
                const isActive = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleSelectCategory(cat.id)}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition cursor-pointer shrink-0 lg:shrink lg:w-full border ${
                      isActive
                        ? 'macos-settings-cat-active bg-blue-600/20 border-blue-500/60 text-white shadow-sm'
                        : 'border-transparent text-slate-300 hover:bg-slate-800/60 hover:text-white'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${
                        isActive ? cat.accentClass : 'bg-slate-900/70 text-slate-300 border-slate-700/80'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-bold leading-snug lg:whitespace-normal whitespace-nowrap">{cat.label}</div>
                      <div className="hidden lg:block text-[11px] font-medium text-slate-400 truncate mt-0.5">
                        {cat.scope === 'individual'
                          ? 'Preferência Pessoal'
                          : cat.scope === 'misto'
                          ? 'Conta & Equipe'
                          : 'Padrão Global'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </nav>
        </aside>

        {/* Área de Conteúdo à Direita */}
        <section className="flex-1 p-4 sm:p-6 overflow-y-auto space-y-5 min-w-0">
          {/* Cabeçalho da Categoria Selecionada */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
            <div>
              <h3 className="text-base font-bold text-white">{activeMeta.label}</h3>
              <p className="text-xs font-medium text-slate-400 mt-0.5 leading-relaxed">{activeMeta.description}</p>
            </div>
            <span
              className={`text-[11px] px-2.5 py-1 rounded-full font-bold uppercase border ${
                activeMeta.scope === 'individual'
                  ? 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                  : activeMeta.scope === 'misto'
                  ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                  : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
              }`}
            >
              {activeMeta.scope === 'individual'
                ? 'Preferência Individual'
                : activeMeta.scope === 'misto'
                ? 'Conta, Acessos & Equipe'
                : 'Configuração Global da Loja'}
            </span>
          </div>

          {activeCategory === 'aparencia' ? (
            <AppearanceSettingsSection
              formData={formData}
              onUpdateField={updateFormField}
              onUpdateVisualField={updateVisualField}
              onAdjustNumericVisual={adjustNumericVisual}
              onThemeModeChange={handleThemeModeChange}
              onFontFamilyChange={handleFontFamilyChange}
              onFontSizeTextChange={handleFontSizeTextChange}
              onFontSizeHeadingChange={handleFontSizeHeadingChange}
              onFontSizeFooterChange={handleFontSizeFooterChange}
              onDensityChange={handleDensityChange}
              onSidebarCollapsedChange={handleSidebarCollapsedChange}
              onUpdateStatusColor={updateStatusColor}
              onResetStatusColor={handleResetStatusColor}
              onResetAllStatusColors={handleResetAllStatusColors}
              onResetVisualDefaults={handleResetVisualDefaults}
              onSavePersonalPreferences={handleSavePersonalPreferences}
              onApplyAsGlobalDefault={handleApplyVisualAsGlobalDefault}
              isSavingPersonal={isSavingPersonal}
              canSaveGlobal={canSaveGlobalSettings}
              personalFeedback={personalFeedback}
            />
          ) : activeCategory === 'equipe' ? (
            <TeamAndUsersSection
              currentUser={currentUser}
              profileName={profileName}
              profileUsername={profileUsername}
              profileCurrentPassword={profileCurrentPassword}
              profileNewPassword={profileNewPassword}
              profileConfirmPassword={profileConfirmPassword}
              showCurrentPass={showCurrentPass}
              showNewPass={showNewPass}
              profileLoading={profileLoading}
              profileFeedback={profileFeedback}
              onProfileNameChange={setProfileName}
              onProfileUsernameChange={setProfileUsername}
              onProfileCurrentPasswordChange={setProfileCurrentPassword}
              onProfileNewPasswordChange={setProfileNewPassword}
              onProfileConfirmPasswordChange={setProfileConfirmPassword}
              onToggleShowCurrentPass={() => setShowCurrentPass(!showCurrentPass)}
              onToggleShowNewPass={() => setShowNewPass(!showNewPass)}
              onSaveProfile={handleSaveProfileCredentials}
              usersList={usersList}
              loadingUsers={loadingUsers}
              userListFeedback={userListFeedback}
              userModalOpen={userModalOpen}
              editingUserId={editingUserId}
              userFormData={userFormData}
              userModalFeedback={userModalFeedback}
              savingUser={savingUser}
              onOpenNewUser={handleOpenNewUser}
              onOpenEditUser={handleOpenEditUser}
              onCloseUserModal={() => setUserModalOpen(false)}
              onUserFormChange={setUserFormData}
              onApplyPermissionPreset={handleApplyPermissionPreset}
              onSaveUser={handleSaveUser}
              onToggleUserActive={handleToggleUserActive}
              onDeleteUser={handleDeleteUser}
              sellers={sellers}
              sellerListFeedback={sellerListFeedback}
              sellerModalOpen={sellerModalOpen}
              editingSeller={editingSeller}
              sellerFormData={sellerFormData}
              sellerFeedback={sellerFeedback}
              savingSeller={savingSeller}
              onOpenNewSeller={handleOpenNewSeller}
              onOpenEditSeller={handleOpenEditSeller}
              onCloseSellerModal={() => setSellerModalOpen(false)}
              onSellerFormChange={setSellerFormData}
              onSaveSellerForm={handleSaveSellerForm}
              onToggleSellerActive={handleToggleSellerActive}
              onDeleteSellerClick={handleDeleteSellerClick}
            />
          ) : (
            <StoreOperationalSections
              activeCategory={activeCategory}
              formData={formData}
              onChangeField={updateFormField}
              onSaveGlobal={handleSubmitGlobal}
              isSavingGlobal={isSavingGlobal}
              isSearchingCnpj={isSearchingCnpj}
              cnpjFeedback={cnpjFeedback}
              onCnpjChange={handleCnpjChange}
              onLookupCnpj={performCnpjLookup}
              expenseCategories={expenseCategories}
              newCatLabel={newCatLabel}
              newCatShortLabel={newCatShortLabel}
              selectedColorIndex={selectedColorIndex}
              selectedIconName={selectedIconName}
              categoryFeedback={categoryFeedback}
              isSavingCategory={isSavingCategory}
              colorPresets={CATEGORY_COLOR_PRESETS}
              iconPresets={CATEGORY_ICON_PRESETS}
              onNewCatLabelChange={setNewCatLabel}
              onNewCatShortLabelChange={setNewCatShortLabel}
              onSelectColorIndex={setSelectedColorIndex}
              onSelectIconName={setSelectedIconName}
              onDismissCategoryFeedback={() => setCategoryFeedback(null)}
              onAddExpenseCategory={handleAddExpenseCategory}
              onRemoveExpenseCategory={handleRemoveExpenseCategory}
              onRestoreDefaultExpenseCategories={handleRestoreDefaultExpenseCategories}
              onSaveInfinitePayFees={handleSaveInfinitePayFees}
              onSelectCategory={handleSelectCategory}
              currentUser={currentUser}
              onNavigateTab={onNavigateTab}
            />
          )}
        </section>
      </div>

      {/* Modal de Confirmação com Senha de Administrador */}
      <AdminPasswordModal {...adminModalProps} />
    </div>
  );
};
