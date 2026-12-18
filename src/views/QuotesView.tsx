import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  FileSpreadsheet,
  Plus,
  Search,
  Printer,
  MessageSquare,
  Wrench,
  Trash2,
  Clock,
  CheckCircle,
  XCircle,
  AlertCircle,
  X,
  Eye,
  Pencil,
  Calendar,
  ArrowUpDown,
  Copy,
  Check,
  ExternalLink,
  ShieldAlert,
  Link2,
  ShoppingCart
} from 'lucide-react';
import {
  Quote,
  Customer,
  Product,
  ServiceItem,
  StoreSettings,
  WorkOrder,
  Sale,
  Seller
} from '../types';
import { generateClientRequestId, formatStockApiError } from '../services/api';
import { WarrantySelect } from '../components/WarrantySelect';
import { formatWarrantyShortOptional, resolveItemWarrantyDaysOptional } from '../utils/warrantyHelpers';
import { resolveQuoteDefaults } from '../utils/storeDocumentHelpers';
import { AdminPasswordModal, useAdminPasswordModal } from '../components/AdminPasswordModal';
import { formatQuoteWhatsAppMessage, openWhatsAppWithText } from '../services/whatsapp';
import {
  QuoteStatusFilter,
  QuotePeriodFilter,
  QuoteValidityFilter,
  QuoteSortOption,
  QUOTE_STATUS_META,
  formatQuoteCurrency,
  formatQuoteDate,
  formatQuoteDateTime,
  formatQuoteStatusLabel,
  resolveQuoteLinks,
  getQuoteValidityState,
  computeQuoteMetrics,
  filterAndSortQuotes,
  calculateQuoteFinancialsCents,
  buildQuoteEditablePayload
} from '../components/quotes/quoteHelpers';

interface QuotesViewProps {
  quotes: Quote[];
  customers: Customer[];
  products: Product[];
  services: ServiceItem[];
  workOrders?: WorkOrder[];
  sales?: Sale[];
  sellers?: Seller[];
  storeSettings?: StoreSettings;
  hideRevenue?: boolean;
  canViewReports?: boolean;
  canManageQuotes?: boolean;
  canConvertToOS?: boolean;
  canConvertToSale?: boolean;
  onCreateQuote: (quote: Partial<Quote> & { clientRequestId?: string }) => Promise<void>;
  onUpdateQuote: (id: string, quote: Partial<Quote>) => Promise<void>;
  onDeleteQuote?: (id: string, adminPassword?: string, confirmApproved?: boolean) => Promise<void>;
  onConvertToOS: (
    id: string,
    clientRequestId?: string,
    confirmExpired?: boolean
  ) => Promise<{ workOrder?: WorkOrder; quote?: Quote; message?: string } | void>;
  onConvertToSale?: (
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
    }
  ) => Promise<{ sale?: Sale; quote?: Quote; message?: string } | void>;
  onPrintQuote: (quote: Quote) => void;
  quotesNavTarget?: { token: number; quoteId?: string } | null;
  onOpenWorkOrder?: (workOrderId: string) => void;
  onOpenSalesHistory?: () => void;
}

type PendingQuoteAction =
  | { type: 'approve'; quote: Quote }
  | { type: 'reject'; quote: Quote }
  | { type: 'delete_approved_confirm'; quote: Quote };

type ConvertQuoteDialogState = {
  target: 'os' | 'sale';
  quote: Quote;
};

