import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  DollarSign,
  Calendar,
  CreditCard,
  Tag,
  Building2,
  FileText,
  Upload,
  Layers,
  Repeat,
  Paperclip,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Eye,
  Trash2,
  User,
  ExternalLink
} from 'lucide-react';
import {
  Expense,
  ExpenseCategory,
  ExpenseCategoryDef,
  ExpenseStatus,
  RecurringFrequency,
  Seller,
  StoreSettings
} from '../../types';
import { DEFAULT_EXPENSE_CATEGORIES, PAYMENT_METHODS, resolveCategoryIcon } from '../../views/ExpensesView';
import { api } from '../../services/api';
import { getTodayIsoDateLocal } from '../../utils/receivableHelpers';

export function computeInstallmentDueDate(baseDateStr: string, installmentIndex: number): string {
  if (installmentIndex === 0) return baseDateStr;
  const parts = baseDateStr.split('-').map(Number);
  const baseYear = parts[0];
  const baseMonth = parts[1];
  const baseDay = parts[2];
  const totalMonths = baseYear * 12 + (baseMonth - 1) + installmentIndex;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDaysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const targetDay = Math.min(baseDay, maxDaysInTargetMonth);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${targetYear}-${pad(targetMonth)}-${pad(targetDay)}`;
}

interface ExpenseModalProps {
  isOpen: boolean;
  expense: Expense | null;
  sellers: Seller[];
  storeSettings?: StoreSettings;
  onClose: () => void;
  onSaveExpense: (expense: Partial<Expense>) => Promise<void>;
  onSaveInstallments?: (data: any) => Promise<void>;
  onReloadData?: () => Promise<void>;
  onSaveRecurringRule?: (rule: any) => Promise<void>;
}

export const COST_CENTERS = [
  'LOJA',
  'OFICINA / TÉCNICA',
  'ADMINISTRATIVO',
  'MARKETING & VENDAS',
  'LOGÍSTICA / ENTREGA',
  'OUTROS'
];

export const CATEGORY_SUGGESTIONS: Record<string, string[]> = {
  alimentacao: ['Almoço da Equipe', 'Café / Padaria', 'Lanche da Tarde', 'Supermercado'],
  compra_mercadoria: ['Telas / Displays', 'Baterias', 'Conectores / Cabos', 'Películas e Capas', 'Acessórios'],
  compra_equipamento: ['Estação de Solda', 'Microscópio', 'Chaves e Ferramentas', 'Fonte de Bancada'],
  internet: ['Fibra Óptica Principal', 'Link Secundário 4G', 'Hospedagem / Domínio'],
  agua: ['Consumo Mensal Sabesp/Concessionária', 'Galão de Água Mineral'],
  energia: ['Conta Enel / Concessionária', 'Reparo Elétrico'],
  imposto: ['Simples Nacional', 'Taxa Municipal', 'Emissão NF-e'],
  dasmei: ['Guia Mensal MEI'],
  gasolina: ['Entrega de Equipamentos', 'Visita Técnica Externa', 'Coleta de Peças'],
  outros: ['Limpeza e Descartáveis', 'Material de Escritório', 'Contabilidade', 'Software / Assinaturas']
};

export const ExpenseModal: React.FC<ExpenseModalProps> = ({
  isOpen,
  expense,
  sellers,
  storeSettings,
  onClose,
  onSaveExpense,
  onSaveInstallments,
  onReloadData,
  onSaveRecurringRule
}) => {
  // Modal Mode: 'single' | 'installment'
  const [entryMode, setEntryMode] = useState<'single' | 'installment'>('single');

  // Form Fields
  const [description, setDescription] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [category, setCategory] = useState<ExpenseCategory>('alimentacao');
  const [subcategory, setSubcategory] = useState<string>('');
  const [supplierName, setSupplierName] = useState<string>('');
  const [costCenter, setCostCenter] = useState<string>('LOJA');
  const [sellerId, setSellerId] = useState<string>('');
  const [status, setStatus] = useState<ExpenseStatus>('pago');
  const [paymentMethod, setPaymentMethod] = useState<string>('PIX');
  const [date, setDate] = useState<string>('');
  const [dueDate, setDueDate] = useState<string>('');
  const [paidDate, setPaidDate] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [receiptUrl, setReceiptUrl] = useState<string>('');

  // Installment Fields
  const [installmentsCount, setInstallmentsCount] = useState<number>(3);
  const [firstDueDate, setFirstDueDate] = useState<string>('');

  // Recurring Rule Fields
  const [createRecurringRule, setCreateRecurringRule] = useState<boolean>(false);
  const [recurringFrequency, setRecurringFrequency] = useState<RecurringFrequency>('mensal');
  const [recurringDueDay, setRecurringDueDay] = useState<number>(10);

  // Upload state
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const todayStr = useMemo(() => getTodayIsoDateLocal(), []);

  useEffect(() => {
    if (isOpen) {
      setErrorMsg('');
      setIsSaving(false);
      setIsUploading(false);

      if (expense) {
        // Editing existing expense
        setDescription(expense.description || '');
        setAmount(expense.amount ? String(expense.amount) : '');
        setCategory(expense.category || 'alimentacao');
        setSubcategory(expense.subcategory || '');
        setSupplierName(expense.supplierName || '');
        setCostCenter(expense.costCenter || 'LOJA');
        setSellerId(expense.sellerId || '');
        setStatus(expense.status || 'pago');
        setPaymentMethod(expense.paymentMethod || 'PIX');
        setDate(expense.date || todayStr);
        setDueDate(expense.dueDate || expense.date || todayStr);
        setPaidDate(expense.paidDate || (expense.status === 'pago' ? (expense.date || todayStr) : ''));
        setNotes(expense.notes || '');
        setReceiptUrl(expense.receiptUrl || '');
        setEntryMode('single');
        setCreateRecurringRule(false);
      } else {
        // New Expense defaults
        setDescription('');
        setAmount('');
        setCategory('alimentacao');
        setSubcategory('');
        setSupplierName('');
        setCostCenter('LOJA');
        setSellerId('');
        setStatus('pago');
        setPaymentMethod('PIX');
        setDate(todayStr);
        setDueDate(todayStr);
        setPaidDate(todayStr);
        setNotes('');
        setReceiptUrl('');
        setEntryMode('single');
        setInstallmentsCount(3);
        setFirstDueDate(todayStr);
        setCreateRecurringRule(false);
        setRecurringFrequency('mensal');
        setRecurringDueDay(Number(todayStr.slice(8, 10)) || 10);
      }
    }
  }, [isOpen, expense, todayStr]);

  // When status changes, adjust paidDate automatically
  const handleStatusChange = (newStatus: ExpenseStatus) => {
    setStatus(newStatus);
    if (newStatus === 'pago' && !paidDate) {
      setPaidDate(dueDate || date || todayStr);
    }
  };

  // Preview installments calculation
  const parsedAmount = parseFloat(amount.replace(',', '.')) || 0;
  const installmentPreview = useMemo(() => {
    if (entryMode !== 'installment' || parsedAmount <= 0 || installmentsCount < 2) return [];
    const totalCents = Math.round(parsedAmount * 100);
    const baseCents = Math.floor(totalCents / installmentsCount);
    const remainder = totalCents % installmentsCount;
    const items = [];
    const baseDateStr = firstDueDate || todayStr;

    for (let i = 1; i <= installmentsCount; i++) {
      const cents = baseCents + (i <= remainder ? 1 : 0);
      const dueDateStr = computeInstallmentDueDate(baseDateStr, i - 1);
      items.push({
        number: i,
        amount: cents / 100,
        dueDate: dueDateStr
      });
    }
    return items;
  }, [entryMode, parsedAmount, installmentsCount, firstDueDate, todayStr]);

  // Receipt file upload handler
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 4 * 1024 * 1024) {
      setErrorMsg('O comprovante excede o limite máximo permitido de 4MB.');
      return;
    }

    try {
      setIsUploading(true);
      setErrorMsg('');

      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64Data = reader.result as string;
          const res = await api.uploadExpenseReceipt({
            base64: base64Data,
            filename: file.name
          });
          if (res && res.receiptUrl) {
            setReceiptUrl(res.receiptUrl);
          }
        } catch (err: any) {
          setErrorMsg(err.message || 'Erro ao processar upload do comprovante.');
        } finally {
          setIsUploading(false);
        }
      };
      reader.onerror = () => {
        setErrorMsg('Erro ao ler arquivo selecionado.');
        setIsUploading(false);
      };
      reader.readAsDataURL(file);
    } catch (err: any) {
      setErrorMsg(err.message || 'Erro no upload.');
      setIsUploading(false);
    }
  };

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim()) {
      setErrorMsg('Informe uma descrição para o lançamento.');
      return;
    }
    if (parsedAmount <= 0) {
      setErrorMsg('O valor deve ser maior que zero.');
      return;
    }

    try {
      setIsSaving(true);
      setErrorMsg('');

      if (entryMode === 'installment') {
        // Gera despesas parceladas
        const res = await api.createInstallmentExpenses({
          description: description.trim(),
          totalAmount: parsedAmount,
          installmentsCount,
          firstDueDate: firstDueDate || todayStr,
          category,
          subcategory: subcategory.trim() || undefined,
          supplierName: supplierName.trim() || undefined,
          costCenter: costCenter || 'LOJA',
          sellerId: sellerId || undefined,
          paymentMethod,
          notes: notes.trim() || undefined
        });

        if (onSaveInstallments) {
          await onSaveInstallments(res);
        }
        if (onReloadData) {
          await onReloadData();
        }
      } else {
        // Despesa Simples
        const payload: Partial<Expense> = {
          description: description.trim(),
          amount: parsedAmount,
          category,
          subcategory: subcategory.trim() || undefined,
          supplierName: supplierName.trim() || undefined,
          costCenter: costCenter || 'LOJA',
          sellerId: sellerId || undefined,
          date: date || todayStr,
          dueDate: dueDate || date || todayStr,
          paidDate: status === 'pago' ? (paidDate || dueDate || todayStr) : undefined,
          status,
          paymentMethod,
          notes: notes.trim() || undefined,
          receiptUrl: receiptUrl || undefined
        };

        if (expense?.id) {
          payload.id = expense.id;
        }

        await onSaveExpense(payload);

        // Se marcou para criar regra recorrente fixa nas configurações
        if (createRecurringRule && onSaveRecurringRule) {
          await onSaveRecurringRule({
            id: `rule-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            description: description.trim(),
            category,
            subcategory: subcategory.trim() || undefined,
            expectedAmount: parsedAmount,
            frequency: recurringFrequency,
            dueDay: Number(recurringDueDay) || 10,
            supplierName: supplierName.trim() || undefined,
            costCenter: costCenter || 'LOJA',
            paymentMethod,
            active: true
          });
        }
      }

      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Erro ao salvar despesa.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const currentCategoryDef = DEFAULT_EXPENSE_CATEGORIES.find((c) => c.id === category);
  const CurrentIcon = resolveCategoryIcon(currentCategoryDef?.iconName);
  const subcategoryOptions = CATEGORY_SUGGESTIONS[category] || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold ${currentCategoryDef?.bgColor || 'bg-blue-500/10'} ${currentCategoryDef?.color || 'text-blue-600'}`}>
              <CurrentIcon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                {expense ? 'Editar Lançamento Financeiro' : 'Novo Lançamento Financeiro'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {expense ? 'Atualize os dados e comprovantes desta despesa' : 'Cadastre gastos avulsos, contas a pagar ou compras parceladas'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isSaving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {errorMsg && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Seletor de Tipo de Lançamento (Apenas no cadastro) */}
          {!expense && (
            <div className="flex p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setEntryMode('single');
                  setStatus('pago');
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                  entryMode === 'single' && status === 'pago'
                    ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                À Vista / Já Pago
              </button>
              <button
                type="button"
                onClick={() => {
                  setEntryMode('single');
                  setStatus('pendente');
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                  entryMode === 'single' && status === 'pendente'
                    ? 'bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                A Pagar / Pendente
              </button>
              <button
                type="button"
                onClick={() => {
                  setEntryMode('installment');
                  setStatus('pendente');
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                  entryMode === 'installment'
                    ? 'bg-white dark:bg-slate-700 text-purple-600 dark:text-purple-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Compra Parcelada
              </button>
            </div>
          )}

          <form id="expense-modal-form" onSubmit={handleSubmit} className="space-y-4">
            {/* Linha 1: Descrição e Valor */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Descrição da Despesa *
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ex: Compra de Telas iPhone 13, Conta de Luz"
                  required
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {entryMode === 'installment' ? 'Valor Total (R$) *' : 'Valor (R$) *'}
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-xs font-bold text-slate-400">R$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0,00"
                    required
                    className="w-full h-10 pl-9 pr-3 text-sm font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  />
                </div>
              </div>
            </div>

            {/* Linha 2: Categoria e Subcategoria */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Categoria Principal *
                </label>
                <select
                  value={category}
                  onChange={(e) => {
                    const newCat = e.target.value as ExpenseCategory;
                    setCategory(newCat);
                    setSubcategory('');
                  }}
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                >
                  {DEFAULT_EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Subcategoria (Opcional)
                </label>
                <input
                  type="text"
                  list="subcategory-suggestions"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  placeholder="Ex: Peças de Reposição, Limpeza"
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
                <datalist id="subcategory-suggestions">
                  {subcategoryOptions.map((sub, idx) => (
                    <option key={idx} value={sub} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Linha 3: Fornecedor e Centro de Custo */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Fornecedor / Beneficiário
                </label>
                <input
                  type="text"
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="Ex: Distribuidora Central, Enel, Sabesp"
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Centro de Custo
                </label>
                <select
                  value={costCenter}
                  onChange={(e) => setCostCenter(e.target.value)}
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                >
                  {COST_CENTERS.map((cc) => (
                    <option key={cc} value={cc}>
                      {cc}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* SE FOR PARCELAMENTO */}
            {entryMode === 'installment' && (
              <div className="p-4 bg-purple-500/5 border border-purple-500/20 rounded-xl space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-purple-700 dark:text-purple-400">
                  <Layers className="w-4 h-4" />
                  <span>Configuração de Parcelas</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Quantidade de Parcelas (2 a 60) *
                    </label>
                    <select
                      value={installmentsCount}
                      onChange={(e) => setInstallmentsCount(parseInt(e.target.value, 10))}
                      className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
                    >
                      {Array.from({ length: 59 }, (_, i) => i + 2).map((num) => (
                        <option key={num} value={num}>
                          {num} parcelas
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Data do 1º Vencimento *
                    </label>
                    <input
                      type="date"
                      value={firstDueDate}
                      onChange={(e) => setFirstDueDate(e.target.value)}
                      required
                      className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                {/* Prévia das parcelas */}
                {installmentPreview.length > 0 && (
                  <div className="pt-2 border-t border-purple-500/10">
                    <p className="text-[11px] font-semibold text-slate-500 mb-2">
                      Prévia dos Lançamentos no Contas a Pagar:
                    </p>
                    <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                      {installmentPreview.map((item) => (
                        <div
                          key={item.number}
                          className="flex items-center justify-between text-xs py-1 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700/50"
                        >
                          <span className="font-medium text-slate-600 dark:text-slate-300">
                            Parcela {item.number}/{installmentsCount}
                          </span>
                          <span className="text-slate-400 text-[11px]">
                            Vence em: {new Date(item.dueDate + 'T12:00:00').toLocaleDateString('pt-BR')}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            R$ {item.amount.toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SE FOR LANÇAMENTO SIMPLES: Datas e Status */}
            {entryMode === 'single' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Status do Pagamento *
                  </label>
                  <select
                    value={status}
                    onChange={(e) => handleStatusChange(e.target.value as ExpenseStatus)}
                    className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-semibold"
                  >
                    <option value="pago">PAGO (LIQUIDADO)</option>
                    <option value="pendente">PENDENTE (A PAGAR)</option>
                    <option value="atrasado">ATRASADO / VENCIDO</option>
                    <option value="cancelado">CANCELADO</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Data de Vencimento *
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    required
                    className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Data de Pagamento {status === 'pago' ? '*' : '(Opcional)'}
                  </label>
                  <input
                    type="date"
                    value={paidDate}
                    onChange={(e) => setPaidDate(e.target.value)}
                    disabled={status === 'pendente' || status === 'cancelado'}
                    required={status === 'pago'}
                    className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all disabled:opacity-50"
                  />
                </div>
              </div>
            )}

            {/* Linha 4: Forma de Pagamento e Vendedor/Responsável */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Forma de Pagamento
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                >
                  {PAYMENT_METHODS.map((pm) => (
                    <option key={pm} value={pm}>
                      {pm}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Responsável / Vendedor (Opcional)
                </label>
                <select
                  value={sellerId}
                  onChange={(e) => setSellerId(e.target.value)}
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
                >
                  <option value="">Nenhum / Loja Geral</option>
                  {sellers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Comprovante / Anexo */}
            <div className="p-3.5 bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/60 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 text-blue-500" />
                  Comprovante / Nota / Recibo
                </span>
                <span className="text-[11px] text-slate-400">PDF ou Imagem (Máx 4MB)</span>
              </div>

              {receiptUrl ? (
                <div className="flex items-center justify-between p-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg">
                  <div className="flex items-center gap-2 overflow-hidden">
                    <FileText className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                      {receiptUrl.split('/').pop()}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={receiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1 text-blue-600 hover:text-blue-700 dark:text-blue-400 text-xs font-medium flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Visualizar
                    </a>
                    <button
                      type="button"
                      onClick={() => setReceiptUrl('')}
                      className="p-1 text-rose-500 hover:text-rose-600 transition-colors"
                      title="Remover comprovante"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <label className="flex-1 flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-400 rounded-xl cursor-pointer text-xs font-medium text-slate-600 dark:text-slate-400 transition-colors bg-white dark:bg-slate-800">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isUploading ? 'Fazendo upload seguro...' : 'Anexar Comprovante (Imagem/PDF)'}</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={handleFileUpload}
                      disabled={isUploading}
                      className="hidden"
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Opção de Salvar como Recorrência Fixa (Apenas no cadastro simples) */}
            {!expense && entryMode === 'single' && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={createRecurringRule}
                    onChange={(e) => setCreateRecurringRule(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 dark:bg-slate-800 dark:border-slate-700"
                  />
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Repeat className="w-3.5 h-3.5 text-blue-500" />
                    Cadastrar também como Despesa Recorrente Fixa (Aluguel, Internet, etc.)
                  </span>
                </label>

                {createRecurringRule && (
                  <div className="mt-3 p-3 bg-blue-500/5 border border-blue-500/20 rounded-xl grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Periodicidade
                      </label>
                      <select
                        value={recurringFrequency}
                        onChange={(e) => setRecurringFrequency(e.target.value as RecurringFrequency)}
                        className="w-full h-9 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
                      >
                        <option value="mensal">Mensal (Todo mês)</option>
                        <option value="semanal">Semanal</option>
                        <option value="bimestral">Bimestral</option>
                        <option value="trimestral">Trimestral</option>
                        <option value="anual">Anual</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Dia do Vencimento Todo Mês
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="31"
                        value={recurringDueDay}
                        onChange={(e) => setRecurringDueDay(parseInt(e.target.value, 10))}
                        className="w-full h-9 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-bold"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Observações */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Observações Gerais
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Detalhes adicionais, número de série, condições acordadas..."
                rows={2}
                className="w-full p-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all resize-none"
              />
            </div>
          </form>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-xl transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="expense-modal-form"
            disabled={isSaving || isUploading}
            className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 active:scale-95 rounded-xl shadow-md shadow-blue-500/20 flex items-center gap-2 transition-all disabled:opacity-50"
          >
            {isSaving ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Salvando...
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                {expense ? 'Salvar Alterações' : entryMode === 'installment' ? 'Gerar Parcelas' : 'Cadastrar Despesa'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
