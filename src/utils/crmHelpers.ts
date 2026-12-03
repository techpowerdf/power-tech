import {
  Company,
  CrmActivity,
  CrmActivityType,
  CrmLeadSource,
  CrmNextActionType,
  CrmOpportunity,
  CrmPriority,
  CrmSegment,
  CrmStage
} from '../types';
import { matchesCnpjSearch } from './companyHelpers';
import { getBrasiliaIsoDate } from './contractHelpers';

export const CRM_STAGE_ORDER: CrmStage[] = [
  'prospeccao',
  'contato_inicial',
  'levantamento_tecnico',
  'proposta_enviada',
  'negociacao',
  'fechado_ganho',
  'fechado_perdido'
];

export const CRM_CLOSED_STAGES: CrmStage[] = ['fechado_ganho', 'fechado_perdido'];

export interface CrmStageMeta {
  label: string;
  shortLabel: string;
  headerBorderClass: string;
  dotClass: string;
  badgeClass: string;
}

export const CRM_STAGE_META: Record<CrmStage, CrmStageMeta> = {
  prospeccao: {
    label: 'Prospecção',
    shortLabel: 'Prospecção',
    headerBorderClass: 'border-t-slate-500',
    dotClass: 'bg-slate-400',
    badgeClass: 'bg-slate-800 text-slate-200 border-slate-700'
  },
  contato_inicial: {
    label: 'Contato Inicial',
    shortLabel: 'Contato',
    headerBorderClass: 'border-t-sky-500',
    dotClass: 'bg-sky-400',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30'
  },
  levantamento_tecnico: {
    label: 'Levantamento Técnico',
    shortLabel: 'Levantamento',
    headerBorderClass: 'border-t-indigo-500',
    dotClass: 'bg-indigo-400',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
  },
  proposta_enviada: {
    label: 'Proposta Enviada',
    shortLabel: 'Proposta',
    headerBorderClass: 'border-t-amber-500',
    dotClass: 'bg-amber-400',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
  },
  negociacao: {
    label: 'Em Negociação',
    shortLabel: 'Negociação',
    headerBorderClass: 'border-t-purple-500',
    dotClass: 'bg-purple-400',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30'
  },
  fechado_ganho: {
    label: 'Fechado Ganho',
    shortLabel: 'Ganho',
    headerBorderClass: 'border-t-emerald-500',
    dotClass: 'bg-emerald-400',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
  },
  fechado_perdido: {
    label: 'Fechado Perdido',
    shortLabel: 'Perdido',
    headerBorderClass: 'border-t-rose-500',
    dotClass: 'bg-rose-400',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
  }
};

export const CRM_SEGMENT_LABELS: Record<CrmSegment, string> = {
  escritorio: 'Escritório',
  contabilidade: 'Contabilidade',
  imobiliaria: 'Imobiliária',
  outro: 'Outro'
};

export const CRM_SEGMENT_BADGE_CLASSES: Record<CrmSegment, string> = {
  escritorio: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  contabilidade: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  imobiliaria: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  outro: 'bg-slate-800 text-slate-300 border-slate-700'
};

export const CRM_PRIORITY_META: Record<CrmPriority, { label: string; badgeClass: string }> = {
  alta: {
    label: 'Alta',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
  },
  media: {
    label: 'Média',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
  },
  baixa: {
    label: 'Baixa',
    badgeClass: 'bg-slate-800 text-slate-300 border-slate-700'
  }
};

export const CRM_ORIGIN_META: Record<'prospecto' | 'empresa_existente', { label: string; badgeClass: string }> = {
  prospecto: {
    label: 'Prospecto',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
  },
  empresa_existente: {
    label: 'Empresa Cadastrada',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
  }
};

export const CRM_LEAD_SOURCE_LABELS: Record<CrmLeadSource, string> = {
  indicacao: 'Indicação',
  visita_presencial: 'Visita Presencial',
  telefone: 'Telefone',
  whatsapp: 'WhatsApp',
  site: 'Site',
  instagram: 'Instagram',
  outro: 'Outro'
};