export const QuotesView: React.FC<QuotesViewProps> = ({
  quotes,
  customers,
  products,
  services,
  workOrders = [],
  sales = [],
  sellers = [],
  storeSettings,
  hideRevenue = false,
  canViewReports = true,
  canManageQuotes = true,
  canConvertToOS = true,
  canConvertToSale = true,
  onCreateQuote,
  onUpdateQuote,
  onDeleteQuote,
  onConvertToOS,
  onConvertToSale,
  onPrintQuote,
  quotesNavTarget = null,
  onOpenWorkOrder,
  onOpenSalesHistory
}) => {
  // Filtros e listagem
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<QuoteStatusFilter>('todos');
  const [periodFilter, setPeriodFilter] = useState<QuotePeriodFilter>('todos');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [validityFilter, setValidityFilter] = useState<QuoteValidityFilter>('todas');
  const [sortBy, setSortBy] = useState<QuoteSortOption>('recentes');

  // Modais e estados operacionais
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingQuote, setEditingQuote] = useState<Quote | null>(null);
  const [detailQuote, setDetailQuote] = useState<Quote | null>(null);
  const [whatsAppPreviewQuote, setWhatsAppPreviewQuote] = useState<Quote | null>(null);
  const [whatsAppPhoneDraft, setWhatsAppPhoneDraft] = useState<string>('');
  const [whatsAppMessageDraft, setWhatsAppMessageDraft] = useState<string>('');
  const [whatsAppCopied, setWhatsAppCopied] = useState<boolean>(false);
  const [whatsAppError, setWhatsAppError] = useState<string | null>(null);

  const [pendingAction, setPendingAction] = useState<PendingQuoteAction | null>(null);
  const [convertDialog, setConvertDialog] = useState<ConvertQuoteDialogState | null>(null);
  const [convertConfirmExpired, setConvertConfirmExpired] = useState<boolean>(false);
  const [convertPaymentMethod, setConvertPaymentMethod] = useState<'' | 'dinheiro' | 'pix' | 'debito' | 'credito' | 'faturado'>('');
  const [convertInstallments, setConvertInstallments] = useState<number>(1);
  const [convertReceivedAmount, setConvertReceivedAmount] = useState<string>('');
  const [convertConfirmPaid, setConvertConfirmPaid] = useState<boolean>(false);
  const [convertSellerId, setConvertSellerId] = useState<string>('');
  const [convertDialogError, setConvertDialogError] = useState<string | null>(null);
  const [lastConvertedOutcome, setLastConvertedOutcome] = useState<{
    kind: 'os' | 'sale';
    quoteNumber: number;
    targetId?: string;
    targetNumber?: number;
  } | null>(null);
  const [isExecutingAction, setIsExecutingAction] = useState<boolean>(false);

  const [convertingQuoteId, setConvertingQuoteId] = useState<string | null>(null);
  const [approvingQuoteId, setApprovingQuoteId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [conversionError, setConversionError] = useState<string | null>(null);
  const [isSubmittingQuote, setIsSubmittingQuote] = useState<boolean>(false);
  const [quoteModalError, setQuoteModalError] = useState<string | null>(null);

  const isSubmittingQuoteRef = useRef<boolean>(false);
  const createRequestKeyRef = useRef<string>(generateClientRequestId('orc-ui'));
  const convertingQuoteRef = useRef<string | null>(null);
  const approvingQuoteRef = useRef<string | null>(null);
  const convertRequestKeysRef = useRef<Record<string, string>>({});
  const convertSaleRequestKeysRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (!quotesNavTarget?.quoteId) return;
    const target = quotes.find((q) => q && q.id === quotesNavTarget.quoteId);
    if (target) {
      setDetailQuote(target);
    }
  }, [quotesNavTarget, quotes]);

  const { requestConfirmation: requestAdminConfirmation, modalProps: adminModalProps } = useAdminPasswordModal();

  const physicalActiveProducts = useMemo(
    () =>
      products.filter(
        (p) => p && p.isActive !== false && p.category !== 'mao_de_obra'
      ),
    [products]
  );

  const activeServices = useMemo(
    () => services.filter((s) => Boolean(s) && (s as any).isActive !== false),
    [services]
  );

  // Form State (Cadastro / Edição)
  const [customerSearch, setCustomerSearch] = useState<string>('');
  const [customerId, setCustomerId] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [equipmentDesc, setEquipmentDesc] = useState<string>('');
  const [reportedIssue, setReportedIssue] = useState<string>('');
  const [validDays, setValidDays] = useState<number>(10);
  const [notes, setNotes] = useState<string>('Condições: Pagamento em até 3x no cartão ou 5% de desconto no PIX.');
  const [discount, setDiscount] = useState<number>(0);
  const [items, setItems] = useState<any[]>([]);

  // Picker de itens
  const [itemType, setItemType] = useState<'servico' | 'peca' | 'avulso'>('servico');
  const [serviceId, setServiceId] = useState<string>('');
  const [productId, setProductId] = useState<string>('');
  const [itemQty, setItemQty] = useState<number>(1);
  const [itemUnitPrice, setItemUnitPrice] = useState<string>('');
  const [customItemDesc, setCustomItemDesc] = useState<string>('');
  const [customItemPrice, setCustomItemPrice] = useState<string>('');
  const [customItemCostPrice, setCustomItemCostPrice] = useState<string>('');
  const [customItemCategory, setCustomItemCategory] = useState<'servico' | 'peca'>('servico');
  const [customItemWarrantyDays, setCustomItemWarrantyDays] = useState<number | undefined>(undefined);

  // Fechar modais com ESC
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (convertDialog && convertingQuoteId === null) {
        setConvertDialog(null);
        return;
      }
      if (pendingAction && !isExecutingAction) {
        setPendingAction(null);
        return;
      }
      if (whatsAppPreviewQuote) {
        setWhatsAppPreviewQuote(null);
        return;
      }
      if (detailQuote) {
        setDetailQuote(null);
        return;
      }
      if (isModalOpen && !isSubmittingQuote) {
        setIsModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen, isSubmittingQuote, detailQuote, whatsAppPreviewQuote, pendingAction, isExecutingAction, convertDialog, convertingQuoteId]);

  // Manter detailQuote sincronizado caso o array quotes seja recarregado
  const activeDetailQuote = useMemo(() => {
    if (!detailQuote) return null;
    return quotes.find((q) => q.id === detailQuote.id) || detailQuote;
  }, [quotes, detailQuote]);

  const resetPickerState = () => {
    setItemType('servico');
    setServiceId('');
    setProductId('');
    setItemQty(1);
    setItemUnitPrice('');
    setCustomItemDesc('');
    setCustomItemPrice('');
    setCustomItemCostPrice('');
    setCustomItemCategory('servico');
    setCustomItemWarrantyDays(undefined);
  };

  const openNewModal = () => {
    if (!canManageQuotes) return;
    const { validDays: defaultValidDays, notes: defaultNotes } = resolveQuoteDefaults(storeSettings);
    setEditingQuote(null);
    setCustomerSearch('');
    setCustomerId('');
    setCustomerName('');
    setCustomerPhone('');
    setEquipmentDesc('');
    setReportedIssue('');
    setValidDays(defaultValidDays);
    setNotes(defaultNotes);
    setDiscount(0);
    setItems([]);
    resetPickerState();
    setQuoteModalError(null);
    setIsSubmittingQuote(false);
    isSubmittingQuoteRef.current = false;
    createRequestKeyRef.current = generateClientRequestId('orc-ui');
    setIsModalOpen(true);
  };

  const openEditModal = (quote: Quote) => {
    if (!canManageQuotes) return;
    const links = resolveQuoteLinks(quote, workOrders, sales, customers);
    if (!links.canEdit) {
      setConversionError(`Orçamento #${quote.number}: Orçamentos já convertidos não podem ser editados.`);
      return;
    }

    setEditingQuote(quote);
    setCustomerSearch('');
    setCustomerId(quote.customerId || '');
    setCustomerName(quote.customerName || '');
    setCustomerPhone(quote.customerPhone || '');
    setEquipmentDesc(quote.equipmentDesc || '');
    setReportedIssue(quote.reportedIssue || '');
    setValidDays(Math.max(1, Number(quote.validDays || 10)));
    setNotes(quote.notes || '');
    setDiscount(Math.max(0, Number(quote.discount || 0)));
    setItems(
      Array.isArray(quote.items)
        ? quote.items.map((it, idx) => ({
            ...it,
            id: it.id || `qit-${Date.now()}-${idx}`,
            quantity: Math.max(1, Number(it.quantity || 1)),
            unitPrice: Math.max(0, Number(it.unitPrice || 0)),
            total: Math.round(Math.max(1, Number(it.quantity || 1)) * Math.max(0, Number(it.unitPrice || 0)) * 100) / 100
          }))
        : []
    );
    resetPickerState();
    setQuoteModalError(null);
    setIsSubmittingQuote(false);
    isSubmittingQuoteRef.current = false;
    setIsModalOpen(true);
  };

  const filteredCustomersForSelect = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    const digits = q.replace(/\D/g, '');
    return customers.filter((c) => {
      if (!c) return false;
      const nameMatch = (c.name || '').toLowerCase().includes(q);
      const docMatch =
        (c.document || '').toLowerCase().includes(q) ||
        (digits.length >= 2 && (c.document || '').replace(/\D/g, '').includes(digits));
      const phoneMatch =
        (c.whatsapp || c.phone || '').toLowerCase().includes(q) ||
        (digits.length >= 2 && (c.whatsapp || c.phone || '').replace(/\D/g, '').includes(digits));
      return nameMatch || docMatch || phoneMatch || c.id === customerId;
    });
  }, [customers, customerSearch, customerId]);

  const handleSelectCustomer = (id: string) => {
    setCustomerId(id);
    const c = customers.find((cust) => cust.id === id);
    if (c) {
      setCustomerName((c.name || '').toUpperCase());
      setCustomerPhone(c.whatsapp || c.phone || '');
    }
  };

  const handleItemTypeChange = (type: 'peca' | 'servico' | 'avulso') => {
    setItemType(type);
    setServiceId('');
    setProductId('');
    setItemQty(1);
    setItemUnitPrice('');
  };

  const handleServiceChange = (id: string) => {
    setServiceId(id);
    const s = activeServices.find((srv) => srv.id === id) || services.find((srv) => srv.id === id);
    if (s) {
      setItemUnitPrice(Number(s.price || 0).toFixed(2));
      setItemQty(1);
    } else {
      setItemUnitPrice('');
    }
  };

  const handleProductChange = (id: string) => {
    setProductId(id);
    const p = physicalActiveProducts.find((prod) => prod.id === id);
    if (p) {
      setItemUnitPrice(Number(p.sellingPrice || 0).toFixed(2));
      setItemQty(1);
    } else {
      setItemUnitPrice('');
    }
  };

  const handleAddItem = () => {
    setQuoteModalError(null);
    if (itemType === 'servico' && serviceId) {
      const s = activeServices.find((srv) => srv.id === serviceId) || services.find((srv) => srv.id === serviceId);
      if (s) {
        const qty = Math.max(1, parseInt(String(itemQty), 10) || 1);
        const rawPrice = String(itemUnitPrice).trim();
        const parsedPrice = rawPrice ? parseFloat(rawPrice.replace(',', '.')) : s.price;
        const unitPrice = isNaN(parsedPrice) || parsedPrice < 0 ? Number(s.price || 0) : parsedPrice;
        const total = Math.round(qty * Math.round(unitPrice * 100)) / 100;

        const hasWarranty =
          s.defaultWarrantyDays !== undefined &&
          s.defaultWarrantyDays !== null &&
          !Number.isNaN(Number(s.defaultWarrantyDays));
        setItems((prev) => [
          ...prev,
          {
            id: `qit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            type: 'servico',
            description: (s.name || '').toUpperCase(),
            quantity: qty,
            unitPrice,
            ...(canViewReports && !hideRevenue && s.costPrice !== undefined ? { costPrice: Number(s.costPrice || 0) } : {}),
            ...(hasWarranty ? { warrantyDays: Math.max(0, Math.round(Number(s.defaultWarrantyDays))) } : {}),
            total,
            serviceId: s.id
          }
        ]);
        setServiceId('');
        setItemUnitPrice('');
        setItemQty(1);
      }
    } else if (itemType === 'peca' && productId) {
      const p = physicalActiveProducts.find((prod) => prod.id === productId);
      if (p) {
        const qty = Math.max(1, parseInt(String(itemQty), 10) || 1);
        const rawPrice = String(itemUnitPrice).trim();
        const parsedPrice = rawPrice ? parseFloat(rawPrice.replace(',', '.')) : p.sellingPrice;
        const unitPrice = isNaN(parsedPrice) || parsedPrice < 0 ? Number(p.sellingPrice || 0) : parsedPrice;
        const total = Math.round(qty * Math.round(unitPrice * 100)) / 100;

        const hasWarranty =
          p.warrantyDays !== undefined &&
          p.warrantyDays !== null &&
          !Number.isNaN(Number(p.warrantyDays));
        setItems((prev) => [
          ...prev,
          {
            id: `qit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            type: 'peca',
            description: (p.name || '').toUpperCase(),
            quantity: qty,
            unitPrice,
            ...(canViewReports && !hideRevenue && p.costPrice !== undefined ? { costPrice: Number(p.costPrice || 0) } : {}),
            ...(hasWarranty ? { warrantyDays: Math.max(0, Math.round(Number(p.warrantyDays))) } : {}),
            total,
            productId: p.id
          }
        ]);
        setProductId('');
        setItemUnitPrice('');
        setItemQty(1);
      }
    } else if (itemType === 'avulso') {
      const desc = customItemDesc.trim();
      if (!desc) {
        setQuoteModalError('Por favor, informe a descrição do item avulso.');
        return;
      }
      const price = parseFloat(String(customItemPrice).replace(',', '.'));
      if (!Number.isFinite(price) || price < 0) {
        setQuoteModalError('Por favor, informe um valor unitário válido para o item avulso.');
        return;
      }
      const canSetCustomCost = canViewReports && !hideRevenue && String(customItemCostPrice).trim() !== '';
      const parsedCost = parseFloat(String(customItemCostPrice).replace(',', '.'));
      const costPrice = canSetCustomCost && Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : undefined;
      const qty = Math.max(1, parseInt(String(itemQty), 10) || 1);
      const itemTotal = Math.round(qty * Math.round(price * 100)) / 100;

      const hasCustomWarranty =
        customItemWarrantyDays !== undefined &&
        customItemWarrantyDays !== null &&
        !Number.isNaN(Number(customItemWarrantyDays));
      setItems((prev) => [
        ...prev,
        {
          id: `qit-avulso-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: customItemCategory,
          description: `${desc.toUpperCase()} (AVULSO)`,
          quantity: qty,
          unitPrice: price,
          ...(costPrice !== undefined ? { costPrice } : {}),
          ...(hasCustomWarranty ? { warrantyDays: Math.max(0, Math.round(Number(customItemWarrantyDays))) } : {}),
          total: itemTotal,
          isCustom: true
        }
      ]);
      setCustomItemDesc('');
      setCustomItemPrice('');
      setCustomItemCostPrice('');
      setCustomItemWarrantyDays(undefined);
      setItemQty(1);
    }
  };

  const formFinancials = useMemo(
    () => calculateQuoteFinancialsCents(items, discount),
    [items, discount]
  );
  const subtotal = formFinancials.subtotal;
  const total = formFinancials.total;

  // Prévia de custos e margem apenas para usuários com permissão de relatórios e sem hideRevenue
  const formEstimatedCost = useMemo(() => {
    if (!canViewReports || hideRevenue) return 0;
    return items.reduce((acc, it) => {
      const qty = Math.max(1, Number(it?.quantity || 1));
      let unitCost = it?.costPrice;
      if (unitCost === undefined || unitCost === null) {
        if (it?.productId) {
          const p = products.find((prod) => prod.id === it.productId);
          unitCost = p?.costPrice ?? 0;
        } else if (it?.serviceId) {
          const s = services.find((srv) => srv.id === it.serviceId);
          unitCost = s?.costPrice ?? 0;
        } else {
          unitCost = 0;
        }
      }
      return acc + qty * Math.max(0, Number(unitCost || 0));
    }, 0);
  }, [items, products, services, canViewReports, hideRevenue]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageQuotes || isSubmittingQuoteRef.current || isSubmittingQuote) return;
    if (!customerName.trim() || items.length === 0) {
      setQuoteModalError('Informe o cliente e ao menos um item ou serviço no orçamento.');
      return;
    }
    if (!Number.isInteger(Number(validDays)) || Number(validDays) < 1) {
      setQuoteModalError('Informe uma validade válida (mínimo 1 dia).');
      return;
    }
    if (!Number.isFinite(Number(discount)) || Number(discount) < 0 || formFinancials.discountCents > formFinancials.subtotalCents) {
      setQuoteModalError('Informe um desconto válido entre zero e o subtotal do orçamento.');
      return;
    }

    isSubmittingQuoteRef.current = true;
    setIsSubmittingQuote(true);
    setQuoteModalError(null);
    try {
      const payload = buildQuoteEditablePayload({
        isEditing: Boolean(editingQuote),
        customerId,
        customerName,
        customerPhone,
        equipmentDesc,
        reportedIssue,
        items,
        discount,
        validDays,
        notes,
        canViewReports,
        hideRevenue,
        clientRequestId: !editingQuote ? createRequestKeyRef.current : undefined
      });

      if (editingQuote) {
        await onUpdateQuote(editingQuote.id, payload);
        setFeedbackBanner({
          type: 'success',
          message: `Orçamento #${editingQuote.number} atualizado com sucesso.`
        });
      } else {
        await onCreateQuote(payload);
        setFeedbackBanner({
          type: 'success',
          message: `Orçamento cadastrado para ${customerName.trim().toUpperCase()} com sucesso.`
        });
      }
      setIsModalOpen(false);
    } catch (err: any) {
      if (!editingQuote && err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        createRequestKeyRef.current = generateClientRequestId('orc-ui');
      }
      setQuoteModalError(formatStockApiError(err, 'Erro ao salvar orçamento.'));
    } finally {
      isSubmittingQuoteRef.current = false;
      setIsSubmittingQuote(false);
    }
  };

  const handleApproveQuote = async (quote: Quote) => {
    if (!canManageQuotes || approvingQuoteRef.current === quote.id || quote.status !== 'pendente') return;
    const links = resolveQuoteLinks(quote, workOrders, sales, customers);
    if (!links.canApprove) return;
    setPendingAction({ type: 'approve', quote });
  };

  const handleRejectQuote = (quote: Quote) => {
    if (!canManageQuotes || approvingQuoteRef.current === quote.id) return;
    const links = resolveQuoteLinks(quote, workOrders, sales, customers);
    if (!links.canReject) return;
    setPendingAction({ type: 'reject', quote });
  };

  const executeStatusTransition = async (quote: Quote, targetStatus: 'aprovado' | 'rejeitado') => {
    if (!canManageQuotes || approvingQuoteRef.current === quote.id) return;
    approvingQuoteRef.current = quote.id;
    setApprovingQuoteId(quote.id);
    setIsExecutingAction(true);
    setConversionError(null);
    setFeedbackBanner(null);
    try {
      await onUpdateQuote(quote.id, { status: targetStatus });
      setPendingAction(null);
      setFeedbackBanner({
        type: 'success',
        message:
          targetStatus === 'aprovado'
            ? `Orçamento #${quote.number} aprovado com sucesso.`
            : `Orçamento #${quote.number} marcado como rejeitado.`
      });
    } catch (err: any) {
      const fallback =
        targetStatus === 'aprovado'
          ? 'Não foi possível aprovar o orçamento.'
          : 'Não foi possível rejeitar o orçamento.';
      const msg = formatStockApiError(err, fallback);
      setConversionError(`Orçamento #${quote.number}: ${msg}`);
      setPendingAction(null);
    } finally {
      approvingQuoteRef.current = null;
      setApprovingQuoteId(null);
      setIsExecutingAction(false);
    }
  };

  const openAdminDeletePrompt = (quote: Quote, confirmApproved: boolean) => {
    if (!onDeleteQuote || !canManageQuotes) return;
    requestAdminConfirmation({
      title: 'Excluir Orçamento',
      itemDescription: `Orçamento #${quote.number} — ${quote.customerName}${confirmApproved ? ' (APROVADO - exclusão confirmada)' : ''}`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        try {
          await onDeleteQuote(quote.id, adminPassword, confirmApproved);
          setConversionError(null);
          if (detailQuote?.id === quote.id) setDetailQuote(null);
          setFeedbackBanner({
            type: 'success',
            message: `Orçamento #${quote.number} excluído com sucesso.`
          });
        } catch (err: any) {
          const msg = formatStockApiError(err, 'Não foi possível excluir o orçamento.');
          setConversionError(`Orçamento #${quote.number}: ${msg}`);
          throw err;
        }
      }
    });
  };

  const handleDeleteQuoteClick = (quote: Quote) => {
    if (!canManageQuotes || !onDeleteQuote) return;
    const links = resolveQuoteLinks(quote, workOrders, sales, customers);
    if (!links.canDelete) {
      setConversionError(`Orçamento #${quote.number}: Orçamentos já convertidos não podem ser excluídos.`);
      return;
    }
    if (quote.status === 'aprovado') {
      setPendingAction({ type: 'delete_approved_confirm', quote });
      return;
    }
    openAdminDeletePrompt(quote, false);
  };

  const openConvertDialog = (quote: Quote, target: 'os' | 'sale') => {
    if (target === 'os' && !canConvertToOS) return;
    if (target === 'sale' && (!canConvertToSale || !onConvertToSale)) return;
    const links = resolveQuoteLinks(quote, workOrders, sales, customers);
    if (links.isConverted) {
      setConversionError(`Orçamento #${quote.number}: Este orçamento já foi convertido e não pode ser convertido novamente.`);
      return;
    }
    if (quote.status === 'rejeitado') {
      setConversionError(`Orçamento #${quote.number}: Orçamentos rejeitados não podem ser convertidos.`);
      return;
    }
    if (quote.status !== 'aprovado') {
      setConversionError(`Orçamento #${quote.number}: Somente orçamentos com status "aprovado" podem ser convertidos.`);
      return;
    }

    setConvertConfirmExpired(false);
    setConvertPaymentMethod('');
    setConvertInstallments(1);
    setConvertReceivedAmount('');
    setConvertConfirmPaid(false);
    setConvertSellerId('');
    setConvertDialogError(null);
    setConversionError(null);
    if (target === 'os' && !convertRequestKeysRef.current[quote.id]) {
      convertRequestKeysRef.current[quote.id] = generateClientRequestId('quote-os');
    }
    if (target === 'sale' && !convertSaleRequestKeysRef.current[quote.id]) {
      convertSaleRequestKeysRef.current[quote.id] = generateClientRequestId('quote-sale');
    }
    setConvertDialog({ target, quote });
  };

  const handleConfirmConversionDialog = async () => {
    if (!convertDialog) return;
    const { target, quote } = convertDialog;
    if (convertingQuoteRef.current === quote.id) return;

    const links = resolveQuoteLinks(quote, workOrders, sales, customers);
    if (links.isConverted) {
      setConvertDialogError(`Orçamento #${quote.number}: Este orçamento já foi convertido.`);
      return;
    }
    if (quote.status !== 'aprovado') {
      setConvertDialogError(`Orçamento #${quote.number}: Somente orçamentos aprovados podem ser convertidos.`);
      return;
    }

    const validity = getQuoteValidityState(quote, Date.now(), links.isConverted);
    if (validity.isExpired && !convertConfirmExpired) {
      setConvertDialogError('Este orçamento está vencido. Marque a confirmação explícita de validade vencida para prosseguir.');
      return;
    }

    if (target === 'sale') {
      if (!onConvertToSale) return;
      if (!convertPaymentMethod) {
        setConvertDialogError('Selecione a forma de pagamento para converter o orçamento em venda.');
        return;
      }
      const quoteTotalCents = Math.max(0, Math.round(Number(quote.total || 0) * 100));
      let receivedAmountPayload: number | undefined = undefined;
      let changeAmountPayload = 0;

      if (convertPaymentMethod === 'dinheiro') {
        const rawRec = String(convertReceivedAmount).trim();
        if (!rawRec) {
          setConvertDialogError('Informe o valor recebido em dinheiro antes de concluir a venda.');
          return;
        }
        const parsedRec = parseFloat(rawRec.replace(',', '.'));
        if (!Number.isFinite(parsedRec) || parsedRec < 0) {
          setConvertDialogError('Informe um valor recebido válido.');
          return;
        }
        const recCents = Math.round(parsedRec * 100);
        if (recCents < quoteTotalCents) {
          setConvertDialogError(`Valor recebido (${formatQuoteCurrency(recCents / 100)}) é menor que o total (${formatQuoteCurrency(quoteTotalCents / 100)}).`);
          return;
        }
        receivedAmountPayload = recCents / 100;
        changeAmountPayload = (recCents - quoteTotalCents) / 100;
      } else if (convertPaymentMethod !== 'faturado' && convertConfirmPaid) {
        receivedAmountPayload = quoteTotalCents / 100;
      }

      if (!convertSaleRequestKeysRef.current[quote.id]) {
        convertSaleRequestKeysRef.current[quote.id] = generateClientRequestId('quote-sale');
      }
      const reqKey = convertSaleRequestKeysRef.current[quote.id];
      const sellerObj = convertSellerId ? sellers.find((sl) => sl && sl.id === convertSellerId) : null;

      convertingQuoteRef.current = quote.id;
      setConvertingQuoteId(quote.id);
      setConvertDialogError(null);
      setConversionError(null);
      try {
        const res = await onConvertToSale(quote.id, {
          clientRequestId: reqKey,
          confirmExpired: validity.isExpired ? convertConfirmExpired : false,
          paymentMethod: convertPaymentMethod,
          installments: convertPaymentMethod === 'credito' ? convertInstallments : 1,
          ...(receivedAmountPayload !== undefined ? { receivedAmount: receivedAmountPayload, changeAmount: changeAmountPayload } : {}),
          ...(sellerObj ? { sellerId: sellerObj.id, sellerName: sellerObj.name } : {})
        });
        delete convertSaleRequestKeysRef.current[quote.id];
        setConvertDialog(null);
        setLastConvertedOutcome({
          kind: 'sale',
          quoteNumber: quote.number,
          targetId: res?.sale?.id,
          targetNumber: res?.sale?.number
        });
        setFeedbackBanner({
          type: 'success',
          message: res?.sale?.number
            ? `Orçamento #${quote.number} convertido na Venda #${res.sale.number} com sucesso!`
            : `Orçamento #${quote.number} convertido em venda com sucesso!`
        });
      } catch (err: any) {
        if (
          err?.code === 'IDEMPOTENCY_KEY_CONFLICT' ||
          err?.code === 'QUOTE_ALREADY_CONVERTED' ||
          err?.code === 'QUOTE_NOT_APPROVED' ||
          err?.code === 'QUOTE_REJECTED'
        ) {
          delete convertSaleRequestKeysRef.current[quote.id];
        }
        const msg = formatStockApiError(err, 'Não foi possível converter o orçamento em venda.');
        setConvertDialogError(msg);
        setConversionError(`Orçamento #${quote.number}: ${msg}`);
      } finally {
        convertingQuoteRef.current = null;
        setConvertingQuoteId(null);
      }
      return;
    }

    if (!convertRequestKeysRef.current[quote.id]) {
      convertRequestKeysRef.current[quote.id] = generateClientRequestId('quote-os');
    }
    const reqKey = convertRequestKeysRef.current[quote.id];
    convertingQuoteRef.current = quote.id;
    setConvertingQuoteId(quote.id);
    setConvertDialogError(null);
    setConversionError(null);
    try {
      const res = await onConvertToOS(quote.id, reqKey, validity.isExpired ? convertConfirmExpired : false);
      delete convertRequestKeysRef.current[quote.id];
      setConvertDialog(null);
      setLastConvertedOutcome({
        kind: 'os',
        quoteNumber: quote.number,
        targetId: res?.workOrder?.id,
        targetNumber: res?.workOrder?.number
      });
      setFeedbackBanner({
        type: 'success',
        message: res?.workOrder?.number
          ? `Orçamento #${quote.number} convertido na OS #${res.workOrder.number} com sucesso!`
          : `Orçamento #${quote.number} convertido em Ordem de Serviço com sucesso!`
      });
    } catch (err: any) {
      if (
        err?.code === 'IDEMPOTENCY_KEY_CONFLICT' ||
        err?.code === 'QUOTE_ALREADY_CONVERTED' ||
        err?.code === 'QUOTE_NOT_APPROVED' ||
        err?.code === 'QUOTE_REJECTED'
      ) {
        delete convertRequestKeysRef.current[quote.id];
      }
      const msg = formatStockApiError(err, 'Não foi possível converter o orçamento em Ordem de Serviço.');
      setConvertDialogError(msg);
      setConversionError(`Orçamento #${quote.number}: ${msg}`);
    } finally {
      convertingQuoteRef.current = null;
      setConvertingQuoteId(null);
    }
  };

  const handleConvertQuote = async (quote: Quote) => {
    if (!canConvertToOS || convertingQuoteRef.current === quote.id) return;
    const links = resolveQuoteLinks(quote, workOrders, sales, customers);
    if (links.isConverted) {
      setConversionError(`Orçamento #${quote.number}: Este orçamento já foi convertido e não pode ser convertido novamente.`);
      return;
    }
    if (quote.status === 'rejeitado') {
      setConversionError(`Orçamento #${quote.number}: Orçamentos rejeitados não podem ser convertidos em Ordem de Serviço.`);
      return;
    }
    if (quote.status !== 'aprovado') {
      setConversionError(`Orçamento #${quote.number}: Somente orçamentos com status "aprovado" podem ser convertidos em Ordem de Serviço.`);
      return;
    }

    const parsedValidUntilMs = quote.validUntil ? Date.parse(quote.validUntil) : NaN;
    const isExpired = Number.isFinite(parsedValidUntilMs) && Date.now() > parsedValidUntilMs;
    if (!convertRequestKeysRef.current[quote.id]) {
      convertRequestKeysRef.current[quote.id] = generateClientRequestId('quote-os');
    }
    const reqKey = convertRequestKeysRef.current[quote.id];
    const confirmExpired = isExpired;

    convertingQuoteRef.current = quote.id;
    setConvertingQuoteId(quote.id);
    setConversionError(null);
    try {
      const res = await onConvertToOS(quote.id, reqKey, confirmExpired);
      delete convertRequestKeysRef.current[quote.id];
      setLastConvertedOutcome({
        kind: 'os',
        quoteNumber: quote.number,
        targetId: res?.workOrder?.id,
        targetNumber: res?.workOrder?.number
      });
      setFeedbackBanner({
        type: 'success',
        message: res?.workOrder?.number
          ? `Orçamento #${quote.number} convertido na OS #${res.workOrder.number} com sucesso!`
          : `Orçamento #${quote.number} convertido em Ordem de Serviço com sucesso!`
      });
    } catch (err: any) {
      if (err?.code === 'QUOTE_EXPIRED_CONFIRMATION_REQUIRED' && !confirmExpired) {
        openConvertDialog(quote, 'os');
        return;
      }
      if (
        err?.code === 'IDEMPOTENCY_KEY_CONFLICT' ||
        err?.code === 'QUOTE_ALREADY_CONVERTED' ||
        err?.code === 'QUOTE_NOT_APPROVED' ||
        err?.code === 'QUOTE_REJECTED'
      ) {
        delete convertRequestKeysRef.current[quote.id];
      }
      const msg = formatStockApiError(err, 'Não foi possível converter o orçamento em Ordem de Serviço.');
      setConversionError(`Orçamento #${quote.number}: ${msg}`);
    } finally {
      convertingQuoteRef.current = null;
      setConvertingQuoteId(null);
    }
  };

  const openWhatsAppReviewModal = (quote: Quote) => {
    const links = resolveQuoteLinks(quote, workOrders, sales, customers);
    const phone = quote.customerPhone || links.linkedCustomer?.whatsapp || links.linkedCustomer?.phone || '';
    const formatted = formatQuoteWhatsAppMessage(quote, storeSettings, links.customerDocument);
    setWhatsAppPreviewQuote(quote);
    setWhatsAppPhoneDraft(phone);
    setWhatsAppMessageDraft(formatted);
    setWhatsAppCopied(false);
    setWhatsAppError(null);
  };

  const handleCopyWhatsAppMessage = async () => {
    try {
      await navigator.clipboard.writeText(whatsAppMessageDraft);
      setWhatsAppCopied(true);
      setTimeout(() => setWhatsAppCopied(false), 2000);
    } catch {
      setWhatsAppError('Não foi possível copiar automaticamente. Selecione o texto manualmente.');
    }
  };

  const handleConfirmSendWhatsApp = () => {
    const digits = whatsAppPhoneDraft.replace(/\D/g, '');
    if (digits.length < 10) {
      setWhatsAppError('Informe um número de WhatsApp válido com DDD antes de abrir o aplicativo.');
      return;
    }
    setWhatsAppError(null);
    openWhatsAppWithText(whatsAppPhoneDraft, whatsAppMessageDraft);
  };

  const nowMs = Date.now();

  const metrics = useMemo(
    () => computeQuoteMetrics(quotes, workOrders, sales, nowMs),
    [quotes, workOrders, sales, nowMs]
  );

  const filteredQuotes = useMemo(
    () =>
      filterAndSortQuotes(
        quotes,
        {
          searchTerm,
          statusFilter,
          periodFilter,
          customStartDate,
          customEndDate,
          validityFilter,
          sortBy
        },
        { workOrders, sales, customers, nowMs }
      ),
    [quotes, searchTerm, statusFilter, periodFilter, customStartDate, customEndDate, validityFilter, sortBy, workOrders, sales, customers, nowMs]
  );

  const hasActiveFilters = Boolean(
    searchTerm.trim() ||
      statusFilter !== 'todos' ||
      periodFilter !== 'todos' ||
      validityFilter !== 'todas' ||
      sortBy !== 'recentes'
  );

  const clearAllFilters = () => {
    setSearchTerm('');
    setStatusFilter('todos');
    setPeriodFilter('todos');
    setCustomStartDate('');
    setCustomEndDate('');
    setValidityFilter('todas');
    setSortBy('recentes');
  };

  return (
    <div className="space-y-4">
      {/* Cabeçalho Padronizado */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-purple-600/20 text-purple-400 border border-purple-500/30 shrink-0">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl md:text-2xl font-black text-white tracking-tight">
                Orçamentos & Propostas
              </h1>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/25">
                {metrics.totalCount} {metrics.totalCount === 1 ? 'orçamento' : 'orçamentos'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Ciclo completo de propostas comerciais, aprovações, validade, impressão A4 e vínculos operacionais
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {canManageQuotes ? (
            <button
              type="button"
              onClick={openNewModal}
              className="w-full sm:w-auto h-10 flex items-center justify-center gap-2 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-600/30 transition shrink-0 active:scale-[0.98]"
            >
              <Plus className="w-4 h-4" />
              <span>Novo Orçamento</span>
            </button>
          ) : (
            <span className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-400 shrink-0">
              Somente consulta
            </span>
          )}
        </div>
      </div>

      {/* Painel de 6 Indicadores (KPIs) Clicáveis */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('todos');
            setValidityFilter('todas');
          }}
          className={`text-left rounded-xl p-3 border transition shadow-sm ${
            statusFilter === 'todos' && validityFilter === 'todas'
              ? 'bg-purple-500/15 border-purple-500/50'
              : 'bg-slate-900 border-slate-800 hover:border-slate-700'
          }`}
        >
          <span className="text-[11px] font-semibold text-slate-400 block">Total</span>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-xl font-black text-white">{metrics.totalCount}</span>
            <span className="text-[10px] font-mono text-slate-400 truncate">
              {hideRevenue ? 'R$ •••••' : formatQuoteCurrency(metrics.totalAmount)}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setValidityFilter('todas');
            setStatusFilter((prev) => (prev === 'pendente' ? 'todos' : 'pendente'));
          }}
          className={`text-left rounded-xl p-3 border transition shadow-sm ${
            statusFilter === 'pendente'
              ? 'bg-amber-500/15 border-amber-500/50'
              : 'bg-slate-900 border-slate-800 hover:border-slate-700'
          }`}
        >
          <span className="text-[11px] font-semibold text-slate-400 block">Pendentes</span>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-xl font-black text-amber-400">{metrics.pendingCount}</span>
            <span className="text-[10px] font-mono text-slate-400 truncate">
              {hideRevenue ? 'R$ •••••' : formatQuoteCurrency(metrics.pendingAmount)}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setValidityFilter('todas');
            setStatusFilter((prev) => (prev === 'aprovado' ? 'todos' : 'aprovado'));
          }}
          className={`text-left rounded-xl p-3 border transition shadow-sm ${
            statusFilter === 'aprovado'
              ? 'bg-emerald-500/15 border-emerald-500/50'
              : 'bg-slate-900 border-slate-800 hover:border-slate-700'
          }`}
        >
          <span className="text-[11px] font-semibold text-slate-400 block">Aprovados</span>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-xl font-black text-emerald-400">{metrics.approvedCount}</span>
            <span className="text-[10px] font-mono text-slate-400 truncate">
              {hideRevenue ? 'R$ •••••' : formatQuoteCurrency(metrics.approvedAmount)}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setValidityFilter('todas');
            setStatusFilter((prev) => (prev === 'rejeitado' ? 'todos' : 'rejeitado'));
          }}
          className={`text-left rounded-xl p-3 border transition shadow-sm ${
            statusFilter === 'rejeitado'
              ? 'bg-rose-500/15 border-rose-500/50'
              : 'bg-slate-900 border-slate-800 hover:border-slate-700'
          }`}
        >
          <span className="text-[11px] font-semibold text-slate-400 block">Rejeitados</span>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-xl font-black text-rose-400">{metrics.rejectedCount}</span>
            <span className="text-[10px] text-slate-500">Bloqueados</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('todos');
            setValidityFilter((prev) => (prev === 'vencidos' ? 'todas' : 'vencidos'));
          }}
          className={`text-left rounded-xl p-3 border transition shadow-sm ${
            validityFilter === 'vencidos'
              ? 'bg-orange-500/15 border-orange-500/50'
              : 'bg-slate-900 border-slate-800 hover:border-slate-700'
          }`}
          title="Orçamentos em aberto cujo prazo de validade já expirou (sem alterar status original)"
        >
          <span className="text-[11px] font-semibold text-slate-400 block">Vencidos</span>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-xl font-black text-orange-400">{metrics.expiredCount}</span>
            <span className="text-[10px] text-slate-500">Prazo expirado</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setValidityFilter('todas');
            setStatusFilter((prev) => (prev === 'convertido' ? 'todos' : 'convertido'));
          }}
          className={`text-left rounded-xl p-3 border transition shadow-sm ${
            statusFilter === 'convertido'
              ? 'bg-blue-500/15 border-blue-500/50'
              : 'bg-slate-900 border-slate-800 hover:border-slate-700'
          }`}
        >
          <span className="text-[11px] font-semibold text-slate-400 block">Convertidos</span>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-xl font-black text-blue-400">{metrics.convertedCount}</span>
            <span className="text-[10px] font-mono text-slate-400 truncate">
              {hideRevenue ? 'R$ •••••' : formatQuoteCurrency(metrics.convertedAmount)}
            </span>
          </div>
        </button>
      </div>

      {/* Feedback de sucesso / erro */}
      {feedbackBanner && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedbackBanner.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2 flex-wrap">
            {feedbackBanner.type === 'success' ? (
              <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{feedbackBanner.message}</span>
            {lastConvertedOutcome?.kind === 'os' && lastConvertedOutcome.targetId && onOpenWorkOrder && (
              <button
                type="button"
                onClick={() => onOpenWorkOrder(lastConvertedOutcome.targetId!)}
                className="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-bold text-[11px] inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Abrir OS #{lastConvertedOutcome.targetNumber || ''}</span>
              </button>
            )}
            {lastConvertedOutcome?.kind === 'sale' && onOpenSalesHistory && (
              <button
                type="button"
                onClick={() => onOpenSalesHistory()}
                className="px-2 py-0.5 rounded bg-teal-600 hover:bg-teal-500 text-white font-bold text-[11px] inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Ver Venda #{lastConvertedOutcome.targetNumber || ''} no PDV</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setFeedbackBanner(null);
              setLastConvertedOutcome(null);
            }}
            className="p-1 rounded hover:bg-black/20 shrink-0"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Erro de operação / conversão / exclusão */}
      {conversionError && (
        <div className="p-3.5 rounded-xl bg-rose-950 border border-rose-500 text-rose-100 text-xs font-medium flex items-start justify-between gap-3 shadow-lg">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{conversionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setConversionError(null)}
            className="text-rose-200 hover:text-white shrink-0"
            title="Fechar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Barra de Pesquisa, Filtros (Status, Período, Validade), Ordenação e Limpar Filtros */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-3 shadow-xl">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
          <div className="relative md:col-span-5">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por número, cliente, CPF/CNPJ, equipamento ou item..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-9 bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
            />
          </div>

          <div className="md:col-span-2 flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-xl px-2.5 h-9">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={periodFilter}
              onChange={(e) => setPeriodFilter(e.target.value as QuotePeriodFilter)}
              aria-label="Filtrar por período"
              className="bg-transparent text-xs text-slate-200 focus:outline-none w-full"
            >
              <option value="todos" className="bg-slate-900">Todo período</option>
              <option value="hoje" className="bg-slate-900">Hoje</option>
              <option value="7d" className="bg-slate-900">Últimos 7 dias</option>
              <option value="30d" className="bg-slate-900">Últimos 30 dias</option>
              <option value="mes" className="bg-slate-900">Este mês</option>
              <option value="personalizado" className="bg-slate-900">Personalizado</option>
            </select>
          </div>

          <div className="md:col-span-2 flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-xl px-2.5 h-9">
            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={validityFilter}
              onChange={(e) => setValidityFilter(e.target.value as QuoteValidityFilter)}
              aria-label="Filtrar por validade"
              className="bg-transparent text-xs text-slate-200 focus:outline-none w-full"
            >
              <option value="todas" className="bg-slate-900">Todas validades</option>
              <option value="validos" className="bg-slate-900">Dentro da validade</option>
              <option value="vencendo" className="bg-slate-900">Vencendo (≤ 3d)</option>
              <option value="vencidos" className="bg-slate-900">Vencidos</option>
            </select>
          </div>

          <div className="md:col-span-3 flex items-center gap-2">
            <div className="flex-1 flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-xl px-2.5 h-9 min-w-0">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as QuoteSortOption)}
                aria-label="Ordenar orçamentos"
                className="bg-transparent text-xs text-slate-200 focus:outline-none w-full"
              >
                <option value="recentes" className="bg-slate-900">Mais recentes</option>
                <option value="antigos" className="bg-slate-900">Mais antigos</option>
                <option value="maior_numero" className="bg-slate-900">Maior número</option>
                <option value="menor_numero" className="bg-slate-900">Menor número</option>
                <option value="maior_valor" className="bg-slate-900">Maior valor</option>
                <option value="menor_valor" className="bg-slate-900">Menor valor</option>
                <option value="vencimento_proximo" className="bg-slate-900">Vencimento próximo</option>
              </select>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="h-9 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold shrink-0 transition"
              >
                Limpar filtros
              </button>
            )}
          </div>
        </div>

        {periodFilter === 'personalizado' && (
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-slate-400 font-semibold">Período de criação:</span>
            <input
              type="date"
              value={customStartDate}
              onChange={(e) => setCustomStartDate(e.target.value)}
              aria-label="Data inicial"
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-white"
            />
            <span className="text-slate-500">até</span>
            <input
              type="date"
              value={customEndDate}
              onChange={(e) => setCustomEndDate(e.target.value)}
              aria-label="Data final"
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-white"
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 overflow-x-auto sm:overflow-visible sm:flex-wrap pb-1 sm:pb-0">
            {[
              { id: 'todos' as QuoteStatusFilter, label: `Todos (${metrics.totalCount})` },
              { id: 'pendente' as QuoteStatusFilter, label: `Pendentes (${metrics.pendingCount})` },
              { id: 'aprovado' as QuoteStatusFilter, label: `Aprovados (${metrics.approvedCount})` },
              { id: 'rejeitado' as QuoteStatusFilter, label: `Rejeitados (${metrics.rejectedCount})` },
              { id: 'convertido' as QuoteStatusFilter, label: `Convertidos (${metrics.convertedCount})` }
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition shrink-0 ${
                  statusFilter === pill.id
                    ? 'bg-purple-600/25 text-purple-200 border border-purple-500/40'
                    : 'text-slate-400 hover:text-white bg-slate-950 border border-slate-800/80'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <span className="text-[11px] text-slate-400">
            Exibindo <strong className="text-white">{filteredQuotes.length}</strong> de {metrics.totalCount}
          </span>
        </div>
      </div>

      {/* Tabela / Cards de Orçamentos */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-xl">
        {/* Tabela Desktop (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950/80 text-[10px] font-bold uppercase text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-2.5 w-14">Nº</th>
                <th className="py-2.5 px-2">Cliente</th>
                <th className="py-2.5 px-2">Equipamento</th>
                <th className="py-2.5 px-2 w-24">Validade</th>
                <th className="py-2.5 px-2 w-32">Status</th>
                <th className="py-2.5 px-2 text-right w-24">Total</th>
                <th className="py-2.5 px-2.5 text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-medium">
              {filteredQuotes.map((quote) => {
                const links = resolveQuoteLinks(quote, workOrders, sales, customers);
                const validity = getQuoteValidityState(quote, nowMs, links.isConverted);
                const statusMeta = QUOTE_STATUS_META[quote.status] || QUOTE_STATUS_META.pendente;

                return (
                  <tr key={quote.id} className="hover:bg-slate-800/40 transition">
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setDetailQuote(quote)}
                        className="font-mono font-bold text-purple-300 hover:text-purple-200 hover:underline"
                        title="Ver detalhes do orçamento"
                      >
                        #{quote.number}
                      </button>
                    </td>
                    <td className="py-2 px-2 max-w-[145px]">
                      <span className="font-semibold text-white block truncate text-[11px]" title={quote.customerName}>
                        {quote.customerName}
                      </span>
                      <span className="text-[10px] text-slate-400 block truncate">
                        {links.customerDocument || quote.customerPhone || 'Sem contato'}
                      </span>
                    </td>
                    <td className="py-2 px-2 max-w-[155px]">
                      <span className="block truncate text-slate-200 text-[11px]" title={quote.equipmentDesc}>
                        {quote.equipmentDesc || 'Não informado'}
                      </span>
                      <span className="text-[10px] text-slate-500 block truncate">
                        {Array.isArray(quote.items) ? `${quote.items.length} ${quote.items.length === 1 ? 'item' : 'itens'}` : '0 itens'}
                      </span>
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap">
                      <span className="block text-[11px] text-slate-300">
                        {formatQuoteDate(quote.validUntil)} ({quote.validDays}d)
                      </span>
                      <span
                        className={`inline-block text-[10px] font-semibold ${
                          validity.isExpired
                            ? 'text-rose-400'
                            : validity.isExpiringSoon
                            ? 'text-amber-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {validity.badgeLabel}
                      </span>
                    </td>
                    <td className="py-2 px-2">
                      <div className="flex flex-col items-start gap-1">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${statusMeta.badgeClass}`}>
                            {statusMeta.label}
                          </span>
                          {validity.isExpired && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-orange-500/20 text-orange-300 border border-orange-500/30">
                              Vencido
                            </span>
                          )}
                        </div>
                        {links.linkedWorkOrder ? (
                          onOpenWorkOrder ? (
                            <button
                              type="button"
                              onClick={() => onOpenWorkOrder(links.linkedWorkOrder!.id)}
                              className="text-[10px] text-blue-300 hover:text-blue-200 flex items-center gap-1 font-semibold whitespace-nowrap"
                              title="Abrir OS vinculada"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>OS #{links.linkedWorkOrder.number}</span>
                            </button>
                          ) : (
                            <span className="text-[10px] text-blue-300 flex items-center gap-1 whitespace-nowrap">
                              <Link2 className="w-3 h-3" />
                              <span>OS #{links.linkedWorkOrder.number}</span>
                            </span>
                          )
                        ) : links.linkedSale ? (
                          onOpenSalesHistory ? (
                            <button
                              type="button"
                              onClick={() => onOpenSalesHistory()}
                              className="text-[10px] text-teal-300 hover:text-teal-200 flex items-center gap-1 font-semibold whitespace-nowrap"
                              title="Ver venda no Histórico do PDV"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>Venda #{links.linkedSale.number}</span>
                            </button>
                          ) : (
                            <span className="text-[10px] text-teal-300 flex items-center gap-1 whitespace-nowrap">
                              <Link2 className="w-3 h-3" />
                              <span>Venda #{links.linkedSale.number}</span>
                            </span>
                          )
                        ) : null}
                      </div>
                    </td>
                    <td className="py-2 px-2 text-right font-mono font-bold text-white whitespace-nowrap text-[11px]">
                      <span>{formatQuoteCurrency(quote.total)}</span>
                      {Number(quote.discount || 0) > 0 && (
                        <span className="block text-[9px] text-emerald-400 font-normal">
                          -{formatQuoteCurrency(quote.discount)}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-center whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => setDetailQuote(quote)}
                          className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                          title="Visualizar detalhes e vínculos"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>

                        {canManageQuotes && links.canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditModal(quote)}
                            className="p-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 transition"
                            title="Editar orçamento"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {canManageQuotes && links.canApprove && (
                          <button
                            type="button"
                            disabled={approvingQuoteId === quote.id}
                            onClick={() => handleApproveQuote(quote)}
                            className="px-1.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-[10px] flex items-center gap-1 shadow-sm transition"
                            title="Aprovar Orçamento"
                          >
                            <CheckCircle className="w-3 h-3" />
                            <span>{approvingQuoteId === quote.id ? '...' : 'Aprovar'}</span>
                          </button>
                        )}

                        {canManageQuotes && quote.status === 'pendente' && links.canReject && (
                          <button
                            type="button"
                            disabled={approvingQuoteId === quote.id}
                            onClick={() => handleRejectQuote(quote)}
                            className="p-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 transition"
                            title="Rejeitar Orçamento"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {quote.status === 'aprovado' && canConvertToOS && !links.isConverted && (
                          <button
                            type="button"
                            disabled={convertingQuoteId === quote.id}
                            onClick={() => openConvertDialog(quote, 'os')}
                            className="px-1.5 py-1 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-[10px] flex items-center gap-1 shadow-sm transition"
                            title="Converter em Ordem de Serviço"
                          >
                            <Wrench className="w-3 h-3" />
                            <span>{convertingQuoteId === quote.id ? '...' : 'OS'}</span>
                          </button>
                        )}

                        {quote.status === 'aprovado' && canConvertToSale && onConvertToSale && !links.isConverted && (
                          <button
                            type="button"
                            disabled={convertingQuoteId === quote.id}
                            onClick={() => openConvertDialog(quote, 'sale')}
                            className="px-1.5 py-1 rounded bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white font-bold text-[10px] flex items-center gap-1 shadow-sm transition"
                            title="Converter em Venda no PDV"
                          >
                            <ShoppingCart className="w-3 h-3" />
                            <span>Venda</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openWhatsAppReviewModal(quote)}
                          className="p-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 transition"
                          title="Preparar e enviar no WhatsApp"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onPrintQuote(quote)}
                          className="p-1 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 text-purple-400 transition"
                          title="Imprimir Proposta A4"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>

                        {canManageQuotes && onDeleteQuote && links.canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteQuoteClick(quote)}
                            className="p-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 transition"
                            title="Excluir orçamento"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredQuotes.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    {hasActiveFilters
                      ? 'Nenhum orçamento encontrado com os filtros aplicados.'
                      : 'Nenhum orçamento cadastrado.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Cards Mobile (< md) */}
        <div className="md:hidden app-mobile-record-list p-2.5 space-y-2.5">
          {filteredQuotes.length === 0 ? (
            <div className="text-center py-8 text-slate-500 text-xs">
              {hasActiveFilters
                ? 'Nenhum orçamento encontrado com os filtros aplicados.'
                : 'Nenhum orçamento cadastrado.'}
            </div>
          ) : (
            filteredQuotes.map((quote) => {
              const links = resolveQuoteLinks(quote, workOrders, sales, customers);
              const validity = getQuoteValidityState(quote, nowMs, links.isConverted);
              const statusMeta = QUOTE_STATUS_META[quote.status] || QUOTE_STATUS_META.pendente;

              return (
                <div key={quote.id} className="app-mobile-record-card bg-slate-950/70 border border-slate-800/80 rounded-xl p-3 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setDetailQuote(quote)}
                          className="font-mono font-bold text-purple-400 text-sm"
                        >
                          #{quote.number}
                        </button>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${statusMeta.badgeClass}`}>
                          {statusMeta.label}
                        </span>
                        {validity.isExpired && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-orange-500/20 text-orange-300 border border-orange-500/30">
                            Vencido
                          </span>
                        )}
                      </div>
                      <h4 className="font-bold text-white text-sm mt-1 truncate">{quote.customerName}</h4>
                      {(links.customerDocument || quote.customerPhone) && (
                        <span className="text-[11px] text-slate-400 block truncate">
                          {links.customerDocument ? `${links.customerDocument} • ` : ''}
                          {quote.customerPhone}
                        </span>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-mono font-black text-white text-sm block">
                        {formatQuoteCurrency(quote.total)}
                      </span>
                      <span className="text-[10px] text-slate-400 block">
                        Val: {formatQuoteDate(quote.validUntil)}
                      </span>
                    </div>
                  </div>

                  {quote.equipmentDesc && (
                    <p className="text-xs text-slate-300 bg-slate-900/60 p-2 rounded-lg border border-slate-800/60 line-clamp-2">
                      <strong className="text-slate-400 font-medium">Equipamento: </strong>
                      {quote.equipmentDesc}
                    </p>
                  )}

                  {links.isConverted && (
                    <div className="text-[11px] text-blue-300 bg-blue-500/10 border border-blue-500/20 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1 font-semibold">
                        <Link2 className="w-3.5 h-3.5" />
                        {links.situationLabel}
                      </span>
                      {links.linkedWorkOrder && onOpenWorkOrder && (
                        <button
                          type="button"
                          onClick={() => onOpenWorkOrder(links.linkedWorkOrder!.id)}
                          className="text-blue-200 underline font-bold"
                        >
                          Abrir OS
                        </button>
                      )}
                      {links.linkedSale && onOpenSalesHistory && (
                        <button
                          type="button"
                          onClick={() => onOpenSalesHistory()}
                          className="text-teal-200 underline font-bold"
                        >
                          Ver Venda
                        </button>
                      )}
                    </div>
                  )}

                  {/* Ações Touch-Friendly */}
                  <div className="flex items-center gap-1.5 pt-2 border-t border-slate-800/80 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setDetailQuote(quote)}
                      className="py-2 px-2.5 rounded-lg bg-slate-800 text-slate-200 font-semibold text-xs flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Detalhes</span>
                    </button>

                    {canManageQuotes && links.canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal(quote)}
                        className="py-2 px-2.5 rounded-lg bg-indigo-500/15 text-indigo-300 font-semibold text-xs flex items-center gap-1"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Editar</span>
                      </button>
                    )}

                    {canManageQuotes && links.canApprove && (
                      <button
                        type="button"
                        disabled={approvingQuoteId === quote.id}
                        onClick={() => handleApproveQuote(quote)}
                        className="flex-1 py-2 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-1"
                      >
                        <CheckCircle className="w-3.5 h-3.5" />
                        <span>Aprovar</span>
                      </button>
                    )}

                    {canManageQuotes && quote.status === 'pendente' && links.canReject && (
                      <button
                        type="button"
                        disabled={approvingQuoteId === quote.id}
                        onClick={() => handleRejectQuote(quote)}
                        className="py-2 px-2.5 rounded-lg bg-rose-500/15 text-rose-300 font-semibold text-xs flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Rejeitar</span>
                      </button>
                    )}

                    {quote.status === 'aprovado' && canConvertToOS && !links.isConverted && (
                      <button
                        type="button"
                        disabled={convertingQuoteId === quote.id}
                        onClick={() => openConvertDialog(quote, 'os')}
                        className="flex-1 py-2 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-1"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Gerar OS</span>
                      </button>
                    )}

                    {quote.status === 'aprovado' && canConvertToSale && onConvertToSale && !links.isConverted && (
                      <button
                        type="button"
                        disabled={convertingQuoteId === quote.id}
                        onClick={() => openConvertDialog(quote, 'sale')}
                        className="flex-1 py-2 px-2.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-1"
                      >
                        <ShoppingCart className="w-3.5 h-3.5" />
                        <span>Gerar Venda</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openWhatsAppReviewModal(quote)}
                      className="p-2 rounded-lg bg-emerald-500/15 text-emerald-400"
                      title="WhatsApp"
                    >
                      <MessageSquare className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onPrintQuote(quote)}
                      className="p-2 rounded-lg bg-purple-500/15 text-purple-400"
                      title="Imprimir A4"
                    >
                      <Printer className="w-4 h-4" />
                    </button>

                    {canManageQuotes && onDeleteQuote && links.canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDeleteQuoteClick(quote)}
                        className="p-2 rounded-lg bg-rose-500/10 text-rose-400"
                        title="Excluir"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Modal de Visualização Detalhada (com Histórico, Vínculos e Conversão) */}
      {activeDetailQuote && (() => {
        const q = activeDetailQuote;
        const links = resolveQuoteLinks(q, workOrders, sales, customers);
        const validity = getQuoteValidityState(q, nowMs, links.isConverted);
        const statusMeta = QUOTE_STATUS_META[q.status] || QUOTE_STATUS_META.pendente;
        const qItems = Array.isArray(q.items) ? q.items : [];
        const canSeeCostsAndMargin = canViewReports && !hideRevenue;
        const detailCost = canSeeCostsAndMargin
          ? qItems.reduce((acc, it) => acc + Math.max(1, Number(it.quantity || 1)) * Math.max(0, Number(it.costPrice || 0)), 0)
          : 0;
        const detailProfit = Number(q.total || 0) - detailCost;
        const detailMarginPct = Number(q.total || 0) > 0 ? (detailProfit / Number(q.total)) * 100 : 0;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDetailQuote(null);
            }}
          >
            <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
              <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <FileSpreadsheet className="w-5 h-5 text-purple-400 shrink-0" />
                  <h3 className="text-sm font-bold text-white">Orçamento #{q.number}</h3>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${statusMeta.badgeClass}`}>
                    {statusMeta.label}
                  </span>
                  {validity.isExpired && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-orange-500/20 text-orange-300 border border-orange-500/30">
                      Vencido (status preservado)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setDetailQuote(null)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
                  aria-label="Fechar detalhes"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-1">
                    <span className="text-[10px] font-bold uppercase text-purple-400 block">Dados do Cliente & Demanda</span>
                    <p className="text-white font-bold text-sm">{q.customerName}</p>
                    {links.customerDocument && (
                      <p className="text-slate-300"><strong>CPF/CNPJ:</strong> {links.customerDocument}</p>
                    )}
                    <p className="text-slate-300"><strong>WhatsApp / Fone:</strong> {q.customerPhone || 'Não informado'}</p>
                    <p className="text-slate-300"><strong>Equipamento:</strong> {q.equipmentDesc || 'Não informado'}</p>
                    {q.reportedIssue && (
                      <p className="text-slate-300"><strong>Problema relatado:</strong> {q.reportedIssue}</p>
                    )}
                  </div>

                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
                    <span className="text-[10px] font-bold uppercase text-blue-400 block">
                      Histórico, Vínculos e Situação de Conversão
                    </span>
                    <p className="text-slate-300"><strong>Criado em:</strong> {formatQuoteDateTime(q.createdAt)}</p>
                    {q.updatedAt && (
                      <p className="text-slate-300"><strong>Última atualização:</strong> {formatQuoteDateTime(q.updatedAt)}</p>
                    )}
                    <p className="text-slate-300">
                      <strong>Validade:</strong> {q.validDays} dias (até {formatQuoteDate(q.validUntil)}) —{' '}
                      <span className={validity.isExpired ? 'text-rose-400 font-bold' : 'text-emerald-400 font-semibold'}>
                        {validity.badgeLabel}
                      </span>
                    </p>
                    <p className="text-slate-200">
                      <strong>Situação de conversão:</strong> {links.situationLabel}
                    </p>
                    {q.convertedAt && (
                      <p className="text-slate-300"><strong>Convertido em:</strong> {formatQuoteDateTime(q.convertedAt)}</p>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      {links.linkedWorkOrder && (
                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenWorkOrder) {
                              setDetailQuote(null);
                              onOpenWorkOrder(links.linkedWorkOrder!.id);
                            }
                          }}
                          disabled={!onOpenWorkOrder}
                          className="px-2.5 py-1 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-300 font-bold text-[11px] flex items-center gap-1 disabled:opacity-70"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>OS #{links.linkedWorkOrder.number} ({links.linkedWorkOrder.status})</span>
                        </button>
                      )}
                      {links.linkedSale && (
                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenSalesHistory) {
                              setDetailQuote(null);
                              onOpenSalesHistory();
                            }
                          }}
                          disabled={!onOpenSalesHistory}
                          className="px-2.5 py-1 rounded-lg bg-teal-600/20 border border-teal-500/40 text-teal-300 font-bold text-[11px] flex items-center gap-1 disabled:opacity-70"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Venda #{links.linkedSale.number} ({links.linkedSale.status})</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Tabela de Itens do Orçamento */}
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-slate-800 bg-slate-950 flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase text-purple-400">Itens e Serviços da Proposta</span>
                    <span className="text-[11px] text-slate-400">{qItems.length} itens</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs text-slate-300">
                      <thead className="bg-slate-900/80 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="py-2 px-3">Tipo</th>
                          <th className="py-2 px-3">Descrição</th>
                          <th className="py-2 px-3 text-center">Garantia</th>
                          <th className="py-2 px-3 text-center">Qtd</th>
                          <th className="py-2 px-3 text-right">Vl. Unit.</th>
                          {canSeeCostsAndMargin && <th className="py-2 px-3 text-right text-amber-300">Custo Unit.</th>}
                          <th className="py-2 px-3 text-right">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {qItems.map((it, idx) => (
                          <tr key={it.id || idx}>
                            <td className="py-2 px-3 uppercase text-[10px] font-bold text-slate-400">
                              {it.type === 'peca' ? 'Peça' : 'Serviço'}
                            </td>
                            <td className="py-2 px-3 text-white font-medium">{it.description}</td>
                            <td className="py-2 px-3 text-center text-[10px]">
                              {formatWarrantyShortOptional(resolveItemWarrantyDaysOptional(it, products, services))}
                            </td>
                            <td className="py-2 px-3 text-center">{it.quantity}</td>
                            <td className="py-2 px-3 text-right font-mono">{formatQuoteCurrency(it.unitPrice)}</td>
                            {canSeeCostsAndMargin && (
                              <td className="py-2 px-3 text-right font-mono text-amber-300">
                                {formatQuoteCurrency(it.costPrice || 0)}
                              </td>
                            )}
                            <td className="py-2 px-3 text-right font-mono font-bold text-white">
                              {formatQuoteCurrency(it.total)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Totais e Margem (apenas para reports sem hideRevenue) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                      Observações e Condições
                    </span>
                    <p className="text-slate-300 whitespace-pre-wrap">
                      {q.notes || 'Nenhuma observação registrada.'}
                    </p>
                  </div>

                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
                    <div className="flex justify-between text-slate-400">
                      <span>Subtotal:</span>
                      <span className="font-mono text-white">{formatQuoteCurrency(q.subtotal)}</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Desconto:</span>
                      <span className="font-mono text-emerald-400">- {formatQuoteCurrency(q.discount)}</span>
                    </div>
                    <div className="flex justify-between text-sm font-black text-purple-300 pt-1.5 border-t border-slate-800">
                      <span>TOTAL DA PROPOSTA:</span>
                      <span className="font-mono">{formatQuoteCurrency(q.total)}</span>
                    </div>
                    {canSeeCostsAndMargin && (
                      <div className="pt-2 mt-1 border-t border-slate-800/80 text-[11px] flex justify-between text-amber-300">
                        <span>Custo estimado: {formatQuoteCurrency(detailCost)}</span>
                        <span>Margem: {formatQuoteCurrency(detailProfit)} ({detailMarginPct.toFixed(1)}%)</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="p-4 bg-slate-950 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPrintQuote(q)}
                    className="px-3 py-2 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 font-bold text-xs flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Imprimir A4</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openWhatsAppReviewModal(q)}
                    className="px-3 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-bold text-xs flex items-center gap-1.5"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Revisar WhatsApp</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canManageQuotes && links.canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setDetailQuote(null);
                        openEditModal(q);
                      }}
                      className="px-3 py-2 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 font-bold text-xs flex items-center gap-1.5"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Editar</span>
                    </button>
                  )}
                  {canManageQuotes && links.canApprove && (
                    <button
                      type="button"
                      onClick={() => handleApproveQuote(q)}
                      className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5"
                    >
                      <CheckCircle className="w-3.5 h-3.5" />
                      <span>Aprovar</span>
                    </button>
                  )}
                  {canManageQuotes && q.status === 'pendente' && links.canReject && (
                    <button
                      type="button"
                      onClick={() => handleRejectQuote(q)}
                      className="px-3 py-2 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 font-bold text-xs flex items-center gap-1.5"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Rejeitar</span>
                    </button>
                  )}
                  {q.status === 'aprovado' && canConvertToOS && !links.isConverted && (
                    <button
                      type="button"
                      disabled={convertingQuoteId === q.id}
                      onClick={() => openConvertDialog(q, 'os')}
                      className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>Gerar OS</span>
                    </button>
                  )}
                  {q.status === 'aprovado' && canConvertToSale && onConvertToSale && !links.isConverted && (
                    <button
                      type="button"
                      disabled={convertingQuoteId === q.id}
                      onClick={() => openConvertDialog(q, 'sale')}
                      className="px-3 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>Gerar Venda</span>
                    </button>
                  )}
                  {canManageQuotes && onDeleteQuote && links.canDelete && (
                    <button
                      type="button"
                      onClick={() => handleDeleteQuoteClick(q)}
                      className="px-3 py-2 rounded-lg bg-rose-600/15 hover:bg-rose-600/25 text-rose-400 font-bold text-xs flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDetailQuote(null)}
                    className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal de Revisão de Mensagem para WhatsApp */}
      {whatsAppPreviewQuote && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setWhatsAppPreviewQuote(null);
          }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Revisar Mensagem WhatsApp — Orçamento #{whatsAppPreviewQuote.number}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Confira e ajuste o texto antes de abrir o envio no WhatsApp
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWhatsAppPreviewQuote(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3 text-xs">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Telefone / WhatsApp de destino (com DDD)
                </label>
                <input
                  type="text"
                  value={whatsAppPhoneDraft}
                  onChange={(e) => setWhatsAppPhoneDraft(e.target.value)}
                  placeholder="(11) 99999-9999"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Mensagem preparada para envio
                </label>
                <textarea
                  rows={12}
                  value={whatsAppMessageDraft}
                  onChange={(e) => setWhatsAppMessageDraft(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-3 text-xs text-slate-100 font-mono leading-relaxed"
                />
              </div>

              {whatsAppError && (
                <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{whatsAppError}</span>
                </div>
              )}
            </div>

            <div className="p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={handleCopyWhatsAppMessage}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5"
              >
                {whatsAppCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{whatsAppCopied ? 'Mensagem copiada' : 'Copiar Mensagem'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setWhatsAppPreviewQuote(null)}
                  className="px-3 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSendWhatsApp}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Abrir WhatsApp</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmação (Aprovação / Rejeição / Confirmação de Exclusão de Aprovado) */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isExecutingAction) setPendingAction(null);
          }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`p-2.5 rounded-xl border shrink-0 ${
                  pendingAction.type === 'approve'
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                    : pendingAction.type === 'reject'
                    ? 'bg-rose-500/15 border-rose-500/30 text-rose-400'
                    : 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                }`}
              >
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">
                  {pendingAction.type === 'approve'
                    ? `Aprovar Orçamento #${pendingAction.quote.number}`
                    : pendingAction.type === 'reject'
                    ? `Rejeitar Orçamento #${pendingAction.quote.number}`
                    : `Excluir Orçamento Aprovado #${pendingAction.quote.number}`}
                </h3>
                <p className="text-xs text-slate-300 mt-1">
                  {pendingAction.type === 'approve' &&
                    `Confirma a aprovação comercial do orçamento de ${pendingAction.quote.customerName} no valor de ${formatQuoteCurrency(pendingAction.quote.total)}?`}
                  {pendingAction.type === 'reject' &&
                    `Confirma a rejeição do orçamento de ${pendingAction.quote.customerName}? Orçamentos rejeitados não podem ser convertidos em OS ou venda.`}
                  {pendingAction.type === 'delete_approved_confirm' &&
                    `Este orçamento de ${pendingAction.quote.customerName} está APROVADO. Confirma explicitamente que deseja prosseguir para a autorização de administrador para excluí-lo?`}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isExecutingAction}
                onClick={() => setPendingAction(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isExecutingAction}
                onClick={() => {
                  const act = pendingAction;
                  if (act.type === 'approve') {
                    executeStatusTransition(act.quote, 'aprovado');
                  } else if (act.type === 'reject') {
                    executeStatusTransition(act.quote, 'rejeitado');
                  } else {
                    setPendingAction(null);
                    openAdminDeletePrompt(act.quote, true);
                  }
                }}
                className={`px-4 py-2 rounded-lg text-white text-xs font-bold disabled:opacity-50 ${
                  pendingAction.type === 'approve'
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-rose-600 hover:bg-rose-500'
                }`}
              >
                {isExecutingAction
                  ? 'Processando...'
                  : pendingAction.type === 'approve'
                  ? 'Confirmar Aprovação'
                  : pendingAction.type === 'reject'
                  ? 'Confirmar Rejeição'
                  : 'Sim, confirmar exclusão de aprovado'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Conversão do Orçamento (Destino: Ordem de Serviço ou Venda PDV) */}
      {convertDialog && (() => {
        const { target, quote } = convertDialog;
        const isSale = target === 'sale';
        const validity = getQuoteValidityState(quote, nowMs, false);
        const qItems = Array.isArray(quote.items) ? quote.items : [];
        const physicalItemsCount = qItems.filter((it) => it && !it.isCustom && it.productId).length;
        const serviceOrCustomCount = qItems.length - physicalItemsCount;
        const quoteTotalCents = Math.max(0, Math.round(Number(quote.total || 0) * 100));
        const parsedCash = parseFloat(String(convertReceivedAmount).replace(',', '.'));
        const cashCents = Number.isFinite(parsedCash) && parsedCash >= 0 ? Math.round(parsedCash * 100) : 0;
        const cashChangeCents = Math.max(0, cashCents - quoteTotalCents);
        const isBusy = convertingQuoteId === quote.id;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isBusy) setConvertDialog(null);
            }}
          >
            <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
              <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className={`p-2 rounded-xl border ${isSale ? 'bg-teal-500/15 border-teal-500/30 text-teal-400' : 'bg-blue-500/15 border-blue-500/30 text-blue-400'}`}>
                    {isSale ? <ShoppingCart className="w-5 h-5" /> : <Wrench className="w-5 h-5" />}
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      {isSale
                        ? `Converter Orçamento #${quote.number} em Venda (PDV)`
                        : `Converter Orçamento #${quote.number} em Ordem de Serviço`}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {quote.customerName} • Total: {formatQuoteCurrency(quote.total)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConvertDialog(null)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white disabled:opacity-50"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-3.5 text-xs">
                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1">
                  <p className="text-slate-300">
                    <strong>Destino da conversão:</strong>{' '}
                    <span className={isSale ? 'text-teal-300 font-bold' : 'text-blue-300 font-bold'}>
                      {isSale ? 'Nova Venda no PDV (vinculada permanentemente)' : 'Nova Ordem de Serviço aprovada (vinculada permanentemente)'}
                    </span>
                  </p>
                  <p className="text-slate-400">
                    <strong>Composição:</strong> {qItems.length} {qItems.length === 1 ? 'item' : 'itens'} (
                    {physicalItemsCount} {physicalItemsCount === 1 ? 'peça/produto com baixa física' : 'peças/produtos com baixa física'} e{' '}
                    {serviceOrCustomCount} {serviceOrCustomCount === 1 ? 'serviço/avulso sem movimentação de estoque' : 'serviços/avulsos sem movimentação de estoque'}).
                  </p>
                </div>

                {validity.isExpired && (
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-orange-500/15 border border-orange-500/40 text-orange-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={convertConfirmExpired}
                      onChange={(e) => setConvertConfirmExpired(e.target.checked)}
                      className="mt-0.5 rounded border-orange-400"
                    />
                    <span>
                      <strong>Orçamento vencido em {formatQuoteDate(quote.validUntil)}:</strong>{' '}
                      confirmo explicitamente a conversão mesmo com a validade expirada.
                    </span>
                  </label>
                )}

                {isSale && (
                  <div className="space-y-3 p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
                    <div>
                      <label className="text-[11px] font-bold text-slate-300 block mb-1">
                        Forma de Pagamento *
                      </label>
                      <select
                        value={convertPaymentMethod}
                        onChange={(e) => {
                          setConvertPaymentMethod(e.target.value as any);
                          setConvertInstallments(1);
                          setConvertReceivedAmount('');
                          setConvertConfirmPaid(false);
                          setConvertDialogError(null);
                        }}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                      >
                        <option value="">Selecione a forma de pagamento...</option>
                        <option value="pix">PIX</option>
                        <option value="debito">Cartão de Débito</option>
                        <option value="credito">Cartão de Crédito</option>
                        <option value="dinheiro">Dinheiro</option>
                        <option value="faturado">Faturado (A Prazo)</option>
                      </select>
                    </div>

                    {convertPaymentMethod === 'credito' && (
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">Parcelas (Cartão de Crédito)</label>
                        <select
                          value={convertInstallments}
                          onChange={(e) => setConvertInstallments(parseInt(e.target.value, 10) || 1)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                        >
                          {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => (
                            <option key={n} value={n}>
                              {n}x {n === 1 ? 'à vista' : `de ${formatQuoteCurrency(Number(quote.total || 0) / n)}`}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {convertPaymentMethod === 'dinheiro' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] font-bold text-slate-300 block mb-1">
                            Valor Recebido em Dinheiro (R$) *
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder="0,00"
                            value={convertReceivedAmount}
                            onChange={(e) => setConvertReceivedAmount(e.target.value)}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-slate-400 block mb-1">Troco Calculado</label>
                          <div className="p-2 rounded-lg bg-slate-900 border border-slate-800 font-mono font-bold text-emerald-400">
                            {formatQuoteCurrency(cashChangeCents / 100)}
                          </div>
                        </div>
                      </div>
                    )}

                    {(convertPaymentMethod === 'pix' || convertPaymentMethod === 'debito' || convertPaymentMethod === 'credito') && (
                      <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-900 border border-slate-700/80 text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={convertConfirmPaid}
                          onChange={(e) => setConvertConfirmPaid(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>
                          Confirmar pagamento integral já recebido no valor de{' '}
                          <strong>{formatQuoteCurrency(quote.total)}</strong> (desmarcado = registrar com pagamento pendente de confirmação).
                        </span>
                      </label>
                    )}

                    {convertPaymentMethod === 'faturado' && (
                      <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-[11px]">
                        Venda faturada será registrada com <strong>pagamento pendente</strong> (R$ 0,00 recebido no ato).
                      </div>
                    )}

                    {sellers.length > 0 && (
                      <div>
                        <label className="text-[11px] text-slate-400 block mb-1">Vendedor (Opcional)</label>
                        <select
                          value={convertSellerId}
                          onChange={(e) => setConvertSellerId(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                        >
                          <option value="">Sem vendedor específico</option>
                          {sellers
                            .filter((sl) => sl && sl.active !== false)
                            .map((sl) => (
                              <option key={sl.id} value={sl.id}>
                                {sl.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {convertDialogError && (
                  <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{convertDialogError}</span>
                  </div>
                )}
              </div>

              <div className="p-4 bg-slate-950 border-t border-slate-800 flex justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConvertDialog(null)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isBusy || (validity.isExpired && !convertConfirmExpired)}
                  onClick={handleConfirmConversionDialog}
                  className={`px-5 py-2 rounded-lg text-white text-xs font-bold disabled:opacity-50 ${
                    isSale ? 'bg-teal-600 hover:bg-teal-500' : 'bg-blue-600 hover:bg-blue-500'
                  }`}
                >
                  {isBusy
                    ? 'Convertendo...'
                    : isSale
                    ? 'Confirmar Conversão para Venda'
                    : 'Confirmar Conversão para OS'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Criar / Editar Orçamento */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmittingQuote) setIsModalOpen(false);
          }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-purple-400" />
                <h3 className="text-sm font-bold text-white">
                  {editingQuote
                    ? `Editar Orçamento #${editingQuote.number} (${formatQuoteStatusLabel(editingQuote.status)})`
                    : 'Novo Orçamento Técnico / Comercial'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              id="quote-form"
              onSubmit={handleSubmit}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'TEXTAREA') {
                  e.preventDefault();
                }
              }}
              className="flex-1 overflow-y-auto p-5 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Cliente Cadastrado
                  </label>
                  <input
                    type="text"
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    placeholder="Filtrar cliente por nome ou CPF/CNPJ..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-white mb-1"
                  />
                  <select
                    value={customerId}
                    onChange={(e) => handleSelectCustomer(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                  >
                    <option value="">Cliente Avulso</option>
                    {filteredCustomersForSelect.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}{c.document ? ` (${c.document})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Nome do Cliente *</label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    onBlur={() => setCustomerName((prev) => prev.toUpperCase())}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                    placeholder="Ex: Maria Pereira"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">WhatsApp / Telefone</label>
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                    placeholder="(11) 98888-7777"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Equipamento ou Demanda</label>
                  <input
                    type="text"
                    value={equipmentDesc}
                    onChange={(e) => setEquipmentDesc(e.target.value)}
                    onBlur={() => setEquipmentDesc((prev) => prev.toUpperCase())}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                    placeholder="Ex: Notebook Lenovo Ideapad 3 - Upgrade SSD"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Problema Relatado / Escopo Técnico</label>
                  <input
                    type="text"
                    value={reportedIssue}
                    onChange={(e) => setReportedIssue(e.target.value)}
                    onBlur={() => setReportedIssue((prev) => prev.toUpperCase())}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                    placeholder="Ex: Lentidão extrema e aquecimento"
                  />
                </div>
              </div>

              {/* Itens */}
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-purple-400 uppercase">Peças e Mão de Obra</span>
                  <button
                    type="button"
                    onClick={() => handleItemTypeChange('avulso')}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md border transition ${
                      itemType === 'avulso'
                        ? 'bg-purple-600 text-white border-purple-500'
                        : 'bg-purple-600/10 text-purple-400 border-purple-500/30 hover:bg-purple-600/20'
                    }`}
                  >
                    + Item Avulso
                  </button>
                </div>
                <div className="space-y-3 bg-slate-950/50 p-3 rounded-xl border border-slate-800">
                  {/* Linha 1: Tipo e Seleção do Item */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="w-full sm:w-48 shrink-0">
                      <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                        Tipo de Item:
                      </label>
                      <select
                        value={itemType}
                        onChange={(e) => handleItemTypeChange(e.target.value as any)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                      >
                        <option value="servico">Mão de Obra</option>
                        <option value="peca">Peça / Produto</option>
                        <option value="avulso">⚡ Item Avulso</option>
                      </select>
                    </div>

                    {itemType === 'servico' && (
                      <div className="flex-1 min-w-0">
                        <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                          Selecione o Serviço:
                        </label>
                        <select
                          value={serviceId}
                          onChange={(e) => handleServiceChange(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                        >
                          <option value="">Selecione o serviço...</option>
                          {activeServices.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} (Padrão: {formatQuoteCurrency(s.price)})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {itemType === 'peca' && (
                      <div className="flex-1 min-w-0">
                        <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                          Selecione a Peça / Produto do Estoque:
                        </label>
                        <select
                          value={productId}
                          onChange={(e) => handleProductChange(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                        >
                          <option value="">Selecione a peça...</option>
                          {physicalActiveProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} (Estoque: {p.stock}) - Padrão: {formatQuoteCurrency(p.sellingPrice)}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {itemType === 'avulso' && (
                      <>
                        <div className="w-full sm:w-36 shrink-0">
                          <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                            Categoria:
                          </label>
                          <select
                            value={customItemCategory}
                            onChange={(e) => setCustomItemCategory(e.target.value as any)}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-medium"
                          >
                            <option value="servico">Mão de Obra</option>
                            <option value="peca">Peça</option>
                          </select>
                        </div>
                        <div className="flex-1 min-w-0">
                          <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                            Descrição do Item Avulso:
                          </label>
                          <input
                            type="text"
                            placeholder="Descrição do item avulso..."
                            value={customItemDesc}
                            onChange={(e) => setCustomItemDesc(e.target.value)}
                            onBlur={() => setCustomItemDesc((prev) => prev.toUpperCase())}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddItem();
                              }
                            }}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {/* Linha 2: Quantidade, Valor Unitário, Subtotal e Botão Adicionar */}
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-2 border-t border-slate-800">
                    <div className="flex flex-wrap items-end gap-3">
                      <div>
                        <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                          Quantidade:
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={itemQty}
                          onChange={(e) => setItemQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                          className="w-20 bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white text-center font-bold"
                          title="Quantidade"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                          Valor Unitário (R$):
                        </label>
                        <div className="relative flex items-center">
                          <span className="absolute left-2.5 text-[10px] text-slate-400 font-bold">R$</span>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder="0,00"
                            value={itemType === 'avulso' ? customItemPrice : itemUnitPrice}
                            onChange={(e) => {
                              if (itemType === 'avulso') {
                                setCustomItemPrice(e.target.value);
                              } else {
                                setItemUnitPrice(e.target.value);
                              }
                            }}
                            className="w-32 bg-slate-900 border border-slate-700 focus:border-purple-500 rounded-lg pl-7 pr-2.5 p-2 text-xs text-white font-bold text-right font-mono"
                            title="Valor Unitário (editável)"
                          />
                        </div>
                      </div>

                      <div className="pl-1">
                        <span className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                          Subtotal Item:
                        </span>
                        <div className="py-2 text-xs font-mono font-bold text-emerald-400">
                          {(() => {
                            const qty = itemQty;
                            const pr = parseFloat(String(itemType === 'avulso' ? customItemPrice : itemUnitPrice).replace(',', '.')) || 0;
                            return formatQuoteCurrency(qty * pr);
                          })()}
                        </div>
                      </div>

                      {itemType === 'avulso' && !hideRevenue && canViewReports && (
                        <>
                          <div>
                            <label className="text-[10px] text-amber-300 font-bold uppercase block mb-1">
                              Preço Custo (R$):
                            </label>
                            <div className="relative flex items-center">
                              <span className="absolute left-2.5 text-[10px] text-slate-400 font-bold">R$</span>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="0,00"
                                value={customItemCostPrice}
                                onChange={(e) => setCustomItemCostPrice(e.target.value)}
                                className="w-28 bg-slate-900 border border-amber-500/40 focus:border-amber-400 rounded-lg pl-7 pr-2.5 p-2 text-xs text-amber-300 font-bold text-right font-mono"
                                title="Preço de custo unitário do item/serviço avulso"
                              />
                            </div>
                          </div>

                          <div className="min-w-[170px]">
                            <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                              Garantia Item Avulso (Opcional):
                            </label>
                            <WarrantySelect
                              value={customItemWarrantyDays}
                              onChange={setCustomItemWarrantyDays}
                              allowEmpty
                              emptyLabel="Não informada"
                            />
                          </div>
                        </>
                      )}
                      {itemType === 'avulso' && (hideRevenue || !canViewReports) && (
                        <div className="min-w-[170px]">
                          <label className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                            Garantia Item Avulso (Opcional):
                          </label>
                          <WarrantySelect
                            value={customItemWarrantyDays}
                            onChange={setCustomItemWarrantyDays}
                            allowEmpty
                            emptyLabel="Não informada"
                          />
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleAddItem}
                      disabled={
                        itemType === 'servico'
                          ? !serviceId
                          : itemType === 'peca'
                          ? !productId
                          : !customItemDesc.trim()
                      }
                      className="w-full sm:w-auto px-5 py-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 shadow shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar Item ao Orçamento</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 mt-2">
                  {items.map((it, idx) => (
                    <div key={it.id || idx} className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 p-2 rounded bg-slate-900 text-xs">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase shrink-0 ${
                            it.isCustom
                              ? 'bg-purple-900/60 text-purple-300 border border-purple-700/50'
                              : it.type === 'servico'
                              ? 'bg-indigo-900/50 text-indigo-300'
                              : 'bg-amber-900/50 text-amber-300'
                          }`}
                        >
                          {it.isCustom ? `${it.type} avulso` : it.type}
                        </span>
                        <span className="truncate">{it.description}</span>
                        {(() => {
                          const wDays = resolveItemWarrantyDaysOptional(it, products, services);
                          return (
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.2 rounded shrink-0 ${
                                wDays === undefined
                                  ? 'bg-slate-800 text-slate-400'
                                  : wDays === 0
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-emerald-500/10 text-emerald-300'
                              }`}
                            >
                              {formatWarrantyShortOptional(wDays)}
                            </span>
                          );
                        })()}
                      </div>
                      <div className="flex items-center justify-end gap-2 shrink-0">
                        <div className="flex items-center gap-1" title="Alterar quantidade">
                          <span className="text-[10px] text-slate-400">Qtd:</span>
                          <input
                            type="number"
                            min="1"
                            value={it.quantity}
                            onChange={(e) => {
                              const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                              setItems((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? {
                                        ...item,
                                        quantity: val,
                                        total: Math.round(val * Math.round(Number(item.unitPrice || 0) * 100)) / 100
                                      }
                                    : item
                                )
                              );
                            }}
                            className="w-12 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-white text-center font-bold"
                          />
                        </div>

                        <div className="flex items-center gap-1" title="Alterar valor unitário">
                          <span className="text-[10px] text-slate-400">Unit:</span>
                          <div className="relative flex items-center">
                            <span className="absolute left-1.5 text-[9px] text-slate-500 font-bold">R$</span>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={it.unitPrice}
                              onChange={(e) => {
                                const val = Math.max(0, parseFloat(e.target.value) || 0);
                                setItems((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? {
                                          ...item,
                                          unitPrice: val,
                                          total: Math.round(item.quantity * Math.round(val * 100)) / 100
                                        }
                                      : item
                                  )
                                );
                              }}
                              className="w-20 bg-slate-950 border border-slate-700 rounded pl-5 pr-1.5 py-0.5 text-xs text-white font-bold text-right font-mono"
                            />
                          </div>
                        </div>

                        <span className="font-bold text-white font-mono w-24 text-right">
                          {formatQuoteCurrency(it.total)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-rose-400 hover:text-rose-300 p-1"
                          title="Remover item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Validade da Proposta (Dias)</label>
                  <input
                    type="number"
                    min="1"
                    max="3650"
                    value={validDays}
                    onChange={(e) => setValidDays(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Desconto (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max={subtotal}
                    value={discount}
                    onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Subtotal</label>
                  <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 font-bold text-slate-300 text-sm font-mono">
                    {formatQuoteCurrency(subtotal)}
                  </div>
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Valor Total</label>
                  <div className="p-2 rounded-lg bg-slate-950 border border-purple-500/50 font-black text-purple-400 text-sm font-mono">
                    {formatQuoteCurrency(total)}
                  </div>
                </div>
              </div>

              {!hideRevenue && canViewReports && items.length > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-center justify-between flex-wrap gap-2">
                  <span>Custo estimado dos itens: <strong>{formatQuoteCurrency(formEstimatedCost)}</strong></span>
                  <span>
                    Lucro estimado:{' '}
                    <strong>{formatQuoteCurrency(total - formEstimatedCost)}</strong>
                  </span>
                </div>
              )}

              {quoteModalError && (
                <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{quoteModalError}</span>
                </div>
              )}

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Observações e Condições de Pagamento</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                />
              </div>
            </form>

            <div className="p-4 bg-slate-950 border-t border-slate-800 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={isSubmittingQuote}
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 bg-slate-800 text-slate-300 text-xs font-semibold rounded-lg"
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="quote-form"
                disabled={isSubmittingQuote}
                className="px-6 py-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-bold text-xs rounded-lg shadow-md shadow-purple-600/30"
              >
                {isSubmittingQuote
                  ? editingQuote
                    ? 'Salvando...'
                    : 'Criando...'
                  : editingQuote
                  ? 'Salvar Alterações'
                  : 'Criar Orçamento'}
              </button>
            </div>
          </div>
        </div>
      )}

      <AdminPasswordModal {...adminModalProps} />
    </div>
  );
};
