import {
  Company,
  CompanyPlan,
  CompanyEquipment,
  CompanyEquipmentMaintenance
} from '../types';
import { cleanCnpj } from '../services/cnpj';

export type CompanyFilterTabId = 'empresas' | 'equipamentos' | 'manutencoes' | 'planos';
export type CompanyTabId = CompanyFilterTabId | 'contratos' | 'crm';

export interface CompanyWithRuntimeFields extends Company {
  countsForActiveMrr?: boolean;
}

export interface CompanyMaintenanceWithOrphanFlags extends CompanyEquipmentMaintenance {
  isOrphanCompany?: boolean;
  isOrphanEquipment?: boolean;
}

export interface CompanyTabFilters {
  searchTerm: string;
  planFilter: string;
  statusFilter: string;
  companyFilter: string;
  includeInactive: boolean;
}

export type CompanyFiltersByTab = Record<CompanyFilterTabId, CompanyTabFilters>;

export interface CompaniesMetrics {
  totalCompanies: number;
  activeCompanies: number;
  inactiveCompanies: number;
  suspendedOrCanceledCompanies: number;
  totalEquipments: number;
  activeEquipments: number;
  decommissionedEquipments: number;
  inMaintenanceEquipments: number;
  monthlyRevenue: number;
  openMaintenances: number;
}

/**
 * Cria filtros padrão independentes para cada aba do módulo Empresas,
 * evitando que filtros selecionados em uma aba ocultem registros de outra.
 */
export function createDefaultTabFilters(): CompanyTabFilters {
  return {
    searchTerm: '',
    planFilter: 'todos',
    statusFilter: 'todos',
    companyFilter: 'todos',
    includeInactive: true
  };
}

export function createInitialFiltersByTab(): CompanyFiltersByTab {
  return {
    empresas: createDefaultTabFilters(),
    equipamentos: createDefaultTabFilters(),
    manutencoes: createDefaultTabFilters(),
    planos: createDefaultTabFilters()
  };
}

/**
 * Indica se o cadastro da empresa está ativo.
 * Registros legados sem a propriedade `active` (`undefined`) são tratados como ativos.
 */
export function isCompanyActive(comp?: Pick<Company, 'active'> | null): boolean {
  return Boolean(comp) && comp!.active !== false;
}

/**
 * Indica se a situação contratual da empresa é `'ativo'`.
 * Não converte valores ausentes (`undefined`, `null` ou string vazia) em `'ativo'`.
 */
export function isCompanyContractActive(comp?: Pick<Company, 'planStatus'> | null): boolean {
  if (!comp) return false;
  return comp.planStatus === 'ativo';
}

/**
 * Regra oficial de contabilização de MRR ativo:
 * apenas empresas ativas (`active !== false`) com contrato `'ativo'`.
 */
export function countsForActiveMrr(comp?: CompanyWithRuntimeFields | null): boolean {
  if (!comp) return false;
  if (typeof comp.countsForActiveMrr === 'boolean') {
    return comp.countsForActiveMrr && isCompanyActive(comp) && isCompanyContractActive(comp);
  }
  return isCompanyActive(comp) && isCompanyContractActive(comp);
}

/**
 * Indica se um plano corporativo está ativo (compatível com registros legados sem `active`).
 */
export function isPlanActive(plan?: Pick<CompanyPlan, 'active'> | null): boolean {
  return Boolean(plan) && plan!.active !== false;
}

/**
 * Indica se um equipamento está operacional/ativo no parque.
 * O status `'baixado'` prevalece sobre `active` positivo; registros legados sem `active` são ativos se não baixados.
 */
export function isEquipmentActive(eq?: Pick<CompanyEquipment, 'active' | 'status'> | null): boolean {
  if (!eq) return false;
  return eq.active !== false && eq.status !== 'baixado';
}

/**
 * Calcula os indicadores consolidados do módulo Empresas.
 */
export function calculateCompaniesMetrics(
  companies: CompanyWithRuntimeFields[] = [],
  equipments: CompanyEquipment[] = [],
  maintenances: CompanyEquipmentMaintenance[] = []
): CompaniesMetrics {
  let activeCompanies = 0;
  let inactiveCompanies = 0;
  let suspendedOrCanceledCompanies = 0;
  let monthlyRevenue = 0;

  for (const comp of companies) {
    const active = isCompanyActive(comp);
    const status = comp.planStatus;

    if (!active) {
      inactiveCompanies++;
    } else {
      activeCompanies++;
      if (status === 'suspenso' || status === 'cancelado') {
        suspendedOrCanceledCompanies++;
      }
    }

    if (countsForActiveMrr(comp)) {
      monthlyRevenue += Number(comp.planValue || 0);
    }
  }

  let activeEquipments = 0;
  let decommissionedEquipments = 0;
  let inMaintenanceEquipments = 0;

  for (const eq of equipments) {
    if (isEquipmentActive(eq)) {
      activeEquipments++;
      if (eq.status === 'em_manutencao') {
        inMaintenanceEquipments++;
      }
    } else {
      decommissionedEquipments++;
    }
  }

  const openMaintenances = maintenances.filter(
    (m) => !['concluida', 'entregue', 'cancelada'].includes(m.status)
  ).length;

  return {
    totalCompanies: companies.length,
    activeCompanies,
    inactiveCompanies,
    suspendedOrCanceledCompanies,
    totalEquipments: equipments.length,
    activeEquipments,
    decommissionedEquipments,
    inMaintenanceEquipments,
    monthlyRevenue,
    openMaintenances
  };
}

/**
 * Normaliza entrada de busca de CNPJ (numérico ou alfanumérico),
 * removendo pontuação permitida e espaços sem truncar ou descartar letras.
 */
