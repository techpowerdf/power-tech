import React, { useState, useMemo, useEffect } from 'react';
import {
  TrendingDown,
  Plus,
  Search,
  Calendar,
  Filter,
  Trash2,
  Edit2,
  DollarSign,
  Utensils,
  ShoppingBag,
  Wrench,
  Wifi,
  Droplets,
  Zap,
  FileText,
  Building2,
  Fuel,
  Receipt,
  Users,
  Eye,
  EyeOff,
  CheckCircle2,
  BarChart3,
  X,
  CreditCard,
  Wallet,
  Sparkles,
  Tag,
  Briefcase,
  AlertTriangle,
  Clock,
  ExternalLink,
  ChevronRight
} from 'lucide-react';
import {
  AuthUser,
  Expense,
  ExpenseCategory,
  ExpenseCategoryDef,
  Seller,
  StoreSettings,
  RecurringExpenseRule
} from '../types';
import {
  ReportPeriod,
  UNASSIGNED_SELLER_KEY,
  getLocalDateStr,
  getLocalMonthStr,
  isDateInPeriod
} from '../utils/reportHelpers';
import { AdminPasswordModal, useAdminPasswordModal } from '../components/AdminPasswordModal';
import { api } from '../services/api';

// Subcomponentes do Módulo Financeiro
import { FinancialHeader, FinancialTab } from '../components/financial/FinancialHeader';
import { FinancialDashboardView } from '../components/financial/FinancialDashboardView';
import { AccountsPayableView } from '../components/financial/AccountsPayableView';
import { AccountsReceivableView } from '../components/financial/AccountsReceivableView';
import { RecurringExpensesView } from '../components/financial/RecurringExpensesView';
import { FinancialReportsView } from '../components/financial/FinancialReportsView';
import { ExpenseModal } from '../components/financial/ExpenseModal';
import { PaymentModal } from '../components/financial/PaymentModal';

export const DEFAULT_EXPENSE_CATEGORIES: ExpenseCategoryDef[] = [
  {
    id: 'alimentacao',
    label: 'Alimentação',
    shortLabel: 'Alimentação',
    iconName: 'Utensils',
    color: 'text-amber-400',
    bgColor: 'bg-amber-500/15',
    borderColor: 'border-amber-500/30'
  },
  {
    id: 'compra_mercadoria',
    label: 'Compra de Mercadoria',
    shortLabel: 'Mercadorias',
    iconName: 'ShoppingBag',
    color: 'text-indigo-400',
    bgColor: 'bg-indigo-500/15',
    borderColor: 'border-indigo-500/30'
  },
  {
    id: 'compra_equipamento',
    label: 'Compra de Equipamento',
    shortLabel: 'Equipamentos',
    iconName: 'Wrench',
    color: 'text-cyan-400',
    bgColor: 'bg-cyan-500/15',
    borderColor: 'border-cyan-500/30'
  },
  {
    id: 'internet',
    label: 'Contas de Internet',
    shortLabel: 'Internet',
    iconName: 'Wifi',
    color: 'text-blue-400',
    bgColor: 'bg-blue-500/15',
    borderColor: 'border-blue-500/30'
  },
  {
    id: 'agua',
    label: 'Conta de Água',
    shortLabel: 'Água',
    iconName: 'Droplets',
    color: 'text-sky-400',
    bgColor: 'bg-sky-500/15',
    borderColor: 'border-sky-500/30'
  },
  {
    id: 'energia',
    label: 'Conta de Energia',
    shortLabel: 'Energia',
    iconName: 'Zap',
    color: 'text-yellow-400',
    bgColor: 'bg-yellow-500/15',
    borderColor: 'border-yellow-500/30'
  },
  {
    id: 'imposto',
    label: 'Impostos & Taxas',
    shortLabel: 'Imposto',
    iconName: 'FileText',
    color: 'text-rose-400',
    bgColor: 'bg-rose-500/15',
    borderColor: 'border-rose-500/30'
  },
  {
    id: 'dasmei',
    label: 'DAS-MEI',
    shortLabel: 'DAS-MEI',
    iconName: 'Building2',
    color: 'text-emerald-400',
    bgColor: 'bg-emerald-500/15',
    borderColor: 'border-emerald-500/30'
  },
  {
    id: 'gasolina',
    label: 'Gasolina / Combustível',
    shortLabel: 'Gasolina',
    iconName: 'Fuel',
    color: 'text-orange-400',
    bgColor: 'bg-orange-500/15',
    borderColor: 'border-orange-500/30'
  },
  {
    id: 'outros',
    label: 'Outros Gastos',
    shortLabel: 'Outros',
    iconName: 'Receipt',
    color: 'text-slate-400',
    bgColor: 'bg-slate-500/15',
    borderColor: 'border-slate-500/30'
  }
];

