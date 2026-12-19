import {
  Customer,
  Product,
  ServiceItem,
  StockMovement,
  ManualStockMovementPayload,
  WorkOrder,
  WorkOrderPhoto,
  WorkOrderPhotoStage,
  PendingPhotoDeletion,
  Sale,
  Quote,
  FiscalConfig,
  FiscalInvoice,
  BackupSettings,
  BackupHistoryItem,
  CloudBackupStatusSummary,
  BackupInspectResult,
  StoreSettings,
  AuthUser,
  UserVisualPreferences,
  SystemUser,
  UserPermissions,
  Seller,
  Expense,
  Company,
  CompanyPlan,
  CompanyContract,
  ContractHistoryEvent,
  CreateCompanyContractPayload,
  UpdateCompanyContractPayload,
  AdjustCompanyContractPayload,
  TransitionCompanyContractStatusPayload,
  CompanyEquipment,
  CompanyEquipmentMaintenance,
  CrmActivity,
  CrmConvertOpportunityPayload,
  CrmConvertOpportunityResponse,
  CrmCreateActivityPayload,
  CrmOpportunity,
  Receivable,
  ReceivablePreviewRequest,
  ReceivablePreviewResponse,
  GenerateReceivablesPayload,
  GenerateReceivablesResponse,
  RecordReceivablePaymentPayload,
  ReverseReceivablePaymentPayload,
  CancelReceivablePayload,
  DashboardMetrics,
  DreContractReceivablesResponse,
  InfinitePayImportedTransaction,
  InfinitePayImportBatch,
  InfinitePayPreviewResponse,
  InfinitePayConsolidatedReport,
  InfinitePayCandidateSale,
  InfinitePayReconciliationStatus,
  InfinitePayIntegratedReportResponse
} from '../types';

const envApiUrl = (import.meta as any).env?.VITE_API_URL;
const isLocalVite = typeof window !== 'undefined' && Boolean(
  window.location.port && window.location.port !== '4567' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
);
const BASE_URL = envApiUrl
  ? (String(envApiUrl).replace(/\/+$/, '').endsWith('/api') ? String(envApiUrl).replace(/\/+$/, '') : `${String(envApiUrl).replace(/\/+$/, '')}/api`)
  : (isLocalVite ? 'http://localhost:4567/api' : `${typeof window !== 'undefined' ? window.location.origin : ''}/api`);

const TOKEN_KEY = 'powertech_auth_token';

// O token agora reside estritamente em sessionStorage.
// Ao fechar a aba, janela ou o aplicativo desktop, a sessão é destruída automaticamente.
export const getAuthToken = (): string | null => {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem(TOKEN_KEY);
};

export const setAuthToken = (token: string | null): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(TOKEN_KEY); // Limpa resquícios antigos do localStorage para não persistir em disco
  } catch {}
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
  }
};

let onUnauthorizedCallback: (() => void) | null = null;
export const setOnUnauthorizedCallback = (cb: () => void) => {
  onUnauthorizedCallback = cb;
};

let tempAdminPassword: string | null = null;
export const setTempAdminPassword = (password: string | null) => {
  tempAdminPassword = password;
};
export const getTempAdminPassword = (): string | null => tempAdminPassword;

function buildAdminHeader(adminPassword?: string): Record<string, string> {
  const pass = adminPassword || tempAdminPassword;
  return pass ? { 'x-admin-password': encodeURIComponent(pass) } : {};
}

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const { headers: customHeaders, ...restOptions } = options || {};
  const token = getAuthToken();
  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const adminHeaders: Record<string, string> = tempAdminPassword ? { 'x-admin-password': encodeURIComponent(tempAdminPassword) } : {};

  const mergedHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...authHeaders,
    ...adminHeaders
  };

  if (customHeaders) {
    if (typeof Headers !== 'undefined' && customHeaders instanceof Headers) {
      customHeaders.forEach((value, key) => {
        mergedHeaders[key] = value;
      });
    } else if (Array.isArray(customHeaders)) {
      customHeaders.forEach(([key, value]) => {
        mergedHeaders[key] = value;
      });
    } else {
      Object.assign(mergedHeaders, customHeaders);
    }
  }

  // Preservar sempre o cabeçalho Authorization quando existir um token JWT válido
  if (token && !mergedHeaders['Authorization']) {
    mergedHeaders['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE_URL}${url}`, {
    ...restOptions,
    headers: mergedHeaders
  });

  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/auth/login') && !url.startsWith('/public/') && !url.startsWith('/auth/verify-admin-password')) {
      if (onUnauthorizedCallback) onUnauthorizedCallback();
    }
    let errorMsg = `Erro ${res.status}: ${res.statusText}`;
    let errorCode: string | undefined;
    let errorDependencies: Record<string, any> | undefined;
    try {
      const json = await res.json();
      if (json.error) errorMsg = json.error;
      if (json.code) errorCode = String(json.code);
      if (json.dependencies && typeof json.dependencies === 'object') {
        errorDependencies = json.dependencies;
      }
      if (json.details && typeof json.details === 'object') {
        (res as any).__parsedDetails = json.details;
      }
    } catch (e) {
      // ignore
    }
    const err = new Error(errorMsg) as Error & {
      status?: number;
      code?: string;
      dependencies?: Record<string, any>;
      details?: Record<string, any>;
    };
    err.status = res.status;
    if (errorCode) err.code = errorCode;
    if (errorDependencies) err.dependencies = errorDependencies;
    if ((res as any).__parsedDetails) err.details = (res as any).__parsedDetails;
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[InfoTech API Error]', {
        url,
        status: res.status,
        code: errorCode || 'UNKNOWN_ERROR',
        message: errorMsg,
      });
    }
    throw err;
  }

  return res.json();
}

