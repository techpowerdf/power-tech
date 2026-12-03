import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Edit,
  ExternalLink,
  FileText,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  ShieldCheck,
  StickyNote,
  TrendingUp,
  User,
  Users,
  X
} from 'lucide-react';
import {
  Company,
  CrmActivity,
  CrmActivityType,
  CrmCreateActivityPayload,
  CrmNextActionType,
  CrmOpportunity
} from '../../types';
import { api } from '../../services/api';
import { formatCNPJ } from '../../services/cnpj';
import {
  CRM_ACTIVITY_TYPE_META,
  CRM_ACTIVITY_TYPE_ORDER,
  CRM_LEAD_SOURCE_LABELS,
  CRM_NEXT_ACTION_TYPE_LABELS,
  CRM_ORIGIN_META,
  CRM_PRIORITY_META,
  CRM_SEGMENT_BADGE_CLASSES,
  CRM_SEGMENT_LABELS,
  CRM_STAGE_META,
  buildValidCompanyIdSet,
  formatCurrencyBrl,
  formatIsoDateBr,
  formatIsoDateTimeBr,
  generateCrmClientRequestId,
  getCrmConversionLinkStatus,
  getCrmFollowUpStatus,
  getCurrentLocalDateTimeInput,
  getTodayIsoDateLocal,
  sortCrmActivitiesChronological
} from '../../utils/crmHelpers';

interface CrmOpportunityDetailModalProps {
  opportunity: CrmOpportunity | null;
  companies: Company[];
  onClose: () => void;
  onEditOpportunity: (opportunity: CrmOpportunity) => void;
  onOpportunityUpdated: (opportunity: CrmOpportunity) => void | Promise<void>;
  onOpenConvertModal: (opportunity: CrmOpportunity) => void;
  onViewConvertedCompany: (companyId: string) => void;
}

const NEXT_ACTION_KEYS: CrmNextActionType[] = [
  'ligacao',
  'whatsapp',
  'visita',
  'reuniao',
  'enviar_proposta',
  'outro'
];

function renderActivityIcon(type: CrmActivityType) {
  switch (type) {
    case 'ligacao':
      return <Phone className="w-3.5 h-3.5" />;
    case 'whatsapp':
      return <MessageSquare className="w-3.5 h-3.5" />;
    case 'email':
      return <Mail className="w-3.5 h-3.5" />;
    case 'visita':
      return <MapPin className="w-3.5 h-3.5" />;
    case 'reuniao':
      return <Users className="w-3.5 h-3.5" />;
    case 'proposta':
      return <FileText className="w-3.5 h-3.5" />;
    case 'observacao':
    default:
      return <StickyNote className="w-3.5 h-3.5" />;
  }
}

