import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Calendar,
  DollarSign,
  FileText,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react';
import {
  Company,
  CompanyContract,
  CompanyPlan,
  ContractBillingCycle,
  ContractServiceItem
} from '../../types';
import { api } from '../../services/api';
import {
  CONTRACT_BILLING_CYCLE_LABELS,
  CONTRACT_STATUS_META,
  VALID_BILLING_CYCLES,
  formatApiErrorMessage,
  formatBillingCycleLabel,
  formatCurrencyBrl,
  generateContractClientRequestId,
  getTodayIsoDateLocal
} from '../../utils/contractHelpers';

interface ContractFormModalProps {
  isOpen: boolean;
  editingContract: CompanyContract | null;
  companies: Company[];
  plans: CompanyPlan[];
  defaultCompanyId?: string;
  onClose: () => void;
  onSaved: (contract: CompanyContract, isEdit: boolean) => void | Promise<void>;
}

function deriveInitialServicesFromPlan(plan?: CompanyPlan): ContractServiceItem[] {
  if (!plan) return [];
  const items: ContractServiceItem[] = [];
  if (plan.includesRemoteSupport !== false) {
    items.push({
      id: `srv-plan-${plan.id}-remote`,
      name: 'Suporte Remoto',
      quantity: 1,
      includedInBase: true
    });
  }
  if (Number(plan.preventiveVisitsPerMonth || 0) > 0) {
    items.push({
      id: `srv-plan-${plan.id}-preventive`,
      name: 'Visita Preventiva Mensal',
      quantity: Number(plan.preventiveVisitsPerMonth || 1),
      includedInBase: true
    });
  }
  if (plan.includesParts) {
    items.push({
      id: `srv-plan-${plan.id}-parts`,
      name: 'Cobertura de Peças',
      quantity: 1,
      includedInBase: true
    });
  }
  if (items.length === 0 && plan.coverageDetails) {
    items.push({
      id: `srv-plan-${plan.id}-coverage`,
      name: plan.coverageDetails,
      quantity: 1,
      includedInBase: true
    });
  }
  return items;
}

