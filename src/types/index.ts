export type EquipmentType = 'computador' | 'notebook' | 'monitor' | 'impressora' | 'outro';

export type WorkOrderStatus =
  | 'aberta'
  | 'analise'
  | 'orcamento'
  | 'aprovada'
  | 'manutencao'
  | 'aguardando_peca'
  | 'concluida'
  | 'entregue'
  | 'sem_reparo'
  | 'descarte'
  | 'cancelada';

export interface WorkOrderItem {
  id: string;
  type: 'peca' | 'servico';
  description: string;
  quantity: number;
  unitPrice: number;
  costPrice?: number;
  total: number;
  warrantyDays?: number | null;
  productId?: string;
  serviceId?: string;
  isCustom?: boolean;
  paymentMethod?: string;
}

export interface WorkOrderChecklist {
  ligando: boolean;
  carregadorFonte: boolean;
  caboForca: boolean;
  avariasVisiveis: string;
  senhaAparelho: string;
  testadoNaEntrada: boolean;
}

export interface WorkOrder {
  id: string;
  number: number;
  trackingToken?: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerAddress?: string;
  customerCpf?: string;
  customerEmail?: string;
  customerTradeName?: string;
  customerStateRegistration?: string;
  customerCnae?: string;
  customerStatus?: string;
  customerOpeningDate?: string;
  customerLegalNature?: string;
  customerPartners?: string;
  customerCep?: string;
  customerStreet?: string;
  customerNumber?: string;
  customerComplement?: string;
  customerNeighborhood?: string;
  customerCity?: string;
  customerState?: string;
  equipmentType: EquipmentType;
  brand: string;
  model: string;
  serialNumber?: string;
  accessories?: string;
  configuration?: string; // Configuração do equipamento (ex: Core i5, 8GB RAM, SSD 256GB)
  reportedIssue: string; // Defeito informado pelo cliente
  reportedDefect?: string; // Alias de compatibilidade
  technicalReport?: string; // Diagnóstico e laudo técnico
  additionalInfo?: string; // Informações adicionais da OS
  status: WorkOrderStatus;
  checklist: WorkOrderChecklist;
  items: WorkOrderItem[];
  partsTotal: number;
  servicesTotal: number;
  discount: number;
  total: number;
  warrantyDays?: number | null;
  entryDate: string;
  estimatedDeliveryDate?: string;
  completionDate?: string;
  deliveredDate?: string;
  statusDates?: Record<string, string>;
  technicianName: string;
  sellerId?: string;
  sellerName?: string;
  paymentMethod?: string;
  paymentStatus?: 'pendente' | 'pago';
  photos?: WorkOrderPhoto[];
  createdAt?: string;
  updatedAt?: string;
  stockTrackingVersion?: number;
  legacyUntrackedQuantities?: Record<string, number>;
  createdClientRequestId?: string;
  createdPayloadHash?: string;
  appliedClientRequests?: WorkOrderAppliedClientRequest[];
  originQuoteId?: string;
  originQuoteNumber?: number;
  clientRequestId?: string;
}

export interface WorkOrderAppliedClientRequest {
  key: string;
  operationType: string;
  payloadHash: string;
  movementIds?: string[];
  createdAt: string;
}

export type WorkOrderPhotoStage = 'entrada' | 'reparo' | 'conclusao';

export interface WorkOrderPhoto {
  id: string;
  workOrderId: string;
  stage: WorkOrderPhotoStage;
  fileName: string;
  storagePath: string;
  url?: string;
  sizeBytes: number;
  mimeType: string;
  createdAt: string;
  createdBy?: string;
}

export interface PendingPhotoDeletion {
  id: string;
  photoId: string;
  workOrderId: string;
  storagePath: string;
  fileName: string;
  stage: WorkOrderPhotoStage;
  requestedAt: string;
  requestedBy: string;
  status: 'pending' | 'failed' | 'completed';
  attempts: number;
  lastAttemptAt?: string | null;
  lastError?: string | null;
}