export const resolveCategoryIcon = (iconName?: string): React.ComponentType<{ className?: string }> => {
  switch (iconName) {
    case 'Utensils': return Utensils;
    case 'ShoppingBag': return ShoppingBag;
    case 'Wrench': return Wrench;
    case 'Wifi': return Wifi;
    case 'Droplets': return Droplets;
    case 'Zap': return Zap;
    case 'FileText': return FileText;
    case 'Building2': return Building2;
    case 'Fuel': return Fuel;
    case 'DollarSign': return DollarSign;
    case 'Tag': return Tag;
    case 'Briefcase': return Briefcase;
    case 'Users': return Users;
    case 'Wallet': return Wallet;
    case 'CreditCard': return CreditCard;
    case 'Sparkles': return Sparkles;
    case 'Receipt':
    default:
      return Receipt;
  }
};

export const PAYMENT_METHODS = [
  'DINHEIRO',
  'PIX',
  'CARTÃO DE CRÉDITO',
  'CARTÃO DE DÉBITO',
  'BOLETO',
  'TRANSFERÊNCIA',
  'A COMBINAR'
];

interface ExpensesViewProps {
  expenses: Expense[];
  sellers: Seller[];
  storeSettings?: StoreSettings;
  currentUser?: AuthUser | null;
  onSaveExpense: (expense: Partial<Expense>) => Promise<void>;
  onDeleteExpense: (id: string, adminPassword?: string) => Promise<void>;
  onSaveSettings?: (settings: Partial<StoreSettings>) => Promise<void>;
  onReloadData?: () => Promise<void>;
  hideRevenue?: boolean;
  onToggleHideRevenue?: () => void;
  onOpenGeneralReport?: () => void;
  openCreateTrigger?: number;
  onResetCreateTrigger?: () => void;
}