export const ContractFormModal: React.FC<ContractFormModalProps> = ({
  isOpen,
  editingContract,
  companies,
  plans,
  defaultCompanyId,
  onClose,
  onSaved
}) => {
  const isEdit = Boolean(editingContract);

  const [companyId, setCompanyId] = useState<string>('');
  const [planId, setPlanId] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [initialStatus, setInitialStatus] = useState<'em_negociacao' | 'ativo'>('em_negociacao');
  const [billingCycle, setBillingCycle] = useState<ContractBillingCycle>('mensal');
  const [customCycleMonths, setCustomCycleMonths] = useState<string>('2');
  const [billingAmount, setBillingAmount] = useState<string>('0');
  const [billingDay, setBillingDay] = useState<string>('10');
  const [startDate, setStartDate] = useState<string>(() => getTodayIsoDateLocal());
  const [endDate, setEndDate] = useState<string>('');
  const [autoRenew, setAutoRenew] = useState<boolean>(true);
  const [services, setServices] = useState<ContractServiceItem[]>([]);
  const [notes, setNotes] = useState<string>('');
  const [clientRequestId, setClientRequestId] = useState<string>(() =>
    generateContractClientRequestId('ctr-create')
  );

  // Novo item de serviço auxiliar
  const [newServiceName, setNewServiceName] = useState<string>('');
  const [newServiceQty, setNewServiceQty] = useState<string>('1');
  const [newServicePrice, setNewServicePrice] = useState<string>('');
  const [newServiceIncluded, setNewServiceIncluded] = useState<boolean>(true);

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMessage(null);
    setNewServiceName('');
    setNewServiceQty('1');
    setNewServicePrice('');
    setNewServiceIncluded(true);

    if (editingContract) {
      setCompanyId(editingContract.companyId);
      setPlanId(editingContract.planId || '');
      setTitle(editingContract.title || '');
      setDescription(editingContract.description || '');
      setBillingDay(String(editingContract.billingDay || 10));
      setStartDate(editingContract.startDate || getTodayIsoDateLocal());
      setEndDate(editingContract.endDate || '');
      setAutoRenew(Boolean(editingContract.autoRenew));
      setServices(
        Array.isArray(editingContract.includedServicesSnapshot)
          ? editingContract.includedServicesSnapshot.map((item) => ({ ...item }))
          : []
      );
      setNotes(editingContract.notes || '');
    } else {
      const initialCompany =
        defaultCompanyId ||
        companies.find((c) => c.active !== false)?.id ||
        companies[0]?.id ||
        '';
      setCompanyId(initialCompany);
      setPlanId('');
      setTitle('');
      setDescription('');
      setInitialStatus('em_negociacao');
      setBillingCycle('mensal');
      setCustomCycleMonths('2');
      setBillingAmount('0');
      setBillingDay('10');
      setStartDate(getTodayIsoDateLocal());
      setEndDate('');
      setAutoRenew(true);
      setServices([]);
      setNotes('');
      setClientRequestId(generateContractClientRequestId('ctr-create'));
    }
  }, [isOpen, editingContract, companies, defaultCompanyId]);

  if (!isOpen) return null;

  const selectedCompany = companies.find((c) => c.id === companyId);
  const selectedCompanyIsInactive = Boolean(selectedCompany && selectedCompany.active === false);

  const handlePlanSelectionChange = (nextPlanId: string) => {
    setPlanId(nextPlanId);
    if (isEdit || !nextPlanId) return;
    const plan = plans.find((p) => p.id === nextPlanId);
    if (!plan) return;
    setBillingAmount(String(Number(plan.monthlyFee || 0)));
    if (plan.billingCycle && VALID_BILLING_CYCLES.includes(plan.billingCycle as ContractBillingCycle)) {
      setBillingCycle(plan.billingCycle as ContractBillingCycle);
    }
    if (!title.trim()) {
      setTitle(`Contrato - ${plan.name}`);
    }
    const derived = deriveInitialServicesFromPlan(plan);
    if (derived.length > 0) {
      setServices(derived);
    }
  };

  const handleAddServiceItem = () => {
    const cleanName = newServiceName.trim();
    if (!cleanName) return;
    const parsedQty = Math.max(1, Math.trunc(Number(newServiceQty) || 1));
    const parsedPrice =
      newServicePrice.trim() !== '' && Number.isFinite(Number(newServicePrice))
        ? Math.max(0, Number(newServicePrice))
        : undefined;

    setServices((prev) => [
      ...prev,
      {
        id: `srv-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: cleanName,
        quantity: parsedQty,
        ...(parsedPrice !== undefined ? { unitPrice: parsedPrice } : {}),
        includedInBase: newServiceIncluded
      }
    ]);
    setNewServiceName('');
    setNewServiceQty('1');
    setNewServicePrice('');
    setNewServiceIncluded(true);
  };

  const handleRemoveServiceItem = (serviceId: string) => {
    setServices((prev) => prev.filter((item) => item.id !== serviceId));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMessage(null);

    if (!title.trim()) {
      setErrorMessage('Informe o título do contrato.');
      return;
    }

    const parsedBillingDay = Number(billingDay);
    if (!Number.isInteger(parsedBillingDay) || parsedBillingDay < 1 || parsedBillingDay > 31) {
      setErrorMessage('Dia de vencimento inválido. Informe um número inteiro entre 1 e 31.');
      return;
    }

    if (!startDate) {
      setErrorMessage('Informe a data de início de vigência.');
      return;
    }

    if (endDate && endDate < startDate) {
      setErrorMessage('A data de término não pode ser anterior à data de início.');
      return;
    }

    setIsSaving(true);
    try {
      let saved: CompanyContract;
      if (isEdit && editingContract) {
        saved = await api.updateCompanyContract(editingContract.id, {
          title: title.trim(),
          description: description.trim() || undefined,
          planId: planId ? planId : null,
          billingDay: parsedBillingDay,
          startDate,
          endDate: endDate ? endDate : null,
          autoRenew,
          includedServicesSnapshot: services,
          notes: notes.trim() || undefined
        });
      } else {
        if (!companyId) {
          setErrorMessage('Selecione uma empresa para vincular o contrato.');
          setIsSaving(false);
          return;
        }
        const parsedAmount = Number(billingAmount);
        if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
          setErrorMessage('Valor da cobrança inválido.');
          setIsSaving(false);
          return;
        }
        const parsedCustomMonths =
          billingCycle === 'personalizado' ? Number(customCycleMonths) : undefined;
        if (
          billingCycle === 'personalizado' &&
          (!Number.isInteger(parsedCustomMonths) ||
            (parsedCustomMonths || 0) < 1 ||
            (parsedCustomMonths || 0) > 120)
        ) {
          setErrorMessage('Informe a quantidade de meses do ciclo personalizado (1 a 120).');
          setIsSaving(false);
          return;
        }

        saved = await api.createCompanyContract({
          companyId,
          planId: planId || undefined,
          title: title.trim(),
          description: description.trim() || undefined,
          status: initialStatus,
          billingCycle,
          ...(billingCycle === 'personalizado' ? { customCycleMonths: parsedCustomMonths } : {}),
          billingAmount: parsedAmount,
          billingDay: parsedBillingDay,
          startDate,
          endDate: endDate || undefined,
          autoRenew,
          includedServicesSnapshot: services,
          notes: notes.trim() || undefined,
          clientRequestId
        });
      }

      await onSaved(saved, isEdit);
      onClose();
    } catch (err: any) {
      setErrorMessage(
        formatApiErrorMessage(
          err,
          isEdit ? 'Não foi possível atualizar o contrato.' : 'Não foi possível criar o contrato.'
        )
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      data-testid="contract-form-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="contract-form-modal-title"
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl my-auto flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="contract-form-modal-title" className="text-base font-black text-white truncate">
                {isEdit
                  ? `Editar Dados Operacionais — ${editingContract?.code}`
                  : 'Novo Contrato Corporativo'}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {isEdit
                  ? 'Valor, periodicidade e status permanecem protegidos e auditados por endpoints dedicados.'
                  : 'Vincule múltiplos contratos independentes por empresa mantendo o histórico imutável.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Fechar formulário de contrato"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form body */}
        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-5 flex-1">
          {errorMessage && (
            <div
              data-testid="contract-form-error"
              role="alert"
              className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Bloco somente leitura na edição para campos protegidos */}
          {isEdit && editingContract && (
            <div
              data-testid="contract-edit-locked-banner"
              className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2.5 text-xs"
            >
              <div className="flex items-center gap-2 text-amber-300 font-bold">
                <Lock className="w-4 h-4 shrink-0" />
                <span>Campos financeiros e de ciclo protegidos</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-slate-300">
                <div>
                  <span className="text-[10px] uppercase text-slate-500 font-bold block">
                    Empresa (Snapshot)
                  </span>
                  <strong className="text-white">{editingContract.companyNameSnapshot}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-500 font-bold block">
                    Valor / Periodicidade
                  </span>
                  <strong className="text-emerald-400">
                    {formatCurrencyBrl(editingContract.billingAmount)} •{' '}
                    {formatBillingCycleLabel(
                      editingContract.billingCycle,
                      editingContract.customCycleMonths
                    )}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-500 font-bold block">
                    Status Atual
                  </span>
                  <span
                    className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      CONTRACT_STATUS_META[editingContract.status].badgeClass
                    }`}
                  >
                    {CONTRACT_STATUS_META[editingContract.status].label}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-slate-400">
                Para alterar valor, periodicidade ou situação contratual, utilize os botões{' '}
                <strong className="text-slate-200">Reajustar</strong> ou{' '}
                <strong className="text-slate-200">Alterar Status</strong> no detalhe do contrato.
              </p>
            </div>
          )}

          {/* Empresa e Plano */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-blue-400" />
                <span>Empresa Vinculada *</span>
              </label>
              {isEdit && editingContract ? (
                <input
                  type="text"
                  value={editingContract.currentCompanyName || editingContract.companyNameSnapshot}
                  disabled
                  className="w-full bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-400 cursor-not-allowed"
                />
              ) : (
                <select
                  data-testid="contract-form-company"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                  required
                >
                  <option value="">Selecione uma empresa...</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {(c.tradeName || c.corporateName) +
                        (c.active === false ? ' (Cadastro Inativo)' : '')}
                    </option>
                  ))}
                </select>
              )}
              {!isEdit && selectedCompanyIsInactive && initialStatus === 'ativo' && (
                <p className="mt-1.5 text-[11px] text-amber-300 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Empresa inativa: crie como Em negociação ou reative a empresa antes de ativar.
                  </span>
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                <span>Plano de Referência (Opcional)</span>
              </label>
              <select
                data-testid="contract-form-plan"
                value={planId}
                onChange={(e) => handlePlanSelectionChange(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
              >
                <option value="">Sem plano / Contrato personalizado</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({formatCurrencyBrl(p.monthlyFee)} / {p.billingCycle})
                    {p.active === false ? ' [Inativo]' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Título e Descrição */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Título do Contrato *
              </label>
              <input
                type="text"
                data-testid="contract-form-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Contrato Suporte TI Matriz / Locação Backup Nuvem"
                className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Descrição / Objeto do Contrato
              </label>
              <textarea
                data-testid="contract-form-description"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Escopo resumido dos serviços e equipamentos cobertos..."
                className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Campos financeiros apenas na criação */}
          {!isEdit && (
            <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
                  <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Valor, Periodicidade e Status Inicial</span>
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Situação Inicial *
                  </label>
                  <select
                    data-testid="contract-form-status"
                    value={initialStatus}
                    onChange={(e) =>
                      setInitialStatus(e.target.value as 'em_negociacao' | 'ativo')
                    }
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                  >
                    <option value="em_negociacao">Em negociação</option>
                    <option value="ativo">Ativo imediatamente</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Periodicidade *
                  </label>
                  <select
                    data-testid="contract-form-cycle"
                    value={billingCycle}
                    onChange={(e) => setBillingCycle(e.target.value as ContractBillingCycle)}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                  >
                    {VALID_BILLING_CYCLES.map((cycle) => (
                      <option key={cycle} value={cycle}>
                        {CONTRACT_BILLING_CYCLE_LABELS[cycle]}
                      </option>
                    ))}
                  </select>
                </div>

                {billingCycle === 'personalizado' && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      Meses do Ciclo *
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      step={1}
                      data-testid="contract-form-custom-months"
                      value={customCycleMonths}
                      onChange={(e) => setCustomCycleMonths(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Valor da Cobrança (R$) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    data-testid="contract-form-amount"
                    value={billingAmount}
                    onChange={(e) => setBillingAmount(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                    required
                  />
                </div>
              </div>
            </div>
          )}

          {/* Datas e Vencimento */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                <span>Dia de Vencimento (1-31) *</span>
              </label>
              <input
                type="number"
                min={1}
                max={31}
                step={1}
                data-testid="contract-form-billing-day"
                value={billingDay}
                onChange={(e) => setBillingDay(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Início da Vigência *
              </label>
              <input
                type="date"
                data-testid="contract-form-start-date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                Término da Vigência (Opcional)
              </label>
              <input
                type="date"
                data-testid="contract-form-end-date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
              />
            </div>
          </div>

          {/* Renovação automática */}
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              data-testid="contract-form-auto-renew"
              checked={autoRenew}
              onChange={(e) => setAutoRenew(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-cyan-500"
            />
            <span>Renovação automática prevista ao final da vigência</span>
          </label>

          {/* Serviços incluídos no snapshot */}
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-200">
                Serviços Incluídos no Escopo (Snapshot)
              </h3>
              <p className="text-[11px] text-slate-400">
                Estes itens ficam gravados diretamente no contrato e não sofrem alteração automática caso o plano de origem mude.
              </p>
            </div>

            {services.length > 0 && (
              <div className="space-y-2">
                {services.map((srv) => (
                  <div
                    key={srv.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-white">{srv.name}</span>
                      <span className="text-slate-400 ml-2">
                        Qtd: {srv.quantity}
                        {srv.unitPrice !== undefined ? ` • ${formatCurrencyBrl(srv.unitPrice)}` : ''}
                        {srv.includedInBase !== false ? ' • Incluso' : ' • Adicional'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveServiceItem(srv.id)}
                      className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800"
                      title="Remover serviço"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center pt-1">
              <input
                type="text"
                data-testid="contract-service-name-input"
                value={newServiceName}
                onChange={(e) => setNewServiceName(e.target.value)}
                placeholder="Nome do serviço (ex: Visita Preventiva, Backup Cloud)"
                className="sm:col-span-5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none"
              />
              <input
                type="number"
                min={1}
                step={1}
                value={newServiceQty}
                onChange={(e) => setNewServiceQty(e.target.value)}
                placeholder="Qtd"
                className="sm:col-span-2 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                value={newServicePrice}
                onChange={(e) => setNewServicePrice(e.target.value)}
                placeholder="Valor unit. (opc.)"
                className="sm:col-span-3 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none"
              />
              <button
                type="button"
                data-testid="contract-service-add-btn"
                onClick={handleAddServiceItem}
                className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Incluir</span>
              </button>
            </div>
          </div>

          {/* Observações */}
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">
              Observações Internas
            </label>
            <textarea
              data-testid="contract-form-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Condições particulares, horários de atendimento ou detalhes operacionais..."
              className="w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
            />
          </div>

          {/* Rodapé */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              data-testid="contract-form-submit"
              disabled={isSaving}
              className="px-5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold shadow-lg shadow-cyan-600/25 transition disabled:opacity-60"
            >
              {isSaving
                ? 'Salvando...'
                : isEdit
                ? 'Salvar Alterações Operacionais'
                : 'Cadastrar Contrato'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