export const CRM_NEXT_ACTION_TYPE_LABELS: Record<CrmNextActionType, string> = {
  ligacao: 'Ligação',
  whatsapp: 'WhatsApp',
  visita: 'Visita',
  reuniao: 'Reunião',
  enviar_proposta: 'Enviar Proposta',
  outro: 'Outro'
};

export const CRM_ACTIVITY_TYPE_ORDER: CrmActivityType[] = [
  'ligacao',
  'whatsapp',
  'email',
  'reuniao',
  'visita',
  'proposta',
  'observacao'
];

export interface CrmActivityTypeMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
}

export const CRM_ACTIVITY_TYPE_META: Record<CrmActivityType, CrmActivityTypeMeta> = {
  ligacao: {
    label: 'Ligação',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    dotClass: 'bg-sky-400'
  },
  whatsapp: {
    label: 'WhatsApp',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dotClass: 'bg-emerald-400'
  },
  email: {
    label: 'E-mail',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    dotClass: 'bg-indigo-400'
  },
  reuniao: {
    label: 'Reunião',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
    dotClass: 'bg-purple-400'
  },
  visita: {
    label: 'Visita Presencial',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dotClass: 'bg-amber-400'
  },
  proposta: {
    label: 'Proposta',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    dotClass: 'bg-cyan-400'
  },
  observacao: {
    label: 'Observação Interna',
    badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
    dotClass: 'bg-slate-400'
  }
};

export type CrmFollowUpFilter = 'todos' | 'atrasados' | 'hoje' | 'futuros' | 'sem_data';
export type CrmFollowUpStatus = 'atrasado' | 'hoje' | 'futuro' | 'sem_data' | 'fechado';
export type CrmStageFilter = 'todos' | 'abertas' | CrmStage;
export type CrmOriginFilter = 'todos' | 'prospecto' | 'empresa_existente';

export interface CrmFilters {
  searchTerm: string;
  segmentFilter: 'todos' | CrmSegment;
  stageFilter: CrmStageFilter;
  priorityFilter: 'todos' | CrmPriority;
  followUpFilter: CrmFollowUpFilter;
  originFilter: CrmOriginFilter;
}

export interface CrmMetrics {
  totalCount: number;
  openCount: number;
  negotiationCount: number;
  potentialMonthlyValue: number;
  overdueFollowUpsCount: number;
  todayFollowUpsCount: number;
  futureFollowUpsCount: number;
  wonCount: number;
  lostCount: number;
  convertedCount: number;
}

export function createDefaultCrmFilters(): CrmFilters {
  return {
    searchTerm: '',
    segmentFilter: 'todos',
    stageFilter: 'todos',
    priorityFilter: 'todos',
    followUpFilter: 'todos',
    originFilter: 'todos'
  };
}

export function hasActiveCrmFilters(filters: CrmFilters): boolean {
  return (
    filters.searchTerm.trim() !== '' ||
    filters.segmentFilter !== 'todos' ||
    filters.stageFilter !== 'todos' ||
    filters.priorityFilter !== 'todos' ||
    filters.followUpFilter !== 'todos' ||
    filters.originFilter !== 'todos'
  );
}

/**
 * Retorna a data local atual no formato YYYY-MM-DD, evitando deslocamentos de fuso horario (UTC).
 */
export function getTodayIsoDateLocal(referenceDate: Date = new Date()): string {
  return getBrasiliaIsoDate(referenceDate);
}

/**
 * Formata YYYY-MM-DD para DD/MM/YYYY sem conversao UTC.
 */
export function formatIsoDateBr(isoDate?: string | null): string {
  if (!isoDate) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate).trim());
  if (!match) return String(isoDate);
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function isCrmOpportunityClosed(opp?: Pick<CrmOpportunity, 'stage'> | null): boolean {
  if (!opp) return false;
  return opp.stage === 'fechado_ganho' || opp.stage === 'fechado_perdido';
}