export function generateClientRequestId(prefix = 'req'): string {
  const safePrefix = String(prefix || 'req').replace(/[^a-zA-Z0-9_-]/g, '');
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${safePrefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // fallback abaixo
  }
  return `${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function formatStockApiError(err: any, fallbackMessage = 'Não foi possível concluir a operação.'): string {
  const code = err?.code ? String(err.code) : '';
  const details = err?.details && typeof err.details === 'object' ? err.details : {};
  const rawMessage = err?.message ? String(err.message) : '';

  switch (code) {
    case 'INSUFFICIENT_STOCK': {
      const prodLabel = details.productName ? ` para "${details.productName}"` : '';
      const hasNums =
        details.availableStock !== undefined && details.requestedQuantity !== undefined;
      if (hasNums) {
        return `Estoque insuficiente${prodLabel}: disponível ${details.availableStock}, solicitado ${details.requestedQuantity}.`;
      }
      return rawMessage || `Estoque insuficiente${prodLabel} para concluir a operação.`;
    }
    case 'INACTIVE_PRODUCT':
      return rawMessage || 'Produto inativo no catálogo. Reative-o no Estoque ou selecione outro item.';
    case 'OCC_CONFLICT':
      return (
        rawMessage ||
        'Os dados foram alterados simultaneamente em outra janela ou usuário. A tela será atualizada para evitar sobrescrita; revise e tente novamente.'
      );
    case 'IDEMPOTENCY_KEY_REQUIRED':
      return (
        rawMessage ||
        'Identificador único da operação ausente. Atualize a página e tente novamente.'
      );
    case 'INVALID_REQUEST_ID':
      return (
        rawMessage ||
        'Identificador único da operação inválido. Atualize a página e tente novamente.'
      );
    case 'IDEMPOTENCY_KEY_CONFLICT':
      return (
        rawMessage ||
        'Esta solicitação entrou em conflito com outra operação anterior usando a mesma chave. Tente enviar novamente.'
      );
    case 'QUOTE_ALREADY_CONVERTED':
      return rawMessage || 'Este orçamento já foi convertido em Ordem de Serviço anteriormente.';
    case 'WORK_ORDER_CANCELED':
      return rawMessage || 'Esta Ordem de Serviço está cancelada e não aceita inclusão de novos itens.';
    case 'PRODUCT_NOT_FOUND':
      return rawMessage || 'Produto não encontrado no estoque. Atualize a tela e tente novamente.';
    case 'SALE_ALREADY_CANCELED':
      return rawMessage || 'Esta venda já foi cancelada anteriormente.';
    case 'EMPTY_SALE_CART':
    case 'INVALID_SALE_ITEMS':
    case 'INVALID_SALE_ITEM':
      return rawMessage || 'Adicione ao menos um item válido ao carrinho antes de finalizar a venda.';
    case 'INVALID_ITEM_PRICE':
    case 'INVALID_ITEM_TOTAL':
      return rawMessage || 'Preço unitário ou total de item inválido. Revise os valores no carrinho.';
    case 'SALE_SUBTOTAL_MISMATCH':
    case 'SALE_TOTAL_MISMATCH':
      return rawMessage || 'Os valores de subtotal, desconto e total da venda não conferem. Revise o carrinho.';
    case 'INVALID_DISCOUNT':
    case 'DISCOUNT_EXCEEDS_SUBTOTAL':
      return rawMessage || 'Desconto inválido: o desconto deve ser maior ou igual a zero e não pode ultrapassar o subtotal.';
    case 'INVALID_PAYMENT_METHOD':
      return rawMessage || 'Forma de pagamento inválida.';
    case 'INVALID_INSTALLMENTS':
      return rawMessage || 'Número de parcelas inválido para a forma de pagamento selecionada (1x a 12x no crédito).';
    case 'INVALID_RECEIVED_AMOUNT':
    case 'INSUFFICIENT_RECEIVED_AMOUNT':
    case 'INVALID_CHANGE_AMOUNT':
      return rawMessage || 'Valor recebido ou troco inválido para pagamento em dinheiro.';
    case 'STOCK_DIRECT_EDIT_FORBIDDEN':
      return (
        rawMessage ||
        'Não é permitido alterar o saldo diretamente na edição do produto. Utilize Entrada ou Ajuste Manual de Estoque.'
      );
    case 'PRODUCT_HAS_HISTORY_OR_STOCK':
      return (
        rawMessage ||
        'Este produto possui saldo em estoque ou histórico vinculado e não pode ser excluído. Utilize Inativar produto.'
      );
    case 'NON_PHYSICAL_PRODUCT':
      return (
        rawMessage ||
        'Produtos da categoria Mão de obra não possuem movimentação física de estoque.'
      );
    case 'FORBIDDEN_INVENTORY_PERMISSION':
      return (
        rawMessage ||
        'Você não possui permissão de Estoque para realizar esta ação.'
      );
    case 'FORBIDDEN_SERVICES_PERMISSION':
      return (
        rawMessage ||
        'Você não possui permissão de Serviços para realizar esta ação.'
      );
    case 'FORBIDDEN_SALES_PERMISSION':
      return rawMessage || 'Você não possui permissão para consultar vendas.';
    case 'FORBIDDEN_FISCAL_PERMISSION':
      return (
        rawMessage ||
        'Você não possui permissão para emitir notas fiscais ou alterar configurações fiscais.'
      );
    case 'INVALID_FISCAL_STATUS':
      return (
        rawMessage ||
        'Status fiscal inválido na criação da venda. Utilize apenas "nao_emitida" ou "solicitada".'
      );
    default:
      return rawMessage || fallbackMessage;
  }
}

export const api = {
  // Autenticação
  login: (username: string, password: string) =>
    fetchJson<{ token: string; user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    }),
  getMe: () => fetchJson<{ user: AuthUser }>('/auth/me'),
  updateProfile: (data: { name: string; username: string; currentPassword?: string; newPassword?: string }) =>
    fetchJson<{ success: boolean; token: string; user: AuthUser; message: string }>('/auth/profile', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  updatePreferences: (data: Partial<UserVisualPreferences>) =>
    fetchJson<{ success: boolean; preferences: UserVisualPreferences }>('/auth/preferences', {
      method: 'PUT',
      body: JSON.stringify(data)
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    fetchJson<{ success: boolean; message: string }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword })
    }),
  verifyAdminPassword: (password: string) =>
    fetchJson<{ success: boolean; message: string }>('/auth/verify-admin-password', {
      method: 'POST',
      body: JSON.stringify({ password })
    }),
  logout: () => {
    setAuthToken(null);
    try {
      sessionStorage.clear();
      localStorage.removeItem(TOKEN_KEY);
    } catch {}
  },

  // Gerenciamento de Usuários (Admin)
  getUsers: () => fetchJson<{ users: SystemUser[] }>('/users'),
  createUser: (user: { name: string; username: string; password: string; role: 'admin' | 'operador'; permissions: UserPermissions; active: boolean }) =>
    fetchJson<{ success: boolean; user: SystemUser; message: string }>('/users', {
      method: 'POST',
      body: JSON.stringify(user)
    }),
  updateUser: (id: string, user: Partial<SystemUser> & { password?: string }) =>
    fetchJson<{ success: boolean; user: SystemUser; message: string }>(`/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(user)
    }),
  deleteUser: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean; message: string }>(`/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),

  // Dashboard
  getDashboard: (asOfDate?: string) => {
    const params = new URLSearchParams();
    if (asOfDate) params.set('asOfDate', asOfDate);
    const qs = params.toString();
    return fetchJson<{
      metrics: DashboardMetrics;
      recentWorkOrders: WorkOrder[];
      recentSales: Sale[];
      lowStockProducts: Product[];
      backupStatus: BackupSettings;
    }>(qs ? `/dashboard?${qs}` : '/dashboard');
  },

  // Work Orders (OS)
  getWorkOrders: (status?: string, search?: string) => {
    const params = new URLSearchParams();
    if (status) params.append('status', status);
    if (search) params.append('search', search);
    return fetchJson<WorkOrder[]>(`/work-orders?${params.toString()}`);
  },
  createWorkOrder: (data: Partial<WorkOrder>, clientRequestId?: string) => {
    const effectiveKey = clientRequestId || data.clientRequestId;
    return fetchJson<WorkOrder>('/work-orders', {
      method: 'POST',
      headers: effectiveKey ? { 'x-idempotency-key': effectiveKey } : undefined,
      body: JSON.stringify(effectiveKey ? { ...data, clientRequestId: effectiveKey } : data)
    });
  },
  updateWorkOrder: (id: string, data: Partial<WorkOrder>, clientRequestId?: string) =>
    fetchJson<WorkOrder>(`/work-orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(clientRequestId ? { ...data, clientRequestId } : data)
    }),
  deleteWorkOrder: (id: string, adminPassword?: string, clientRequestId?: string) =>
    fetchJson<{ success: boolean }>(`/work-orders/${id}`, {
      method: 'DELETE',
      headers: {
        ...buildAdminHeader(adminPassword),
        ...(clientRequestId ? { 'x-idempotency-key': clientRequestId } : {})
      }
    }),
  getWorkOrderById: (id: string) =>
    fetchJson<WorkOrder>(`/work-orders/${id}`),
  trackWorkOrder: (tokenOrId: string) =>
    fetchJson<{ workOrder: WorkOrder; store: Partial<StoreSettings> }>(`/public/work-orders/track/${encodeURIComponent(tokenOrId)}`),
  addItemsToWorkOrder: (
    id: string,
    items: any[],
    paymentMethod?: string,
    paymentStatus?: string,
    clientRequestId?: string
  ) =>
    fetchJson<WorkOrder>(`/work-orders/${id}/items`, {
      method: 'POST',
      body: JSON.stringify({
        items,
        paymentMethod,
        paymentStatus,
        ...(clientRequestId ? { clientRequestId } : {})
      })
    }),
  getWorkOrderPhotos: (workOrderId: string) =>
    fetchJson<{ success: boolean; photos: WorkOrderPhoto[] }>(`/work-orders/${workOrderId}/photos`),
  uploadWorkOrderPhoto: (
    workOrderId: string,
    data: { stage: WorkOrderPhotoStage; fileName: string; base64Data: string; mimeType: string }
  ) =>
    fetchJson<{ success: boolean; message: string; photo: WorkOrderPhoto }>(`/work-orders/${workOrderId}/photos`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  deleteWorkOrderPhoto: (workOrderId: string, photoId: string) =>
    fetchJson<{ success: boolean; message: string; pendingStorageDeletion?: boolean; pendingId?: string }>(`/work-orders/${workOrderId}/photos/${photoId}`, {
      method: 'DELETE'
    }),
  getPendingPhotoDeletions: () =>
    fetchJson<{ success: boolean; total: number; pendingDeletions: PendingPhotoDeletion[] }>('/work-orders/photos/pending-deletions'),
  cleanupPendingPhotoDeletions: () =>
    fetchJson<{ success: boolean; message: string; results: { processed: number; succeeded: number; failed: number; remaining: number } }>('/work-orders/photos/cleanup-pending', {
      method: 'POST'
    }),

  // Products (Estoque)
  getProducts: () => fetchJson<Product[]>('/products'),
  createProduct: (data: Partial<Product> & { clientRequestId?: string }) =>
    fetchJson<Product>('/products', {
      method: 'POST',
      headers: data.clientRequestId ? { 'x-idempotency-key': data.clientRequestId } : undefined,
      body: JSON.stringify(data)
    }),
  updateProduct: (id: string, data: Partial<Product> & { clientRequestId?: string }) =>
    fetchJson<Product>(`/products/${id}`, {
      method: 'PUT',
      headers: data.clientRequestId ? { 'x-idempotency-key': data.clientRequestId } : undefined,
      body: JSON.stringify(data)
    }),
  inactivateProduct: (id: string, clientRequestId?: string) =>
    fetchJson<{ success: boolean; product: Product; idempotentReplay?: boolean }>(`/products/${id}/inactivate`, {
      method: 'POST',
      headers: clientRequestId ? { 'x-idempotency-key': clientRequestId } : undefined,
      body: JSON.stringify(clientRequestId ? { clientRequestId } : {})
    }),
  reactivateProduct: (id: string, clientRequestId?: string) =>
    fetchJson<Product>(`/products/${id}`, {
      method: 'PUT',
      headers: clientRequestId ? { 'x-idempotency-key': clientRequestId } : undefined,
      body: JSON.stringify({ isActive: true, ...(clientRequestId ? { clientRequestId } : {}) })
    }),
  deleteProduct: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/products/${id}`, { method: 'DELETE', headers: buildAdminHeader(adminPassword) }),

  // Stock Movements (Histórico e Movimentações Manuais)
  getStockMovements: (filters?: { productId?: string; type?: string; referenceType?: string; limit?: number }) => {
    const params = new URLSearchParams();
    if (filters?.productId) params.set('productId', filters.productId);
    if (filters?.type) params.set('type', filters.type);
    if (filters?.referenceType) params.set('referenceType', filters.referenceType);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return fetchJson<StockMovement[]>(`/stock-movements${qs ? `?${qs}` : ''}`);
  },
  createStockMovement: (payload: ManualStockMovementPayload) =>
    fetchJson<{ success: boolean; movement: StockMovement | null; product: Product; idempotentReplay?: boolean }>(
      '/stock-movements',
      {
        method: 'POST',
        headers: payload.clientRequestId ? { 'x-idempotency-key': payload.clientRequestId } : undefined,
        body: JSON.stringify(payload)
      }
    ),

  // Services (Mão de Obra)
  getServices: () => fetchJson<ServiceItem[]>('/services'),
  createService: (data: Partial<ServiceItem> & { clientRequestId?: string }) =>
    fetchJson<ServiceItem>('/services', {
      method: 'POST',
      headers: data.clientRequestId ? { 'x-idempotency-key': data.clientRequestId } : undefined,
      body: JSON.stringify(data)
    }),
  updateService: (id: string, data: Partial<ServiceItem> & { clientRequestId?: string }) =>
    fetchJson<ServiceItem>(`/services/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: data.clientRequestId ? { 'x-idempotency-key': data.clientRequestId } : undefined,
      body: JSON.stringify(data)
    }),
  deleteService: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/services/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),

  // Customers
  getCustomers: () => fetchJson<Customer[]>('/customers'),
  getCustomerHistory: (id: string) =>
    fetchJson<{
      customer: Customer;
      workOrders: WorkOrder[];
      sales: Sale[];
      metrics: {
        totalWorkOrders: number;
        totalSales: number;
        totalSpentWorkOrders: number;
        totalSpentSales: number;
        totalSpent: number;
        equipmentList: string[];
        lastInteraction: string | null;
      };
    }>(`/customers/${id}/history`),
  createCustomer: (data: Partial<Customer>) =>
    fetchJson<Customer>('/customers', { method: 'POST', body: JSON.stringify(data) }),
  updateCustomer: (id: string, data: Partial<Customer>) =>
    fetchJson<Customer>(`/customers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCustomer: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/customers/${id}`, { method: 'DELETE', headers: buildAdminHeader(adminPassword) }),

  // Sales (PDV)
  getSales: () => fetchJson<Sale[]>('/sales'),
  createSale: (data: Partial<Sale> & { clientRequestId?: string }) =>
    fetchJson<Sale>('/sales', { method: 'POST', body: JSON.stringify(data) }),
  updateSaleSeller: (id: string, sellerId: string, sellerName: string, clientRequestId?: string) =>
    fetchJson<Sale>(`/sales/${encodeURIComponent(id)}/seller`, {
      method: 'PUT',
      body: JSON.stringify({ sellerId, sellerName, ...(clientRequestId ? { clientRequestId } : {}) })
    }),
  cancelSale: (id: string, adminPassword?: string, clientRequestId?: string) =>
    fetchJson<{ success: boolean; message: string; sale?: Sale; idempotentReplay?: boolean }>(
      `/sales/${encodeURIComponent(id)}/cancel`,
      {
        method: 'POST',
        headers: buildAdminHeader(adminPassword),
        body: JSON.stringify(clientRequestId ? { clientRequestId } : {})
      }
    ),
  deleteSale: (id: string, adminPassword?: string, clientRequestId?: string) =>
    fetchJson<{ success: boolean; message: string; idempotentReplay?: boolean }>(
      `/sales/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        headers: buildAdminHeader(adminPassword),
        body: JSON.stringify(clientRequestId ? { clientRequestId } : {})
      }
    ),
  trackSale: (tokenOrId: string) =>
    fetchJson<{ sale: Sale; store: Partial<StoreSettings> }>(`/public/sales/receipt/${encodeURIComponent(tokenOrId)}`),

  // Quotes (Orçamentos)
  getQuotes: () => fetchJson<Quote[]>('/quotes'),
  createQuote: (data: Partial<Quote> & { clientRequestId?: string }) =>
    fetchJson<Quote>('/quotes', {
      method: 'POST',
      headers: data.clientRequestId ? { 'x-idempotency-key': data.clientRequestId } : undefined,
      body: JSON.stringify(data)
    }),
  updateQuote: (id: string, data: Partial<Quote>) =>
    fetchJson<Quote>(`/quotes/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteQuote: (id: string, adminPassword?: string, confirmApproved?: boolean) =>
    fetchJson<{ success: boolean; message: string }>(
      `/quotes/${encodeURIComponent(id)}${confirmApproved ? '?confirmApproved=true' : ''}`,
      {
        method: 'DELETE',
        headers: buildAdminHeader(adminPassword),
        ...(confirmApproved ? { body: JSON.stringify({ confirmApproved: true }) } : {})
      }
    ),
  convertQuoteToOS: (id: string, clientRequestId?: string, confirmExpired?: boolean) =>
    fetchJson<{ message: string; workOrder: WorkOrder; quote?: Quote; idempotentReplay?: boolean }>(
      `/quotes/${encodeURIComponent(id)}/convert-to-os`,
      {
        method: 'POST',
        headers: clientRequestId ? { 'x-idempotency-key': clientRequestId } : undefined,
        body: JSON.stringify({
          ...(clientRequestId ? { clientRequestId } : {}),
          ...(confirmExpired ? { confirmExpired: true } : {})
        })
      }
    ),
  convertQuoteToSale: (
    id: string,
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
      fiscalStatus?: 'nao_emitida' | 'solicitada';
    }
  ) =>
    fetchJson<{ message: string; sale: Sale; quote?: Quote; idempotentReplay?: boolean }>(
      `/quotes/${encodeURIComponent(id)}/convert-to-sale`,
      {
        method: 'POST',
        headers: payload.clientRequestId ? { 'x-idempotency-key': payload.clientRequestId } : undefined,
        body: JSON.stringify(payload)
      }
    ),

  // Fiscal
  getFiscalInvoices: () => fetchJson<FiscalInvoice[]>('/fiscal/invoices'),
  emitInvoice: (payload: {
    type: 'nfe' | 'nfse';
    referenceType: 'venda' | 'os';
    referenceId: string;
    recipient: { name: string; document: string };
    items: any[];
    total: number;
  }) => fetchJson<{ success: boolean; invoice: FiscalInvoice; message: string }>('/fiscal/emit', {
    method: 'POST',
    body: JSON.stringify(payload)
  }),
  getFiscalConfig: () => fetchJson<FiscalConfig>('/fiscal/config'),
  updateFiscalConfig: (data: Partial<FiscalConfig>) =>
    fetchJson<FiscalConfig>('/fiscal/config', { method: 'PUT', body: JSON.stringify(data) }),

  // Backup
  getBackupInfo: () => fetchJson<{
    settings: BackupSettings;
    history: BackupHistoryItem[];
    files: Array<{ fileName: string; filePath: string; size: number; mtime: string; type: string }>;
    cloudStatus?: CloudBackupStatusSummary;
  }>('/backup'),
  runBackupNow: (customDestinationOrOpts?: string | { customDestination?: string; passphrase?: string }) =>
    fetchJson<{
      success: boolean;
      backupId?: string;
      fileName: string;
      filePath: string;
      size: number;
      checksumSha256?: string;
      supabaseStatus?: string;
      r2Status?: string;
      mediaTotalFiles?: number;
      mediaMirroredNewFiles?: number;
      mediaSyncStatus?: string;
      historyItem?: BackupHistoryItem;
      message: string;
    }>('/backup/run', {
      method: 'POST',
      body: JSON.stringify(
        typeof customDestinationOrOpts === 'string'
          ? { customDestination: customDestinationOrOpts }
          : (customDestinationOrOpts || {})
      )
    }),
  exportBackupZip: async (payload?: { backupId?: string; passphrase?: string; includeMedia?: boolean }) => {
    const token = getAuthToken();
    const res = await fetch(`${BASE_URL}/backup/export`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(payload || {})
    });
    if (!res.ok) {
      if (res.status === 401 && onUnauthorizedCallback) onUnauthorizedCallback();
      const errData = await res.json().catch(() => ({}));
      const err: any = new Error(errData.error || 'Falha ao baixar arquivo de backup.');
      err.status = res.status;
      err.code = errData.code;
      throw err;
    }
    const blob = await res.blob();
    const fileName = res.headers.get('X-Backup-File-Name') || `Backup_PowerTech_${Date.now()}.zip`;
    const backupId = res.headers.get('X-Backup-Id') || payload?.backupId || '';
    const checksumSha256 = res.headers.get('X-Backup-Checksum-Sha256') || '';
    return { blob, fileName, backupId, checksumSha256 };
  },
  recordLocalSync: (payload: {
    backupId: string;
    folderName: string;
    status: 'sucesso' | 'erro';
    errorMessage?: string;
    fileName?: string;
    sizeBytes?: number;
  }) =>
    fetchJson<{ success: boolean; history: BackupHistoryItem[]; settings: BackupSettings }>('/backup/local-sync', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  updateBackupSettings: (data: Partial<BackupSettings>) =>
    fetchJson<BackupSettings>('/backup/settings', { method: 'PUT', body: JSON.stringify(data) }),
  inspectBackup: (payload: {
    source?: 'cloud' | 'upload' | 'path';
    backupId?: string;
    fileBase64?: string;
    fileName?: string;
    passphrase?: string;
    backupFilePath?: string;
  }) =>
    fetchJson<BackupInspectResult>('/backup/inspect', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  restoreBackup: (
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
  ) =>
    fetchJson<{
      success: boolean;
      message: string;
      safetyCopy?: string;
      checksumSha256?: string;
      mediaRestoredCount?: number;
    }>('/backup/restore', {
      method: 'POST',
      headers: buildAdminHeader(adminPassword),
      body: JSON.stringify(typeof target === 'string' ? { source: 'path', backupFilePath: target } : target)
    }),

  // Vendedores
  getSellers: () => fetchJson<Seller[]>('/sellers'),
  createSeller: (data: Partial<Seller>) =>
    fetchJson<Seller>('/sellers', { method: 'POST', body: JSON.stringify(data) }),
  updateSeller: (id: string, data: Partial<Seller>) =>
    fetchJson<Seller>(`/sellers/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteSeller: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/sellers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),

  // Expenses (Gastos / Módulo Financeiro)
  getExpenses: () => fetchJson<Expense[]>('/expenses'),
  createExpense: (data: Partial<Expense>) =>
    fetchJson<Expense>('/expenses', { method: 'POST', body: JSON.stringify(data) }),
  updateExpense: (id: string, data: Partial<Expense>) =>
    fetchJson<Expense>(`/expenses/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  payExpense: (id: string, data: { paidDate?: string; paymentMethod?: string; paidAmount?: number; notes?: string }) =>
    fetchJson<Expense>(`/expenses/${encodeURIComponent(id)}/pay`, { method: 'PUT', body: JSON.stringify(data) }),
  createInstallmentExpenses: (data: any) =>
    fetchJson<{ success: boolean; count: number; installmentGroupId: string; expenses: Expense[] }>(
      '/expenses/installments',
      { method: 'POST', body: JSON.stringify(data) }
    ),
  deleteInstallmentGroup: (groupId: string, adminPassword?: string) =>
    fetchJson<{ success: boolean; deletedCount: number }>(
      `/expenses/installments-group/${encodeURIComponent(groupId)}`,
      {
        method: 'DELETE',
        headers: buildAdminHeader(adminPassword)
      }
    ),
  generateRecurringExpenses: (targetMonth?: string) =>
    fetchJson<{ success: boolean; generatedCount: number; expenses: Expense[] }>(
      '/expenses/recurring/generate',
      { method: 'POST', body: JSON.stringify({ targetMonth }) }
    ),
  uploadExpenseReceipt: (data: { base64: string; filename?: string }) =>
    fetchJson<{ success: boolean; receiptUrl: string; filename: string }>('/expenses/upload-receipt', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  deleteExpense: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/expenses/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),

  // Settings
  getSettings: () => fetchJson<StoreSettings>('/settings'),
  updateSettings: (data: Partial<StoreSettings>) =>
    fetchJson<StoreSettings>('/settings', { method: 'PUT', body: JSON.stringify(data) }),

  // Consulta de CNPJ
  getCNPJ: (cnpj: string) => fetchJson<any>(`/cnpj/${cnpj.replace(/\D/g, '')}`),

  // Disparo de mensagem no WhatsApp Desktop
  sendWhatsAppDesktop: (phone: string, text: string, autoSend: boolean = true) =>
    fetchJson<{ success: boolean; mode?: string }>('/whatsapp/send-desktop', {
      method: 'POST',
      body: JSON.stringify({ phone, text, autoSend })
    }),

  // Disparo de Recibo de Venda em PDF via WhatsApp
  sendSalePdfViaWhatsApp: (saleId: string, phone?: string, text?: string) =>
    fetchJson<{ success: boolean; mode: string; pdfPath?: string }>('/whatsapp/send-sale-pdf', {
      method: 'POST',
      body: JSON.stringify({ saleId, phone, text })
    }),

  // Disparo de Ordem de Serviço em PDF via WhatsApp
  sendWorkOrderPdfViaWhatsApp: (workOrderId: string, phone?: string, text?: string) =>
    fetchJson<{ success: boolean; mode: string; pdfPath?: string }>('/whatsapp/send-work-order-pdf', {
      method: 'POST',
      body: JSON.stringify({ workOrderId, phone, text })
    }),

  // Salvar relatório no diretório configurado
  saveReportToDirectory: (fileName: string, content: string) =>
    fetchJson<{ success: boolean; filePath: string }>('/documents/save-report', {
      method: 'POST',
      body: JSON.stringify({ fileName, content })
    }),

  // Consulta automática de CNPJ (Backend autenticado com fallback externo)
  lookupCnpj: (cnpj: string) =>
    fetchJson<any>(`/cnpj/${encodeURIComponent(cnpj)}`),

  // Empresas & B2B
  getCompanies: () => fetchJson<Company[]>('/companies'),
  createCompany: (data: Partial<Company>) =>
    fetchJson<Company>('/companies', { method: 'POST', body: JSON.stringify(data) }),
  updateCompany: (id: string, data: Partial<Company>) =>
    fetchJson<Company>(`/companies/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCompany: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/companies/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),

  // Planos Corporativos
  getCompanyPlans: () => fetchJson<CompanyPlan[]>('/company-plans'),
  createCompanyPlan: (data: Partial<CompanyPlan>) =>
    fetchJson<CompanyPlan>('/company-plans', { method: 'POST', body: JSON.stringify(data) }),
  updateCompanyPlan: (id: string, data: Partial<CompanyPlan>) =>
    fetchJson<CompanyPlan>(`/company-plans/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCompanyPlan: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/company-plans/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),

  // Equipamentos das Empresas (Patrimônio)
  getCompanyEquipments: (companyId?: string) =>
    fetchJson<CompanyEquipment[]>(companyId ? `/company-equipments?companyId=${encodeURIComponent(companyId)}` : '/company-equipments'),
  createCompanyEquipment: (data: Partial<CompanyEquipment>) =>
    fetchJson<CompanyEquipment>('/company-equipments', { method: 'POST', body: JSON.stringify(data) }),
  updateCompanyEquipment: (id: string, data: Partial<CompanyEquipment>) =>
    fetchJson<CompanyEquipment>(`/company-equipments/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCompanyEquipment: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/company-equipments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),

  // Histórico de Manutenções dos Equipamentos (Dinâmica de OS)
  getCompanyMaintenances: (equipmentId?: string, companyId?: string) => {
    const params = new URLSearchParams();
    if (equipmentId) params.append('equipmentId', equipmentId);
    if (companyId) params.append('companyId', companyId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return fetchJson<CompanyEquipmentMaintenance[]>(`/company-maintenances${qs}`);
  },
  createCompanyMaintenance: (data: Partial<CompanyEquipmentMaintenance>) =>
    fetchJson<CompanyEquipmentMaintenance>('/company-maintenances', { method: 'POST', body: JSON.stringify(data) }),
  updateCompanyMaintenance: (id: string, data: Partial<CompanyEquipmentMaintenance>) =>
    fetchJson<CompanyEquipmentMaintenance>(`/company-maintenances/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCompanyMaintenance: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/company-maintenances/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),

  // CRM Comercial (Empresas B2B - Fase 2)
  getCrmOpportunities: (filters?: {
    stage?: string;
    segment?: string;
    companyId?: string;
    originType?: string;
    openOnly?: boolean;
    search?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.stage) params.append('stage', filters.stage);
    if (filters?.segment) params.append('segment', filters.segment);
    if (filters?.companyId) params.append('companyId', filters.companyId);
    if (filters?.originType) params.append('originType', filters.originType);
    if (filters?.openOnly) params.append('openOnly', 'true');
    if (filters?.search) params.append('search', filters.search);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return fetchJson<CrmOpportunity[]>(`/crm/opportunities${qs}`);
  },
  getCrmOpportunityById: (id: string) =>
    fetchJson<CrmOpportunity>(`/crm/opportunities/${encodeURIComponent(id)}`),
  createCrmOpportunity: (data: Partial<CrmOpportunity>) =>
    fetchJson<CrmOpportunity>('/crm/opportunities', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  updateCrmOpportunity: (id: string, data: Partial<CrmOpportunity>) =>
    fetchJson<CrmOpportunity>(`/crm/opportunities/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    }),
  deleteCrmOpportunity: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/crm/opportunities/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),
  getCrmActivities: (opportunityId: string) =>
    fetchJson<CrmActivity[]>(`/crm/opportunities/${encodeURIComponent(opportunityId)}/activities`),
  addCrmActivity: (opportunityId: string, data: CrmCreateActivityPayload) =>
    fetchJson<{ opportunity: CrmOpportunity; activity: CrmActivity; deduplicated?: boolean }>(
      `/crm/opportunities/${encodeURIComponent(opportunityId)}/activities`,
      {
        method: 'POST',
        body: JSON.stringify(data)
      }
    ),
  convertCrmOpportunity: (id: string, data: CrmConvertOpportunityPayload = {}) =>
    fetchJson<CrmConvertOpportunityResponse>(
      `/crm/opportunities/${encodeURIComponent(id)}/convert`,
      {
        method: 'POST',
        body: JSON.stringify(data)
      }
    ),

  // Contratos de Empresas (Fase 3)
  getCompanyContracts: (filters?: {
    companyId?: string;
    planId?: string;
    status?: string;
    billingCycle?: string;
    activeOnly?: boolean;
    search?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.companyId) params.set('companyId', filters.companyId);
    if (filters?.planId) params.set('planId', filters.planId);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.billingCycle) params.set('billingCycle', filters.billingCycle);
    if (filters?.activeOnly) params.set('activeOnly', 'true');
    if (filters?.search) params.set('search', filters.search);
    const qs = params.toString();
    return fetchJson<CompanyContract[]>(qs ? `/company-contracts?${qs}` : '/company-contracts');
  },
  getCompanyContractById: (id: string) =>
    fetchJson<CompanyContract>(`/company-contracts/${encodeURIComponent(id)}`),
  getCompanyContractHistory: (id: string, order: 'asc' | 'desc' = 'asc') =>
    fetchJson<{ contractId: string; code: string; history: ContractHistoryEvent[] }>(
      `/company-contracts/${encodeURIComponent(id)}/history?order=${encodeURIComponent(order)}`
    ),
  createCompanyContract: (data: CreateCompanyContractPayload) =>
    fetchJson<CompanyContract>('/company-contracts', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  updateCompanyContract: (id: string, data: UpdateCompanyContractPayload) =>
    fetchJson<CompanyContract>(`/company-contracts/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    }),
  adjustCompanyContract: (id: string, data: AdjustCompanyContractPayload) =>
    fetchJson<CompanyContract>(`/company-contracts/${encodeURIComponent(id)}/adjust`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  transitionCompanyContractStatus: (id: string, data: TransitionCompanyContractStatusPayload) =>
    fetchJson<CompanyContract>(`/company-contracts/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  deleteCompanyContract: (id: string, adminPassword?: string) =>
    fetchJson<{ success: boolean }>(`/company-contracts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAdminHeader(adminPassword)
    }),

  // Contas a Receber & Motor de Cobrança (Fase 3 - Bloco 3.4)
  getReceivables: (filters?: {
    companyId?: string;
    contractId?: string;
    status?: string;
    referenceMonth?: string;
    dueDateFrom?: string;
    dueDateTo?: string;
    overdueOnly?: boolean;
    search?: string;
    asOfDate?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.companyId) params.set('companyId', filters.companyId);
    if (filters?.contractId) params.set('contractId', filters.contractId);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.referenceMonth) params.set('referenceMonth', filters.referenceMonth);
    if (filters?.dueDateFrom) params.set('dueDateFrom', filters.dueDateFrom);
    if (filters?.dueDateTo) params.set('dueDateTo', filters.dueDateTo);
    if (filters?.overdueOnly) params.set('overdueOnly', 'true');
    if (filters?.search) params.set('search', filters.search);
    if (filters?.asOfDate) params.set('asOfDate', filters.asOfDate);
    const qs = params.toString();
    return fetchJson<Receivable[]>(qs ? `/receivables?${qs}` : '/receivables');
  },
  getReceivableById: (id: string, asOfDate?: string) => {
    const params = new URLSearchParams();
    if (asOfDate) params.set('asOfDate', asOfDate);
    const qs = params.toString();
    return fetchJson<Receivable>(
      qs
        ? `/receivables/${encodeURIComponent(id)}?${qs}`
        : `/receivables/${encodeURIComponent(id)}`
    );
  },
  previewReceivables: (data: ReceivablePreviewRequest) =>
    fetchJson<ReceivablePreviewResponse>('/receivables/preview', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  generateReceivables: (data: GenerateReceivablesPayload) =>
    fetchJson<GenerateReceivablesResponse>('/receivables/generate', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  recordReceivablePayment: (id: string, data: RecordReceivablePaymentPayload) =>
    fetchJson<Receivable>(`/receivables/${encodeURIComponent(id)}/payments`, {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  reverseReceivablePayment: (
    receivableId: string,
    paymentId: string,
    data: ReverseReceivablePaymentPayload,
    adminPassword?: string
  ) =>
    fetchJson<Receivable>(
      `/receivables/${encodeURIComponent(receivableId)}/payments/${encodeURIComponent(paymentId)}/reverse`,
      {
        method: 'POST',
        headers: buildAdminHeader(adminPassword),
        body: JSON.stringify(data)
      }
    ),
  cancelReceivable: (id: string, data: CancelReceivablePayload, adminPassword?: string) =>
    fetchJson<Receivable>(`/receivables/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      headers: buildAdminHeader(adminPassword),
      body: JSON.stringify(data)
    }),

  // DRE — Eventos financeiros realizados de Contratos (Bloco 3.5.2)
  getReportContractReceivables: (filters?: { startDate?: string; endDate?: string }) => {
    const params = new URLSearchParams();
    if (filters?.startDate) params.set('startDate', filters.startDate);
    if (filters?.endDate) params.set('endDate', filters.endDate);
    const qs = params.toString();
    return fetchJson<DreContractReceivablesResponse>(
      qs ? `/reports/contract-receivables?${qs}` : '/reports/contract-receivables'
    );
  },

  // Conciliação InfinitePay (Etapa 3)
  getInfinitePayTransactions: (filters?: {
    startDate?: string;
    endDate?: string;
    method?: string;
    origin?: string;
    status?: string;
    installments?: string;
    importId?: string;
    search?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.startDate) params.set('startDate', filters.startDate);
    if (filters?.endDate) params.set('endDate', filters.endDate);
    if (filters?.method && filters.method !== 'todas') params.set('method', filters.method);
    if (filters?.origin && filters.origin !== 'todas') params.set('origin', filters.origin);
    if (filters?.status && filters.status !== 'todos') params.set('status', filters.status);
    if (filters?.installments && filters.installments !== 'todas') params.set('installments', filters.installments);
    if (filters?.importId) params.set('importId', filters.importId);
    if (filters?.search) params.set('search', filters.search);
    const qs = params.toString();
    return fetchJson<InfinitePayImportedTransaction[]>(
      qs ? `/financial/infinitepay/transactions?${qs}` : '/financial/infinitepay/transactions'
    );
  },
  getInfinitePayImports: () => fetchJson<InfinitePayImportBatch[]>('/financial/infinitepay/imports'),
  getInfinitePaySummary: (filters?: {
    startDate?: string;
    endDate?: string;
    method?: string;
    origin?: string;
    status?: string;
    installments?: string;
    importId?: string;
    search?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.startDate) params.set('startDate', filters.startDate);
    if (filters?.endDate) params.set('endDate', filters.endDate);
    if (filters?.method && filters.method !== 'todas') params.set('method', filters.method);
    if (filters?.origin && filters.origin !== 'todas') params.set('origin', filters.origin);
    if (filters?.status && filters.status !== 'todos') params.set('status', filters.status);
    if (filters?.installments && filters.installments !== 'todas') params.set('installments', filters.installments);
    if (filters?.importId) params.set('importId', filters.importId);
    if (filters?.search) params.set('search', filters.search);
    const qs = params.toString();
    return fetchJson<InfinitePayConsolidatedReport>(
      qs ? `/financial/infinitepay/summary?${qs}` : '/financial/infinitepay/summary'
    );
  },
  getInfinitePayIntegrated: (filters?: {
    startDate?: string;
    endDate?: string;
    method?: string;
    origin?: string;
    status?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.startDate) params.set('startDate', filters.startDate);
    if (filters?.endDate) params.set('endDate', filters.endDate);
    if (filters?.method && filters.method !== 'todas') params.set('method', filters.method);
    if (filters?.origin && filters.origin !== 'todas') params.set('origin', filters.origin);
    if (filters?.status && filters.status !== 'todos') params.set('status', filters.status);
    const qs = params.toString();
    return fetchJson<InfinitePayIntegratedReportResponse>(
      qs ? `/financial/infinitepay/integrated?${qs}` : '/financial/infinitepay/integrated'
    );
  },
  getInfinitePayCandidateSales: () => fetchJson<InfinitePayCandidateSale[]>('/financial/infinitepay/candidate-sales'),
  previewInfinitePayCsv: (payload: { fileName: string; csvText: string }) =>
    fetchJson<InfinitePayPreviewResponse>('/financial/infinitepay/preview', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  importInfinitePayCsv: (payload: { fileName: string; csvText: string; clientRequestId?: string }) =>
    fetchJson<{
      batch: InfinitePayImportBatch;
      importedTransactions: InfinitePayImportedTransaction[];
      duplicateRows: any[];
      invalidRows: any[];
      idempotentReplay?: boolean;
    }>('/financial/infinitepay/import', {
      method: 'POST',
      headers: payload.clientRequestId ? { 'x-idempotency-key': payload.clientRequestId } : undefined,
      body: JSON.stringify(payload)
    }),
  reconcileInfinitePayTransaction: (
    txId: string,
    payload: { saleId: string; splitIndex?: number | null; markDivergent?: boolean; notes?: string }
  ) =>
    fetchJson<InfinitePayImportedTransaction>(
      `/financial/infinitepay/transactions/${encodeURIComponent(txId)}/reconcile`,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    ),
  unreconcileInfinitePayTransaction: (txId: string, notes?: string) =>
    fetchJson<InfinitePayImportedTransaction>(
      `/financial/infinitepay/transactions/${encodeURIComponent(txId)}/unreconcile`,
      {
        method: 'POST',
        body: JSON.stringify({ notes })
      }
    ),
  updateInfinitePayTransactionStatus: (
    txId: string,
    payload: { status: InfinitePayReconciliationStatus; notes?: string }
  ) =>
    fetchJson<InfinitePayImportedTransaction>(
      `/financial/infinitepay/transactions/${encodeURIComponent(txId)}/status`,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    )
};
