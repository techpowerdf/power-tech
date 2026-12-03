import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Link2,
  ShieldCheck,
  User,
  Users,
  X
} from 'lucide-react';
import {
  Company,
  CrmConversionMode,
  CrmConvertOpportunityPayload,
  CrmConvertOpportunityResponse,
  CrmOpportunity,
  Customer
} from '../../types';
import { api } from '../../services/api';
import { cleanCnpj, formatCNPJ, validateCnpj } from '../../services/cnpj';
import { formatCurrencyBrl, generateCrmClientRequestId } from '../../utils/crmHelpers';

interface CrmConvertCompanyModalProps {
  isOpen: boolean;
  opportunity: CrmOpportunity | null;
  companies: Company[];
  customers: Customer[];
  onClose: () => void;
  onConverted: (response: CrmConvertOpportunityResponse) => void | Promise<void>;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const CrmConvertCompanyModal: React.FC<CrmConvertCompanyModalProps> = ({
  isOpen,
  opportunity,
  companies,
  customers,
  onClose,
  onConverted
}) => {
  const [step, setStep] = useState<'review' | 'confirm'>('review');
  const [mode, setMode] = useState<CrmConversionMode>('create_new');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');

  // Campos revisáveis para criação de nova empresa
  const [corporateName, setCorporateName] = useState<string>('');
  const [tradeName, setTradeName] = useState<string>('');
  const [cnpj, setCnpj] = useState<string>('');
  const [cnae, setCnae] = useState<string>('');
  const [porte, setPorte] = useState<string>('');
  const [city, setCity] = useState<string>('');
  const [stateUf, setStateUf] = useState<string>('');
  const [contactName, setContactName] = useState<string>('');
  const [contactRole, setContactRole] = useState<string>('');
  const [contactPhone, setContactPhone] = useState<string>('');
  const [contactWhatsapp, setContactWhatsapp] = useState<string>('');
  const [contactEmail, setContactEmail] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Chave estável para a tentativa de conversão: mantida em falhas de rede/timeout para idempotência
  const conversionRequestIdRef = useRef<string>(generateCrmClientRequestId());
  const lastOppIdRef = useRef<string | null>(null);
  const isOpenRef = useRef<boolean>(isOpen);
  isOpenRef.current = isOpen;

  const sortedCompanies = useMemo(
    () =>
      [...companies].sort((a, b) =>
        (a.tradeName || a.corporateName || '').localeCompare(b.tradeName || b.corporateName || '', 'pt-BR')
      ),
    [companies]
  );

  const sortedCustomers = useMemo(
    () =>
      [...customers].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR')),
    [customers]
  );

  const activeTargetCompany = useMemo(
    () => (mode === 'link_existing' && selectedCompanyId ? companies.find((c) => c.id === selectedCompanyId) || null : null),
    [mode, selectedCompanyId, companies]
  );

  // CNPJ de referência para detecção de duplicidades e correspondência de clientes PJ (preservando letras A-Z)
  const effectiveNormalizedCnpj = useMemo(() => {
    if (mode === 'link_existing' && activeTargetCompany) {
      return cleanCnpj(activeTargetCompany.cnpj);
    }
    return cleanCnpj(cnpj);
  }, [mode, activeTargetCompany, cnpj]);

  const matchingCompaniesByCnpj = useMemo(() => {
    if (effectiveNormalizedCnpj.length !== 14) return [];
    return companies.filter((c) => cleanCnpj(c.cnpj) === effectiveNormalizedCnpj);
  }, [companies, effectiveNormalizedCnpj]);

  const matchingCustomersByCnpj = useMemo(() => {
    if (effectiveNormalizedCnpj.length !== 14) return [];
    return customers.filter((cust) => cleanCnpj(cust.document) === effectiveNormalizedCnpj);
  }, [customers, effectiveNormalizedCnpj]);

  const selectedCustomer = useMemo(
    () => (selectedCustomerId ? customers.find((c) => c.id === selectedCustomerId) || null : null),
    [customers, selectedCustomerId]
  );

  const customerCnpjConflict = useMemo(() => {
    if (!selectedCustomer) return null;
    const custDoc = cleanCnpj(selectedCustomer.document);
    if (custDoc.length === 14 && effectiveNormalizedCnpj.length === 14 && custDoc !== effectiveNormalizedCnpj) {
      return {
        customerDoc: custDoc,
        targetCnpj: effectiveNormalizedCnpj
      };
    }
    if (mode === 'link_existing' && activeTargetCompany?.customerId && activeTargetCompany.customerId !== selectedCustomer.id) {
      return {
        existingCustomerId: activeTargetCompany.customerId
      };
    }
    return null;
  }, [selectedCustomer, effectiveNormalizedCnpj, mode, activeTargetCompany]);

  // Inicializa formulário e correspondências ao abrir
  useEffect(() => {
    isOpenRef.current = isOpen;
    if (!isOpen || !opportunity) {
      if (!isOpen) {
        lastOppIdRef.current = null;
        setIsSubmitting(false);
        setFormError(null);
      }
      return;
    }

    // Gera novo conversionRequestId ao abrir para esta sessão/oportunidade
    if (lastOppIdRef.current !== opportunity.id) {
      conversionRequestIdRef.current = generateCrmClientRequestId();
      lastOppIdRef.current = opportunity.id;
    }

    const oppCnpjClean = cleanCnpj(opportunity.cnpj);
    const matchedCompanies =
      oppCnpjClean.length === 14
        ? companies.filter((c) => cleanCnpj(c.cnpj) === oppCnpjClean)
        : [];
    const matchedCustomers =
      oppCnpjClean.length === 14
        ? customers.filter((cust) => cleanCnpj(cust.document) === oppCnpjClean)
        : [];

    setStep('review');
    setFormError(null);
    setIsSubmitting(false);

    setCorporateName(opportunity.corporateName || opportunity.companyName || '');
    setTradeName(opportunity.companyName || '');
    setCnpj(opportunity.cnpj ? formatCNPJ(opportunity.cnpj) : '');
    setCnae(opportunity.cnae || '');
    setPorte(opportunity.porte || '');
    setCity(opportunity.city || '');
    setStateUf(opportunity.state || '');
    setContactName(opportunity.contactName || '');
    setContactRole(opportunity.contactRole || '');
    setContactPhone(opportunity.contactPhone || '');
    setContactWhatsapp(opportunity.contactWhatsapp || '');
    setContactEmail(opportunity.contactEmail || '');
    setNotes(opportunity.notes || '');

    // Detecção automática de empresa existente (evitando duplicação)
    const preLinkedComp = opportunity.companyId
      ? companies.find((c) => c.id === opportunity.companyId) || null
      : null;

    if (preLinkedComp) {
      setMode('link_existing');
      setSelectedCompanyId(preLinkedComp.id);
    } else if (matchedCompanies.length === 1) {
      setMode('link_existing');
      setSelectedCompanyId(matchedCompanies[0].id);
    } else if (matchedCompanies.length > 1) {
      // Múltiplas correspondências: exige decisão explícita do usuário
      setMode('link_existing');
      setSelectedCompanyId('');
    } else {
      setMode('create_new');
      setSelectedCompanyId('');
    }

    // Regra obrigatória: não selecionar automaticamente cliente se houver mais de uma correspondência
    if (matchedCustomers.length === 1) {
      setSelectedCustomerId(matchedCustomers[0].id);
    } else {
      setSelectedCustomerId('');
    }
  }, [isOpen, opportunity?.id]);

  if (!isOpen || !opportunity) return null;

  const isCreateMode = mode === 'create_new';
  const hasCompanyConflictInCreateMode = isCreateMode && matchingCompaniesByCnpj.length > 0;
  const hasPreLinkedOppCompany = Boolean(opportunity.companyId && companies.some((c) => c.id === opportunity.companyId));

  const validateBeforeConfirm = (): boolean => {
    setFormError(null);

    if (opportunity.stage !== 'fechado_ganho') {
      setFormError('Somente oportunidades marcadas como "Fechado Ganho" podem ser convertidas.');
      return false;
    }

    if (opportunity.convertedCompanyId) {
      setFormError('Esta oportunidade já foi convertida anteriormente.');
      return false;
    }

    if (mode === 'link_existing') {
      if (!selectedCompanyId || !activeTargetCompany) {
        setFormError('Selecione a empresa existente que deseja vincular na conversão.');
        return false;
      }
    } else {
      if (!corporateName.trim()) {
        setFormError('A Razão Social da empresa é obrigatória.');
        return false;
      }

      const cleanDoc = cleanCnpj(cnpj);
      if (cleanDoc) {
        const check = validateCnpj(cleanDoc);
        if (!check.valid) {
          setFormError(check.error || 'O CNPJ informado é inválido.');
          return false;
        }
        if (matchingCompaniesByCnpj.length > 0) {
          setFormError(
            `Conflito de CNPJ: já existe empresa cadastrada com este CNPJ (${matchingCompaniesByCnpj
              .map((m) => m.tradeName || m.corporateName)
              .join(', ')}). Alterne para "Vincular Empresa Existente" ou ajuste o CNPJ.`
          );
          return false;
        }
      }

      const trimmedEmail = contactEmail.trim();
      if (trimmedEmail && !EMAIL_REGEX.test(trimmedEmail)) {
        setFormError('O e-mail de contato informado não é válido.');
        return false;
      }
    }

    if (customerCnpjConflict) {
      if ('existingCustomerId' in customerCnpjConflict && customerCnpjConflict.existingCustomerId) {
        setFormError(
          'A empresa selecionada já está vinculada a outro cliente cadastrado. Remova o vínculo de cliente ou escolha o cliente já associado.'
        );
      } else {
        setFormError(
          `Conflito de CNPJ com cliente selecionado: o CNPJ do cliente (${formatCNPJ(
            customerCnpjConflict.customerDoc
          )}) diverge do CNPJ da empresa (${formatCNPJ(customerCnpjConflict.targetCnpj)}). Ajuste o vínculo antes de confirmar.`
        );
      }
      return false;
    }

    return true;
  };

  const handleGoToConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateBeforeConfirm()) return;
    setStep('confirm');
  };

  const handleExecuteConvert = async () => {
    if (isSubmitting) return;
    if (!validateBeforeConfirm()) {
      setStep('review');
      return;
    }

    const payload: CrmConvertOpportunityPayload = {
      mode,
      conversionRequestId: conversionRequestIdRef.current
    };

    if (mode === 'link_existing') {
      payload.companyId = selectedCompanyId;
    } else {
      payload.corporateName = corporateName.trim();
      payload.tradeName = (tradeName.trim() || corporateName.trim());
      payload.cnpj = cleanCnpj(cnpj);
      payload.cnae = cnae.trim();
      payload.porte = porte.trim();
      payload.city = city.trim();
      payload.state = stateUf.trim();
      payload.contactName = contactName.trim() || 'RESPONSÁVEL';
      payload.contactRole = contactRole.trim();
      payload.contactPhone = contactPhone.trim();
      payload.contactWhatsapp = contactWhatsapp.trim();
      payload.contactEmail = contactEmail.trim();
      payload.notes = notes.trim();
    }

    if (selectedCustomerId) {
      payload.customerId = selectedCustomerId;
    }

    setFormError(null);
    setIsSubmitting(true);

    try {
      const response = await api.convertCrmOpportunity(opportunity.id, payload);
      // Nova chave somente após conclusão bem-sucedida
      conversionRequestIdRef.current = generateCrmClientRequestId();
      await onConverted(response);
      onClose();
    } catch (err: any) {
      // Mantém o mesmo conversionRequestIdRef.current para retry idempotente após falha de rede/timeout
      setFormError(
        err?.message || 'Falha ao converter oportunidade. Você pode tentar novamente com segurança.'
      );
    } finally {
      if (isOpenRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-[58] flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      data-testid="crm-convert-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="crm-convert-modal-title"
        data-testid="crm-convert-modal"
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl my-auto flex flex-col max-h-[90vh]"
      >
        {/* Cabeçalho */}
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-emerald-600/20 text-emerald-400 border border-emerald-500/30">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="crm-convert-modal-title" className="text-sm font-bold text-white truncate">
                Converter Oportunidade {opportunity.code || ''} em Empresa Cliente
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {step === 'review'
                  ? 'Revise os dados cadastrais e eventuais vínculos existentes antes de confirmar.'
                  : 'Confirme os dados finais abaixo para executar a conversão atômica.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Fechar modal de conversão"
            className="text-slate-400 hover:text-white p-1 rounded-lg transition disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Conteúdo */}
        {step === 'review' ? (
          <form onSubmit={handleGoToConfirm} noValidate className="p-5 space-y-4 overflow-y-auto text-xs flex-1">
            {formError && (
              <div
                role="alert"
                data-testid="crm-convert-error"
                className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span className="font-semibold leading-relaxed">{formError}</span>
              </div>
            )}

            {/* Alertas de detecção de correspondência existente */}
            {matchingCompaniesByCnpj.length > 0 && (
              <div
                data-testid="crm-convert-company-match-alert"
                className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      {matchingCompaniesByCnpj.length === 1
                        ? 'Empresa já cadastrada encontrada com este CNPJ'
                        : `${matchingCompaniesByCnpj.length} empresas encontradas com este CNPJ`}
                    </p>
                    <p className="text-[11px] text-amber-200/80">
                      {matchingCompaniesByCnpj.map((m) => `${m.tradeName || m.corporateName} (${formatCNPJ(m.cnpj)})`).join(' • ')}
                    </p>
                  </div>
                </div>
                {mode === 'create_new' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('link_existing');
                      if (matchingCompaniesByCnpj.length === 1) {
                        setSelectedCompanyId(matchingCompaniesByCnpj[0].id);
                      }
                      setFormError(null);
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition"
                  >
                    Vincular à empresa existente
                  </button>
                )}
              </div>
            )}

            {/* Escolha do Modo de Conversão */}
            <div className="bg-slate-950/70 p-3.5 rounded-xl border border-slate-800 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-slate-300 font-bold flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Modo de Conversão</span>
                </span>
                <div className="inline-flex bg-slate-900 border border-slate-800 rounded-xl p-1">
                  <button
                    type="button"
                    disabled={hasPreLinkedOppCompany}
                    onClick={() => {
                      setMode('create_new');
                      setFormError(null);
                    }}
                    data-testid="crm-convert-mode-create"
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition disabled:opacity-40 disabled:cursor-not-allowed ${
                      mode === 'create_new'
                        ? 'bg-emerald-600 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Criar nova empresa
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('link_existing');
                      setFormError(null);
                    }}
                    data-testid="crm-convert-mode-link"
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition ${
                      mode === 'link_existing'
                        ? 'bg-indigo-600 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Vincular empresa existente
                  </button>
                </div>
              </div>

              {mode === 'link_existing' && (
                <div className="space-y-3">
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">
                      Selecionar Empresa Cadastrada *
                    </label>
                    <select
                      aria-label="Selecionar empresa existente para conversão"
                      value={selectedCompanyId}
                      disabled={hasPreLinkedOppCompany}
                      onChange={(e) => {
                        setSelectedCompanyId(e.target.value);
                        setFormError(null);
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500 disabled:opacity-70"
                    >
                      <option value="">Selecione a empresa de destino...</option>
                      {sortedCompanies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.tradeName || c.corporateName}
                          {c.cnpj ? ` — ${formatCNPJ(c.cnpj)}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeTargetCompany && (
                    <div
                      data-testid="crm-convert-linked-company-summary"
                      className="p-3 rounded-xl bg-slate-900 border border-indigo-500/30 space-y-1.5 text-[11px]"
                    >
                      <span className="font-bold text-indigo-300 flex items-center gap-1.5 uppercase tracking-wide">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Empresa Existente Selecionada (dados operacionais preservados)</span>
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-300">
                        <div>
                          <span className="text-slate-500 block">Razão Social:</span>
                          <strong className="text-white">{activeTargetCompany.corporateName}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500 block">CNPJ:</span>
                          <span className="font-mono">{activeTargetCompany.cnpj ? formatCNPJ(activeTargetCompany.cnpj) : 'Não informado'}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Contrato / Plano:</span>
                          <span>
                            {activeTargetCompany.planName || 'Sem plano'} •{' '}
                            {formatCurrencyBrl(activeTargetCompany.planValue || 0)} ({activeTargetCompany.planStatus})
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Formulário de revisão para criar nova empresa */}
            {mode === 'create_new' && (
              <div className="bg-slate-950/50 p-3.5 rounded-xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Dados Cadastrais da Nova Empresa</span>
                  </span>
                  <span className="text-[10px] text-emerald-300 bg-emerald-950/50 border border-emerald-500/30 px-2 py-0.5 rounded">
                    Status inicial: Em Negociação (R$ 0,00 • Sem contratos automáticos)
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Razão Social *</label>
                    <input
                      type="text"
                      aria-label="Razão Social na conversão"
                      value={corporateName}
                      onChange={(e) => setCorporateName(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Nome Fantasia *</label>
                    <input
                      type="text"
                      aria-label="Nome Fantasia na conversão"
                      value={tradeName}
                      onChange={(e) => setTradeName(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">CNPJ (opcional)</label>
                    <input
                      type="text"
                      aria-label="CNPJ na conversão"
                      value={cnpj}
                      onChange={(e) => {
                        setCnpj(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="00.000.000/0000-00"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">CNAE</label>
                    <input
                      type="text"
                      aria-label="CNAE na conversão"
                      value={cnae}
                      onChange={(e) => setCnae(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Porte</label>
                    <input
                      type="text"
                      aria-label="Porte na conversão"
                      value={porte}
                      onChange={(e) => setPorte(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="text-slate-300 font-bold block mb-1">Cidade</label>
                    <input
                      type="text"
                      aria-label="Cidade na conversão"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">UF</label>
                    <input
                      type="text"
                      maxLength={2}
                      aria-label="UF na conversão"
                      value={stateUf}
                      onChange={(e) => setStateUf(e.target.value.toUpperCase())}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-slate-800/80 pt-3">
                  <div>
                    <label className="text-slate-300 font-bold block mb-1 flex items-center gap-1">
                      <User className="w-3 h-3 text-slate-400" />
                      <span>Contato Principal</span>
                    </label>
                    <input
                      type="text"
                      aria-label="Contato principal na conversão"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Cargo do Contato</label>
                    <input
                      type="text"
                      aria-label="Cargo do contato na conversão"
                      value={contactRole}
                      onChange={(e) => setContactRole(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">Telefone</label>
                    <input
                      type="text"
                      aria-label="Telefone na conversão"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-bold block mb-1">WhatsApp</label>
                    <input
                      type="text"
                      aria-label="WhatsApp na conversão"
                      value={contactWhatsapp}
                      onChange={(e) => setContactWhatsapp(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-slate-300 font-bold block mb-1">E-mail</label>
                  <input
                    type="email"
                    aria-label="E-mail na conversão"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="text-slate-300 font-bold block mb-1">Observações</label>
                  <textarea
                    rows={2}
                    aria-label="Observações na conversão"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500 resize-y"
                  />
                </div>
              </div>
            )}

            {/* Vínculo opcional com Cliente (Customer) */}
            <div className="bg-slate-950/70 p-3.5 rounded-xl border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-slate-300 font-bold flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Vincular Cliente Cadastrado (opcional — PJ)</span>
                </label>
                {matchingCustomersByCnpj.length === 1 && (
                  <span className="text-[10px] font-bold text-emerald-300 bg-emerald-950/60 border border-emerald-500/30 px-2 py-0.5 rounded">
                    1 cliente compatível encontrado pelo CNPJ
                  </span>
                )}
              </div>

              {matchingCustomersByCnpj.length > 1 && (
                <div
                  data-testid="crm-convert-multiple-customers-alert"
                  className="p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-[11px]"
                >
                  Foram encontrados <strong>{matchingCustomersByCnpj.length}</strong> clientes com este mesmo CNPJ ({matchingCustomersByCnpj.map((c) => c.name).join(', ')}). Nenhum foi selecionado automaticamente — escolha manualmente abaixo se desejar vincular.
                </div>
              )}

              <select
                aria-label="Cliente vinculado na conversão"
                value={selectedCustomerId}
                onChange={(e) => {
                  setSelectedCustomerId(e.target.value);
                  setFormError(null);
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="">Não vincular cliente neste momento</option>
                {matchingCustomersByCnpj.length > 0 && (
                  <optgroup label="Clientes compatíveis pelo CNPJ">
                    {matchingCustomersByCnpj.map((cust) => (
                      <option key={`match-${cust.id}`} value={cust.id}>
                        [Compatível] {cust.name} — {formatCNPJ(cust.document)}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Todos os clientes cadastrados">
                  {sortedCustomers
                    .filter((c) => !matchingCustomersByCnpj.some((m) => m.id === c.id))
                    .map((cust) => (
                      <option key={cust.id} value={cust.id}>
                        {cust.name}
                        {cust.document ? ` — ${cust.document}` : ''}
                      </option>
                    ))}
                </optgroup>
              </select>

              {customerCnpjConflict && (
                <div
                  data-testid="crm-convert-customer-conflict-alert"
                  className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/40 text-rose-200 text-[11px] flex items-center gap-2"
                >
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span>
                    {'existingCustomerId' in customerCnpjConflict
                      ? 'Esta empresa já está vinculada a outro cliente cadastrado.'
                      : `Conflito de CNPJ: o cliente selecionado possui documento ${formatCNPJ(
                          customerCnpjConflict.customerDoc
                        )}, diferente do CNPJ da empresa (${formatCNPJ(
                          customerCnpjConflict.targetCnpj
                        )}).`}
                  </span>
                </div>
              )}
            </div>

            {/* Rodapé Etapa 1 */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={hasCompanyConflictInCreateMode || Boolean(customerCnpjConflict)}
                data-testid="crm-convert-review-next-button"
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-lg shadow-emerald-600/25 transition disabled:opacity-50"
              >
                Revisar e Confirmar Conversão
              </button>
            </div>
          </form>
        ) : (
          /* ETAPA 2: Resumo de Confirmação Final */
          <div className="p-5 space-y-4 overflow-y-auto text-xs flex-1" data-testid="crm-convert-confirm-step">
            {formError && (
              <div
                role="alert"
                data-testid="crm-convert-error"
                className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span className="font-semibold leading-relaxed">{formError}</span>
              </div>
            )}

            <div className="bg-slate-950/85 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs uppercase tracking-wider">
                <CheckCircle2 className="w-4 h-4" />
                <span>Resumo da Conversão em Empresa Cliente</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] text-slate-300 border-t border-slate-800 pt-3">
                <div>
                  <span className="text-slate-500 block">Operação:</span>
                  <strong className="text-white">
                    {mode === 'link_existing'
                      ? 'Vincular a Empresa Existente (sem duplicidade)'
                      : 'Criar Nova Empresa no Módulo Empresas'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Oportunidade Origem:</span>
                  <strong className="text-white">
                    {opportunity.code} — {opportunity.companyName}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Razão Social / Fantasia:</span>
                  <strong className="text-white">
                    {mode === 'link_existing' && activeTargetCompany
                      ? `${activeTargetCompany.corporateName} (${activeTargetCompany.tradeName || activeTargetCompany.corporateName})`
                      : `${corporateName.trim().toUpperCase()} (${(tradeName.trim() || corporateName.trim()).toUpperCase()})`}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">CNPJ:</span>
                  <span className="font-mono text-white">
                    {effectiveNormalizedCnpj ? formatCNPJ(effectiveNormalizedCnpj) : 'Não informado'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Cliente PJ Vinculado:</span>
                  <span className="text-white">
                    {selectedCustomer
                      ? `${selectedCustomer.name}${selectedCustomer.document ? ` (${formatCNPJ(selectedCustomer.document)})` : ''}`
                      : 'Nenhum vínculo de cliente'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Histórico CRM & Financeiro:</span>
                  <span className="text-emerald-300">
                    {Array.isArray(opportunity.activities) ? opportunity.activities.length : 0} atividade(s) preservada(s) • Sem lançamentos automáticos
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800 flex-wrap">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setStep('review');
                  setFormError(null);
                }}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold inline-flex items-center gap-1.5 transition disabled:opacity-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Voltar e Ajustar</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold transition disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleExecuteConvert}
                  data-testid="crm-convert-confirm-button"
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-lg shadow-emerald-600/25 inline-flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isSubmitting ? 'Convertendo...' : 'Confirmar Conversão'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
