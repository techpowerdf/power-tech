import React, { useState, useEffect, useRef } from 'react';
import { api, getAuthToken, setAuthToken, setOnUnauthorizedCallback } from './services/api';
import {
  Customer,
  Product,
  ServiceItem,
  WorkOrder,
  Sale,
  Quote,
  FiscalConfig,
  FiscalInvoice,
  BackupSettings,
  BackupHistoryItem,
  CloudBackupStatusSummary,
  StoreSettings,
  ThemeMode,
  FontFamily,
  FontSizeText,
  FontSizeHeading,
  FontSizeFooter,
  UiDensity,
  UserVisualPreferences,
  AuthUser,
  UserPermissions,
  Seller,
  Expense,
  DreContractFinancialEvent,
  ManualStockMovementPayload,
  InfinitePayImportedTransaction
} from './types';
import { Sidebar, NavTab } from './components/Sidebar';
import { Header } from './components/Header';
import { PrintModal } from './components/PrintModal';

import { DashboardView, DashboardNavigateOptions } from './views/DashboardView';
import { WorkOrdersView } from './views/WorkOrdersView';
import { PosView } from './views/PosView';
import { QuotesView } from './views/QuotesView';
import { InventoryView } from './views/InventoryView';
import { ServicesView } from './views/ServicesView';
import { CustomersView } from './views/CustomersView';
import { CompaniesView } from './views/CompaniesView';
import { FiscalView } from './views/FiscalView';
import { BackupView } from './views/BackupView';
import { SettingsView } from './views/SettingsView';
import { ExpensesView } from './views/ExpensesView';
import { RevenueReportView } from './views/RevenueReportView';
import { LoginView } from './views/LoginView';
import { applyVisualCustomizations } from './utils/themeCustomizer';
import {
  applyUserLayoutAttributes,
  normalizeHeadingFontScale,
  resolveEffectiveUserPreferences,
  saveLocalUserPreferences
} from './utils/userPreferences';
import { loadFiscalStartupData } from './utils/fiscalHelpers';
import {
  getDefaultDirectoryHandle,
  getSyncedBackupIds,
  markBackupIdSynced,
  queryHandlePermission,
  recordLocalSaveFailure,
  writeBlobToDirectoryHandle
} from './utils/localBackupStorage';