/**
 * Classifica o status do proximo retorno de uma oportunidade em relacao a data local atual.
 * Oportunidades encerradas (ganhas/perdidas) nao entram como atrasadas ou previstas para hoje.
 */
export function getCrmFollowUpStatus(
  opp: Pick<CrmOpportunity, 'stage' | 'nextActionDate'>,
  todayIso: string = getTodayIsoDateLocal()
): CrmFollowUpStatus {
  if (isCrmOpportunityClosed(opp)) {
    return 'fechado';
  }
  const normalizedDate = String(opp.nextActionDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) {
    return 'sem_data';
  }
  if (normalizedDate < todayIso) return 'atrasado';
  if (normalizedDate === todayIso) return 'hoje';
  return 'futuro';
}

export type CrmConversionLinkStatus = 'none' | 'valid' | 'orphan';

/**
 * Constroi conjunto de IDs validos de empresas cadastradas.
 */
export function buildValidCompanyIdSet(
  companies?: Array<Pick<Company, 'id'>>
): ReadonlySet<string> | null {
  if (!Array.isArray(companies)) return null;
  return new Set(
    companies
      .filter((c): c is Pick<Company, 'id'> => Boolean(c && typeof c.id === 'string' && c.id.trim()))
      .map((c) => c.id.trim())
  );
}

/**
 * Classifica o vinculo de conversao da oportunidade:
 * - 'none': nao possui convertedCompanyId preenchido
 * - 'valid': possui convertedCompanyId valido (e existente em companies, quando informado)
 * - 'orphan': possui convertedCompanyId preenchido, porem empresa nao existe em companies
 */
export function getCrmConversionLinkStatus(
  opp?: CrmOpportunity | null,
  existingCompanyIds?: ReadonlySet<string> | null
): CrmConversionLinkStatus {
  if (!opp || typeof opp !== 'object') return 'none';
  const convertedCompanyId =
    typeof opp.convertedCompanyId === 'string' ? opp.convertedCompanyId.trim() : '';
  if (!convertedCompanyId) return 'none';

  if (existingCompanyIds && !existingCompanyIds.has(convertedCompanyId)) {
    return 'orphan';
  }
  return 'valid';
}

/**
 * Verifica se a oportunidade possui vinculo valido de conversao em empresa.
 * Quando a lista de empresas cadastradas e fornecida, valida se o convertedCompanyId
 * realmente aponta para uma empresa existente na aplicacao.
 */
export function isValidConvertedCrmOpportunity(
  opp?: CrmOpportunity | null,
  existingCompanyIds?: ReadonlySet<string> | null
): boolean {
  if (!opp || typeof opp !== 'object') return false;
  const oppId = typeof opp.id === 'string' ? opp.id.trim() : '';
  if (!oppId) return false;

  return getCrmConversionLinkStatus(opp, existingCompanyIds) === 'valid';
}

/**
 * Calcula os indicadores internos do CRM + totalizadores auxiliares.
 */
export function calculateCrmMetrics(
  opportunities: CrmOpportunity[] = [],
  todayIso: string = getTodayIsoDateLocal(),
  companies?: Array<Pick<Company, 'id'>>
): CrmMetrics {
  let openCount = 0;
  let negotiationCount = 0;
  let potentialMonthlyValue = 0;
  let overdueFollowUpsCount = 0;
  let todayFollowUpsCount = 0;
  let futureFollowUpsCount = 0;
  let wonCount = 0;
  let lostCount = 0;
  let convertedCount = 0;

  const validCompanyIds = buildValidCompanyIdSet(companies);
  const countedConvertedOpportunityIds = new Set<string>();

  for (const opp of opportunities) {
    if (!opp || typeof opp !== 'object') continue;

    const oppId = typeof opp.id === 'string' ? opp.id.trim() : '';
    if (
      oppId &&
      !countedConvertedOpportunityIds.has(oppId) &&
      isValidConvertedCrmOpportunity(opp, validCompanyIds)
    ) {
      countedConvertedOpportunityIds.add(oppId);
      convertedCount += 1;
    }

    if (opp.stage === 'fechado_ganho') {
      wonCount += 1;
      continue;
    }
    if (opp.stage === 'fechado_perdido') {
      lostCount += 1;
      continue;
    }

    openCount += 1;
    if (opp.stage === 'negociacao') {
      negotiationCount += 1;
    }
    potentialMonthlyValue += Number(opp.estimatedMonthlyValue || 0);

    const followUpStatus = getCrmFollowUpStatus(opp, todayIso);
    if (followUpStatus === 'atrasado') {
      overdueFollowUpsCount += 1;
    } else if (followUpStatus === 'hoje') {
      todayFollowUpsCount += 1;
    } else if (followUpStatus === 'futuro') {
      futureFollowUpsCount += 1;
    }
  }

  return {
    totalCount: opportunities.length,
    openCount,
    negotiationCount,
    potentialMonthlyValue,
    overdueFollowUpsCount,
    todayFollowUpsCount,
    futureFollowUpsCount,
    wonCount,
    lostCount,
    convertedCount
  };
}

