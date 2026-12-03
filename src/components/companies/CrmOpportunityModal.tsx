import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  DollarSign,
  Link2,
  Search,
  ShieldCheck,
  TrendingUp,
  User,
  X
} from 'lucide-react';
import {
  Company,
  CompanyPlan,
  CrmLeadSource,
  CrmNextActionType,
  CrmOpportunity,
  CrmPriority,
  CrmSegment,
  CrmStage
} from '../../types';
import { api } from '../../services/api';
import {
  cleanCnpj,
  formatCNPJ,
  lookupCNPJDetailed,
  validateCnpj
} from '../../services/cnpj';
import {
  CRM_LEAD_SOURCE_LABELS,
  CRM_NEXT_ACTION_TYPE_LABELS,
  CRM_SEGMENT_LABELS,
  CRM_STAGE_META,
  CRM_STAGE_ORDER,
  buildValidCompanyIdSet,
  formatCurrencyBrl,
  getCrmConversionLinkStatus
} from '../../utils/crmHelpers';

interface CrmOpportunityModalProps {
  isOpen: boolean;
  editingOpportunity: CrmOpportunity | null;
  companies: Company[];
  plans: CompanyPlan[];
  onClose: () => void;
  onSaved: (opportunity: CrmOpportunity, isEdit: boolean) => void | Promise<void>;
}

const LEAD_SOURCE_KEYS: CrmLeadSource[] = [
  'indicacao',
  'visita_presencial',
  'telefone',
  'whatsapp',
  'site',
  'instagram',
  'outro'
];