export const CrmOpportunityDetailModal: React.FC<CrmOpportunityDetailModalProps> = ({
  opportunity,
  companies,
  onClose,
  onEditOpportunity,
  onOpportunityUpdated,
  onOpenConvertModal,
  onViewConvertedCompany
}) => {
  const isOpen = Boolean(opportunity);

  // Estado sincronizado das atividades carregadas via API (append-only)
  const [timelineActivities, setTimelineActivities] = useState<CrmActivity[]>([]);
  const [isLoadingActivities, setIsLoadingActivities] = useState<boolean>(false);

  // Estado do formulário de nova atividade
  const [activityType, setActivityType] = useState<CrmActivityType>('ligacao');
  const [activityDate, setActivityDate] = useState<string>(() => getCurrentLocalDateTimeInput());
  const [summary, setSummary] = useState<string>('');
  const [outcome, setOutcome] = useState<string>('');

  // Atualização opcional da próxima ação na mesma operação
  const [updateNextAction, setUpdateNextAction] = useState<boolean>(false);
  const [nextActionTypeScheduled, setNextActionTypeScheduled] = useState<CrmNextActionType | ''>('');
  const [nextActionDateScheduled, setNextActionDateScheduled] = useState<string>('');
  const [nextActionScheduled, setNextActionScheduled] = useState<string>('');

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Controle contra respostas obsoletas e duplo envio (idempotência por tentativa)
  const activeOpportunityIdRef = useRef<string | null>(null);
  const fetchSeqRef = useRef<number>(0);
  const pendingClientRequestIdRef = useRef<string>(generateCrmClientRequestId());

  const linkedCompany = useMemo(() => {
    if (!opportunity?.companyId) return null;
    return companies.find((c) => c.id === opportunity.companyId) || null;
  }, [opportunity, companies]);

  const convertedCompany = useMemo(() => {
    if (!opportunity?.convertedCompanyId) return null;
    return companies.find((c) => c.id === opportunity.convertedCompanyId) || null;
  }, [opportunity, companies]);

  const validCompanyIds = useMemo(() => buildValidCompanyIdSet(companies), [companies]);
  const conversionStatus = useMemo(
    () => getCrmConversionLinkStatus(opportunity, validCompanyIds),
    [opportunity, validCompanyIds]
  );

  const sortedTimeline = useMemo(() => {
    const source =
      timelineActivities.length > 0 ? timelineActivities : opportunity?.activities || [];
    return sortCrmActivitiesChronological(source, 'desc');
  }, [timelineActivities, opportunity]);

  // Carrega atividades ao abrir ou trocar de oportunidade e sincroniza com updates externos (ex.: edição PUT)
  useEffect(() => {
    if (!opportunity) {
      activeOpportunityIdRef.current = null;
      fetchSeqRef.current += 1;
      setTimelineActivities([]);
      setIsLoadingActivities(false);
      setIsSubmitting(false);
      setFormError(null);
      return;
    }

    const oppId = opportunity.id;
    const isNewSelection = activeOpportunityIdRef.current !== oppId;
    activeOpportunityIdRef.current = oppId;
    const seq = ++fetchSeqRef.current;

    setTimelineActivities(Array.isArray(opportunity.activities) ? opportunity.activities : []);

    if (isNewSelection) {
      setActivityType('ligacao');
      setActivityDate(getCurrentLocalDateTimeInput());
      setSummary('');
      setOutcome('');
      setUpdateNextAction(false);
      setNextActionTypeScheduled(opportunity.nextActionType || '');
      setNextActionDateScheduled(opportunity.nextActionDate || '');
      setNextActionScheduled(opportunity.nextAction || '');
      setFormError(null);
      pendingClientRequestIdRef.current = generateCrmClientRequestId();
    }

    let cancelled = false;
    setIsLoadingActivities(true);
    api
      .getCrmActivities(oppId)
      .then((acts) => {
        if (cancelled || activeOpportunityIdRef.current !== oppId || fetchSeqRef.current !== seq) {
          return;
        }
        setTimelineActivities(Array.isArray(acts) ? acts : []);
      })
      .catch(() => {
        if (!cancelled && activeOpportunityIdRef.current === oppId && fetchSeqRef.current === seq) {
          setTimelineActivities(Array.isArray(opportunity.activities) ? opportunity.activities : []);
        }
      })
      .finally(() => {
        if (!cancelled && activeOpportunityIdRef.current === oppId && fetchSeqRef.current === seq) {
          setIsLoadingActivities(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [opportunity?.id, opportunity?.updatedAt]);

  if (!isOpen || !opportunity) return null;

  const todayIso = getTodayIsoDateLocal();
  const followUpStatus = getCrmFollowUpStatus(opportunity, todayIso);
  const stageMeta = CRM_STAGE_META[opportunity.stage] || CRM_STAGE_META.prospeccao;
  const priorityMeta = CRM_PRIORITY_META[opportunity.priority] || CRM_PRIORITY_META.media;
  const originMeta =
    CRM_ORIGIN_META[opportunity.originType || (opportunity.companyId ? 'empresa_existente' : 'prospecto')];
  const segmentClass = CRM_SEGMENT_BADGE_CLASSES[opportunity.segment] || CRM_SEGMENT_BADGE_CLASSES.outro;

  const handleToggleUpdateNextAction = (checked: boolean) => {
    setUpdateNextAction(checked);
    if (checked) {
      setNextActionTypeScheduled((prev) => prev || opportunity.nextActionType || '');
      setNextActionDateScheduled((prev) => prev || opportunity.nextActionDate || '');
      setNextActionScheduled((prev) => prev || opportunity.nextAction || '');
    }
  };

  const handleAddActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError(null);

    const trimmedSummary = summary.trim();
    if (!trimmedSummary) {
      setFormError('Descreva o contato ou anotação antes de registrar a atividade.');
      return;
    }

    const payload: CrmCreateActivityPayload = {
      type: activityType,
      date: activityDate || getCurrentLocalDateTimeInput(),
      summary: trimmedSummary,
      outcome: outcome.trim() || undefined,
      clientRequestId: pendingClientRequestIdRef.current
    };

    if (updateNextAction) {
      payload.updateNextAction = true;
      payload.nextActionTypeScheduled = (nextActionTypeScheduled || '') as CrmNextActionType;
      payload.nextActionDateScheduled = nextActionDateScheduled || '';
      payload.nextActionScheduled = nextActionScheduled.trim();
    }

    setIsSubmitting(true);
    try {
      const response = await api.addCrmActivity(opportunity.id, payload);
      const refreshedActivities = await api
        .getCrmActivities(opportunity.id)
        .catch(() => response.opportunity.activities || []);

      const syncedOpportunity: CrmOpportunity = {
        ...response.opportunity,
        activities: Array.isArray(refreshedActivities)
          ? refreshedActivities
          : response.opportunity.activities || []
      };

      setTimelineActivities(syncedOpportunity.activities);
      await onOpportunityUpdated(syncedOpportunity);

      // Reseta formulário para o próximo registro mantendo data/hora atuais preenchidas
      pendingClientRequestIdRef.current = generateCrmClientRequestId();
      setSummary('');
      setOutcome('');
      setActivityDate(getCurrentLocalDateTimeInput());
      setUpdateNextAction(false);
      setNextActionTypeScheduled(syncedOpportunity.nextActionType || '');
      setNextActionDateScheduled(syncedOpportunity.nextActionDate || '');
      setNextActionScheduled(syncedOpportunity.nextAction || '');
    } catch (err: any) {
      setFormError(err?.message || 'Erro ao registrar atividade na oportunidade.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      data-testid="crm-detail-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="crm-detail-modal-title"
        data-testid="crm-detail-modal"
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-5xl overflow-hidden shadow-2xl my-auto flex flex-col max-h-[92vh]"
      >
        {/* Cabeçalho */}
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-start sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                {opportunity.code && (
                  <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-700">
                    {opportunity.code}
                  </span>
                )}
                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${originMeta.badgeClass}`}>
                  {originMeta.label}
                </span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border inline-flex items-center gap-1 ${stageMeta.badgeClass}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${stageMeta.dotClass}`} />
                  <span>{stageMeta.label}</span>
                </span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${priorityMeta.badgeClass}`}>
                  Prioridade {priorityMeta.label}
                </span>
                {conversionStatus === 'valid' && (
                  <span
                    data-testid="crm-detail-converted-badge"
                    className="px-2 py-0.5 rounded text-[10px] font-bold border bg-emerald-500/20 text-emerald-300 border-emerald-500/40 inline-flex items-center gap-1"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Convertida em Empresa</span>
                  </span>
                )}
                {conversionStatus === 'orphan' && (
                  <span
                    data-testid="crm-detail-converted-orphan-badge"
                    className="px-2 py-0.5 rounded text-[10px] font-semibold border bg-amber-500/15 text-amber-300 border-amber-500/35 inline-flex items-center gap-1"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>Vínculo ausente</span>
                  </span>
                )}
              </div>
              <h2 id="crm-detail-modal-title" className="text-base font-black text-white truncate">
                {opportunity.companyName}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
            {opportunity.stage === 'fechado_ganho' && !opportunity.convertedCompanyId && (
              <button
                type="button"
                onClick={() => onOpenConvertModal(opportunity)}
                data-testid="crm-detail-convert-button"
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-600/25 inline-flex items-center gap-1.5 transition"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Converter em Empresa Cliente</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onEditOpportunity(opportunity)}
              data-testid="crm-detail-edit-button"
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition"
            >
              <Edit className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">Editar Oportunidade</span>
              <span className="sm:hidden">Editar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              aria-label="Fechar detalhes e timeline"
              data-testid="crm-detail-close-button"
              className="p-1.5 text-slate-400 hover:text-white rounded-lg transition disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Corpo com layout responsivo em duas colunas no desktop */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          {/* Coluna Esquerda: Resumo da Oportunidade e Próxima Ação */}
          <div className="lg:col-span-5 space-y-4">
            {conversionStatus !== 'none' && (
              <div
                data-testid={
                  conversionStatus === 'valid'
                    ? 'crm-detail-converted-card'
                    : 'crm-detail-converted-orphan-card'
                }
                className={`rounded-2xl border p-4 space-y-2.5 ${
                  conversionStatus === 'valid'
                    ? 'border-emerald-500/40 bg-emerald-950/25'
                    : 'border-amber-500/40 bg-amber-950/20'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  {conversionStatus === 'valid' ? (
                    <span className="text-[11px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span>Convertida em Empresa Cliente</span>
                    </span>
                  ) : (
                    <span className="text-[11px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                      <span>Vínculo de Conversão Ausente</span>
                    </span>
                  )}
                </div>
                <div className="space-y-1 text-[11px] text-slate-300">
                  <div>
                    <strong className="text-slate-400">Empresa Vinculada:</strong>{' '}
                    <span className="text-white font-bold">
                      {convertedCompany
                        ? convertedCompany.tradeName || convertedCompany.corporateName
                        : `${opportunity.convertedCompanyId} (não encontrada no cadastro)`}
                    </span>
                    {convertedCompany?.cnpj && (
                      <span className="text-slate-400 font-mono ml-1.5">
                        ({formatCNPJ(convertedCompany.cnpj)})
                      </span>
                    )}
                  </div>
                  {opportunity.convertedAt && (
                    <div>
                      <strong className="text-slate-400">Data da Conversão:</strong>{' '}
                      <span className="text-slate-200 font-mono">
                        {formatIsoDateTimeBr(opportunity.convertedAt).formatted}
                      </span>
                      {opportunity.convertedBy && (
                        <span className="text-slate-400"> • por {opportunity.convertedBy}</span>
                      )}
                    </div>
                  )}
                </div>
                {conversionStatus === 'valid' && convertedCompany && (
                  <button
                    type="button"
                    onClick={() => onViewConvertedCompany(convertedCompany.id)}
                    data-testid="crm-detail-view-company-button"
                    className="w-full px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Ver Empresa Cadastrada</span>
                  </button>
                )}
              </div>
            )}
            {/* Cartão Próxima Ação em destaque */}
            <div
              data-testid="crm-detail-followup-card"
              className={`rounded-2xl border p-4 space-y-2 ${
                followUpStatus === 'atrasado'
                  ? 'bg-rose-950/30 border-rose-500/50'
                  : followUpStatus === 'hoje'
                  ? 'bg-amber-950/25 border-amber-500/50'
                  : 'bg-slate-950/80 border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Próxima Ação & Retorno</span>
                </span>
                {followUpStatus === 'atrasado' && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" />
                    <span>Atrasado</span>
                  </span>
                )}
                {followUpStatus === 'hoje' && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    <span>Para Hoje</span>
                  </span>
                )}
                {followUpStatus === 'futuro' && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                    Agendado
                  </span>
                )}
                {followUpStatus === 'fechado' && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
                    Encerrada
                  </span>
                )}
              </div>

              <div className="space-y-1">
                <p className="text-white font-semibold text-xs">
                  {opportunity.nextAction || 'Nenhuma descrição de próxima ação registrada.'}
                </p>
                <div className="flex items-center gap-3 text-[11px] text-slate-300 flex-wrap">
                  <span>
                    <strong className="text-slate-400">Data:</strong>{' '}
                    {opportunity.nextActionDate ? formatIsoDateBr(opportunity.nextActionDate) : 'Sem data'}
                  </span>
                  {opportunity.nextActionType && (
                    <span>
                      <strong className="text-slate-400">Canal:</strong>{' '}
                      {CRM_NEXT_ACTION_TYPE_LABELS[opportunity.nextActionType] || opportunity.nextActionType}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Dados Principais da Oportunidade */}
            <div className="bg-slate-950/75 border border-slate-800 rounded-2xl p-4 space-y-3">
              <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-indigo-400" />
                <span>Dados da Oportunidade</span>
              </h3>

              <div className="space-y-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Segmento:</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${segmentClass}`}>
                    {CRM_SEGMENT_LABELS[opportunity.segment] || opportunity.segment}
                  </span>
                </div>

                {opportunity.corporateName && (
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-slate-400 shrink-0">Razão Social:</span>
                    <span className="text-slate-200 font-medium text-right">{opportunity.corporateName}</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">CNPJ:</span>
                  <span className="text-slate-200 font-mono">
                    {opportunity.cnpj ? formatCNPJ(opportunity.cnpj) : 'Não informado'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2">
                  <span className="text-slate-400">Valor Mensal Potencial:</span>
                  <span className="text-emerald-400 font-mono font-bold text-xs">
                    {formatCurrencyBrl(opportunity.estimatedMonthlyValue)}/mês
                  </span>
                </div>

                {typeof opportunity.estimatedOneTimeValue === 'number' &&
                  opportunity.estimatedOneTimeValue > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Serviços Avulsos Est.:</span>
                      <span className="text-slate-200 font-mono">
                        {formatCurrencyBrl(opportunity.estimatedOneTimeValue)}
                      </span>
                    </div>
                  )}

                {opportunity.interestedPlanName && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Plano de Interesse:</span>
                    <span className="text-amber-300 font-semibold">{opportunity.interestedPlanName}</span>
                  </div>
                )}

                {typeof opportunity.estimatedEquipmentsCount === 'number' && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Parque Estimado:</span>
                    <span className="text-slate-200">{opportunity.estimatedEquipmentsCount} equipamentos</span>
                  </div>
                )}

                {opportunity.leadSource && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Origem do Lead:</span>
                    <span className="text-slate-200">
                      {CRM_LEAD_SOURCE_LABELS[opportunity.leadSource] || opportunity.leadSource}
                    </span>
                  </div>
                )}
              </div>

              {/* Contato Principal */}
              <div className="border-t border-slate-800/80 pt-3 space-y-1.5 text-[11px]">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Contato Principal</span>
                <div className="flex items-center gap-1.5 text-white font-semibold">
                  <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    {opportunity.contactName}
                    {opportunity.contactRole ? ` (${opportunity.contactRole})` : ''}
                  </span>
                </div>
                {(opportunity.contactWhatsapp || opportunity.contactPhone) && (
                  <div className="flex items-center gap-1.5 text-slate-300">
                    <Phone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>{opportunity.contactWhatsapp || opportunity.contactPhone}</span>
                  </div>
                )}
                {opportunity.contactEmail && (
                  <div className="flex items-center gap-1.5 text-slate-300">
                    <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{opportunity.contactEmail}</span>
                  </div>
                )}
              </div>

              {linkedCompany && (
                <div className="border-t border-slate-800/80 pt-3 text-[11px] space-y-1">
                  <span className="text-[10px] font-bold uppercase text-emerald-400 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Empresa Vinculada em Contrato</span>
                  </span>
                  <p className="text-slate-300">
                    {linkedCompany.tradeName || linkedCompany.corporateName} •{' '}
                    {linkedCompany.planName || 'Sem plano'}
                  </p>
                </div>
              )}

              {opportunity.notes && (
                <div className="border-t border-slate-800/80 pt-3 text-[11px] space-y-1">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Observações</span>
                  <p className="text-slate-300 whitespace-pre-line">{opportunity.notes}</p>
                </div>
              )}
            </div>
          </div>

          {/* Coluna Direita: Registro de Atividade (append-only) + Timeline Cronológica */}
          <div className="lg:col-span-7 space-y-4">
            {/* Formulário de Nova Atividade */}
            <form
              onSubmit={handleAddActivity}
              noValidate
              data-testid="crm-activity-form"
              className="bg-slate-950/85 border border-slate-800 rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-indigo-400" />
                  <span>Registrar Nova Atividade</span>
                </h3>
                <span className="text-[10px] text-slate-500">
                  Histórico cronológico permanente (somente inclusão)
                </span>
              </div>

              {formError && (
                <div
                  role="alert"
                  data-testid="crm-activity-form-error"
                  className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-[11px]"
                >
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span className="font-semibold">{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-300 font-bold block mb-1">Tipo de Atividade *</label>
                  <select
                    aria-label="Tipo de atividade"
                    value={activityType}
                    onChange={(e) => setActivityType(e.target.value as CrmActivityType)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                  >
                    {CRM_ACTIVITY_TYPE_ORDER.map((tp) => (
                      <option key={tp} value={tp}>
                        {CRM_ACTIVITY_TYPE_META[tp].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-slate-300 font-bold block mb-1">Data e Horário *</label>
                  <input
                    type="datetime-local"
                    aria-label="Data e horário da atividade"
                    value={activityDate}
                    onChange={(e) => setActivityDate(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Descrição do Contato / Anotação *</label>
                <textarea
                  rows={2}
                  aria-label="Descrição da atividade"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Ex: Ligação com responsável técnico para confirmar quantidade de estações..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500 resize-y"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Resultado / Desfecho (opcional)</label>
                <input
                  type="text"
                  aria-label="Resultado da atividade"
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  placeholder="Ex: Aprovou envio da proposta ou solicitou retorno na sexta"
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Atualização opcional da próxima ação */}
              <div className="border-t border-slate-800/80 pt-2.5 space-y-2.5">
                <label className="inline-flex items-center gap-2 text-slate-200 font-semibold cursor-pointer select-none">
                  <input
                    type="checkbox"
                    aria-label="Atualizar próxima ação"
                    checked={updateNextAction}
                    onChange={(e) => handleToggleUpdateNextAction(e.target.checked)}
                    className="w-3.5 h-3.5 rounded bg-slate-900 border-slate-600 text-indigo-500"
                  />
                  <span>Atualizar próxima ação e data de retorno desta oportunidade</span>
                </label>

                {updateNextAction && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-slate-900/70 p-3 rounded-xl border border-slate-800">
                    <div>
                      <label className="text-slate-400 font-semibold block mb-1 text-[11px]">
                        Tipo Próxima Ação
                      </label>
                      <select
                        aria-label="Novo tipo da próxima ação"
                        value={nextActionTypeScheduled}
                        onChange={(e) => setNextActionTypeScheduled(e.target.value as CrmNextActionType | '')}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white focus:outline-none focus:border-indigo-500"
                      >
                        <option value="">Não definido</option>
                        {NEXT_ACTION_KEYS.map((k) => (
                          <option key={k} value={k}>
                            {CRM_NEXT_ACTION_TYPE_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-slate-400 font-semibold block mb-1 text-[11px]">
                        Nova Data de Retorno
                      </label>
                      <input
                        type="date"
                        aria-label="Nova data de retorno"
                        value={nextActionDateScheduled}
                        onChange={(e) => setNextActionDateScheduled(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="text-slate-400 font-semibold block mb-1 text-[11px]">
                        Descrição Próxima Ação
                      </label>
                      <input
                        type="text"
                        aria-label="Nova descrição da próxima ação"
                        value={nextActionScheduled}
                        onChange={(e) => setNextActionScheduled(e.target.value)}
                        placeholder="Ex: Cobrar retorno da proposta"
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  data-testid="crm-activity-submit-button"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg shadow-indigo-600/25 inline-flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isSubmitting ? 'Registrando...' : 'Registrar Atividade'}</span>
                </button>
              </div>
            </form>

            {/* Timeline Cronológica */}
            <div className="bg-slate-950/75 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Timeline de Relacionamento ({sortedTimeline.length})</span>
                </h3>
                {isLoadingActivities && (
                  <span className="text-[11px] text-slate-400">Sincronizando...</span>
                )}
              </div>

              {sortedTimeline.length === 0 ? (
                <div
                  data-testid="crm-timeline-empty"
                  className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-slate-500 text-xs"
                >
                  Nenhuma atividade registrada ainda para esta oportunidade. Utilize o formulário acima para registrar o primeiro contato.
                </div>
              ) : (
                <ol className="space-y-3" data-testid="crm-timeline-list">
                  {sortedTimeline.map((act) => {
                    const meta = CRM_ACTIVITY_TYPE_META[act.type] || CRM_ACTIVITY_TYPE_META.observacao;
                    const dt = formatIsoDateTimeBr(act.date || act.createdAt);

                    return (
                      <li
                        key={act.id}
                        data-testid={`crm-timeline-item-${act.id}`}
                        className="relative pl-5 border-l-2 border-slate-800 pb-1 last:pb-0"
                      >
                        <span
                          className={`absolute -left-[7px] top-1.5 w-3 h-3 rounded-full ring-2 ring-slate-950 ${meta.dotClass}`}
                        />
                        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border inline-flex items-center gap-1.5 ${meta.badgeClass}`}
                            >
                              {renderActivityIcon(act.type)}
                              <span>{meta.label}</span>
                            </span>

                            <div className="flex items-center gap-2 text-[11px] text-slate-400 flex-wrap">
                              <span className="font-mono text-slate-300">{dt.formatted}</span>
                              {act.createdBy && (
                                <span className="text-slate-400">
                                  • por <strong className="text-slate-300">{act.createdBy}</strong>
                                </span>
                              )}
                            </div>
                          </div>

                          <p className="text-xs text-white leading-relaxed">{act.summary}</p>

                          {act.outcome && (
                            <p className="text-[11px] text-emerald-300 bg-emerald-950/30 border border-emerald-500/20 rounded-lg px-2.5 py-1.5">
                              <strong>Resultado:</strong> {act.outcome}
                            </p>
                          )}

                          {(act.nextActionDateScheduled || act.nextActionScheduled) && (
                            <p className="text-[11px] text-indigo-300 flex items-center gap-1.5 flex-wrap pt-0.5">
                              <Calendar className="w-3 h-3 shrink-0" />
                              <span>
                                Retorno definido:
                                {act.nextActionDateScheduled
                                  ? ` ${formatIsoDateBr(act.nextActionDateScheduled)}`
                                  : ''}
                                {act.nextActionTypeScheduled
                                  ? ` (${CRM_NEXT_ACTION_TYPE_LABELS[act.nextActionTypeScheduled]})`
                                  : ''}
                                {act.nextActionScheduled ? ` — ${act.nextActionScheduled}` : ''}
                              </span>
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