/**
 * Filtra oportunidades comerciais por busca (empresa, CNPJ numerico/alfanumerico, contato, codigo),
 * segmento, etapa, prioridade, status de retorno e origem.
 */
export function filterCrmOpportunities(
  opportunities: CrmOpportunity[] = [],
  filters: CrmFilters,
  todayIso: string = getTodayIsoDateLocal()
): CrmOpportunity[] {
  const q = (filters.searchTerm || '').trim().toLowerCase();

  return opportunities.filter((opp) => {
    if (filters.segmentFilter !== 'todos' && opp.segment !== filters.segmentFilter) {
      return false;
    }

    if (filters.stageFilter === 'abertas') {
      if (isCrmOpportunityClosed(opp)) return false;
    } else if (filters.stageFilter !== 'todos' && opp.stage !== filters.stageFilter) {
      return false;
    }

    if (filters.priorityFilter !== 'todos' && opp.priority !== filters.priorityFilter) {
      return false;
    }

    if (filters.originFilter !== 'todos') {
      const origin = opp.originType || (opp.companyId ? 'empresa_existente' : 'prospecto');
      if (origin !== filters.originFilter) return false;
    }

    if (filters.followUpFilter !== 'todos') {
      const status = getCrmFollowUpStatus(opp, todayIso);
      if (filters.followUpFilter === 'atrasados' && status !== 'atrasado') return false;
      if (filters.followUpFilter === 'hoje' && status !== 'hoje') return false;
      if (filters.followUpFilter === 'futuros' && status !== 'futuro') return false;
      if (filters.followUpFilter === 'sem_data' && status !== 'sem_data') return false;
    }

    if (!q) return true;

    return (
      (opp.companyName || '').toLowerCase().includes(q) ||
      (opp.corporateName || '').toLowerCase().includes(q) ||
      (opp.contactName || '').toLowerCase().includes(q) ||
      (opp.contactEmail || '').toLowerCase().includes(q) ||
      (opp.contactPhone || '').toLowerCase().includes(q) ||
      (opp.contactWhatsapp || '').toLowerCase().includes(q) ||
      (opp.code || '').toLowerCase().includes(q) ||
      matchesCnpjSearch(opp.cnpj, filters.searchTerm)
    );
  });
}

export interface CrmStageColumnData {
  stage: CrmStage;
  meta: CrmStageMeta;
  items: CrmOpportunity[];
  monthlyTotal: number;
}

/**
 * Agrupa oportunidades filtradas por etapa na ordem do pipeline Kanban,
 * calculando o total mensal potencial de cada coluna.
 */
