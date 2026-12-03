import React, { useState } from 'react';
import {
  Repeat,
  Plus,
  Calendar,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Trash2,
  DollarSign,
  AlertCircle,
  Sparkles,
  ArrowRight,
  Clock
} from 'lucide-react';
import { ExpenseCategory, RecurringExpenseRule, RecurringFrequency, StoreSettings } from '../../types';
import { DEFAULT_EXPENSE_CATEGORIES, resolveCategoryIcon } from '../../views/ExpensesView';
import { api } from '../../services/api';
import { COST_CENTERS } from './ExpenseModal';
import { getCurrentYearMonthLocal, getTodayIsoDateLocal } from '../../utils/receivableHelpers';

type LegacyCompatibleRecurringRule = RecurringExpenseRule & { expectedAmount?: number };

function resolveRecurringRuleAmount(rule: LegacyCompatibleRecurringRule): number {
  const value = rule.amount ?? rule.expectedAmount ?? 0;
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

interface RecurringExpensesViewProps {
  storeSettings?: StoreSettings;
  onSaveSettings?: (settings: Partial<StoreSettings>) => Promise<void>;
  onReloadData?: () => Promise<void>;
  hideValues?: boolean;
}

export const RecurringExpensesView: React.FC<RecurringExpensesViewProps> = ({
  storeSettings,
  onSaveSettings,
  onReloadData,
  hideValues = false
}) => {
  const recurringRules: RecurringExpenseRule[] = storeSettings?.recurringExpenses || [];

  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [description, setDescription] = useState<string>('');
  const [category, setCategory] = useState<string>('internet');
  const [subcategory, setSubcategory] = useState<string>('');
  const [expectedAmount, setExpectedAmount] = useState<string>('');
  const [dueDay, setDueDay] = useState<number>(10);
  const [frequency, setFrequency] = useState<RecurringFrequency>('mensal');
  const [supplierName, setSupplierName] = useState<string>('');
  const [costCenter, setCostCenter] = useState<string>('LOJA');
  const [paymentMethod, setPaymentMethod] = useState<string>('BOLETO');

  // Generation state
  const currentMonthStr = getCurrentYearMonthLocal();
  const [targetMonth, setTargetMonth] = useState<string>(currentMonthStr);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generationFeedback, setGenerationFeedback] = useState<{ type: 'success' | 'info' | 'error'; message: string } | null>(null);

  // Toggle active/paused rule
  const handleToggleActive = async (ruleId: string) => {
    if (!onSaveSettings) return;
    const updated = recurringRules.map((r) => (r.id === ruleId ? { ...r, active: !r.active } : r));
    await onSaveSettings({ recurringExpenses: updated });
  };

  // Delete rule
  const handleDeleteRule = async (ruleId: string) => {
    if (!onSaveSettings) return;
    if (!window.confirm('Deseja realmente remover esta regra de despesa recorrente?')) return;
    const updated = recurringRules.filter((r) => r.id !== ruleId);
    await onSaveSettings({ recurringExpenses: updated });
  };

  // Create new rule
  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveSettings) return;
    const parsedAmount = parseFloat(expectedAmount.replace(',', '.')) || 0;
    if (!description.trim() || parsedAmount <= 0) {
      alert('Preencha a descrição e um valor estimado válido.');
      return;
    }

    const newRule: RecurringExpenseRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      description: description.trim(),
      amount: parsedAmount,
      category: category as ExpenseCategory,
      subcategory: subcategory.trim() || undefined,
      dueDay: Number(dueDay) || 10,
      frequency,
      startDate: getTodayIsoDateLocal(),
      supplierName: supplierName.trim() || undefined,
      costCenter: costCenter || 'LOJA',
      paymentMethod,
      active: true,
      createdAt: new Date().toISOString()
    };

    const updated = [...recurringRules, newRule];
    await onSaveSettings({ recurringExpenses: updated });
    setIsModalOpen(false);
    // Reset form
    setDescription('');
    setExpectedAmount('');
  };

  // Trigger monthly generation
  const handleGenerateMonth = async () => {
    try {
      setIsGenerating(true);
      setGenerationFeedback(null);
      const res = await api.generateRecurringExpenses(targetMonth);
      if (res && res.generatedCount > 0) {
        setGenerationFeedback({
          type: 'success',
          message: `${res.generatedCount} conta(s) recorrente(s) gerada(s) com sucesso para o mês ${targetMonth} no Contas a Pagar!`
        });
      } else {
        setGenerationFeedback({
          type: 'info',
          message: `Nenhum novo lançamento gerado: todas as despesas recorrentes ativas já foram criadas para o mês ${targetMonth}.`
        });
      }
      if (onReloadData) {
        await onReloadData();
      }
    } catch (err: any) {
      setGenerationFeedback({
        type: 'error',
        message: err.message || 'Erro ao gerar despesas recorrentes.'
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const totalMonthlyCommitment = recurringRules
    .filter((r) => r.active)
    .reduce((acc, curr) => acc + resolveRecurringRuleAmount(curr), 0);

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* Top Banner & Generation Trigger */}
      <div className="p-5 bg-gradient-to-r from-blue-600 to-indigo-700 rounded-2xl text-white shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-white/10 backdrop-blur-md">
              <Repeat className="w-5 h-5" />
            </span>
            <h3 className="text-base font-bold">Gestão de Despesas Recorrentes Fixas</h3>
          </div>
          <p className="text-xs text-blue-100 mt-1 max-w-xl">
            Automatize o lançamento de compromissos fixos mensais (Aluguel, Internet, DAS-MEI, Água, Contabilidade). O sistema prevê os pagamentos sem duplicidade.
          </p>
          <div className="mt-3 flex items-center gap-3 text-xs font-semibold">
            <span className="bg-white/15 px-3 py-1 rounded-full">
              {recurringRules.filter((r) => r.active).length} Regras Ativas
            </span>
            <span className="bg-white/15 px-3 py-1 rounded-full">
              Previsão Mensal: {hideValues ? '••••••' : `R$ ${totalMonthlyCommitment.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </span>
          </div>
        </div>

        {/* Bloco de Ação: Gerar Lançamentos */}
        <div className="bg-white/10 backdrop-blur-md border border-white/20 p-3 rounded-xl flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full md:w-auto">
          <div className="flex flex-col">
            <label className="text-[10px] uppercase font-bold text-blue-100 tracking-wider">
              Mês Alvo
            </label>
            <input
              type="month"
              value={targetMonth}
              onChange={(e) => setTargetMonth(e.target.value)}
              className="h-8 px-2 text-xs font-bold rounded-lg bg-white text-slate-800 border-none outline-none"
            />
          </div>

          <button
            onClick={handleGenerateMonth}
            disabled={isGenerating || recurringRules.filter((r) => r.active).length === 0}
            className="h-8 px-3.5 bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white font-bold text-xs rounded-lg shadow-sm flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 mt-auto"
          >
            {isGenerating ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Gerando...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                Gerar Contas do Mês
              </>
            )}
          </button>
        </div>
      </div>

      {/* Feedback message banner */}
      {generationFeedback && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 border ${
            generationFeedback.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
              : generationFeedback.type === 'info'
              ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30'
              : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
          }`}
        >
          <div className="flex items-center gap-2">
            {generationFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="font-medium">{generationFeedback.message}</span>
          </div>
          <button
            onClick={() => setGenerationFeedback(null)}
            className="text-slate-400 hover:text-slate-600 font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* Header com botão de Adicionar Regra */}
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">
            Regras de Recorrência Cadastradas
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Contas geradas mensalmente de forma idempotente sem duplicação
          </p>
        </div>

        <button
          onClick={() => setIsModalOpen(true)}
          className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold text-xs rounded-xl shadow-sm shadow-blue-500/20 flex items-center gap-1.5 transition-all"
        >
          <Plus className="w-4 h-4" />
          Nova Regra Recorrente
        </button>
      </div>

      {/* Lista de Regras */}
      {recurringRules.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
          <Repeat className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
          <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300">
            Nenhuma despesa recorrente cadastrada
          </h4>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto mb-4">
            Cadastre seus gastos fixos mensais para gerar os compromissos com 1 clique no início de cada mês.
          </p>
          <button
            onClick={() => setIsModalOpen(true)}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm transition-all"
          >
            Cadastrar Primeira Regra
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {recurringRules.map((rule) => {
            const catDef = DEFAULT_EXPENSE_CATEGORIES.find((c) => c.id === rule.category);
            const CatIcon = resolveCategoryIcon(catDef?.iconName);

            return (
              <div
                key={rule.id}
                className={`p-4 rounded-2xl border transition-all ${
                  rule.active
                    ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-900/40 border-slate-200/60 dark:border-slate-800/60 opacity-60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${catDef?.bgColor || 'bg-blue-500/10'} ${catDef?.color || 'text-blue-600'}`}>
                      <CatIcon className="w-4 h-4" />
                    </div>
                    <div>
                      <h5 className="text-xs font-bold text-slate-800 dark:text-slate-100 line-clamp-1">
                        {rule.description}
                      </h5>
                      <span className="text-[10px] text-slate-400">
                        {catDef?.label || rule.category}
                      </span>
                    </div>
                  </div>

                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${rule.active ? 'bg-emerald-500/10 text-emerald-600' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'}`}>
                    {rule.active ? 'Ativa' : 'Pausada'}
                  </span>
                </div>

                <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 block">Vencimento</span>
                    <strong className="text-slate-700 dark:text-slate-300">
                      Todo dia {rule.dueDay}
                    </strong>
                  </div>

                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 block">Valor Previsto</span>
                    <strong className="text-sm font-black text-slate-900 dark:text-white">
                      {hideValues ? '••••••' : `R$ ${resolveRecurringRuleAmount(rule).toFixed(2)}`}
                    </strong>
                  </div>
                </div>

                {rule.supplierName && (
                  <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                    Fornecedor: <span className="font-semibold text-slate-700 dark:text-slate-300">{rule.supplierName}</span>
                  </p>
                )}

                <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <button
                    onClick={() => handleToggleActive(rule.id)}
                    className="text-[11px] font-semibold text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 flex items-center gap-1 transition-colors"
                  >
                    {rule.active ? (
                      <>
                        <PauseCircle className="w-3.5 h-3.5 text-amber-500" />
                        Pausar
                      </>
                    ) : (
                      <>
                        <PlayCircle className="w-3.5 h-3.5 text-emerald-500" />
                        Ativar
                      </>
                    )}
                  </button>

                  <button
                    onClick={() => handleDeleteRule(rule.id)}
                    className="p-1 rounded-lg text-slate-400 hover:text-rose-600 transition-colors"
                    title="Excluir regra"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal de Criação de Regra Recorrente */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Repeat className="w-4 h-4 text-blue-500" />
                Nova Regra de Despesa Recorrente
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateRule} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Descrição do Gasto Fixo *
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ex: Aluguel do Ponto Comercial, Link Fibra"
                  required
                  className="w-full h-9 px-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Valor Previsto (R$) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={expectedAmount}
                    onChange={(e) => setExpectedAmount(e.target.value)}
                    placeholder="0,00"
                    required
                    className="w-full h-9 px-3 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Dia do Vencimento *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    value={dueDay}
                    onChange={(e) => setDueDay(parseInt(e.target.value, 10))}
                    required
                    className="w-full h-9 px-3 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Categoria *
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full h-9 px-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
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
                    Periodicidade
                  </label>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value as RecurringFrequency)}
                    className="w-full h-9 px-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="mensal">Mensal</option>
                    <option value="semanal">Semanal</option>
                    <option value="bimestral">Bimestral</option>
                    <option value="trimestral">Trimestral</option>
                    <option value="anual">Anual</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Fornecedor / Beneficiário (Opcional)
                </label>
                <input
                  type="text"
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="Ex: Imobiliária Central, Enel"
                  className="w-full h-9 px-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-100"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm"
                >
                  Salvar Regra
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