export const App: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Entities State
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [sellers, setSellers] = useState<Seller[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [contractReceivableEvents, setContractReceivableEvents] = useState<DreContractFinancialEvent[]>([]);
  const [infinitePayTransactions, setInfinitePayTransactions] = useState<InfinitePayImportedTransaction[]>([]);
  const [fiscalInvoices, setFiscalInvoices] = useState<FiscalInvoice[]>([]);
  const [fiscalConfig, setFiscalConfig] = useState<FiscalConfig | null>(null);
  const [backupSettings, setBackupSettings] = useState<BackupSettings | null>(null);
  const [backupHistory, setBackupHistory] = useState<BackupHistoryItem[]>([]);
  const [backupFiles, setBackupFiles] = useState<any[]>([]);
  const [backupCloudStatus, setBackupCloudStatus] = useState<CloudBackupStatusSummary | null>(null);
  const autoLocalSyncInFlightRef = useRef<string | null>(null);
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);

  // Print Modal
  const [printModalData, setPrintModalData] = useState<{
    type: 'os' | 'sale' | 'quote';
    data: any;
    initialOSCopiesMode?: 'inteira' | 'ambas' | 'cliente';
  } | null>(null);

  // Quick action modal trigger & navigation triggers
  const [resetToOverviewTrigger, setResetToOverviewTrigger] = useState<number>(0);
  const [openCreateOSTrigger, setOpenCreateOSTrigger] = useState<number>(0);
  const [openCreateExpenseTrigger, setOpenCreateExpenseTrigger] = useState<number>(0);
  const [workOrdersNavTarget, setWorkOrdersNavTarget] = useState<{
    token: number;
    statusFilter?: string;
    workOrderId?: string;
  } | null>(null);
  const [posNavTarget, setPosNavTarget] = useState<{
    token: number;
    tab?: 'pdv' | 'historico';
  } | null>(null);
  const [inventoryNavTarget, setInventoryNavTarget] = useState<{
    token: number;
    statusFilter?: 'todos' | 'ativos' | 'inativos';
    sortBy?: 'padrao' | 'criticos_primeiro';
  } | null>(null);
  const [financialNavTarget, setFinancialNavTarget] = useState<{
    token: number;
    tab?: 'visao_geral' | 'contas_receber';
  } | null>(null);
  const [quotesNavTarget, setQuotesNavTarget] = useState<{
    token: number;
    quoteId?: string;
  } | null>(null);
  const [preselectedCustomerForOS, setPreselectedCustomerForOS] = useState<Customer | null>(null);
  const [preselectedCustomerForSale, setPreselectedCustomerForSale] = useState<Customer | null>(null);

  // Opção de Ocultar/Exibir Faturamentos (Modo Privacidade / Balcão)
  const [hideRevenue, setHideRevenue] = useState<boolean>(() => {
    try {
      return localStorage.getItem('powertech_hide_revenue') === 'true';
    } catch {
      return false;
    }
  });

  const toggleHideRevenue = () => {
    setHideRevenue((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('powertech_hide_revenue', String(next));
      } catch {}
      return next;
    });
  };

  // Configurações Visuais e Tipografia (Preferências individuais com fallback para padrão da loja)
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    return (localStorage.getItem('powertech_theme') as ThemeMode) || 'escuro';
  });
  const [fontFamily, setFontFamily] = useState<FontFamily>(() => {
    return (localStorage.getItem('powertech_font_family') as FontFamily) || 'system';
  });
  const [fontSizeText, setFontSizeText] = useState<FontSizeText>(() => {
    return (localStorage.getItem('powertech_font_size_text') as FontSizeText) || 'padrao';
  });
  const [fontSizeHeading, setFontSizeHeading] = useState<FontSizeHeading>(() => {
    return normalizeHeadingFontScale(localStorage.getItem('powertech_font_size_heading') || 'padrao');
  });
  const [fontSizeFooter, setFontSizeFooter] = useState<FontSizeFooter>(() => {
    return (localStorage.getItem('powertech_font_size_footer') as FontSizeFooter) || 'padrao';
  });
  const [uiDensity, setUiDensity] = useState<UiDensity>(() => {
    return (localStorage.getItem('powertech_ui_density') as UiDensity) || 'padrao';
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('powertech_sidebar_collapsed') === 'true';
  });

  useEffect(() => {
    applyUserLayoutAttributes({
      themeMode,
      fontFamily,
      fontSizeText,
      fontSizeHeading,
      fontSizeFooter,
      uiDensity
    });

    try {
      localStorage.setItem('powertech_theme', themeMode);
      localStorage.setItem('powertech_font_family', fontFamily);
      localStorage.setItem('powertech_font_size_text', fontSizeText);
      localStorage.setItem('powertech_font_size_heading', fontSizeHeading);
      localStorage.setItem('powertech_font_size_footer', fontSizeFooter);
      localStorage.setItem('powertech_ui_density', uiDensity);
      localStorage.setItem('powertech_sidebar_collapsed', String(sidebarCollapsed));
    } catch {}

    applyVisualCustomizations();
  }, [themeMode, fontFamily, fontSizeText, fontSizeHeading, fontSizeFooter, uiDensity, sidebarCollapsed]);

  const handleLivePreviewSettings = (preview: Partial<StoreSettings>) => {
    if (preview.themeMode) setThemeMode(preview.themeMode);
    if (preview.fontFamily) setFontFamily(preview.fontFamily);
    if (preview.fontSizeText) setFontSizeText(preview.fontSizeText);
    if (preview.fontSizeHeading) setFontSizeHeading(normalizeHeadingFontScale(preview.fontSizeHeading));
    if (preview.fontSizeFooter) setFontSizeFooter(preview.fontSizeFooter);
    if (preview.uiDensity) setUiDensity(preview.uiDensity);
    if (typeof preview.sidebarCollapsed === 'boolean') setSidebarCollapsed(preview.sidebarCollapsed);
    applyVisualCustomizations(preview);
  };

  // Load all initial data
  const hasModulePermission = (
    user: AuthUser | null | undefined,
    permissionKey: keyof UserPermissions
  ): boolean => {
    if (!user) return false;
    if (user.role === 'admin' || !user.permissions) return true;
    return user.permissions[permissionKey] !== false;
  };

  const canAccessTabForUser = (user: AuthUser | null | undefined, tab: NavTab): boolean => {
    if (!user) return false;
    if (user.role === 'admin' || !user.permissions) return true;
    switch (tab) {
      case 'dashboard': return hasModulePermission(user, 'dashboard');
      case 'os': return hasModulePermission(user, 'workOrders');
      case 'pdv': return hasModulePermission(user, 'pos');
      case 'orcamentos': return hasModulePermission(user, 'quotes');
      case 'produtos': return hasModulePermission(user, 'inventory');
      case 'servicos': return hasModulePermission(user, 'services');
      case 'clientes': return hasModulePermission(user, 'customers');
      case 'empresas': return hasModulePermission(user, 'companies');
      case 'despesas': return hasModulePermission(user, 'expenses');
      case 'relatorios': return hasModulePermission(user, 'reports');
      case 'fiscal': return hasModulePermission(user, 'fiscal');
      case 'backup': return hasModulePermission(user, 'backup');
      case 'configuracoes': return hasModulePermission(user, 'settings');
      default: return true;
    }
  };

  const canAccessExpensesForUser = (user?: AuthUser | null): boolean =>
    hasModulePermission(user, 'expenses');

  const canAccessReportsForUser = (user?: AuthUser | null): boolean =>
    hasModulePermission(user, 'reports');

  const canReadDreContractsForUser = (user?: AuthUser | null): boolean => {
    if (!user) return false;
    if (user.role === 'admin' || !user.permissions) return true;
    return user.permissions.reports !== false || user.permissions.expenses !== false;
  };

  const canLoadSalesForUser = (user?: AuthUser | null): boolean => {
    if (!user) return false;
    if (user.role === 'admin' || !user.permissions) return true;
    return (
      user.permissions.pos !== false ||
      user.permissions.reports !== false ||
      user.permissions.workOrders !== false ||
      user.permissions.customers !== false
    );
  };

  const canLoadQuotesForUser = (user?: AuthUser | null): boolean => {
    if (!user) return false;
    if (user.role === 'admin' || !user.permissions) return true;
    return (
      user.permissions.quotes !== false ||
      user.permissions.customers !== false ||
      user.permissions.workOrders !== false ||
      user.permissions.reports !== false
    );
  };

  const loadAllData = async (userOverride?: AuthUser | null) => {
    try {
      setLoading(true);
      setError(null);
      const effectiveUser = userOverride !== undefined ? userOverride : currentUser;

      const [
        dashRes,
        osRes,
        prodRes,
        servRes,
        custRes,
        salesRes,
        quotesRes,
        fiscalStartupRes,
        bkpRes,
        settingsRes,
        sellersRes,
        expensesRes,
        contractEventsRes,
        infinitePayTxRes
      ] = await Promise.all([
        api.getDashboard(),
        api.getWorkOrders(),
        api.getProducts(),
        api.getServices(),
        api.getCustomers(),
        canLoadSalesForUser(effectiveUser)
          ? api.getSales().catch((salesErr: any) => {
              if (salesErr?.status === 403 || salesErr?.code === 'FORBIDDEN_SALES_PERMISSION') {
                return [];
              }
              throw salesErr;
            })
          : Promise.resolve([]),
        canLoadQuotesForUser(effectiveUser)
          ? api.getQuotes().catch((quotesErr: any) => {
              if (quotesErr?.status === 403 || quotesErr?.code === 'FORBIDDEN_QUOTES_PERMISSION') {
                return [];
              }
              throw quotesErr;
            })
          : Promise.resolve([]),
        loadFiscalStartupData(effectiveUser, api),
        api.getBackupInfo(),
        api.getSettings(),
        api.getSellers().catch(() => []),
        canAccessExpensesForUser(effectiveUser)
          ? api.getExpenses().catch(() => [])
          : Promise.resolve([]),
        canReadDreContractsForUser(effectiveUser)
          ? api.getReportContractReceivables().then((res) => res.events || []).catch(() => [])
          : Promise.resolve([]),
        canReadDreContractsForUser(effectiveUser)
          ? api.getInfinitePayTransactions().catch(() => [])
          : Promise.resolve([])
      ]);

      const fiscInvRes = fiscalStartupRes.invoices;
      const fiscConfRes = fiscalStartupRes.config;

      setDashboardData(dashRes);
      setWorkOrders(osRes);
      setProducts(prodRes);
      setServices(servRes);
      setCustomers(custRes);
      setSales(salesRes);
      setQuotes(quotesRes);
      setSellers(sellersRes || []);
      setExpenses(expensesRes || []);
      setContractReceivableEvents(contractEventsRes || []);
      setInfinitePayTransactions(infinitePayTxRes || []);
      setFiscalInvoices(fiscInvRes);
      setFiscalConfig(fiscConfRes);
      setBackupSettings(bkpRes.settings);
      setBackupHistory(bkpRes.history);
      setBackupFiles(bkpRes.files);
      setBackupCloudStatus(bkpRes.cloudStatus || null);
      setStoreSettings(settingsRes);
      const effectivePrefs = resolveEffectiveUserPreferences(effectiveUser, settingsRes);
      applyVisualCustomizations({ ...settingsRes, ...effectivePrefs });
      if (effectivePrefs.themeMode) setThemeMode(effectivePrefs.themeMode);
      if (effectivePrefs.fontFamily) setFontFamily(effectivePrefs.fontFamily);
      if (effectivePrefs.fontSizeText) setFontSizeText(effectivePrefs.fontSizeText);
      if (effectivePrefs.fontSizeHeading) setFontSizeHeading(normalizeHeadingFontScale(effectivePrefs.fontSizeHeading));
      if (effectivePrefs.fontSizeFooter) setFontSizeFooter(effectivePrefs.fontSizeFooter);
      if (effectivePrefs.uiDensity) setUiDensity(effectivePrefs.uiDensity);
      if (typeof effectivePrefs.sidebarCollapsed === 'boolean') setSidebarCollapsed(effectivePrefs.sidebarCollapsed);
    } catch (err: any) {
      console.error('Erro ao carregar dados:', err);
      setError(err.message || 'Erro ao comunicar com o servidor local.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setOnUnauthorizedCallback(() => {
      setCurrentUser(null);
      setAuthToken(null);
    });

    const token = getAuthToken();
    if (token) {
      api.getMe()
        .then((res) => {
          setCurrentUser(res.user);
          return loadAllData(res.user);
        })
        .catch((err) => {
          console.warn('Sessão expirada ou não autenticada:', err);
          setAuthToken(null);
          setCurrentUser(null);
          setLoading(false);
        })
        .finally(() => {
          setAuthChecking(false);
        });
    } else {
      setAuthChecking(false);
      setLoading(false);
    }
  }, []);

  const handleLogout = () => {
    api.logout();
    setCurrentUser(null);
    setDashboardData(null);
    setWorkOrders([]);
    setProducts([]);
    setServices([]);
    setCustomers([]);
    setSales([]);
    setQuotes([]);
    setSellers([]);
    setExpenses([]);
    setContractReceivableEvents([]);
    setFiscalInvoices([]);
    setFiscalConfig(null);
  };

  // Sincroniza atributos visuais na raiz do documento para portais (menus contextuais e modais em document.body)
  useEffect(() => {
    applyUserLayoutAttributes({
      themeMode,
      fontFamily,
      fontSizeText,
      fontSizeHeading,
      fontSizeFooter,
      uiDensity
    });
  }, [themeMode, fontFamily, fontSizeText, fontSizeHeading, fontSizeFooter, uiDensity]);

  // Atualiza indicadores ao retornar ao Painel Geral ou à DRE após baixas/estornos em Contas a Receber
  useEffect(() => {
    if (!currentUser) return;
    if (currentTab === 'dashboard') {
      api.getDashboard().then(setDashboardData).catch(() => {});
    } else if (currentTab === 'relatorios' || currentTab === 'despesas') {
      const canReadDreContracts =
        currentUser.role === 'admin' ||
        !currentUser.permissions ||
        currentUser.permissions.reports !== false ||
        currentUser.permissions.expenses !== false;
      if (canReadDreContracts) {
        if (currentTab === 'relatorios') {
          api
            .getReportContractReceivables()
            .then((res) => setContractReceivableEvents(res.events || []))
            .catch(() => {});
        }
        api
          .getInfinitePayTransactions()
          .then((list) => setInfinitePayTransactions(Array.isArray(list) ? list : []))
          .catch(() => {});
      }
    }
  }, [currentTab, currentUser]);

  // Redirecionamento automático caso o operador logado não possua permissão na aba atual
  useEffect(() => {
    if (!currentUser || currentUser.role === 'admin' || !currentUser.permissions) return;
    const perms = currentUser.permissions;
    const isTabPermitted = (tab: NavTab): boolean => {
      switch (tab) {
        case 'dashboard': return perms.dashboard !== false;
        case 'os': return perms.workOrders !== false;
        case 'pdv': return perms.pos !== false;
        case 'orcamentos': return perms.quotes !== false;
        case 'produtos': return perms.inventory !== false;
        case 'servicos': return perms.services !== false;
        case 'clientes': return perms.customers !== false;
        case 'empresas': return perms.companies !== false;
        case 'despesas': return perms.expenses !== false;
        case 'relatorios': return perms.reports !== false;
        case 'fiscal': return perms.fiscal !== false;
        case 'backup': return perms.backup !== false;
        case 'configuracoes': return perms.settings !== false;
        default: return true;
      }
    };

    if (!isTabPermitted(currentTab)) {
      const tabsInOrder: NavTab[] = [
        'dashboard',
        'os',
        'pdv',
        'orcamentos',
        'produtos',
        'servicos',
        'clientes',
        'empresas',
        'despesas',
        'relatorios',
        'fiscal',
        'backup',
        'configuracoes'
      ];
      const fallbackTab = tabsInOrder.find(isTabPermitted) || 'dashboard';
      setCurrentTab(fallbackTab);
    }
  }, [currentUser, currentTab]);

  // Fechar modal de impressão/recibo ao pressionar tecla ESC
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && printModalData) {
        setPrintModalData(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [printModalData]);

  // Handlers para OS
  const handleSaveWorkOrder = async (
    osData: Partial<WorkOrder>,
    options?: { deferAutoPrint?: boolean }
  ): Promise<WorkOrder | void> => {
    try {
      let result: WorkOrder | undefined;
      if (osData.id) {
        result = await api.updateWorkOrder(osData.id, osData, osData.clientRequestId);
      } else {
        const created = await api.createWorkOrder(osData, osData.clientRequestId);
        result = created;
        if (storeSettings?.autoPrintAfterSave && !options?.deferAutoPrint) {
          setPrintModalData({ type: 'os', data: created });
        }
      }
      await loadAllData();
      return result;
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  const handleDeleteWorkOrder = async (id: string, adminPassword?: string) => {
    try {
      await api.deleteWorkOrder(id, adminPassword);
      await loadAllData();
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  // Handlers para Vendas (PDV)
  const handleFinishSale = async (saleData: Partial<Sale> & { clientRequestId?: string }) => {
    try {
      const created = await api.createSale(saleData);
      await loadAllData();
      return created;
    } catch (err: any) {
      if (
        err?.code === 'OCC_CONFLICT' ||
        err?.code === 'INSUFFICIENT_STOCK' ||
        err?.code === 'INACTIVE_PRODUCT' ||
        err?.code === 'PRODUCT_NOT_FOUND'
      ) {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  const handleCancelSale = async (id: string, adminPassword?: string, clientRequestId?: string) => {
    try {
      await api.cancelSale(id, adminPassword, clientRequestId);
      await loadAllData();
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'SALE_ALREADY_CANCELED') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  // Handlers para Orçamentos
  const handleCreateQuote = async (quoteData: Partial<Quote>) => {
    await api.createQuote(quoteData);
    await loadAllData();
  };

  const handleUpdateQuote = async (id: string, quoteData: Partial<Quote>) => {
    await api.updateQuote(id, quoteData);
    await loadAllData();
  };

  const handleDeleteQuote = async (id: string, adminPassword?: string, confirmApproved?: boolean) => {
    await api.deleteQuote(id, adminPassword, confirmApproved);
    await loadAllData();
  };

  const handleConvertToOS = async (quoteId: string, clientRequestId?: string, confirmExpired?: boolean) => {
    try {
      const res = await api.convertQuoteToOS(quoteId, clientRequestId, confirmExpired);
      await loadAllData();
      return res;
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'QUOTE_ALREADY_CONVERTED') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  const handleConvertToSale = async (
    quoteId: string,
    payload: {
      clientRequestId?: string;
      confirmExpired?: boolean;
      paymentMethod: 'dinheiro' | 'pix' | 'debito' | 'credito' | 'faturado';
      installments?: number;
      receivedAmount?: number;
      changeAmount?: number;
      sellerId?: string;
      sellerName?: string;
      notes?: string;
    }
  ) => {
    try {
      const res = await api.convertQuoteToSale(quoteId, payload);
      await loadAllData();
      return res;
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'QUOTE_ALREADY_CONVERTED') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  // Handlers para Produtos e Movimentações Manuais de Estoque
  const handleSaveProduct = async (prodData: Partial<Product>): Promise<Product> => {
    try {
      let saved: Product;
      if (prodData.id) {
        saved = await api.updateProduct(prodData.id, prodData);
      } else {
        saved = await api.createProduct(prodData);
      }
      await loadAllData();
      return saved;
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  const handleInactivateProduct = async (id: string, clientRequestId?: string) => {
    try {
      await api.inactivateProduct(id, clientRequestId);
      await loadAllData();
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  const handleReactivateProduct = async (id: string, clientRequestId?: string) => {
    try {
      await api.reactivateProduct(id, clientRequestId);
      await loadAllData();
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  const handleCreateStockMovement = async (payload: ManualStockMovementPayload) => {
    try {
      await api.createStockMovement(payload);
      await loadAllData();
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  const handleDeleteProduct = async (id: string, adminPassword?: string) => {
    try {
      await api.deleteProduct(id, adminPassword);
      await loadAllData();
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  // Handlers para Serviços
  const handleSaveService = async (srvData: Partial<ServiceItem>): Promise<ServiceItem> => {
    try {
      let saved: ServiceItem;
      if (srvData.id) {
        saved = await api.updateService(srvData.id, srvData);
      } else {
        saved = await api.createService(srvData);
      }
      await loadAllData();
      return saved;
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  const handleDeleteService = async (id: string, adminPassword?: string) => {
    try {
      await api.deleteService(id, adminPassword);
      await loadAllData();
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  // Handlers para Clientes
  const handleSaveCustomer = async (custData: Partial<Customer>) => {
    let saved: Customer;
    if (custData.id) {
      saved = await api.updateCustomer(custData.id, custData);
    } else {
      saved = await api.createCustomer(custData);
    }
    await loadAllData();
    return saved;
  };

  const handleDeleteCustomer = async (id: string, adminPassword?: string) => {
    await api.deleteCustomer(id, adminPassword);
    await loadAllData();
  };

  // Handlers para Vendedores & Atribuição em Vendas
  const handleSaveSeller = async (sellerData: Partial<Seller>) => {
    if (sellerData.id) {
      await api.updateSeller(sellerData.id, sellerData);
    } else {
      await api.createSeller(sellerData);
    }
    await loadAllData();
  };

  const handleDeleteSeller = async (id: string, adminPassword?: string) => {
    await api.deleteSeller(id, adminPassword);
    await loadAllData();
  };

  const handleUpdateSaleSeller = async (
    saleId: string,
    sellerId: string,
    sellerName: string,
    clientRequestId?: string
  ) => {
    try {
      await api.updateSaleSeller(saleId, sellerId, sellerName, clientRequestId);
      await loadAllData();
    } catch (err: any) {
      if (err?.code === 'OCC_CONFLICT' || err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        await loadAllData().catch(() => {});
      }
      throw err;
    }
  };

  // Handlers para Despesas / Gastos da Empresa
  const handleSaveExpense = async (expData: Partial<Expense>) => {
    if (expData.id) {
      await api.updateExpense(expData.id, expData);
    } else {
      await api.createExpense(expData);
    }
    await loadAllData();
  };

  const handleDeleteExpense = async (id: string, adminPassword?: string) => {
    await api.deleteExpense(id, adminPassword);
    await loadAllData();
  };

  // Handlers para Módulo Fiscal
  const handleEmitFiscal = async (payload: any) => {
    const res = await api.emitInvoice(payload);
    await loadAllData();
    return res;
  };

  const handleUpdateFiscalConfig = async (cfg: Partial<FiscalConfig>) => {
    await api.updateFiscalConfig(cfg);
    await loadAllData();
  };

  // Cópia local automática quando há sessão aberta, pasta padrão com permissão ativa e snapshot novo não sincronizado
  useEffect(() => {
    const latest = backupCloudStatus?.latestValidCloudBackup;
    if (!currentUser || !hasModulePermission(currentUser, 'backup')) return;
    if (backupSettings?.autoLocalSyncEnabled === false) return;
    if (!latest?.id || latest.status !== 'sucesso') return;
    if (autoLocalSyncInFlightRef.current === latest.id) return;

    let cancelled = false;
    (async () => {
      try {
        const handle = await getDefaultDirectoryHandle();
        if (!handle) return;
        const perm = await queryHandlePermission(handle);
        if (perm !== 'granted') return;
        const syncedIds = await getSyncedBackupIds();
        if (syncedIds.includes(latest.id) || cancelled) return;

        autoLocalSyncInFlightRef.current = latest.id;
        const exported = await api.exportBackupZip({ backupId: latest.id, includeMedia: true });
        if (cancelled) return;
        await writeBlobToDirectoryHandle(handle, exported.fileName, exported.blob);
        const folderName = handle.name || 'Pasta Padrão';
        const savedAt = new Date().toISOString();
        await markBackupIdSynced(latest.id, {
          backupId: latest.id,
          fileName: exported.fileName,
          folderName,
          sizeBytes: exported.blob.size,
          savedAt,
          status: 'sucesso',
          method: 'directory_picker'
        });
        await api.recordLocalSync({
          backupId: latest.id,
          folderName,
          status: 'sucesso',
          fileName: exported.fileName,
          sizeBytes: exported.blob.size
        });
        const refreshed = await api.getBackupInfo();
        if (!cancelled) {
          setBackupSettings(refreshed.settings);
          setBackupHistory(refreshed.history);
          setBackupCloudStatus(refreshed.cloudStatus || null);
        }
      } catch (err: any) {
        const folderName = backupSettings?.localDefaultFolderName || 'Pasta Padrão';
        await recordLocalSaveFailure({
          backupId: latest.id,
          fileName: latest.fileName,
          folderName,
          sizeBytes: 0,
          savedAt: new Date().toISOString(),
          status: 'erro',
          error: err?.message || 'Falha ao sincronizar cópia local automática.'
        }).catch(() => {});
        await api.recordLocalSync({
          backupId: latest.id,
          folderName,
          status: 'erro',
          errorMessage: err?.message || 'Falha na cópia local automática.'
        }).catch(() => {});
      } finally {
        if (autoLocalSyncInFlightRef.current === latest.id) {
          autoLocalSyncInFlightRef.current = null;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, backupCloudStatus?.latestValidCloudBackup?.id, backupSettings?.autoLocalSyncEnabled]);

  // Handlers para Backup
  const handleRunBackup = async (opts?: string | { customDestination?: string; passphrase?: string }) => {
    const res = await api.runBackupNow(opts);
    await loadAllData();
    return res;
  };

  const handleUpdateBackupSettings = async (settings: Partial<BackupSettings>) => {
    await api.updateBackupSettings(settings);
    await loadAllData();
  };

  const handleRestoreBackup = async (
    target:
      | string
      | {
          source?: 'cloud' | 'upload' | 'path';
          backupId?: string;
          fileBase64?: string;
          fileName?: string;
          passphrase?: string;
          backupFilePath?: string;
        },
    adminPassword?: string
  ) => {
    return api.restoreBackup(target, adminPassword);
  };

  // Handlers para Preferências Individuais do Usuário e Configurações Globais da Loja
  const handleSaveUserPreferences = async (prefs: Partial<UserVisualPreferences>) => {
    if (prefs.themeMode) setThemeMode(prefs.themeMode);
    if (prefs.fontFamily) setFontFamily(prefs.fontFamily);
    if (prefs.fontSizeText) setFontSizeText(prefs.fontSizeText);
    if (prefs.fontSizeHeading) setFontSizeHeading(normalizeHeadingFontScale(prefs.fontSizeHeading));
    if (prefs.fontSizeFooter) setFontSizeFooter(prefs.fontSizeFooter);
    if (prefs.uiDensity) setUiDensity(prefs.uiDensity);
    if (typeof prefs.sidebarCollapsed === 'boolean') setSidebarCollapsed(prefs.sidebarCollapsed);
    saveLocalUserPreferences(currentUser?.id, prefs);
    applyVisualCustomizations(prefs);
    const res = await api.updatePreferences(prefs);
    if (res?.preferences) {
      setCurrentUser((prev) => (prev ? { ...prev, preferences: res.preferences } : prev));
    }
  };

  const handleToggleSidebarCollapsed = () => {
    const next = !sidebarCollapsed;
    handleSaveUserPreferences({ sidebarCollapsed: next }).catch(() => {
      setSidebarCollapsed(next);
    });
  };

  const handleSaveSettings = async (settings: Partial<StoreSettings>) => {
    if (settings.themeMode) setThemeMode(settings.themeMode);
    if (settings.fontFamily) setFontFamily(settings.fontFamily);
    if (settings.fontSizeText) setFontSizeText(settings.fontSizeText);
    if (settings.fontSizeHeading) setFontSizeHeading(normalizeHeadingFontScale(settings.fontSizeHeading));
    if (settings.fontSizeFooter) setFontSizeFooter(settings.fontSizeFooter);
    if (settings.uiDensity) setUiDensity(settings.uiDensity);
    if (typeof settings.sidebarCollapsed === 'boolean') setSidebarCollapsed(settings.sidebarCollapsed);
    applyVisualCustomizations(settings);
    await api.updateSettings(settings);
    await loadAllData();
  };

  // Disparo Rápido de Backup na Barra
  const handleQuickBackup = async () => {
    try {
      const res = await api.runBackupNow();
      let localNote = '';
      try {
        const handle = await getDefaultDirectoryHandle();
        if (handle && (await queryHandlePermission(handle)) === 'granted' && res.backupId) {
          const exported = await api.exportBackupZip({ backupId: res.backupId, includeMedia: true });
          await writeBlobToDirectoryHandle(handle, exported.fileName, exported.blob);
          const folderName = handle.name || 'Pasta Padrão';
          await markBackupIdSynced(res.backupId, {
            backupId: res.backupId,
            fileName: exported.fileName,
            folderName,
            sizeBytes: exported.blob.size,
            savedAt: new Date().toISOString(),
            status: 'sucesso',
            method: 'directory_picker'
          });
          await api.recordLocalSync({
            backupId: res.backupId,
            folderName,
            status: 'sucesso',
            fileName: exported.fileName,
            sizeBytes: exported.blob.size
          });
          localNote = `\nCópia local salva em "${folderName}".`;
        }
      } catch {}
      alert(`Backup seguro gerado na nuvem!\nSnapshot: ${res.fileName}\nTamanho: ${(res.size / 1024).toFixed(1)} KB${localNote}`);
      await loadAllData();
    } catch (err: any) {
      alert(`Falha ao realizar backup: ${err.message}`);
    }
  };

  const handleQuickNewOS = () => {
    if (!hasModulePermission(currentUser, 'workOrders')) return;
    setCurrentTab('os');
    setOpenCreateOSTrigger((prev) => prev + 1);
  };

  const handleQuickNewSale = () => {
    if (!hasModulePermission(currentUser, 'pos')) return;
    setCurrentTab('pdv');
  };

  const handleQuickNewQuote = () => {
    if (!hasModulePermission(currentUser, 'quotes')) return;
    setCurrentTab('orcamentos');
  };

  const handleQuickNewExpense = () => {
    if (!canAccessExpensesForUser(currentUser)) return;
    setCurrentTab('despesas');
    setOpenCreateExpenseTrigger((prev) => prev + 1);
  };
  // Verificando autenticação salva na inicialização
  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-white">
        <div className="w-24 h-16 rounded-2xl bg-white p-1.5 flex items-center justify-center mb-4 shadow-xl shadow-blue-500/10 overflow-hidden">
          <img src="/logo.png" alt="Power Tech Logo" className="w-full h-full object-contain block" />
        </div>
        <div className="w-8 h-8 border-3 border-blue-500 border-t-transparent rounded-full animate-spin mb-3"></div>
        <h2 className="text-lg font-bold tracking-wider uppercase">Power Tech</h2>
        <p className="text-xs font-medium text-slate-300 mt-1">Verificando credenciais de acesso seguro...</p>
      </div>
    );
  }

  // Não autenticado -> tela de Login
  if (!currentUser) {
    return (
      <LoginView
        storeName={storeSettings?.tradeName || 'Power Tech'}
        onLoginSuccess={(user) => {
          setCurrentUser(user);
          loadAllData(user);
        }}
      />
    );
  }

  // Loading Screen
  if (loading && !dashboardData) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-white">
        <div className="w-24 h-16 rounded-2xl bg-white p-1.5 flex items-center justify-center mb-4 shadow-xl shadow-blue-500/10 overflow-hidden">
          <img src="/logo.png" alt="Power Tech Logo" className="w-full h-full object-contain block" />
        </div>
        <div className="w-8 h-8 border-3 border-blue-500 border-t-transparent rounded-full animate-spin mb-3"></div>
        <h2 className="text-lg font-bold tracking-wider uppercase">Power Tech</h2>
        <p className="text-xs font-medium text-slate-300 mt-1">Carregando banco de dados local e verificando backup diário...</p>
      </div>
    );
  }

  // Error fallback
  if (error && !dashboardData) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-white p-6 text-center">
        <div className="p-4 bg-rose-500/10 border border-rose-500/30 rounded-2xl max-w-md">
          <h2 className="text-base font-bold text-rose-400">Falha ao Conectar ao Servidor Local</h2>
          <p className="text-xs text-slate-400 mt-2">{error}</p>
          <button
            onClick={() => loadAllData()}
            className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition"
          >
            Tentar Novamente
          </button>
        </div>
      </div>
    );
  }

  const openOSCount = dashboardData?.metrics?.openOSCount || 0;
  const lowStockCount = dashboardData?.metrics?.lowStockCount || 0;
  const backupOk = backupCloudStatus
    ? Boolean(backupCloudStatus.hasRecentValidCloudBackup)
    : false;
  const lastBackupText = backupSettings?.lastBackupAt
    ? new Date(backupSettings.lastBackupAt).toLocaleDateString('pt-BR')
    : 'Pendente';

  return (
    <div
      className="app-root-shell flex h-screen bg-slate-950 text-slate-100 overflow-hidden font-sans"
      data-theme={themeMode}
      data-font-family={fontFamily}
      data-font-size-text={fontSizeText}
      data-font-size-heading={fontSizeHeading}
      data-font-size-footer={fontSizeFooter}
      data-density={uiDensity}
    >
      {/* Sidebar Lateral (Desktop e Gaveta Mobile) */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={(tab) => {
          if (!canAccessTabForUser(currentUser, tab)) return;
          setCurrentTab(tab);
          setOpenCreateExpenseTrigger(0);
          if (tab === 'os') {
            setResetToOverviewTrigger((prev) => prev + 1);
          }
        }}
        openOSCount={openOSCount}
        lowStockCount={lowStockCount}
        backupOk={backupOk}
        onNewOSClick={handleQuickNewOS}
        onQuickBackupClick={handleQuickBackup}
        currentUser={currentUser}
        storeName={storeSettings?.tradeName || storeSettings?.storeName || 'Power Tech'}
        isOpenMobile={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
        isCollapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleSidebarCollapsed}
      />

      {/* Área Central Principal */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        {/* Header Superior */}
        <Header
          currentTab={currentTab}
          storeName={storeSettings?.tradeName || 'Power Tech'}
          lastBackupText={lastBackupText}
          backupSuccess={backupOk}
          onOpenBackupTab={() => setCurrentTab('backup')}
          hideRevenue={hideRevenue}
          onToggleHideRevenue={toggleHideRevenue}
          currentUser={currentUser}
          onLogout={handleLogout}
          onToggleMobileMenu={() => setIsMobileMenuOpen((prev) => !prev)}
        />

        {/* Conteúdo Dinâmico das Telas */}
        <main className="flex-1 overflow-y-auto p-3 sm:p-4 md:p-6 bg-slate-950">
          {currentTab === 'dashboard' && dashboardData && (
            <DashboardView
              metrics={dashboardData.metrics}
              workOrders={hasModulePermission(currentUser, 'workOrders') ? workOrders : []}
              recentWorkOrders={hasModulePermission(currentUser, 'workOrders') ? dashboardData.recentWorkOrders : []}
              sales={
                canLoadSalesForUser(currentUser) &&
                (hasModulePermission(currentUser, 'pos') || canAccessReportsForUser(currentUser))
                  ? sales
                  : []
              }
              recentSales={
                canLoadSalesForUser(currentUser) &&
                (hasModulePermission(currentUser, 'pos') || canAccessReportsForUser(currentUser))
                  ? dashboardData.recentSales
                  : []
              }
              products={hasModulePermission(currentUser, 'inventory') ? products : []}
              lowStockProducts={hasModulePermission(currentUser, 'inventory') ? dashboardData.lowStockProducts : []}
              contractEvents={canReadDreContractsForUser(currentUser) ? contractReceivableEvents : []}
              onFetchReceivables={canAccessExpensesForUser(currentUser) ? () => api.getReceivables() : undefined}
              backupSettings={backupSettings || undefined}
              onNavigate={(tab, options?: DashboardNavigateOptions) => {
                if (!canAccessTabForUser(currentUser, tab)) return;
                setCurrentTab(tab);
                const navToken = Date.now() + Math.random();
                if (tab === 'os') {
                  if (options?.workOrderId || options?.workOrderStatusFilter) {
                    setWorkOrdersNavTarget({
                      token: navToken,
                      statusFilter: options.workOrderStatusFilter,
                      workOrderId: options.workOrderId
                    });
                  } else {
                    setResetToOverviewTrigger((prev) => prev + 1);
                  }
                } else if (tab === 'pdv' && options?.pdvTab) {
                  setPosNavTarget({ token: navToken, tab: options.pdvTab });
                } else if (tab === 'produtos' && (options?.inventorySort || options?.inventoryStatus)) {
                  setInventoryNavTarget({
                    token: navToken,
                    statusFilter: options.inventoryStatus,
                    sortBy: options.inventorySort
                  });
                } else if (tab === 'despesas' && options?.financialTab) {
                  setFinancialNavTarget({ token: navToken, tab: options.financialTab });
                }
              }}
              onNewOS={hasModulePermission(currentUser, 'workOrders') ? handleQuickNewOS : undefined}
              onNewSale={hasModulePermission(currentUser, 'pos') ? handleQuickNewSale : undefined}
              onNewQuote={hasModulePermission(currentUser, 'quotes') ? handleQuickNewQuote : undefined}
              onNewExpense={canAccessExpensesForUser(currentUser) ? handleQuickNewExpense : undefined}
              canViewWorkOrders={hasModulePermission(currentUser, 'workOrders')}
              canViewPos={hasModulePermission(currentUser, 'pos')}
              canViewQuotes={hasModulePermission(currentUser, 'quotes')}
              canViewInventory={hasModulePermission(currentUser, 'inventory')}
              canViewBackup={hasModulePermission(currentUser, 'backup')}
              canViewExpenses={canAccessExpensesForUser(currentUser)}
              canViewReports={canAccessReportsForUser(currentUser)}
              onQuickBackup={handleQuickBackup}
              onPrintOS={(os) => setPrintModalData({ type: 'os', data: os })}
              onPrintSale={(sale) => setPrintModalData({ type: 'sale', data: sale })}
              hideRevenue={hideRevenue}
              onToggleHideRevenue={toggleHideRevenue}
              storeName={storeSettings?.tradeName || storeSettings?.storeName || 'Power Tech'}
              storeSettings={storeSettings || undefined}
            />
          )}

          {currentTab === 'os' && (
            <WorkOrdersView
              workOrders={workOrders}
              customers={customers}
              products={products}
              services={services}
              sales={sales}
              sellers={sellers}
              storeSettings={storeSettings || undefined}
              canDelete={currentUser?.role === 'admin' || currentUser?.permissions?.workOrdersDelete !== false}
              canCreateWorkOrder={currentUser?.role === 'admin' || !currentUser?.permissions || currentUser?.permissions.workOrders !== false}
              canManageInventory={!currentUser || currentUser.role === 'admin' || !currentUser.permissions || currentUser.permissions.inventory !== false}
              canViewReports={canAccessReportsForUser(currentUser)}
              onSaveWorkOrder={handleSaveWorkOrder}
              onDeleteWorkOrder={handleDeleteWorkOrder}
              onRefreshData={loadAllData}
              onPrintWorkOrder={(os, copiesMode) => setPrintModalData({ type: 'os', data: os, initialOSCopiesMode: copiesMode })}
              onSaveProduct={handleSaveProduct}
              onSaveService={handleSaveService}
              openCreateModalTrigger={openCreateOSTrigger}
              initialCustomer={preselectedCustomerForOS}
              onClearInitialCustomer={() => setPreselectedCustomerForOS(null)}
              resetToOverviewTrigger={resetToOverviewTrigger}
              dashboardNavigationTarget={workOrdersNavTarget}
              quotes={quotes}
              onOpenOriginQuote={
                canAccessTabForUser(currentUser, 'orcamentos')
                  ? (quoteId) => {
                      setCurrentTab('orcamentos');
                      setQuotesNavTarget({ token: Date.now() + Math.random(), quoteId });
                    }
                  : undefined
              }
              onOpenGeneralReport={canAccessReportsForUser(currentUser) ? () => setCurrentTab('relatorios') : undefined}
              hideRevenue={hideRevenue}
              onToggleHideRevenue={toggleHideRevenue}
            />
          )}

          {currentTab === 'pdv' && (
            <PosView
              products={products}
              services={services}
              customers={customers}
              sales={sales}
              workOrders={workOrders}
              sellers={sellers}
              storeSettings={storeSettings || undefined}
              onFinishSale={handleFinishSale}
              onCancelSale={handleCancelSale}
              onUpdateSaleSeller={handleUpdateSaleSeller}
              onPrintSale={(sale) => setPrintModalData({ type: 'sale', data: sale })}
              onPrintOS={(os) => setPrintModalData({ type: 'os', data: os })}
              onSaveCustomer={handleSaveCustomer}
              onSaveProduct={handleSaveProduct}
              onSaveService={handleSaveService}
              onRefreshData={loadAllData}
              canManageInventory={!currentUser || currentUser.role === 'admin' || !currentUser.permissions || currentUser.permissions.inventory !== false}
              canViewReports={canAccessReportsForUser(currentUser)}
              initialCustomer={preselectedCustomerForSale}
              onClearInitialCustomer={() => setPreselectedCustomerForSale(null)}
              dashboardNavigationTarget={posNavTarget}
              quotes={quotes}
              onOpenOriginQuote={
                canAccessTabForUser(currentUser, 'orcamentos')
                  ? (quoteId) => {
                      setCurrentTab('orcamentos');
                      setQuotesNavTarget({ token: Date.now() + Math.random(), quoteId });
                    }
                  : undefined
              }
              onOpenGeneralReport={canAccessReportsForUser(currentUser) ? () => setCurrentTab('relatorios') : undefined}
              hideRevenue={hideRevenue}
              onToggleHideRevenue={toggleHideRevenue}
            />
          )}

          {currentTab === 'orcamentos' && (
            <QuotesView
              quotes={quotes}
              customers={customers}
              products={products}
              services={services}
              workOrders={workOrders}
              sales={sales}
              sellers={sellers}
              storeSettings={storeSettings || undefined}
              hideRevenue={hideRevenue}
              canViewReports={canAccessReportsForUser(currentUser)}
              canManageQuotes={!currentUser || currentUser.role === 'admin' || !currentUser.permissions || currentUser.permissions.quotes !== false}
              canConvertToOS={!currentUser || currentUser.role === 'admin' || !currentUser.permissions || (currentUser.permissions.quotes !== false && currentUser.permissions.workOrders !== false)}
              canConvertToSale={!currentUser || currentUser.role === 'admin' || !currentUser.permissions || (currentUser.permissions.quotes !== false && currentUser.permissions.pos !== false)}
              onCreateQuote={handleCreateQuote}
              onUpdateQuote={handleUpdateQuote}
              onDeleteQuote={handleDeleteQuote}
              onConvertToOS={handleConvertToOS}
              onConvertToSale={handleConvertToSale}
              onPrintQuote={(quote) => setPrintModalData({ type: 'quote', data: quote })}
              quotesNavTarget={quotesNavTarget}
              onOpenWorkOrder={
                canAccessTabForUser(currentUser, 'os')
                  ? (workOrderId) => {
                      setCurrentTab('os');
                      setWorkOrdersNavTarget({
                        token: Date.now() + Math.random(),
                        workOrderId
                      });
                    }
                  : undefined
              }
              onOpenSalesHistory={
                canAccessTabForUser(currentUser, 'pdv')
                  ? () => {
                      setCurrentTab('pdv');
                      setPosNavTarget({
                        token: Date.now() + Math.random(),
                        tab: 'historico'
                      });
                    }
                  : undefined
              }
            />
          )}

          {currentTab === 'produtos' && canAccessTabForUser(currentUser, 'produtos') && (
            <InventoryView
              products={products}
              servicesCount={services.length}
              hideRevenue={hideRevenue}
              canViewFinancial={canAccessReportsForUser(currentUser)}
              onToggleHideRevenue={toggleHideRevenue}
              canManageInventory={!currentUser || currentUser.role === 'admin' || !currentUser.permissions || currentUser.permissions.inventory !== false}
              canAccessServices={canAccessTabForUser(currentUser, 'servicos')}
              onSaveProduct={handleSaveProduct}
              onInactivateProduct={handleInactivateProduct}
              onReactivateProduct={handleReactivateProduct}
              onCreateStockMovement={handleCreateStockMovement}
              onDeleteProduct={handleDeleteProduct}
              onOpenServicesModule={() => {
                if (!canAccessTabForUser(currentUser, 'servicos')) return;
                setCurrentTab('servicos');
              }}
              dashboardNavigationTarget={inventoryNavTarget}
            />
          )}

          {currentTab === 'servicos' && canAccessTabForUser(currentUser, 'servicos') && (
            <ServicesView
              services={services}
              canViewReports={canAccessReportsForUser(currentUser)}
              canManageServices={!currentUser || currentUser.role === 'admin' || !currentUser.permissions || currentUser.permissions.services !== false}
              hideRevenue={hideRevenue}
              onSaveService={handleSaveService}
              onDeleteService={handleDeleteService}
            />
          )}

          {currentTab === 'clientes' && (
            <CustomersView
              customers={customers}
              workOrders={workOrders}
              sales={sales}
              quotes={quotes}
              storeSettings={storeSettings || undefined}
              hideRevenue={hideRevenue}
              onToggleHideRevenue={toggleHideRevenue}
              onSaveCustomer={handleSaveCustomer}
              onDeleteCustomer={handleDeleteCustomer}
              onPrintOS={(os) => setPrintModalData({ type: 'os', data: os })}
              onPrintSale={(sale) => setPrintModalData({ type: 'sale', data: sale })}
              onPrintQuote={(quote) => setPrintModalData({ type: 'quote', data: quote })}
              onNewOS={(customer) => {
                setPreselectedCustomerForOS(customer);
                setCurrentTab('os');
                setOpenCreateOSTrigger((prev) => prev + 1);
              }}
              onNewSale={(customer) => {
                setPreselectedCustomerForSale(customer);
                setCurrentTab('pdv');
              }}
            />
          )}

          {currentTab === 'empresas' &&
            (currentUser?.role === 'admin' || currentUser?.permissions?.companies !== false) && (
            <CompaniesView
              storeSettings={storeSettings || undefined}
              onNavigateToOS={(companyName) => {
                setCurrentTab('os');
              }}
            />
          )}

          {currentTab === 'despesas' && (
            <ExpensesView
              expenses={expenses}
              sellers={sellers}
              sales={sales}
              infinitePayTransactions={infinitePayTransactions}
              storeSettings={storeSettings || undefined}
              currentUser={currentUser}
              onSaveExpense={handleSaveExpense}
              onDeleteExpense={handleDeleteExpense}
              onSaveSettings={handleSaveSettings}
              onReloadData={loadAllData}
              hideRevenue={hideRevenue}
              onToggleHideRevenue={toggleHideRevenue}
              onOpenGeneralReport={canAccessReportsForUser(currentUser) ? () => setCurrentTab('relatorios') : undefined}
              openCreateTrigger={openCreateExpenseTrigger}
              onResetCreateTrigger={() => setOpenCreateExpenseTrigger(0)}
              dashboardNavigationTarget={financialNavTarget}
            />
          )}

          {currentTab === 'relatorios' && canAccessTabForUser(currentUser, 'relatorios') && (
            <RevenueReportView
              sales={sales}
              workOrders={workOrders}
              sellers={sellers}
              expenses={expenses}
              contractEvents={contractReceivableEvents}
              infinitePayTransactions={infinitePayTransactions}
              products={products}
              services={services}
              storeSettings={storeSettings || undefined}
              hideRevenue={hideRevenue}
              onToggleHideRevenue={toggleHideRevenue}
            />
          )}

          {currentTab === 'fiscal' && fiscalConfig && (
            <FiscalView
              invoices={fiscalInvoices}
              config={fiscalConfig}
              customers={customers}
              products={products}
              services={services}
              onEmitInvoice={handleEmitFiscal}
              onUpdateConfig={handleUpdateFiscalConfig}
            />
          )}

          {currentTab === 'backup' && backupSettings && (
            <BackupView
              settings={backupSettings}
              history={backupHistory}
              files={backupFiles}
              cloudStatus={backupCloudStatus}
              onRefreshBackup={loadAllData}
              onRunBackup={handleRunBackup}
              onUpdateSettings={handleUpdateBackupSettings}
              onRestoreBackup={handleRestoreBackup}
            />
          )}

          {currentTab === 'configuracoes' && storeSettings && (
            <SettingsView
              settings={storeSettings}
              onSaveSettings={handleSaveSettings}
              onSavePreferences={handleSaveUserPreferences}
              onLivePreviewSettings={handleLivePreviewSettings}
              currentUser={currentUser}
              onUpdateCurrentUser={(updated) => setCurrentUser(updated)}
              sellers={sellers}
              onSaveSeller={handleSaveSeller}
              onDeleteSeller={handleDeleteSeller}
              onNavigateTab={(tab) => {
                if (canAccessTabForUser(currentUser, tab)) {
                  setCurrentTab(tab);
                }
              }}
            />
          )}
        </main>
      </div>

      {/* Modal de Impressão Global */}
      {printModalData && (
        <PrintModal
          type={printModalData.type}
          data={printModalData.data}
          initialOSCopiesMode={printModalData.initialOSCopiesMode}
          storeSettings={storeSettings || undefined}
          customers={customers}
          onClose={() => setPrintModalData(null)}
        />
      )}
    </div>
  );
};