export function groupCrmOpportunitiesByStage(
  opportunities: CrmOpportunity[] = [],
  visibleStages: CrmStage[] = CRM_STAGE_ORDER
): CrmStageColumnData[] {
  const buckets: Record<CrmStage, CrmOpportunity[]> = {
    prospeccao: [],
    contato_inicial: [],
    levantamento_tecnico: [],
    proposta_enviada: [],
    negociacao: [],
    fechado_ganho: [],
    fechado_perdido: []
  };

  for (const opp of opportunities) {
    if (buckets[opp.stage]) {
      buckets[opp.stage].push(opp);
    }
  }

  return visibleStages.map((stage) => {
    const items = buckets[stage] || [];
    const monthlyTotal = items.reduce((sum, item) => sum + Number(item.estimatedMonthlyValue || 0), 0);
    return {
      stage,
      meta: CRM_STAGE_META[stage],
      items,
      monthlyTotal
    };
  });
}

export function formatCurrencyBrl(value?: number | null): string {
  return `R$ ${Number(value || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

/**
 * Converte data/hora da atividade para timestamp ordenavel em ms sem deslocar datas puras (YYYY-MM-DD).
 */
export function getCrmActivityTimestamp(activity: Pick<CrmActivity, 'date' | 'createdAt'>): number {
  const rawDate = String(activity.date || '').trim();
  if (rawDate) {
    const normalized = rawDate.length === 10 ? `${rawDate}T00:00:00` : rawDate.replace(' ', 'T');
    const ms = Date.parse(normalized);
    if (!Number.isNaN(ms)) return ms;
  }
  const createdMs = Date.parse(String(activity.createdAt || ''));
  return Number.isNaN(createdMs) ? 0 : createdMs;
}

/**
 * Retorna copia ordenada cronologicamente do historico de atividades ('desc' = mais recente primeiro).
 */
export function sortCrmActivitiesChronological(
  activities: CrmActivity[] = [],
  order: 'asc' | 'desc' = 'desc'
): CrmActivity[] {
  return [...activities].sort((a, b) => {
    const diff = getCrmActivityTimestamp(b) - getCrmActivityTimestamp(a);
    const resolved = diff !== 0 ? diff : Date.parse(String(b.createdAt || '')) - Date.parse(String(a.createdAt || ''));
    return order === 'desc' ? resolved : -resolved;
  });
}

export function getLatestCrmActivity(activities: CrmActivity[] = []): CrmActivity | null {
  if (!Array.isArray(activities) || activities.length === 0) return null;
  return sortCrmActivitiesChronological(activities, 'desc')[0] || null;
}

/**
 * Formata data ou data/hora ISO para DD/MM/AAAA e HH:mm mantendo precisao local.
 */
export function formatIsoDateTimeBr(dateValue?: string | null): {
  date: string;
  time: string;
  formatted: string;
} {
  if (!dateValue) return { date: '', time: '', formatted: '' };
  const raw = String(dateValue).trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const date = formatIsoDateBr(raw);
    return { date, time: '', formatted: date };
  }

  const localNoTz = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(raw);
  if (localNoTz && !raw.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(raw)) {
    const date = formatIsoDateBr(localNoTz[1]);
    const time = `${localNoTz[2]}:${localNoTz[3]}`;
    return { date, time, formatted: `${date} às ${time}` };
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return { date: raw, time: '', formatted: raw };
  }

  const day = String(parsed.getDate()).padStart(2, '0');
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const year = parsed.getFullYear();
  const hours = String(parsed.getHours()).padStart(2, '0');
  const minutes = String(parsed.getMinutes()).padStart(2, '0');
  const date = `${day}/${month}/${year}`;
  const time = `${hours}:${minutes}`;
  return { date, time, formatted: `${date} às ${time}` };
}

/**
 * Retorna data e hora local atual no formato AAAA-MM-DDTHH:mm para inputs datetime-local.
 */
export function getCurrentLocalDateTimeInput(referenceDate: Date = new Date()): string {
  const datePart = getTodayIsoDateLocal(referenceDate);
  const hh = String(referenceDate.getHours()).padStart(2, '0');
  const mm = String(referenceDate.getMinutes()).padStart(2, '0');
  return `${datePart}T${hh}:${mm}`;
}

export function generateCrmClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `crm-req-${crypto.randomUUID()}`;
  }
  return `crm-req-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;
}