export function normalizeCnpjSearchQuery(value?: string | null): string {
  return cleanCnpj(value);
}

/**
 * Verifica se um CNPJ armazenado (com ou sem máscara) corresponde ao termo buscado.
 */
export function matchesCnpjSearch(storedCnpj: string | undefined | null, searchTerm: string): boolean {
  const normalizedQuery = normalizeCnpjSearchQuery(searchTerm);
  if (!normalizedQuery) return false;
  const normalizedStored = normalizeCnpjSearchQuery(storedCnpj);
  if (!normalizedStored) return false;
  return normalizedStored.includes(normalizedQuery);
}

/**
 * Filtra empresas utilizando busca normalizada (razão social, fantasia, CNPJ numérico/alfanumérico, contato)
 * e filtros independentes da aba Empresas.
 */
export function filterCompanies(
  companies: CompanyWithRuntimeFields[],
  filters: CompanyTabFilters
): CompanyWithRuntimeFields[] {
  const q = (filters.searchTerm || '').trim().toLowerCase();

  return companies.filter((comp) => {
    const active = isCompanyActive(comp);
    const effectivePlanStatus = comp.planStatus || '';

    if (filters.statusFilter === 'inativas') {
      if (active) return false;
    } else {
      if (!filters.includeInactive && !active) return false;
      if (filters.statusFilter !== 'todos' && effectivePlanStatus !== filters.statusFilter) {
        return false;
      }
    }

    if (filters.planFilter !== 'todos' && comp.planId !== filters.planFilter) {
      return false;
    }

    if (!q) return true;

    return (
      (comp.corporateName || '').toLowerCase().includes(q) ||
      (comp.tradeName || '').toLowerCase().includes(q) ||
      (comp.contactName || '').toLowerCase().includes(q) ||
      (comp.contactEmail || '').toLowerCase().includes(q) ||
      matchesCnpjSearch(comp.cnpj, filters.searchTerm)
    );
  });
}

/**
 * Filtra equipamentos do parque utilizando filtros independentes da aba Equipamentos.
 */
export function filterEquipments(
  equipments: CompanyEquipment[],
  companies: Company[],
  filters: CompanyTabFilters
): CompanyEquipment[] {
  const q = (filters.searchTerm || '').trim().toLowerCase();

  return equipments.filter((eq) => {
    const comp = companies.find((c) => c.id === eq.companyId);
    const active = isEquipmentActive(eq);
    const effectiveStatus = active ? (eq.status || 'operacional') : 'baixado';

    if (filters.companyFilter !== 'todos' && eq.companyId !== filters.companyFilter) {
      return false;
    }

    if (!filters.includeInactive && !active && filters.statusFilter !== 'baixado') {
      return false;
    }

    if (filters.statusFilter !== 'todos' && effectiveStatus !== filters.statusFilter) {
      return false;
    }

    if (!q) return true;

    return (
      (eq.patrimonio || '').toLowerCase().includes(q) ||
      (eq.model || '').toLowerCase().includes(q) ||
      (eq.brand || '').toLowerCase().includes(q) ||
      (eq.type || '').toLowerCase().includes(q) ||
      (eq.sector || '').toLowerCase().includes(q) ||
      (eq.location || '').toLowerCase().includes(q) ||
      (eq.responsibleUser || '').toLowerCase().includes(q) ||
      (eq.serialNumber || '').toLowerCase().includes(q) ||
      (comp?.tradeName || comp?.corporateName || eq.companyName || '').toLowerCase().includes(q)
    );
  });
}

/**
 * Filtra manutenções/OS corporativas utilizando filtros independentes da aba Manutenções.
 */
export function filterMaintenances(
  maintenances: CompanyEquipmentMaintenance[],
  filters: CompanyTabFilters
): CompanyEquipmentMaintenance[] {
  const q = (filters.searchTerm || '').trim().toLowerCase();

  return maintenances.filter((m) => {
    if (filters.companyFilter !== 'todos' && m.companyId !== filters.companyFilter) {
      return false;
    }

    if (filters.statusFilter !== 'todos' && m.status !== filters.statusFilter) {
      return false;
    }

    if (!q) return true;

    return (
      (m.patrimonio || '').toLowerCase().includes(q) ||
      String(m.orderNumber || '').includes(q) ||
      (m.companyName || '').toLowerCase().includes(q) ||
      (m.equipmentDescription || '').toLowerCase().includes(q) ||
      (m.reportedIssue || '').toLowerCase().includes(q) ||
      (m.technicalReport || '').toLowerCase().includes(q) ||
      (m.technicianName || '').toLowerCase().includes(q)
    );
  });
}

/**
 * Filtra planos corporativos utilizando busca textual e toggle de inativos.
 */
export function filterPlans(
  plans: CompanyPlan[],
  filters: CompanyTabFilters
): CompanyPlan[] {
  const q = (filters.searchTerm || '').trim().toLowerCase();

  return plans.filter((pl) => {
    if (!filters.includeInactive && !isPlanActive(pl)) {
      return false;
    }

    if (!q) return true;

    return (
      (pl.name || '').toLowerCase().includes(q) ||
      (pl.code || '').toLowerCase().includes(q) ||
      (pl.description || '').toLowerCase().includes(q)
    );
  });
}

export function hasActiveFilters(filters: CompanyTabFilters): boolean {
  return (
    filters.searchTerm.trim() !== '' ||
    filters.planFilter !== 'todos' ||
    filters.statusFilter !== 'todos' ||
    filters.companyFilter !== 'todos' ||
    !filters.includeInactive
  );
}