const NEXT_ACTION_KEYS: CrmNextActionType[] = [
  'ligacao',
  'whatsapp',
  'visita',
  'reuniao',
  'enviar_proposta',
  'outro'
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const CrmOpportunityModal: React.FC<CrmOpportunityModalProps> = ({
  isOpen,
  editingOpportunity,
  companies,
  plans,
  onClose,
  onSaved
}) => {
  const [linkMode, setLinkMode] = useState<'prospecto' | 'empresa_existente'>('prospecto');
  const [companyId, setCompanyId] = useState<string>('');
  const [cnpj, setCnpj] = useState<string>('');
  const [companyName, setCompanyName] = useState<string>('');
  const [corporateName, setCorporateName] = useState<string>('');
  const [segment, setSegment] = useState<CrmSegment>('escritorio');
  const [cnae, setCnae] = useState<string>('');
  const [porte, setPorte] = useState<string>('');
  const [city, setCity] = useState<string>('');
  const [stateUf, setStateUf] = useState<string>('');

  const [contactName, setContactName] = useState<string>('');
  const [contactRole, setContactRole] = useState<string>('');
  const [contactPhone, setContactPhone] = useState<string>('');
  const [contactWhatsapp, setContactWhatsapp] = useState<string>('');
  const [contactEmail, setContactEmail] = useState<string>('');

  const [leadSource, setLeadSource] = useState<CrmLeadSource | ''>('');
  const [stage, setStage] = useState<CrmStage>('prospeccao');
  const [priority, setPriority] = useState<CrmPriority>('media');
  const [estimatedEquipmentsCount, setEstimatedEquipmentsCount] = useState<string>('');
  const [interestedPlanId, setInterestedPlanId] = useState<string>('');
  const [estimatedMonthlyValue, setEstimatedMonthlyValue] = useState<string>('');
  const [estimatedOneTimeValue, setEstimatedOneTimeValue] = useState<string>('');
  const [probability, setProbability] = useState<string>('');

  const [nextActionType, setNextActionType] = useState<CrmNextActionType | ''>('');
  const [nextActionDate, setNextActionDate] = useState<string>('');
  const [nextAction, setNextAction] = useState<string>('');
  const [lostReason, setLostReason] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  const [isSearchingCnpj, setIsSearchingCnpj] = useState<boolean>(false);
  const [cnpjFeedback, setCnpjFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const formScrollRef = useRef<HTMLFormElement | null>(null);

  // Proteção contra respostas assíncronas antigas e sobrescrita de edição manual durante consulta de CNPJ
  const isOpenRef = useRef<boolean>(isOpen);
  const modalSessionRef = useRef<number>(0);
  const lookupSeqRef = useRef<number>(0);

  const companyNameRef = useRef<string>('');
  const corporateNameRef = useRef<string>('');
  const contactPhoneRef = useRef<string>('');
  const contactWhatsappRef = useRef<string>('');
  const contactEmailRef = useRef<string>('');

  const companyNameRevisionRef = useRef<number>(0);
  const corporateNameRevisionRef = useRef<number>(0);
  const contactPhoneRevisionRef = useRef<number>(0);
  const contactWhatsappRevisionRef = useRef<number>(0);
  const contactEmailRevisionRef = useRef<number>(0);

  const companyNameUserEditedRef = useRef<boolean>(false);
  const corporateNameUserEditedRef = useRef<boolean>(false);
  const contactPhoneUserEditedRef = useRef<boolean>(false);
  const contactWhatsappUserEditedRef = useRef<boolean>(false);
  const contactEmailUserEditedRef = useRef<boolean>(false);
  const monthlyValueUserEditedRef = useRef<boolean>(false);

  isOpenRef.current = isOpen;

  const sortedCompanies = useMemo(
    () =>
      [...companies].sort((a, b) =>
        (a.tradeName || a.corporateName || '').localeCompare(b.tradeName || b.corporateName || '', 'pt-BR')
      ),
    [companies]
  );

  const validCompanyIds = useMemo(() => buildValidCompanyIdSet(companies), [companies]);

  const conversionLinkStatus = useMemo(
    () => (editingOpportunity ? getCrmConversionLinkStatus(editingOpportunity, validCompanyIds) : 'none'),
    [editingOpportunity, validCompanyIds]
  );

  const isConvertedStageLocked = conversionLinkStatus === 'valid';

  const linkedCompany = useMemo(
    () => (linkMode === 'empresa_existente' && companyId ? companies.find((c) => c.id === companyId) || null : null),
    [linkMode, companyId, companies]
  );

  const availablePlans = useMemo(
    () =>
      plans.filter(
        (p) => p.active !== false || (editingOpportunity?.interestedPlanId && p.id === editingOpportunity.interestedPlanId)
      ),
    [plans, editingOpportunity]
  );

  // Detecta se o CNPJ digitado em modo prospecto pertence a uma empresa já cadastrada
  const cnpjMatchedCompany = useMemo(() => {
    if (linkMode !== 'prospecto') return null;
    const normalized = cleanCnpj(cnpj);
    if (normalized.length !== 14) return null;
    return companies.find((c) => cleanCnpj(c.cnpj) === normalized) || null;
  }, [linkMode, cnpj, companies]);

  const resetManualTracking = (initial: {
    companyName: string;
    corporateName: string;
    contactPhone: string;
    contactWhatsapp: string;
    contactEmail: string;
    hasMonthlyValue: boolean;
  }) => {
    companyNameRef.current = initial.companyName;
    corporateNameRef.current = initial.corporateName;
    contactPhoneRef.current = initial.contactPhone;
    contactWhatsappRef.current = initial.contactWhatsapp;
    contactEmailRef.current = initial.contactEmail;

    companyNameRevisionRef.current = 0;
    corporateNameRevisionRef.current = 0;
    contactPhoneRevisionRef.current = 0;
    contactWhatsappRevisionRef.current = 0;
    contactEmailRevisionRef.current = 0;

    companyNameUserEditedRef.current = false;
    corporateNameUserEditedRef.current = false;
    contactPhoneUserEditedRef.current = false;
    contactWhatsappUserEditedRef.current = false;
    contactEmailUserEditedRef.current = false;
    monthlyValueUserEditedRef.current = initial.hasMonthlyValue;
  };

  useEffect(() => {
    isOpenRef.current = isOpen;

    if (!isOpen) {
      modalSessionRef.current += 1;
      lookupSeqRef.current += 1;
      setIsSearchingCnpj(false);
      setIsSubmitting(false);
      return;
    }

    modalSessionRef.current += 1;
    lookupSeqRef.current += 1;
    setIsSearchingCnpj(false);
    setIsSubmitting(false);
    setCnpjFeedback(null);
    setFormError(null);

    if (editingOpportunity) {
      const initialLinkMode = editingOpportunity.companyId ? 'empresa_existente' : 'prospecto';
      const initialCompName = editingOpportunity.companyName || '';
      const initialCorpName = editingOpportunity.corporateName || '';
      const initialPhone = editingOpportunity.contactPhone || '';
      const initialWhatsapp = editingOpportunity.contactWhatsapp || '';
      const initialEmail = editingOpportunity.contactEmail || '';

      resetManualTracking({
        companyName: initialCompName,
        corporateName: initialCorpName,
        contactPhone: initialPhone,
        contactWhatsapp: initialWhatsapp,
        contactEmail: initialEmail,
        hasMonthlyValue: Number(editingOpportunity.estimatedMonthlyValue || 0) > 0
      });

      setLinkMode(initialLinkMode);
      setCompanyId(editingOpportunity.companyId || '');
      setCnpj(editingOpportunity.cnpj ? formatCNPJ(editingOpportunity.cnpj) : '');
      setCompanyName(initialCompName);
      setCorporateName(initialCorpName);
      setSegment(editingOpportunity.segment || 'escritorio');
      setCnae(editingOpportunity.cnae || '');
      setPorte(editingOpportunity.porte || '');
      setCity(editingOpportunity.city || '');
      setStateUf(editingOpportunity.state || '');

      setContactName(editingOpportunity.contactName || '');
      setContactRole(editingOpportunity.contactRole || '');
      setContactPhone(initialPhone);
      setContactWhatsapp(initialWhatsapp);
      setContactEmail(initialEmail);

      setLeadSource(editingOpportunity.leadSource || '');
      setStage(
        getCrmConversionLinkStatus(editingOpportunity, validCompanyIds) === 'valid'
          ? 'fechado_ganho'
          : editingOpportunity.stage || 'prospeccao'
      );
      setPriority(editingOpportunity.priority || 'media');
      setEstimatedEquipmentsCount(
        typeof editingOpportunity.estimatedEquipmentsCount === 'number'
          ? String(editingOpportunity.estimatedEquipmentsCount)
          : ''
      );
      setInterestedPlanId(editingOpportunity.interestedPlanId || '');
      setEstimatedMonthlyValue(
        typeof editingOpportunity.estimatedMonthlyValue === 'number'
          ? String(editingOpportunity.estimatedMonthlyValue)
          : ''
      );
      setEstimatedOneTimeValue(
        typeof editingOpportunity.estimatedOneTimeValue === 'number'
          ? String(editingOpportunity.estimatedOneTimeValue)
          : ''
      );
      setProbability(
        typeof editingOpportunity.probability === 'number' ? String(editingOpportunity.probability) : ''
      );

      setNextActionType(editingOpportunity.nextActionType || '');
      setNextActionDate(editingOpportunity.nextActionDate || '');
      setNextAction(editingOpportunity.nextAction || '');
      setLostReason(editingOpportunity.lostReason || '');
      setNotes(editingOpportunity.notes || '');
    } else {
      resetManualTracking({
        companyName: '',
        corporateName: '',
        contactPhone: '',
        contactWhatsapp: '',
        contactEmail: '',
        hasMonthlyValue: false
      });

      setLinkMode('prospecto');
      setCompanyId('');
      setCnpj('');
      setCompanyName('');
      setCorporateName('');
      setSegment('escritorio');
      setCnae('');
      setPorte('');
      setCity('');
      setStateUf('');

      setContactName('');
      setContactRole('');
      setContactPhone('');
      setContactWhatsapp('');
      setContactEmail('');

      setLeadSource('');
      setStage('prospeccao');
      setPriority('media');
      setEstimatedEquipmentsCount('');
      setInterestedPlanId('');
      setEstimatedMonthlyValue('');
      setEstimatedOneTimeValue('');
      setProbability('');

      setNextActionType('');
      setNextActionDate('');
      setNextAction('');
      setLostReason('');
      setNotes('');
    }
  }, [isOpen, editingOpportunity]);

  if (!isOpen) return null;

  const isCurrentLookupActive = (sessionId: number, seqId: number) =>
    isOpenRef.current && modalSessionRef.current === sessionId && lookupSeqRef.current === seqId;

  const applyLinkedCompany = (comp: Company) => {
    lookupSeqRef.current += 1;
    setIsSearchingCnpj(false);
    setCnpjFeedback(null);
    setFormError(null);

    const refName = comp.tradeName || comp.corporateName || '';
    const refCorp = comp.corporateName || '';
    const refCnpj = comp.cnpj ? formatCNPJ(comp.cnpj) : '';

    setLinkMode('empresa_existente');
    setCompanyId(comp.id);
    setCompanyName(refName);
    setCorporateName(refCorp);
    setCnpj(refCnpj);
    setCnae(comp.cnae || '');
    setPorte(comp.porte || '');
    setCity(comp.city || '');
    setStateUf(comp.state || '');

    companyNameRef.current = refName;
    corporateNameRef.current = refCorp;

    if (!contactName.trim() && comp.contactName) {
      setContactName(comp.contactName);
    }
    if (!contactRole.trim() && comp.contactRole) {
      setContactRole(comp.contactRole);
    }
    if (!contactPhone.trim() && comp.contactPhone) {
      contactPhoneRef.current = comp.contactPhone;
      setContactPhone(comp.contactPhone);
    }
    if (!contactWhatsapp.trim() && (comp.contactWhatsapp || comp.contactPhone)) {
      const wpp = comp.contactWhatsapp || comp.contactPhone || '';
      contactWhatsappRef.current = wpp;
      setContactWhatsapp(wpp);
    }
    if (!contactEmail.trim() && comp.contactEmail) {
      contactEmailRef.current = comp.contactEmail;
      setContactEmail(comp.contactEmail);
    }
  };

  const handleSwitchMode = (mode: 'prospecto' | 'empresa_existente') => {
    setFormError(null);
    setCnpjFeedback(null);
    if (mode === 'prospecto') {
      setLinkMode('prospecto');
      setCompanyId('');
    } else {
      setLinkMode('empresa_existente');
      if (companyId) {
        const current = companies.find((c) => c.id === companyId);
        if (current) applyLinkedCompany(current);
      } else if (cnpjMatchedCompany) {
        applyLinkedCompany(cnpjMatchedCompany);
      }
    }
  };

  const handleCompanySelectChange = (selectedId: string) => {
    setFormError(null);
    setCompanyId(selectedId);
    const comp = companies.find((c) => c.id === selectedId);
    if (comp) {
      applyLinkedCompany(comp);
    }
  };

  const handlePlanChange = (planIdValue: string) => {
    setInterestedPlanId(planIdValue);
    const plan = plans.find((p) => p.id === planIdValue);
    if (plan && (!monthlyValueUserEditedRef.current || !estimatedMonthlyValue.trim())) {
      setEstimatedMonthlyValue(String(plan.monthlyFee || 0));
    }
  };

  const handleCnpjLookup = async (cnpjValue: string, trigger: 'blur' | 'button' = 'blur') => {
    if (linkMode === 'empresa_existente') return;

    const clean = cleanCnpj(cnpjValue);
    if (!clean) {
      if (trigger === 'button') {
        setCnpjFeedback({ type: 'error', message: 'Informe um CNPJ para consultar.' });
      } else {
        setCnpjFeedback(null);
      }
      return;
    }

    const validation = validateCnpj(clean);
    if (!validation.valid) {
      setCnpjFeedback({
        type: 'error',
        message: validation.error || 'CNPJ inválido.'
      });
      return;
    }

    const requestSession = modalSessionRef.current;
    const requestSeq = ++lookupSeqRef.current;

    const startCompanyRev = companyNameRevisionRef.current;
    const startCorporateRev = corporateNameRevisionRef.current;
    const startPhoneRev = contactPhoneRevisionRef.current;
    const startWhatsappRev = contactWhatsappRevisionRef.current;
    const startEmailRev = contactEmailRevisionRef.current;

    setIsSearchingCnpj(true);
    setCnpjFeedback({ type: 'info', message: 'Consultando CNPJ na base cadastral...' });

    try {
      const result = await lookupCNPJDetailed(clean);
      if (!isCurrentLookupActive(requestSession, requestSeq)) return;

      if (result.status === 'success' && result.data) {
        const data = result.data;
        const razao = data.razaoSocial || data.name || '';
        const fantasia = data.nomeFantasia || razao;

        const canUpdateCompanyName =
          companyNameRevisionRef.current === startCompanyRev &&
          !(companyNameUserEditedRef.current && Boolean(companyNameRef.current.trim()));

        const canUpdateCorporateName =
          corporateNameRevisionRef.current === startCorporateRev &&
          !(corporateNameUserEditedRef.current && Boolean(corporateNameRef.current.trim()));

        const canUpdatePhone =
          contactPhoneRevisionRef.current === startPhoneRev &&
          !(contactPhoneUserEditedRef.current && Boolean(contactPhoneRef.current.trim()));

        const canUpdateWhatsapp =
          contactWhatsappRevisionRef.current === startWhatsappRev &&
          !(contactWhatsappUserEditedRef.current && Boolean(contactWhatsappRef.current.trim()));

        const canUpdateEmail =
          contactEmailRevisionRef.current === startEmailRev &&
          !(contactEmailUserEditedRef.current && Boolean(contactEmailRef.current.trim()));

        if (canUpdateCompanyName && fantasia) {
          companyNameRef.current = fantasia;
          setCompanyName(fantasia);
        }
        if (canUpdateCorporateName && razao) {
          corporateNameRef.current = razao;
          setCorporateName(razao);
        }
        if (canUpdatePhone && data.phone) {
          contactPhoneRef.current = data.phone;
          setContactPhone(data.phone);
        }
        if (canUpdateWhatsapp && (data.whatsapp || data.phone)) {
          const wpp = data.whatsapp || data.phone;
          contactWhatsappRef.current = wpp;
          setContactWhatsapp(wpp);
        }
        if (canUpdateEmail && data.email) {
          contactEmailRef.current = data.email;
          setContactEmail(data.email);
        }

        if (data.cnae) setCnae(data.cnae);
        if (data.porte) setPorte(data.porte);
        if (data.city) setCity(data.city);
        if (data.state) setStateUf(data.state);

        setCnpj(formatCNPJ(data.cnpj || clean));
        setCnpjFeedback({
          type: 'success',
          message: 'Dados encontrados! Campos editados manualmente foram preservados.'
        });
      } else if (result.status === 'not_found') {
        setCnpjFeedback({
          type: 'error',
          message: result.message || 'CNPJ não encontrado na base externa. Você pode preencher manualmente.'
        });
      } else if (result.status === 'invalid_cnpj') {
        setCnpjFeedback({
          type: 'error',
          message: result.message || 'CNPJ inválido.'
        });
      } else {
        setCnpjFeedback({
          type: 'error',
          message: result.message || 'Serviço externo de CNPJ indisponível no momento.'
        });
      }
    } catch (err: any) {
      if (!isCurrentLookupActive(requestSession, requestSeq)) return;
      setCnpjFeedback({
        type: 'error',
        message: err?.message || 'Não foi possível consultar o CNPJ no momento.'
      });
    } finally {
      if (isCurrentLookupActive(requestSession, requestSeq)) {
        setIsSearchingCnpj(false);
      }
    }
  };

  const scrollToError = (msg: string) => {
    setFormError(msg);
    if (formScrollRef.current) {
      formScrollRef.current.scrollTop = 0;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError(null);

    if (linkMode === 'empresa_existente' && !companyId) {
      scrollToError('Selecione uma empresa já cadastrada para vincular esta oportunidade.');
      return;
    }

    const trimmedCompany = companyName.trim();
    if (!trimmedCompany) {
      scrollToError('O nome da empresa ou escritório é obrigatório.');
      return;
    }

    const trimmedContact = contactName.trim();
    if (!trimmedContact) {
      scrollToError('O nome do contato principal é obrigatório.');
      return;
    }

    const cleanDoc = cleanCnpj(cnpj);
    if (linkMode === 'prospecto' && cleanDoc) {
      const check = validateCnpj(cleanDoc);
      if (!check.valid) {
        scrollToError(check.error || 'O CNPJ informado é inválido.');
        return;
      }
    }

    const trimmedEmail = contactEmail.trim();
    if (trimmedEmail && !EMAIL_REGEX.test(trimmedEmail)) {
      scrollToError('O e-mail de contato informado não é válido.');
      return;
    }

    const parsedEquipments =
      estimatedEquipmentsCount.trim() === '' ? undefined : Number(estimatedEquipmentsCount);
    if (
      parsedEquipments !== undefined &&
      (!Number.isInteger(parsedEquipments) || parsedEquipments < 0)
    ) {
      scrollToError('A quantidade estimada de equipamentos deve ser um número inteiro não negativo.');
      return;
    }

    const parsedMonthly =
      estimatedMonthlyValue.trim() === '' ? 0 : Number(estimatedMonthlyValue.replace(',', '.'));
    if (!Number.isFinite(parsedMonthly) || parsedMonthly < 0) {
      scrollToError('O valor mensal potencial deve ser maior ou igual a zero.');
      return;
    }

    const parsedOneTime =
      estimatedOneTimeValue.trim() === '' ? undefined : Number(estimatedOneTimeValue.replace(',', '.'));
    if (parsedOneTime !== undefined && (!Number.isFinite(parsedOneTime) || parsedOneTime < 0)) {
      scrollToError('O valor de serviços avulsos deve ser maior ou igual a zero.');
      return;
    }

    const parsedProbability =
      probability.trim() === '' ? undefined : Number(probability);
    if (
      parsedProbability !== undefined &&
      (!Number.isFinite(parsedProbability) || parsedProbability < 0 || parsedProbability > 100)
    ) {
      scrollToError('A probabilidade de fechamento deve estar entre 0% e 100%.');
      return;
    }

    if (isConvertedStageLocked && stage !== 'fechado_ganho') {
      scrollToError('Oportunidade já convertida em empresa não pode ter seu estágio alterado para fora de Fechado Ganho.');
      return;
    }

    const effectiveStage: CrmStage = isConvertedStageLocked ? 'fechado_ganho' : stage;

    const payload: Partial<CrmOpportunity> =
      linkMode === 'empresa_existente' && linkedCompany
        ? {
            companyId: linkedCompany.id,
            companyName: linkedCompany.tradeName || linkedCompany.corporateName,
            corporateName: linkedCompany.corporateName || '',
            cnpj: linkedCompany.cnpj || '',
            segment,
            contactName: trimmedContact,
            contactRole: contactRole.trim(),
            contactPhone: contactPhone.trim(),
            contactWhatsapp: contactWhatsapp.trim(),
            contactEmail: trimmedEmail,
            leadSource: leadSource || undefined,
            stage: effectiveStage,
            priority,
            estimatedEquipmentsCount: parsedEquipments,
            interestedPlanId: interestedPlanId || '',
            estimatedMonthlyValue: parsedMonthly,
            estimatedOneTimeValue: parsedOneTime,
            probability: parsedProbability,
            nextActionType: nextActionType || undefined,
            nextActionDate: nextActionDate || '',
            nextAction: nextAction.trim(),
            lostReason: effectiveStage === 'fechado_perdido' ? lostReason.trim() : '',
            notes: notes.trim()
          }
        : {
            companyId: '',
            companyName: trimmedCompany,
            corporateName: corporateName.trim(),
            cnpj: cleanDoc,
            segment,
            cnae: cnae.trim(),
            porte: porte.trim(),
            city: city.trim(),
            state: stateUf.trim(),
            contactName: trimmedContact,
            contactRole: contactRole.trim(),
            contactPhone: contactPhone.trim(),
            contactWhatsapp: contactWhatsapp.trim(),
            contactEmail: trimmedEmail,
            leadSource: leadSource || undefined,
            stage: effectiveStage,
            priority,
            estimatedEquipmentsCount: parsedEquipments,
            interestedPlanId: interestedPlanId || '',
            estimatedMonthlyValue: parsedMonthly,
            estimatedOneTimeValue: parsedOneTime,
            probability: parsedProbability,
            nextActionType: nextActionType || undefined,
            nextActionDate: nextActionDate || '',
            nextAction: nextAction.trim(),
            lostReason: effectiveStage === 'fechado_perdido' ? lostReason.trim() : '',
            notes: notes.trim()
          };

    setIsSubmitting(true);
    try {
      let saved: CrmOpportunity;
      if (editingOpportunity) {
        saved = await api.updateCrmOpportunity(editingOpportunity.id, payload);
      } else {
        saved = await api.createCrmOpportunity(payload);
      }
      await onSaved(saved, Boolean(editingOpportunity));
      onClose();
    } catch (err: any) {
      scrollToError(err?.message || 'Erro ao salvar oportunidade comercial.');
    } finally {
      if (isOpenRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const isLinkedCompanyLocked = linkMode === 'empresa_existente';

  return (
    <div
      className="fixed inset-0 z-[55] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      data-testid="crm-opportunity-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="crm-opportunity-modal-title"
        data-testid="crm-opportunity-modal"
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl my-auto"
      >
        {/* Cabeçalho */}
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-indigo-600/20 text-indigo-400 border border-indigo-500/30">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="crm-opportunity-modal-title" className="text-sm font-bold text-white truncate">
                {editingOpportunity
                  ? `Editar Oportunidade ${editingOpportunity.code || ''}`.trim()
                  : 'Nova Oportunidade Comercial (CRM)'}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Preenchimento rápido: apenas nome da empresa e contato principal são obrigatórios.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Fechar formulário de oportunidade"
            className="text-slate-400 hover:text-white p-1 rounded-lg transition disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Formulário */}
        <form
          ref={formScrollRef}
          onSubmit={handleSubmit}
          noValidate
          className="p-5 space-y-4 max-h-[82vh] overflow-y-auto text-xs"
        >
          {formError && (
            <div
              role="alert"
              data-testid="crm-form-error"
              className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="font-semibold leading-relaxed">{formError}</span>
            </div>
          )}

          {editingOpportunity &&
            Array.isArray(editingOpportunity.activities) &&
            editingOpportunity.activities.length > 0 && (
              <div className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-300 flex items-center justify-between gap-2">
                <span>
                  Histórico de contatos preservado nesta oportunidade:{' '}
                  <strong className="text-indigo-400">
                    {editingOpportunity.activities.length}{' '}
                    {editingOpportunity.activities.length === 1 ? 'registro' : 'registros'}
                  </strong>
                  .
                </span>
              </div>
            )}

          {/* Origem: Prospecto vs Empresa Cadastrada */}
          <div className="bg-slate-950/70 p-3.5 rounded-xl border border-slate-800 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-slate-300 font-bold flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-indigo-400" />
                <span>Tipo de Origem da Oportunidade</span>
              </span>
              <div className="inline-flex bg-slate-900 border border-slate-800 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => handleSwitchMode('prospecto')}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition ${
                    linkMode === 'prospecto'
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Novo Prospecto
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMode('empresa_existente')}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition ${
                    linkMode === 'empresa_existente'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Empresa Já Cadastrada
                </button>
              </div>
            </div>

            {linkMode === 'empresa_existente' && (
              <div className="space-y-3">
                <div>
                  <label className="text-slate-300 font-bold block mb-1">
                    Selecionar Empresa Cadastrada *
                  </label>
                  <select
                    aria-label="Empresa Cadastrada Vinculada"
                    value={companyId}
                    onChange={(e) => handleCompanySelectChange(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">Selecione uma empresa já cadastrada...</option>
                    {sortedCompanies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.tradeName || c.corporateName}
                        {c.cnpj ? ` — ${formatCNPJ(c.cnpj)}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {linkedCompany && (
                  <div
                    data-testid="crm-linked-company-reference"
                    className="p-3 rounded-xl bg-slate-900/90 border border-emerald-500/30 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-1.5 uppercase tracking-wide">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Dados Cadastrais de Referência (Somente Leitura)</span>
                      </span>
                      <span className="text-[10px] text-slate-400">
                        Alterações fiscais devem ser feitas no cadastro da empresa
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300">
                      <div>
                        <span className="text-slate-500 block">Razão Social:</span>
                        <strong className="text-white">{linkedCompany.corporateName}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Nome Fantasia:</span>
                        <strong className="text-white">
                          {linkedCompany.tradeName || linkedCompany.corporateName}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500 block">CNPJ:</span>
                        <span className="font-mono text-slate-200">
                          {linkedCompany.cnpj ? formatCNPJ(linkedCompany.cnpj) : 'Não informado'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Plano / Contrato Atual:</span>
                        <span className="text-slate-200">
                          {linkedCompany.planName || 'Sem plano'} •{' '}
                          {formatCurrencyBrl(linkedCompany.planValue || 0)}/mês
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Identificação da Empresa / Prospecto */}
          <div className="space-y-3 bg-slate-950/50 p-3.5 rounded-xl border border-slate-800">
            <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-indigo-400" />
              <span>Identificação da Empresa</span>
            </h3>

            {/* CNPJ com busca automática */}
            <div>
              <label className="text-slate-300 font-bold block mb-1">
                CNPJ <span className="text-slate-500 font-normal">(opcional — numérico ou alfanumérico)</span>
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="CNPJ da oportunidade"
                  value={cnpj}
                  disabled={isLinkedCompanyLocked}
                  onChange={(e) => {
                    setCnpj(e.target.value);
                    setCnpjFeedback(null);
                  }}
                  onBlur={(e) => handleCnpjLookup(e.target.value, 'blur')}
                  placeholder="00.000.000/0000-00 ou 12.ABC.345/01DE-35"
                  className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed"
                />
                <button
                  type="button"
                  onClick={() => handleCnpjLookup(cnpj, 'button')}
                  disabled={isLinkedCompanyLocked || isSearchingCnpj}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-bold rounded-xl inline-flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <Search className="w-3.5 h-3.5 text-indigo-400" />
                  <span>{isSearchingCnpj ? 'Buscando...' : 'Buscar CNPJ'}</span>
                </button>
              </div>
              {cnpjFeedback && (
                <p
                  data-testid="crm-cnpj-feedback"
                  className={`text-[11px] mt-1 font-semibold ${
                    cnpjFeedback.type === 'error'
                      ? 'text-rose-400'
                      : cnpjFeedback.type === 'success'
                      ? 'text-emerald-400'
                      : 'text-sky-400'
                  }`}
                >
                  {cnpjFeedback.message}
                </p>
              )}
              {cnpjMatchedCompany && (
                <div className="mt-2 p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                  <span className="text-amber-200">
                    CNPJ já cadastrado em Empresas:{' '}
                    <strong>{cnpjMatchedCompany.tradeName || cnpjMatchedCompany.corporateName}</strong>.
                  </span>
                  <button
                    type="button"
                    onClick={() => applyLinkedCompany(cnpjMatchedCompany)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold shrink-0 transition"
                  >
                    Vincular a esta empresa
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-slate-300 font-bold block mb-1">Nome da Empresa / Fantasia *</label>
                <input
                  type="text"
                  aria-label="Nome da Empresa"
                  required
                  value={companyName}
                  disabled={isLinkedCompanyLocked}
                  onChange={(e) => {
                    const val = e.target.value;
                    companyNameRef.current = val;
                    companyNameRevisionRef.current += 1;
                    companyNameUserEditedRef.current = val.trim().length > 0;
                    setCompanyName(val);
                  }}
                  placeholder="Ex: Escritório Horizonte Advocacia"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Razão Social (opcional)</label>
                <input
                  type="text"
                  aria-label="Razão Social"
                  value={corporateName}
                  disabled={isLinkedCompanyLocked}
                  onChange={(e) => {
                    const val = e.target.value;
                    corporateNameRef.current = val;
                    corporateNameRevisionRef.current += 1;
                    corporateNameUserEditedRef.current = val.trim().length > 0;
                    setCorporateName(val);
                  }}
                  placeholder="Razão social completa"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-slate-300 font-bold block mb-1">Segmento</label>
                <select
                  aria-label="Segmento comercial"
                  value={segment}
                  onChange={(e) => setSegment(e.target.value as CrmSegment)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                >
                  {(['escritorio', 'contabilidade', 'imobiliaria', 'outro'] as CrmSegment[]).map((seg) => (
                    <option key={seg} value={seg}>
                      {CRM_SEGMENT_LABELS[seg]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Etapa Comercial</label>
                <select
                  aria-label="Etapa comercial"
                  data-testid="crm-opportunity-stage-select"
                  value={isConvertedStageLocked ? 'fechado_ganho' : stage}
                  disabled={isConvertedStageLocked}
                  onChange={(e) => {
                    if (!isConvertedStageLocked) {
                      setStage(e.target.value as CrmStage);
                    }
                  }}
                  className={`w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500 ${
                    isConvertedStageLocked ? 'opacity-70 cursor-not-allowed' : ''
                  }`}
                >
                  {CRM_STAGE_ORDER.map((st) => (
                    <option key={st} value={st}>
                      {CRM_STAGE_META[st].label}
                    </option>
                  ))}
                </select>
                {isConvertedStageLocked && (
                  <p
                    data-testid="crm-modal-converted-stage-lock"
                    className="mt-1.5 text-[11px] text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>
                      Oportunidade já convertida em empresa: o estágio permanece fixo em Fechado Ganho.
                    </span>
                  </p>
                )}
                {conversionLinkStatus === 'orphan' && editingOpportunity?.convertedCompanyId && (
                  <p
                    data-testid="crm-modal-converted-orphan-notice"
                    className="mt-1.5 text-[11px] text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-lg px-2.5 py-1.5"
                  >
                    Vínculo de conversão ausente ({editingOpportunity.convertedCompanyId}): o registro e o histórico serão preservados ao salvar.
                  </p>
                )}
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Prioridade</label>
                <select
                  aria-label="Prioridade comercial"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as CrmPriority)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="alta">Alta</option>
                  <option value="media">Média</option>
                  <option value="baixa">Baixa</option>
                </select>
              </div>
            </div>
          </div>

          {/* Contato Comercial */}
          <div className="space-y-3 bg-slate-950/50 p-3.5 rounded-xl border border-slate-800">
            <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-indigo-400" />
              <span>Contato Principal</span>
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-slate-300 font-bold block mb-1">Nome do Contato *</label>
                <input
                  type="text"
                  aria-label="Nome do Contato"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Nome do responsável"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Cargo do Contato</label>
                <input
                  type="text"
                  aria-label="Cargo do Contato"
                  value={contactRole}
                  onChange={(e) => setContactRole(e.target.value)}
                  placeholder="Ex: Sócio, Contador, Gerente"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Origem do Contato</label>
                <select
                  aria-label="Origem do Contato"
                  value={leadSource}
                  onChange={(e) => setLeadSource(e.target.value as CrmLeadSource | '')}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">Não informada</option>
                  {LEAD_SOURCE_KEYS.map((src) => (
                    <option key={src} value={src}>
                      {CRM_LEAD_SOURCE_LABELS[src]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-slate-300 font-bold block mb-1">Telefone</label>
                <input
                  type="text"
                  aria-label="Telefone do contato"
                  value={contactPhone}
                  onChange={(e) => {
                    const val = e.target.value;
                    contactPhoneRef.current = val;
                    contactPhoneRevisionRef.current += 1;
                    contactPhoneUserEditedRef.current = val.trim().length > 0;
                    setContactPhone(val);
                  }}
                  placeholder="(00) 0000-0000"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">WhatsApp</label>
                <input
                  type="text"
                  aria-label="WhatsApp do contato"
                  value={contactWhatsapp}
                  onChange={(e) => {
                    const val = e.target.value;
                    contactWhatsappRef.current = val;
                    contactWhatsappRevisionRef.current += 1;
                    contactWhatsappUserEditedRef.current = val.trim().length > 0;
                    setContactWhatsapp(val);
                  }}
                  placeholder="(00) 90000-0000"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">E-mail</label>
                <input
                  type="email"
                  aria-label="E-mail do contato"
                  value={contactEmail}
                  onChange={(e) => {
                    const val = e.target.value;
                    contactEmailRef.current = val;
                    contactEmailRevisionRef.current += 1;
                    contactEmailUserEditedRef.current = val.trim().length > 0;
                    setContactEmail(val);
                  }}
                  placeholder="contato@empresa.com.br"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>

          {/* Escopo Técnico & Valores */}
          <div className="space-y-3 bg-slate-950/50 p-3.5 rounded-xl border border-slate-800">
            <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
              <span>Estimativa Comercial & Parque</span>
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-slate-300 font-bold block mb-1">
                  Qtd. Estimada (Computadores e Impressoras)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  aria-label="Quantidade estimada de equipamentos"
                  value={estimatedEquipmentsCount}
                  onChange={(e) => setEstimatedEquipmentsCount(e.target.value)}
                  placeholder="Ex: 12"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Plano de Manutenção de Interesse</label>
                <select
                  aria-label="Plano de interesse"
                  value={interestedPlanId}
                  onChange={(e) => handlePlanChange(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">Nenhum plano selecionado ainda</option>
                  {availablePlans.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name} ({formatCurrencyBrl(pl.monthlyFee)}/mês)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-slate-300 font-bold block mb-1">Valor Mensal Potencial (R$)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  aria-label="Valor Mensal Potencial"
                  value={estimatedMonthlyValue}
                  onChange={(e) => {
                    monthlyValueUserEditedRef.current = e.target.value.trim().length > 0;
                    setEstimatedMonthlyValue(e.target.value);
                  }}
                  placeholder="0,00"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-emerald-400 font-mono font-bold focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Serviços Avulsos Est. (R$)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  aria-label="Valor de serviços avulsos estimado"
                  value={estimatedOneTimeValue}
                  onChange={(e) => setEstimatedOneTimeValue(e.target.value)}
                  placeholder="0,00"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Probabilidade (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={5}
                  aria-label="Probabilidade de fechamento"
                  value={probability}
                  onChange={(e) => setProbability(e.target.value)}
                  placeholder="0 a 100"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>

          {/* Próxima Ação e Observações */}
          <div className="space-y-3 bg-slate-950/50 p-3.5 rounded-xl border border-slate-800">
            <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-amber-400" />
              <span>Próximo Retorno & Observações</span>
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-slate-300 font-bold block mb-1">Tipo da Próxima Ação</label>
                <select
                  aria-label="Tipo da próxima ação"
                  value={nextActionType}
                  onChange={(e) => setNextActionType(e.target.value as CrmNextActionType | '')}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">Não definido</option>
                  {NEXT_ACTION_KEYS.map((tp) => (
                    <option key={tp} value={tp}>
                      {CRM_NEXT_ACTION_TYPE_LABELS[tp]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Data de Retorno</label>
                <input
                  type="date"
                  aria-label="Data de retorno"
                  value={nextActionDate}
                  onChange={(e) => setNextActionDate(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Próxima Ação</label>
                <input
                  type="text"
                  aria-label="Descrição da próxima ação"
                  value={nextAction}
                  onChange={(e) => setNextAction(e.target.value)}
                  placeholder="Ex: Ligar para confirmar visita técnica"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {stage === 'fechado_perdido' && (
              <div>
                <label className="text-rose-300 font-bold block mb-1">Motivo da Perda (opcional)</label>
                <input
                  type="text"
                  aria-label="Motivo da perda"
                  value={lostReason}
                  onChange={(e) => setLostReason(e.target.value)}
                  placeholder="Ex: Orçamento acima do previsto, fechou com concorrente..."
                  className="w-full bg-slate-950 border border-rose-500/40 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-rose-400"
                />
              </div>
            )}

            <div>
              <label className="text-slate-300 font-bold block mb-1">Observações Comerciais</label>
              <textarea
                rows={3}
                aria-label="Observações comerciais"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Detalhes sobre infraestrutura, dores atuais do escritório/empresa ou condições combinadas..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500 resize-y"
              />
            </div>
          </div>

          {/* Rodapé de Ações */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold transition disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              data-testid="crm-submit-button"
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold shadow-lg shadow-indigo-600/25 transition disabled:opacity-50"
            >
              {isSubmitting
                ? 'Salvando...'
                : editingOpportunity
                ? 'Salvar Alterações'
                : 'Cadastrar Oportunidade'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