export const ExpensesView: React.FC<ExpensesViewProps> = ({
  expenses = [],
  sellers = [],
  storeSettings,
  currentUser,
  onSaveExpense,
  onDeleteExpense,
  onSaveSettings,
  onReloadData,
  hideRevenue = false,
  onToggleHideRevenue,
  onOpenGeneralReport,
  openCreateTrigger,
  onResetCreateTrigger
}) => {
  const now = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => getLocalDateStr(now), [now]);

  // Navegação Interna: 5 áreas do Módulo Financeiro
  const [currentTab, setCurrentTab] = useState<FinancialTab>('visao_geral');

  // Modais de Criação/Edição e Baixa
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState<boolean>(false);
  const [selectedExpenseForEdit, setSelectedExpenseForEdit] = useState<Expense | null>(null);

  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState<boolean>(false);
  const [selectedExpenseForPayment, setSelectedExpenseForPayment] = useState<Expense | null>(null);

  // Confirmação com Senha do Administrador para Exclusão
  const { requestConfirmation: requestAdminConfirmation, modalProps: adminModalProps } = useAdminPasswordModal();

  // Filtros da aba de Despesas & Lançamentos
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [sellerFilter, setSellerFilter] = useState<string>('todos');
  const [periodFilter, setPeriodFilter] = useState<string>(() => getLocalMonthStr(now));

  // Disparo externo de criação de despesa (ex: atalho global)
  useEffect(() => {
    if (openCreateTrigger && openCreateTrigger > 0) {
      setSelectedExpenseForEdit(null);
      setIsExpenseModalOpen(true);
      if (onResetCreateTrigger) onResetCreateTrigger();
    }
  }, [openCreateTrigger, onResetCreateTrigger]);

  // Contagem de contas vencidas para alerta no header
  const overdueCount = useMemo(() => {
    return expenses.filter(
      (e) => (e.dueDate && e.dueDate < todayStr && e.status !== 'pago' && e.status !== 'cancelado') || e.status === 'atrasado'
    ).length;
  }, [expenses, todayStr]);

  // Contagem de regras de recorrência ativas
  const recurringActiveCount = useMemo(() => {
    return (storeSettings?.recurringExpenses || []).filter((r) => r.active).length;
  }, [storeSettings?.recurringExpenses]);

  // Handler para Salvar Regra Recorrente Fixa
  const handleSaveRecurringRule = async (newRule: RecurringExpenseRule) => {
    if (!onSaveSettings) return;
    const currentRules = storeSettings?.recurringExpenses || [];
    const updated = [...currentRules, newRule];
    await onSaveSettings({ recurringExpenses: updated });
  };

  // Handler para Excluir Despesa com Senha do Administrador
  const handleDeleteExpense = (exp: Expense) => {
    requestAdminConfirmation({
      title: 'Excluir Despesa',
      itemDescription: `Confirma a exclusão definitiva da despesa "${exp.description}" no valor de R$ ${Number(exp.amount || 0).toFixed(2)}?`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        await onDeleteExpense(exp.id, adminPassword);
        if (onReloadData) await onReloadData();
      }
    });
  };

  // Handler para Baixa de Pagamento via Modal Compacto
  const handleConfirmPayment = async (data: { paidDate: string; paymentMethod: string; paidAmount: number; notes?: string }) => {
    if (!selectedExpenseForPayment) return;
    await api.payExpense(selectedExpenseForPayment.id, data);
    if (onReloadData) {
      await onReloadData();
    }
  };

  // Lista filtrada para a aba "Despesas & Lançamentos"
  const filteredExpensesList = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const isSearching = term.length > 0;

    return expenses.filter((e) => {
      const expDate = e.dueDate || e.date || '';

      // Filtro de Mês/Competência: quando há termo de busca ativo, busca em todos os períodos para localizar despesas e parcelas futuras
      if (!isSearching && periodFilter !== 'todos' && !expDate.startsWith(periodFilter)) {
        return false;
      }

      // Filtro de Categoria
      if (categoryFilter !== 'todas' && e.category !== categoryFilter) {
        return false;
      }

      // Filtro de Vendedor
      if (sellerFilter !== 'todos') {
        if (sellerFilter === UNASSIGNED_SELLER_KEY) {
          if (e.sellerId) return false;
        } else if (e.sellerId !== sellerFilter) {
          return false;
        }
      }

      // Busca por texto (descrição, fornecedor, subcategoria, observações)
      if (isSearching) {
        const mDesc = (e.description || '').toLowerCase().includes(term);
        const mSupp = (e.supplierName || '').toLowerCase().includes(term);
        const mSubcat = (e.subcategory || '').toLowerCase().includes(term);
        const mNotes = (e.notes || '').toLowerCase().includes(term);
        if (!mDesc && !mSupp && !mSubcat && !mNotes) return false;
      }

      return true;
    }).sort((a, b) => {
      const da = a.dueDate || a.date || '';
      const db = b.dueDate || b.date || '';
      return db.localeCompare(da);
    });
  }, [expenses, periodFilter, categoryFilter, sellerFilter, searchTerm]);

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* 1. Header do Módulo Financeiro com 5 Abas e Ações Rápidas */}
      <FinancialHeader
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        onOpenCreateModal={() => {
          setSelectedExpenseForEdit(null);
          setIsExpenseModalOpen(true);
        }}
        overdueCount={overdueCount}
        recurringActiveCount={recurringActiveCount}
        hideValues={hideRevenue}
        onToggleHideValues={onToggleHideRevenue}
      />

      {/* 2. Conteúdo da Aba Ativa */}
      {currentTab === 'visao_geral' && (
        <FinancialDashboardView
          expenses={expenses}
          hideValues={hideRevenue}
          onNavigateToTab={setCurrentTab}
        />
      )}

      {currentTab === 'despesas' && (
        <div className="space-y-4 animate-in fade-in duration-200">
          {/* Barra de Filtros de Despesas */}
          <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div className="relative sm:col-span-1">
                <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar gastos, fornecedores..."
                  className="w-full h-10 pl-9 pr-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
              </div>

              <div>
                <select
                  value={periodFilter}
                  onChange={(e) => setPeriodFilter(e.target.value)}
                  className="w-full h-10 px-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                >
                  <option value={todayStr.substring(0, 7)}>Mês Atual ({todayStr.substring(0, 7)})</option>
                  <option value="todos">Todos os Períodos</option>
                </select>
              </div>

              <div>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full h-10 px-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                >
                  <option value="todas">Todas as Categorias</option>
                  {DEFAULT_EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <select
                  value={sellerFilter}
                  onChange={(e) => setSellerFilter(e.target.value)}
                  className="w-full h-10 px-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                >
                  <option value="todos">Todos os Responsáveis</option>
                  <option value={UNASSIGNED_SELLER_KEY}>Sem Vendedor / Loja</option>
                  {sellers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {searchTerm.trim() && periodFilter !== 'todos' && (
              <div className="flex items-center gap-1.5 text-[11px] text-blue-600 dark:text-blue-400 font-medium pt-2 border-t border-slate-100 dark:border-slate-800">
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Pesquisando em <strong>todos os períodos</strong> para "{searchTerm.trim()}" (incluindo despesas e parcelas futuras).
                </span>
              </div>
            )}
          </div>

          {/* Tabela de Lançamentos */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            {filteredExpensesList.length === 0 ? (
              <div className="p-12 text-center">
                <Receipt className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
                <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300">
                  Nenhuma despesa cadastrada
                </h4>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  Utilize o botão "+ Nova Despesa / Conta" para registrar seu primeiro gasto operacional.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Descrição & Fornecedor</th>
                      <th className="py-3 px-4">Categoria</th>
                      <th className="py-3 px-4">Vencimento</th>
                      <th className="py-3 px-4">Forma</th>
                      <th className="py-3 px-4 text-right">Valor</th>
                      <th className="py-3 px-4 text-center">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredExpensesList.map((exp) => {
                      const catDef = DEFAULT_EXPENSE_CATEGORIES.find((c) => c.id === exp.category);
                      const CatIcon = resolveCategoryIcon(catDef?.iconName);
                      const isPastDue = (exp.dueDate && exp.dueDate < todayStr && exp.status !== 'pago' && exp.status !== 'cancelado') || exp.status === 'atrasado';
                      const isPaid = exp.status === 'pago';

                      return (
                        <tr key={exp.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="py-3 px-4 whitespace-nowrap">
                            {isPaid ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                                <CheckCircle2 className="w-3 h-3" />
                                Pago
                              </span>
                            ) : isPastDue ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/10 text-rose-600 border border-rose-500/20 animate-pulse">
                                <AlertTriangle className="w-3 h-3" />
                                Vencido
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-600 border border-amber-500/20">
                                <Clock className="w-3 h-3" />
                                Pendente
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                              <span>{exp.description}</span>
                              {exp.isInstallment && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-500/15 text-purple-700 dark:text-purple-300">
                                  ({exp.installmentNumber}/{exp.totalInstallments})
                                </span>
                              )}
                              {exp.receiptUrl && (
                                <a
                                  href={exp.receiptUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Ver comprovante"
                                  className="text-blue-500 hover:text-blue-600 p-0.5"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                            {exp.supplierName && (
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                Fornecedor: <strong className="text-slate-600 dark:text-slate-300">{exp.supplierName}</strong>
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <CatIcon className={`w-3.5 h-3.5 ${catDef?.color || 'text-slate-400'}`} />
                              <span className="font-medium text-slate-700 dark:text-slate-300">
                                {catDef?.label || exp.category}
                              </span>
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap font-medium text-slate-600 dark:text-slate-300">
                            {exp.dueDate ? new Date(exp.dueDate + 'T12:00:00').toLocaleDateString('pt-BR') : '-'}
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap text-slate-500">
                            {exp.paymentMethod || 'A COMBINAR'}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap font-black text-sm text-slate-900 dark:text-white">
                            {hideRevenue ? '••••••' : `R$ ${Number(exp.amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                          </td>

                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1.5">
                              {!isPaid && exp.status !== 'cancelado' && (
                                <button
                                  onClick={() => {
                                    setSelectedExpenseForPayment(exp);
                                    setIsPaymentModalOpen(true);
                                  }}
                                  className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-semibold text-[11px] rounded-lg shadow-sm flex items-center gap-1 transition-all"
                                  title="Dar baixa / Pagar"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Pagar
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setSelectedExpenseForEdit(exp);
                                  setIsExpenseModalOpen(true);
                                }}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                title="Editar"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => handleDeleteExpense(exp)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                title="Excluir"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {currentTab === 'contas_pagar' && (
        <AccountsPayableView
          expenses={expenses}
          sellers={sellers}
          onOpenPaymentModal={(exp) => {
            setSelectedExpenseForPayment(exp);
            setIsPaymentModalOpen(true);
          }}
          onOpenEditModal={(exp) => {
            setSelectedExpenseForEdit(exp);
            setIsExpenseModalOpen(true);
          }}
          onOpenCreateModal={() => {
            setSelectedExpenseForEdit(null);
            setIsExpenseModalOpen(true);
          }}
          onDeleteExpense={handleDeleteExpense}
          hideValues={hideRevenue}
        />
      )}

      {currentTab === 'contas_receber' && (
        <AccountsReceivableView currentUser={currentUser} hideValues={hideRevenue} />
      )}

      {currentTab === 'recorrentes' && (
        <RecurringExpensesView
          storeSettings={storeSettings}
          onSaveSettings={onSaveSettings}
          onReloadData={onReloadData}
          hideValues={hideRevenue}
        />
      )}

      {currentTab === 'relatorios' && (
        <FinancialReportsView
          expenses={expenses}
          storeSettings={storeSettings}
          hideValues={hideRevenue}
        />
      )}

      {/* 3. Modais do Módulo Financeiro */}
      <ExpenseModal
        isOpen={isExpenseModalOpen}
        expense={selectedExpenseForEdit}
        sellers={sellers}
        storeSettings={storeSettings}
        onClose={() => setIsExpenseModalOpen(false)}
        onSaveExpense={async (exp) => {
          await onSaveExpense(exp);
          if (onReloadData) await onReloadData();
        }}
        onSaveInstallments={async () => {
          if (onReloadData) await onReloadData();
        }}
        onReloadData={onReloadData}
        onSaveRecurringRule={handleSaveRecurringRule}
      />

      <PaymentModal
        isOpen={isPaymentModalOpen}
        expense={selectedExpenseForPayment}
        onClose={() => setIsPaymentModalOpen(false)}
        onConfirm={handleConfirmPayment}
      />

      {/* Modal de Senha do Administrador para Exclusões Seguras */}
      <AdminPasswordModal {...adminModalProps} />
    </div>
  );
};