export interface Seller {
  id: string;
  name: string;
  nickname?: string;
  document?: string;
  phone?: string;
  email?: string;
  commissionRate?: number;
  active: boolean;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export type ExpenseCategory =
  | 'alimentacao'
  | 'compra_mercadoria'
  | 'compra_equipamento'
  | 'internet'
  | 'agua'
  | 'energia'
  | 'imposto'
  | 'dasmei'
  | 'gasolina'
  | 'outros'
  | (string & {});

export interface ExpenseCategoryDef {
  id: string;
  label: string;
  shortLabel?: string;
  iconName?: string;
  color?: string;
  bgColor?: string;
  borderColor?: string;
  isCustom?: boolean;
}

export type ExpenseStatus = 'pago' | 'pendente' | 'atrasado' | 'cancelado';
export type RecurringFrequency = 'mensal' | 'semanal' | 'anual';

export interface Expense {
  id: string;
  description: string;
  amount: number;
  category: ExpenseCategory;
  subcategory?: string;
  date: string; // Data de competência/lançamento (YYYY-MM-DD)
  dueDate?: string; // Data de vencimento (YYYY-MM-DD)
  paidDate?: string; // Data efetiva de pagamento (YYYY-MM-DD)
  status?: ExpenseStatus; // 'pago' | 'pendente' | 'atrasado' | 'cancelado'
  sellerId?: string;
  sellerName?: string;
  supplierName?: string;
  costCenter?: string;
  paymentMethod?: string;
  paidAmount?: number;
  isRecurring?: boolean;
  recurringFrequency?: RecurringFrequency;
  recurringGroupId?: string;
  isInstallment?: boolean;
  installmentNumber?: number;
  totalInstallments?: number;
  installmentGroupId?: string;
  receiptUrl?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface RecurringExpenseRule {
  id: string;
  description: string;
  amount: number;
  category: ExpenseCategory;
  subcategory?: string;
  supplierName?: string;
  costCenter?: string;
  paymentMethod?: string;
  frequency: RecurringFrequency;
  dueDay: number; // 1 a 31
  startDate: string;
  endDate?: string;
  active: boolean;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Customer {
  id: string;
  personType?: 'pf' | 'pj';
  name: string; // Razão Social ou Nome Completo
  tradeName?: string; // Nome Fantasia
  document: string; // CPF ou CNPJ
  stateRegistration?: string; // Inscrição Estadual
  status?: string; // Situação Cadastral (ATIVA, etc)
  openingDate?: string; // Data de Abertura / Início Atividades
  cnae?: string; // CNAE Principal
  legalNature?: string; // Natureza Jurídica
  porte?: string; // Porte da Empresa
  simplesNacional?: string; // Optante Simples Nacional
  partners?: string; // Sócios / Administradores
  phone: string;
  whatsapp: string;
  email?: string;
  street?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  cep?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Product {
  id: string;
  code: string;
  name: string;
  category: 'pecas' | 'notebook' | 'computador' | 'monitor' | 'impressora' | 'suprimentos' | 'perifericos' | 'cabos' | 'mao_de_obra';
  brand: string;
  costPrice: number;
  sellingPrice: number;
  stock: number;
  minStock: number;
  unit: string;
  ncm?: string;
  cfop?: string;
  warrantyDays?: number;
  isActive: boolean;
  imageUrl?: string;
  createdAt?: string;
  updatedAt?: string;
  createdClientRequestId?: string;
  inactivatedAt?: string;
  inactivatedBy?: string;
  clientRequestId?: string;
}

export type ManualStockMovementType = 'entrada_manual' | 'ajuste_positivo' | 'ajuste_negativo';

export interface ManualStockMovementPayload {
  productId: string;
  type: ManualStockMovementType;
  quantity: number;
  reason: string;
  unitCost?: number;
  clientRequestId?: string;
}

export type StockMovementType =
  | 'entrada_manual'
  | 'ajuste_positivo'
  | 'ajuste_negativo'
  | 'perda_avaria'
  | 'ajuste_edicao_cadastro'
  | 'saida_os'
  | 'estorno_os'
  | 'saida_venda'
  | 'estorno_venda';

export interface StockMovement {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  type: StockMovementType;
  direction: 'in' | 'out';
  quantity: number;
  previousStock: number;
  newStock: number;
  unitCost?: number;
  referenceType: 'manual' | 'product_edit' | 'work_order' | 'sale' | 'quote_conversion';
  referenceId?: string;
  referenceLabel?: string;
  reason: string;
  clientRequestId?: string;
  userId?: string;
  userName: string;
  createdAt: string;
}

export interface StockOperationRecord {
  key: string;
  operationType: string;
  targetScope: string;
  payloadHash: string;
  statusCode: number;
  resultRefId?: string;
  movementIds?: string[];
  summary?: Record<string, any>;
  createdAt: string;
}

export interface ServiceItem {
  id: string;
  code: string;
  name: string;
  category: 'formatacao' | 'limpeza' | 'hardware' | 'impressora' | 'tela_teclado' | 'outro';
  costPrice?: number;
  price: number;
  estimatedHours: number;
  defaultWarrantyDays: number;
  description?: string;
  // Informações Fiscais para NFS-e
  serviceCode?: string; // Item Lista de Serviços LC 116 (ex: 14.01)
  cnae?: string; // CNAE de Prestação de Serviço (ex: 9511-8/00)
  issRate?: number; // Alíquota ISS (%) (ex: 2.0 a 5.0)
  issRetention?: boolean; // ISS Retido na fonte (Sim / Não)
  municipalTaxCode?: string; // Código de Tributação Municipal da Prefeitura
}

export interface SaleItem {
  id: string;
  productId: string;
  serviceId?: string;
  productName: string;
  code: string;
  quantity: number;
  unitPrice: number;
  costPrice?: number;
  total: number;
  warrantyDays?: number;
  imageUrl?: string;
  isCustom?: boolean;
}

export interface SaleAppliedClientRequest {
  key: string;
  operationType: 'sale_seller_update' | 'sale_cancel' | string;
  payloadHash: string;
  movementIds?: string[];
  createdAt: string;
}

export interface DeletedSaleHistoryRecord {
  id: string;
  number: number;
  clientRequestId: string;
  payloadHash: string;
  deletedAt: string;
  deletedBy?: string;
  deletedSale: Sale;
  stockAudit?: {
    restoredItems: Array<{ productId: string; productName: string; quantity: number }>;
    legacyUntrackedSkipped: Array<{ productId: string; productName: string; quantity: number }>;
  };
}

export interface DeletedWorkOrderHistoryRecord {
  id: string;
  number: number;
  clientRequestId: string | null;
  payloadHash: string | null;
  deletedAt: string;
  deletedBy?: string;
  deletedWorkOrder: WorkOrder;
  stockAudit?: {
    workOrderId: string;
    isLegacyUntracked?: boolean;
    legacyUntrackedSkipped?: Array<{ productId: string; productName: string; quantity: number }>;
    movementsCount?: number;
  };
  movementIds?: string[];
}

export interface Sale {
  id: string;
  number: number;
  receiptToken?: string;
  originQuoteId?: string;
  originQuoteNumber?: number;
  customerId?: string;
  customerName?: string;
  customerCpf?: string;
  customerAddress?: string;
  customerPhone?: string;
  sellerId?: string;
  sellerName?: string;
  notes?: string;
  items: SaleItem[];
  subtotal: number;
  discount: number;
  total: number;
  warrantyDays?: number;
  paymentMethod: 'dinheiro' | 'pix' | 'debito' | 'credito' | 'faturado';
  installments?: number;
  receivedAmount?: number;
  changeAmount?: number;
  paymentStatus?: 'pago' | 'pendente';
  createdAt: string;
  updatedAt?: string;
  status?: 'concluida' | 'cancelada';
  cancelledAt?: string;
  cancelledBy?: string;
  fiscalStatus?: 'nao_emitida' | 'solicitada' | 'emitida' | 'cancelada';
  fiscalInvoiceId?: string;
  stockTrackingVersion?: number;
  createdClientRequestId?: string;
  createdPayloadHash?: string;
  cancelledClientRequestId?: string;
  cancelledPayloadHash?: string;
  appliedClientRequests?: SaleAppliedClientRequest[];
  clientRequestId?: string;
}

export interface Quote {
  id: string;
  number: number;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerDocument?: string;
  equipmentDesc: string;
  reportedIssue?: string;
  items: WorkOrderItem[];
  subtotal: number;
  discount: number;
  total: number;
  validDays: number;
  validUntil: string;
  status: 'pendente' | 'aprovado' | 'rejeitado' | 'convertido_os' | 'convertido_venda';
  notes?: string;
  createdAt: string;
  updatedAt?: string;
  convertedWorkOrderId?: string;
  convertedSaleId?: string;
  convertedAt?: string;
  convertedClientRequestId?: string;
  convertedPayloadHash?: string;
  clientRequestId?: string;
}

export interface FiscalConfig {
  companyName: string;
  tradeName: string;
  cnpj: string;
  stateRegistration: string;
  municipalRegistration: string;
  taxRegime: 'simples_nacional' | 'mei' | 'lucro_presumido';
  cscId?: string;
  cscToken?: string;
  apiProvider: 'nuvem_fiscal' | 'focus_nfe' | 'simulador';
  apiToken?: string;
  hasApiToken?: boolean;
  hasCscToken?: boolean;
  environment: 'homologacao' | 'producao';
  defaultNfeCfop: string;
  defaultNfseCnae: string;
  defaultNfseServiceCode: string;
  issRate: number;
}

export interface FiscalInvoice {
  id: string;
  type: 'nfe' | 'nfse';
  referenceType: 'venda' | 'os';
  referenceId: string;
  number: number;
  series: number;
  accessKey?: string;
  protocol?: string;
  status: 'autorizada' | 'cancelada' | 'rejeitada' | 'processando';
  total: number;
  recipientName: string;
  recipientDocument: string;
  xmlUrl?: string;
  danfeUrl?: string;
  errorMessage?: string;
  issuedAt: string;
}

export interface BackupHistoryItem {
  id: string;
  fileName: string;
  filePath: string;
  fileSizeBytes: number;
  createdAt: string;
  type: 'automatico' | 'manual';
  status: 'sucesso' | 'erro';
}

export interface BackupSettings {
  autoDailyBackup: boolean;
  backupTime: string; // Ex: "18:00"
  backupDirectory: string;
  lastBackupAt?: string;
  lastBackupStatus?: 'sucesso' | 'erro';
  lastBackupMessage?: string;
  retainDays: number; // Ex: 30 dias
}

export type ThemeMode = 'escuro' | 'claro' | 'misto';
export type FontFamily = 'system' | 'inter' | 'roboto' | 'segoe' | 'poppins' | 'opensans' | 'fira';
export type FontSizeText = 'pequeno' | 'padrao' | 'medio' | 'grande' | 'extra_grande';
export type FontSizeHeading = 'compacto' | 'padrao' | 'grande' | 'destaque';
export type FontSizeFooter = 'pequeno' | 'padrao' | 'medio' | 'grande';
export type UiDensity = 'padrao' | 'compacta';

export interface UserVisualPreferences {
  themeMode?: ThemeMode;
  fontFamily?: FontFamily;
  fontSizeText?: FontSizeText;
  fontSizeHeading?: FontSizeHeading;
  fontSizeFooter?: FontSizeFooter;
  uiDensity?: UiDensity;
  sidebarCollapsed?: boolean;
  dashboardLogoSize?: number;
  storeNameFontSize?: number;
  storeNameColor?: string;
  selectionTabFontSize?: number;
  selectionTabActiveColor?: string;
  selectionTabTextColor?: string;
  iconSizeGeneral?: number;
  iconColorGeneral?: string;
  badgeFontSize?: number;
  badgePadding?: 'compacto' | 'padrao' | 'amplo' | 'destaque';
  priceHighlightColor?: string;
  primaryColor?: string;
  statusColors?: Record<string, string>;
  customerNameFontSize?: number;
  customerNameColor?: string;
  osNumberFontSize?: number;
  osNumberColor?: string;
  actionIconSize?: number;
}

export interface StoreSettings {
  storeName: string;
  tradeName: string;
  cnpj: string;
  ie: string;
  phone: string;
  whatsapp: string;
  email: string;
  street: string;
  number: string;
  neighborhood: string;
  city: string;
  state: string;
  cep: string;
  pixKey: string;
  pixType: 'cpf' | 'cnpj' | 'telefone' | 'email' | 'aleatoria';
  warrantyTerms: string;
  printerType: 'termica_80mm' | 'termica_58mm' | 'a4';
  autoPrintAfterSave: boolean;
  defaultSaleCopies?: 1 | 2;
  defaultOsCopiesMode?: 'inteira' | 'ambas' | 'cliente';
  defaultTechnicianName?: string;
  quoteDefaultValidDays?: number;
  quoteDefaultNotes?: string;
  documentFooterNote?: string;
  themeMode?: ThemeMode;
  fontFamily?: FontFamily;
  fontSizeText?: FontSizeText;
  fontSizeHeading?: FontSizeHeading;
  fontSizeFooter?: FontSizeFooter;
  uiDensity?: UiDensity;
  sidebarCollapsed?: boolean;
  systemUrl?: string;
  publicTrackingUrl?: string;
  tunnelActive?: boolean;
  detectedLocalIp?: string;
  detectedLocalUrl?: string;
  dashboardLogoSize?: number;
  storeNameFontSize?: number;
  storeNameColor?: string;
  selectionTabFontSize?: number;
  selectionTabActiveColor?: string;
  selectionTabTextColor?: string;
  iconSizeGeneral?: number;
  iconColorGeneral?: string;
  badgeFontSize?: number;
  badgePadding?: 'compacto' | 'padrao' | 'amplo' | 'destaque';
  priceHighlightColor?: string;
  primaryColor?: string;
  statusColors?: Record<string, string>;
  customerNameFontSize?: number;
  customerNameColor?: string;
  osNumberFontSize?: number;
  osNumberColor?: string;
  actionIconSize?: number;
  expenseCategories?: ExpenseCategoryDef[];
  recurringExpenses?: RecurringExpenseRule[];
  osDeliveredMessageEnabled?: boolean;
  osDeliveredMessageTemplate?: string;
  osReadyMessageEnabled?: boolean;
  osReadyMessageTemplate?: string;
  osReviewMessageEnabled?: boolean;
  osReviewMessageTemplate?: string;
  posSaleMessageEnabled?: boolean;
  posSaleMessageTemplate?: string;
  posReviewMessageEnabled?: boolean;
  posReviewMessageTemplate?: string;
  googleReviewUrl?: string;
  autoSendPdfWhatsApp?: boolean;
  posAutoSendPdfWhatsApp?: boolean;
  osAutoSendPdfWhatsApp?: boolean;
  documentsDirectory?: string;
  settingsVersion?: number;
  _expectedVersion?: number;
  updatedAt?: string;
}

export interface UserPermissions {
  dashboard: boolean;
  workOrders: boolean;
  workOrdersDelete: boolean;
  pos: boolean;
  quotes: boolean;
  inventory: boolean;
  services: boolean;
  customers: boolean;
  fiscal: boolean;
  backup: boolean;
  settings: boolean;
  reports?: boolean;
  expenses?: boolean;
  companies?: boolean;
}

export const DEFAULT_ADMIN_PERMISSIONS: UserPermissions = {
  dashboard: true,
  workOrders: true,
  workOrdersDelete: true,
  pos: true,
  quotes: true,
  inventory: true,
  services: true,
  customers: true,
  fiscal: true,
  backup: true,
  settings: true,
  reports: true,
  expenses: true,
  companies: true
};

export const DEFAULT_OPERATOR_PERMISSIONS: UserPermissions = {
  dashboard: true,
  workOrders: true,
  workOrdersDelete: false,
  pos: true,
  quotes: true,
  inventory: false,
  services: false,
  customers: true,
  fiscal: false,
  backup: false,
  settings: false,
  reports: true,
  expenses: true,
  companies: true
};

export interface CompanyPlan {
  id: string;
  name: string;
  code?: string;
  description?: string;
  monthlyFee: number;
  billingCycle: 'mensal' | 'trimestral' | 'semestral' | 'anual';
  slaHours?: number;
  equipmentLimit?: number; // 0 ou undefined para ilimitado
  preventiveVisitsPerMonth?: number;
  includesRemoteSupport?: boolean;
  includesParts?: boolean;
  coverageDetails?: string;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface Company {
  id: string;
  cnpj: string;
  corporateName: string;
  tradeName?: string;
  stateRegistration?: string;
  municipalRegistration?: string;
  cnae?: string;
  porte?: string;
  legalNature?: string;
  openingDate?: string;
  contactName: string;
  contactRole?: string;
  contactPhone?: string;
  contactWhatsapp?: string;
  contactEmail?: string;
  street?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  cep?: string;
  planId?: string;
  planName?: string;
  planStatus: 'ativo' | 'suspenso' | 'cancelado' | 'em_negociacao';
  planValue: number;
  billingDay: number;
  contractStartDate?: string;
  contractEndDate?: string;
  notes?: string;
  customerId?: string;
  active?: boolean;
  inactivatedAt?: string;
  inactivationReason?: string;
  createdAt: string;
  updatedAt?: string;
}

export type EquipmentStatus = 'operacional' | 'em_manutencao' | 'reserva' | 'baixado';

export interface CompanyEquipment {
  id: string;
  companyId: string;
  companyName?: string;
  patrimonio: string;
  type: string;
  brand: string;
  model: string;
  serialNumber?: string;
  sector: string;
  location?: string;
  responsibleUser?: string;
  specifications?: string;
  status: EquipmentStatus;
  active?: boolean;
  deactivatedAt?: string;
  deactivationReason?: string;
  acquisitionDate?: string;
  warrantyUntil?: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export type MaintenanceType =
  | 'preventiva'
  | 'corretiva'
  | 'instalacao'
  | 'upgrade'
  | 'suporte_remoto'
  | 'visita_tecnica';

export interface CompanyEquipmentMaintenance {
  id: string;
  orderNumber: number;
  companyId: string;
  companyName: string;
  equipmentId: string;
  patrimonio: string;
  equipmentDescription: string;
  sector?: string;
  responsibleUser?: string;
  type: MaintenanceType;
  reportedIssue: string;
  technicalReport?: string;
  actionsTaken?: string;
  status: WorkOrderStatus;
  statusDates?: Record<string, string>;
  coveredByPlan: boolean;
  items: WorkOrderItem[];
  partsTotal: number;
  servicesTotal: number;
  discount: number;
  total: number;
  warrantyDays?: number | null;
  entryDate: string;
  completionDate?: string;
  deliveredDate?: string;
  technicianName: string;
  notes?: string;
  workOrderId?: string;
  createdAt: string;
  updatedAt?: string;
}

export type CrmStage =
  | 'prospeccao'
  | 'contato_inicial'
  | 'levantamento_tecnico'
  | 'proposta_enviada'
  | 'negociacao'
  | 'fechado_ganho'
  | 'fechado_perdido';

export type CrmSegment = 'escritorio' | 'contabilidade' | 'imobiliaria' | 'outro';

export type CrmLeadSource =
  | 'indicacao'
  | 'visita_presencial'
  | 'telefone'
  | 'whatsapp'
  | 'site'
  | 'instagram'
  | 'outro';

export type CrmPriority = 'baixa' | 'media' | 'alta';

export type CrmActivityType =
  | 'ligacao'
  | 'whatsapp'
  | 'email'
  | 'visita'
  | 'reuniao'
  | 'proposta'
  | 'observacao';

export type CrmNextActionType =
  | 'ligacao'
  | 'whatsapp'
  | 'visita'
  | 'reuniao'
  | 'enviar_proposta'
  | 'outro';

export interface CrmActivity {
  id: string;
  opportunityId: string;
  type: CrmActivityType;
  date: string;
  summary: string;
  outcome?: string;
  nextActionScheduled?: string;
  nextActionDateScheduled?: string;
  nextActionTypeScheduled?: CrmNextActionType;
  createdBy?: string;
  clientRequestId?: string;
  createdAt: string;
}

export interface CrmCreateActivityPayload {
  type: CrmActivityType;
  date?: string;
  summary: string;
  outcome?: string;
  updateNextAction?: boolean;
  nextActionScheduled?: string;
  nextActionDateScheduled?: string;
  nextActionTypeScheduled?: CrmNextActionType;
  clientRequestId?: string;
}

export interface CrmOpportunity {
  id: string;
  code?: string;
  originType: 'prospecto' | 'empresa_existente';
  companyId?: string;
  convertedCompanyId?: string;
  convertedCustomerId?: string;
  convertedBy?: string;
  conversionRequestId?: string;
  companyName: string;
  corporateName?: string;
  cnpj?: string;
  segment: CrmSegment;
  cnae?: string;
  porte?: string;
  city?: string;
  state?: string;
  contactName: string;
  contactRole?: string;
  contactPhone?: string;
  contactWhatsapp?: string;
  contactEmail?: string;
  leadSource?: CrmLeadSource;
  stage: CrmStage;
  priority: CrmPriority;
  estimatedEquipmentsCount?: number;
  interestedPlanId?: string;
  interestedPlanName?: string;
  estimatedMonthlyValue: number;
  estimatedOneTimeValue?: number;
  probability?: number;
  ownerName?: string;
  nextAction?: string;
  nextActionDate?: string;
  nextActionType?: CrmNextActionType;
  lastContactAt?: string;
  lastContactSummary?: string;
  activities: CrmActivity[];
  notes?: string;
  lostReason?: string;
  quoteId?: string;
  closedAt?: string;
  convertedAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export type CrmConversionMode = 'create_new' | 'link_existing';

export interface CrmConvertOpportunityPayload {
  mode?: CrmConversionMode;
  companyId?: string;
  customerId?: string;
  conversionRequestId?: string;
  corporateName?: string;
  tradeName?: string;
  cnpj?: string;
  cnae?: string;
  porte?: string;
  city?: string;
  state?: string;
  contactName?: string;
  contactRole?: string;
  contactPhone?: string;
  contactWhatsapp?: string;
  contactEmail?: string;
  notes?: string;
}

export interface CrmConvertOpportunityResponse {
  opportunity: CrmOpportunity;
  company: Company;
  customer?: Customer | null;
  alreadyConverted: boolean;
}

export interface SystemUser {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'operador';
  permissions: UserPermissions;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface AuthUser {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'operador' | 'tecnico' | 'atendente';
  permissions?: UserPermissions;
  preferences?: UserVisualPreferences;
}

// === CONTRATOS DE EMPRESAS (FASE 3 - BLOCO 3.2) ===

export type ContractStatus =
  | 'em_negociacao'
  | 'ativo'
  | 'suspenso'
  | 'cancelado'
  | 'encerrado';

export type ContractBillingCycle =
  | 'mensal'
  | 'trimestral'
  | 'semestral'
  | 'anual'
  | 'personalizado';

export interface ContractServiceItem {
  id: string;
  name: string;
  description?: string;
  quantity: number;
  unitPrice?: number;
  includedInBase?: boolean;
}

export type ContractHistoryEventType =
  | 'criacao'
  | 'atualizacao'
  | 'reajuste'
  | 'mudanca_status'
  | 'renovacao'
  | 'cancelamento';

export interface ContractHistoryEvent {
  id: string;
  type: ContractHistoryEventType;
  timestamp: string;
  changedBy: string;
  reason?: string;
  effectiveDate?: string;
  clientRequestId?: string;
  previousStatus?: ContractStatus;
  newStatus?: ContractStatus;
  previousBillingAmount?: number;
  newBillingAmount?: number;
  previousBillingCycle?: ContractBillingCycle;
  newBillingCycle?: ContractBillingCycle;
  previousCustomCycleMonths?: number | null;
  newCustomCycleMonths?: number | null;
  notes?: string;
}

export interface CompanyContract {
  id: string;
  code: string;
  companyId: string;
  companyNameSnapshot: string;
  planId?: string;
  planNameSnapshot?: string;
  title: string;
  description?: string;
  status: ContractStatus;
  billingCycle: ContractBillingCycle;
  customCycleMonths?: number;
  billingAmount: number;
  billingDay: number;
  startDate: string;
  endDate?: string;
  activatedAt?: string;
  suspendedAt?: string;
  canceledAt?: string;
  endedAt?: string;
  lastBilledPeriodKey?: string;
  nextDueDate?: string;
  autoRenew?: boolean;
  includedServicesSnapshot: ContractServiceItem[];
  notes?: string;
  clientRequestId?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  history: ContractHistoryEvent[];
  // Campos calculados / somente exibição anexados pelo backend na leitura
  currentCompanyName?: string;
  isOrphanCompany?: boolean;
  isOrphanPlan?: boolean;
  monthlyEquivalentValue?: number;
  canDeletePhysically?: boolean;
}

export interface CreateCompanyContractPayload {
  companyId: string;
  planId?: string;
  title: string;
  description?: string;
  status?: 'em_negociacao' | 'ativo';
  billingCycle: ContractBillingCycle;
  customCycleMonths?: number;
  billingAmount: number;
  billingDay: number;
  startDate: string;
  endDate?: string;
  autoRenew?: boolean;
  includedServicesSnapshot?: ContractServiceItem[];
  notes?: string;
  clientRequestId?: string;
}

export interface UpdateCompanyContractPayload {
  title?: string;
  description?: string;
  billingDay?: number;
  startDate?: string;
  endDate?: string | null;
  autoRenew?: boolean;
  includedServicesSnapshot?: ContractServiceItem[];
  notes?: string;
  planId?: string | null;
}

export interface AdjustCompanyContractPayload {
  billingAmount: number;
  billingCycle?: ContractBillingCycle;
  customCycleMonths?: number;
  effectiveDate?: string;
  reason: string;
  notes?: string;
  clientRequestId?: string;
}

export interface TransitionCompanyContractStatusPayload {
  status: ContractStatus;
  reason?: string;
  effectiveDate?: string;
  notes?: string;
  clientRequestId?: string;
}

// === CONTAS A RECEBER & MOTOR DE COBRANÇA (FASE 3 - BLOCO 3.4) ===

export type ReceivableStatus =
  | 'em_aberto'
  | 'vencido'
  | 'pago_parcial'
  | 'pago'
  | 'cancelado';

export type ReceivablePaymentMethod =
  | 'pix'
  | 'boleto'
  | 'transferencia'
  | 'dinheiro'
  | 'debito'
  | 'credito'
  | 'outro';

export interface ReceivablePayment {
  id: string;
  receivableId: string;
  amount: number;
  paymentDate: string;
  paymentMethod: ReceivablePaymentMethod;
  status: 'confirmado' | 'estornado';
  referenceCode?: string;
  notes?: string;
  recordedBy: string;
  recordedAt: string;
  clientRequestId?: string;
  reversedAt?: string;
  reversalDate?: string;
  reversedBy?: string;
  reversalReason?: string;
  reversalClientRequestId?: string;
}

export type ReceivableFinancialEventType = 'recebimento' | 'estorno';

export interface ReceivableFinancialEvent {
  id: string;
  receivableId: string;
  paymentId: string;
  type: ReceivableFinancialEventType;
  effectiveDate: string;
  amount: number; // positivo no recebimento, negativo no estorno
  paymentMethod: ReceivablePaymentMethod;
  actor: string;
  reason?: string;
  timestamp: string;
  clientRequestId?: string;
}

export type ReceivableHistoryEventType =
  | 'emissao'
  | 'pagamento_parcial'
  | 'quitacao'
  | 'estorno_pagamento'
  | 'cancelamento'
  | 'atualizacao';

export interface ReceivableHistoryEvent {
  id: string;
  type: ReceivableHistoryEventType;
  timestamp: string;
  actor: string;
  reason?: string;
  paymentId?: string;
  amountDelta?: number;
  previousStatus?: ReceivableStatus;
  newStatus?: ReceivableStatus;
  previousPaidAmount?: number;
  newPaidAmount?: number;
  effectiveDate?: string;
  clientRequestId?: string;
  notes?: string;
}

export interface Receivable {
  id: string;
  code: string;
  contractId: string;
  companyId: string;
  contractCodeSnapshot: string;
  contractTitleSnapshot: string;
  companyNameSnapshot: string;
  planIdSnapshot?: string;
  planNameSnapshot?: string;
  billingPeriodKey: string;
  referenceMonth: string;
  billingCycleSnapshot: ContractBillingCycle;
  customCycleMonthsSnapshot?: number;
  description?: string;
  originalAmount: number;
  paidAmount: number;
  remainingBalance: number;
  dueDate: string;
  issueDate: string;
  status: ReceivableStatus;
  lastPaymentDate?: string;
  paidAt?: string;
  canceledAt?: string;
  canceledBy?: string;
  cancellationReason?: string;
  generationBatchId?: string;
  reissuedFromReceivableId?: string;
  clientRequestId?: string;
  notes?: string;
  payments: ReceivablePayment[];
  financialEvents: ReceivableFinancialEvent[];
  history: ReceivableHistoryEvent[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  // Campos calculados apenas em leitura pelo backend
  isOverdue?: boolean;
  effectiveStatus?: ReceivableStatus;
  isOrphanContract?: boolean;
  isOrphanCompany?: boolean;
  currentCompanyName?: string;
  currentContractStatus?: ContractStatus;
}

export interface ReceivablePreviewRequest {
  targetMonth: string;
  companyId?: string;
  contractIds?: string[];
}

export interface ReceivablePreviewEligibleItem {
  contractId: string;
  contractCode: string;
  companyId: string;
  companyName: string;
  planId?: string;
  planNameSnapshot?: string;
  contractTitle: string;
  billingPeriodKey: string;
  referenceMonth: string;
  billingCycle: ContractBillingCycle;
  customCycleMonths?: number;
  billingDay: number;
  dueDate: string;
  amount: number;
  isReissueAfterCancel: boolean;
  previousCanceledReceivableId?: string;
}

export interface ReceivablePreviewSkippedItem {
  contractId: string;
  contractCode: string;
  companyId: string;
  companyName: string;
  contractStatus: ContractStatus;
  reasonCode: string;
  reason: string;
}

export interface ReceivablePreviewResponse {
  targetMonth: string;
  issueDate: string;
  summary: {
    totalEvaluated: number;
    eligibleCount: number;
    skippedCount: number;
    totalAmount: number;
  };
  eligibleItems: ReceivablePreviewEligibleItem[];
  skippedItems: ReceivablePreviewSkippedItem[];
}

export interface GenerateReceivablesPayload {
  targetMonth: string;
  contractId?: string;
  items?: Array<{
    contractId: string;
    billingPeriodKey?: string;
  }>;
  issueDate?: string;
  notes?: string;
  allowPartial?: boolean;
  clientRequestId?: string;
}

export interface GenerateReceivablesResponse {
  targetMonth: string;
  issueDate: string;
  generationBatchId?: string;
  deduplicated?: boolean;
  createdCount: number;
  receivables: Receivable[];
  skipped?: ReceivablePreviewSkippedItem[];
}

export interface RecordReceivablePaymentPayload {
  amount: number;
  paymentDate?: string;
  paymentMethod: ReceivablePaymentMethod;
  referenceCode?: string;
  notes?: string;
  clientRequestId?: string;
}

export interface ReverseReceivablePaymentPayload {
  reason: string;
  reversalDate?: string;
  notes?: string;
  clientRequestId?: string;
}

export interface CancelReceivablePayload {
  reason: string;
  notes?: string;
  clientRequestId?: string;
}

// === INTEGRAÇÃO CONTAS A RECEBER × DRE × DASHBOARD (FASE 3 - BLOCO 3.5.2) ===

export interface DashboardContractsAccess {
  canViewRealized: boolean;
  canViewReceivablesStatus: boolean;
}

export interface DashboardMetrics {
  todaySalesCount: number;
  todaySalesTotal?: number | null;
  monthRevenueTotal?: number | null;
  openOSCount: number;
  readyOSCount: number;
  deliveredMonthOSCount: number;
  lowStockCount: number;
  contractsRealizedTodayTotal?: number | null;
  contractsRealizedTodayCount?: number | null;
  contractsRealizedMonthTotal?: number | null;
  contractsRealizedMonthReceiptsTotal?: number | null;
  contractsRealizedMonthReversalsTotal?: number | null;
  contractsRealizedMonthEventsCount?: number | null;
  contractsOpenTotal?: number | null;
  contractsOpenCount?: number | null;
  contractsOverdueTotal?: number | null;
  contractsOverdueCount?: number | null;
  contractsAccess?: DashboardContractsAccess;
}

export interface DreContractFinancialEvent {
  eventId: string;
  paymentId: string;
  receivableId: string;
  receivableCode: string;
  companyId: string;
  companyName: string;
  companyNameSnapshot: string;
  contractId: string;
  contractCode: string;
  contractTitle: string;
  planNameSnapshot?: string;
  referenceMonth: string;
  receivableStatus: ReceivableStatus;
  effectiveDate: string;
  eventType: ReceivableFinancialEventType;
  amount: number;
  paymentMethod: ReceivablePaymentMethod;
  actor: string;
  reason?: string;
  timestamp: string;
}

export interface DreContractReceivablesSummary {
  receiptsCount: number;
  receiptsTotal: number;
  reversalsCount: number;
  reversalsTotal: number;
  netRealizedTotal: number;
  eventsCount: number;
}

export interface DreContractReceivablesResponse {
  generatedAt: string;
  dateBasis: 'effectiveDate';
  summary: DreContractReceivablesSummary;
  events: DreContractFinancialEvent[];
}
