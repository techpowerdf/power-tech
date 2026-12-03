import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Building2,
  Package,
  Wrench,
  Search,
  Plus,
  Edit,
  Trash2,
  X,
  Phone,
  Mail,
  MapPin,
  CheckCircle2,
  AlertCircle,
  FileText,
  Printer,
  Calendar,
  DollarSign,
  Clock,
  ShieldCheck,
  Check,
  Tag,
  User,
  Sliders,
  Cpu,
  Monitor,
  Laptop,
  Server,
  HardDrive,
  RefreshCw,
  ExternalLink,
  ChevronRight,
  Filter,
  Layers,
  ArrowRight,
  Briefcase,
  Power
} from 'lucide-react';
import {
  Company,
  CompanyContract,
  CompanyPlan,
  CompanyEquipment,
  CompanyEquipmentMaintenance,
  CrmConvertOpportunityResponse,
  CrmOpportunity,
  Customer,
  EquipmentStatus,
  MaintenanceType,
  WorkOrderStatus,
  StoreSettings
} from '../types';
import { api } from '../services/api';
import { formatCNPJ } from '../services/cnpj';
import { DEFAULT_STATUS_COLORS, STATUS_LABELS, getStatusBadgeStyle } from '../utils/themeCustomizer';
import { AdminPasswordModal, useAdminPasswordModal } from '../components/AdminPasswordModal';
import { CompaniesHeader } from '../components/companies/CompaniesHeader';
import { CompaniesMetricsCards } from '../components/companies/CompaniesMetricsCards';
import { CompaniesFilterBar } from '../components/companies/CompaniesFilterBar';
import { PlanFormModal } from '../components/companies/PlanFormModal';
import { CompanyFormModal } from '../components/companies/CompanyFormModal';
import { EquipmentFormModal } from '../components/companies/EquipmentFormModal';
import { MaintenanceFormModal } from '../components/companies/MaintenanceFormModal';
import { CrmPipelineSection } from '../components/companies/CrmPipelineSection';
import { CrmOpportunityModal } from '../components/companies/CrmOpportunityModal';
import { CrmOpportunityDetailModal } from '../components/companies/CrmOpportunityDetailModal';
import { CrmConvertCompanyModal } from '../components/companies/CrmConvertCompanyModal';
import { ContractsSection } from '../components/companies/ContractsSection';
import { ContractFormModal } from '../components/companies/ContractFormModal';
import { ContractDetailModal } from '../components/companies/ContractDetailModal';
import { ContractAdjustModal } from '../components/companies/ContractAdjustModal';
import { ContractStatusModal } from '../components/companies/ContractStatusModal';
import {
  ContractFilters,
  createDefaultContractFilters,
  formatApiErrorMessage
} from '../utils/contractHelpers';
import {
  CompanyFiltersByTab,
  CompanyFilterTabId,
  CompanyTabFilters,
  CompanyTabId,
  calculateCompaniesMetrics,
  createDefaultTabFilters,
  createInitialFiltersByTab,
  filterCompanies,
  filterEquipments,
  filterMaintenances,
  filterPlans,
  isCompanyActive,
  isCompanyContractActive
} from '../utils/companyHelpers';

interface CompaniesViewProps {
  storeSettings?: StoreSettings;
  onNavigateToOS?: (companyName: string) => void;
}

export const CompaniesView: React.FC<CompaniesViewProps> = ({
  storeSettings,
  onNavigateToOS
}) => {
  // Confirmação com Senha de Administrador
  const { requestConfirmation: requestAdminConfirmation, modalProps: adminModalProps } = useAdminPasswordModal();

  // Abas principais do módulo
  const [activeTab, setActiveTab] = useState<CompanyTabId>('empresas');

  // Estados principais de dados
  const [companies, setCompanies] = useState<Company[]>([]);
  const [plans, setPlans] = useState<CompanyPlan[]>([]);
  const [contracts, setContracts] = useState<CompanyContract[]>([]);
  const [contractsLoadError, setContractsLoadError] = useState<string | null>(null);
  const [equipments, setEquipments] = useState<CompanyEquipment[]>([]);
  const [maintenances, setMaintenances] = useState<CompanyEquipmentMaintenance[]>([]);
  const [crmOpportunities, setCrmOpportunities] = useState<CrmOpportunity[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Filtros e buscas independentes por aba
  const [filtersByTab, setFiltersByTab] = useState<CompanyFiltersByTab>(() => createInitialFiltersByTab());
  const [contractFilters, setContractFilters] = useState<ContractFilters>(() =>
    createDefaultContractFilters()
  );

  const updateContractFilters = (patch: Partial<ContractFilters>) => {
    setContractFilters(prev => ({
      ...prev,
      ...patch
    }));
  };

  const resetContractFilters = () => {
    setContractFilters(createDefaultContractFilters());
  };

  const updateTabFilters = (tab: CompanyFilterTabId, patch: Partial<CompanyTabFilters>) => {
    setFiltersByTab(prev => ({
      ...prev,
      [tab]: {
        ...prev[tab],
        ...patch
      }
    }));
  };

  const resetTabFilters = (tab: CompanyFilterTabId) => {
    setFiltersByTab(prev => ({
      ...prev,
      [tab]: createDefaultTabFilters()
    }));
  };

  const handleSelectTab = (tab: CompanyTabId) => {
    setActiveTab(tab);
    if (tab === 'empresas') setSelectedEquipmentForHistoryId(null);
    if (tab === 'equipamentos') setSelectedCompanyId(null);
    if (tab !== 'crm') setSelectedCrmOpportunityId(null);
    if (tab !== 'contratos') setSelectedContractId(null);
  };

  // Seleção e visualização derivadas da lista principal (evita cópias desatualizadas entre modais)
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [selectedEquipmentForHistoryId, setSelectedEquipmentForHistoryId] = useState<string | null>(null);
  const [selectedCrmOpportunityId, setSelectedCrmOpportunityId] = useState<string | null>(null);
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null);
  const [adjustingContractId, setAdjustingContractId] = useState<string | null>(null);
  const [statusChangingContractId, setStatusChangingContractId] = useState<string | null>(null);

  const selectedContract = useMemo(
    () => (selectedContractId ? contracts.find(c => c.id === selectedContractId) || null : null),
    [contracts, selectedContractId]
  );

  const adjustingContract = useMemo(
    () => (adjustingContractId ? contracts.find(c => c.id === adjustingContractId) || null : null),
    [contracts, adjustingContractId]
  );

  const statusChangingContract = useMemo(
    () => (statusChangingContractId ? contracts.find(c => c.id === statusChangingContractId) || null : null),
    [contracts, statusChangingContractId]
  );

  const selectedCompany = useMemo(
    () => (selectedCompanyId ? companies.find(c => c.id === selectedCompanyId) || null : null),
    [companies, selectedCompanyId]
  );

  const selectedEquipmentForHistory = useMemo(
    () => (selectedEquipmentForHistoryId ? equipments.find(e => e.id === selectedEquipmentForHistoryId) || null : null),
    [equipments, selectedEquipmentForHistoryId]
  );

  const selectedCrmOpportunity = useMemo(
    () => (selectedCrmOpportunityId ? crmOpportunities.find(o => o.id === selectedCrmOpportunityId) || null : null),
    [crmOpportunities, selectedCrmOpportunityId]
  );

  // Modais
  const [isCompanyModalOpen, setIsCompanyModalOpen] = useState<boolean>(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);

  const [isPlanModalOpen, setIsPlanModalOpen] = useState<boolean>(false);
  const [editingPlan, setEditingPlan] = useState<CompanyPlan | null>(null);

  const [isEquipmentModalOpen, setIsEquipmentModalOpen] = useState<boolean>(false);
  const [editingEquipment, setEditingEquipment] = useState<CompanyEquipment | null>(null);
  const [equipmentDefaultCompanyId, setEquipmentDefaultCompanyId] = useState<string | undefined>(undefined);

  const [isMaintenanceModalOpen, setIsMaintenanceModalOpen] = useState<boolean>(false);
  const [editingMaintenance, setEditingMaintenance] = useState<CompanyEquipmentMaintenance | null>(null);
  const [maintenanceDefaultEquipment, setMaintenanceDefaultEquipment] = useState<CompanyEquipment | null>(null);

  const [isCrmModalOpen, setIsCrmModalOpen] = useState<boolean>(false);
  const [editingCrmOpportunity, setEditingCrmOpportunity] = useState<CrmOpportunity | null>(null);

  const [isCrmConvertModalOpen, setIsCrmConvertModalOpen] = useState<boolean>(false);
  const [convertingCrmOpportunity, setConvertingCrmOpportunity] = useState<CrmOpportunity | null>(null);

  const [isContractModalOpen, setIsContractModalOpen] = useState<boolean>(false);
  const [editingContract, setEditingContract] = useState<CompanyContract | null>(null);
  const [contractDefaultCompanyId, setContractDefaultCompanyId] = useState<string | undefined>(undefined);

  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [printDocument, setPrintDocument] = useState<{
    type: 'etiqueta_patrimonio' | 'ordem_manutencao' | 'relatorio_empresa';
    company?: Company;
    equipment?: CompanyEquipment;
    maintenance?: CompanyEquipmentMaintenance;
  } | null>(null);

  // Inativação / Reativação de Empresa (separada da exclusão definitiva)
  const [pendingStatusToggleCompany, setPendingStatusToggleCompany] = useState<{
    company: Company;
    nextActive: boolean;
  } | null>(null);
  const [isTogglingCompanyStatus, setIsTogglingCompanyStatus] = useState<boolean>(false);
  const [companyStatusFeedback, setCompanyStatusFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const refreshContracts = async () => {
    try {
      const list = await api.getCompanyContracts();
      setContracts(list || []);
      setContractsLoadError(null);
    } catch (err: any) {
      setContractsLoadError(
        formatApiErrorMessage(err, 'Não foi possível carregar os contratos corporativos.')
      );
    }
  };

  // Carrega dados iniciais da API
  const loadAllData = async () => {
    setIsLoading(true);
    setContractsLoadError(null);
    try {
      const [comps, pls, eqs, maints, crmOpps, custs, ctrsResult] = await Promise.all([
        api.getCompanies().catch(() => []),
        api.getCompanyPlans().catch(() => []),
        api.getCompanyEquipments().catch(() => []),
        api.getCompanyMaintenances().catch(() => []),
        api.getCrmOpportunities().catch(() => []),
        api.getCustomers().catch(() => []),
        api.getCompanyContracts().then(
          (data) => ({ ok: true as const, data }),
          (err) => ({ ok: false as const, err })
        )
      ]);
      setCompanies(comps || []);
      setPlans(pls || []);
      setEquipments(eqs || []);
      setMaintenances(maints || []);
      setCrmOpportunities(crmOpps || []);
      setCustomers(custs || []);
      if (ctrsResult.ok) {
        setContracts(ctrsResult.data || []);
      } else {
        setContracts([]);
        setContractsLoadError(
          formatApiErrorMessage(
            ctrsResult.err,
            'Não foi possível carregar os contratos corporativos.'
          )
        );
      }
    } catch (err) {
      console.error('Erro ao carregar dados do módulo de empresas:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadAllData();
  }, []);

  // Fechar modais ao pressionar tecla ESC (somente o modal do nível superior, ignorando quando AdminPasswordModal está ativo)
  useEffect(() => {
    const hasOpenModal =
      Boolean(pendingStatusToggleCompany) ||
      Boolean(adjustingContract) ||
      Boolean(statusChangingContract) ||
      isContractModalOpen ||
      isPrintModalOpen ||
      isMaintenanceModalOpen ||
      isEquipmentModalOpen ||
      isPlanModalOpen ||
      isCompanyModalOpen ||
      isCrmConvertModalOpen ||
      isCrmModalOpen ||
      Boolean(selectedContract) ||
      Boolean(selectedCrmOpportunity) ||
      Boolean(selectedEquipmentForHistory) ||
      Boolean(selectedCompany);

    if (!hasOpenModal || adminModalProps.isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || adminModalProps.isOpen) return;

      e.stopPropagation();
      if (pendingStatusToggleCompany && !isTogglingCompanyStatus) setPendingStatusToggleCompany(null);
      else if (adjustingContract) setAdjustingContractId(null);
      else if (statusChangingContract) setStatusChangingContractId(null);
      else if (isContractModalOpen) setIsContractModalOpen(false);
      else if (isPrintModalOpen) setIsPrintModalOpen(false);
      else if (isMaintenanceModalOpen) setIsMaintenanceModalOpen(false);
      else if (isEquipmentModalOpen) setIsEquipmentModalOpen(false);
      else if (isPlanModalOpen) setIsPlanModalOpen(false);
      else if (isCompanyModalOpen) setIsCompanyModalOpen(false);
      else if (isCrmConvertModalOpen) setIsCrmConvertModalOpen(false);
      else if (isCrmModalOpen) setIsCrmModalOpen(false);
      else if (selectedContract) setSelectedContractId(null);
      else if (selectedCrmOpportunity) setSelectedCrmOpportunityId(null);
      else if (selectedEquipmentForHistory) setSelectedEquipmentForHistoryId(null);
      else if (selectedCompany) setSelectedCompanyId(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    adminModalProps.isOpen,
    pendingStatusToggleCompany,
    isTogglingCompanyStatus,
    adjustingContract,
    statusChangingContract,
    isContractModalOpen,
    isPrintModalOpen,
    isMaintenanceModalOpen,
    isEquipmentModalOpen,
    isPlanModalOpen,
    isCompanyModalOpen,
    isCrmConvertModalOpen,
    isCrmModalOpen,
    selectedContract,
    selectedCrmOpportunity,
    selectedEquipmentForHistory,
    selectedCompany
  ]);

  const handleOpenContractModal = (contract?: CompanyContract, defaultCompId?: string) => {
    setEditingContract(contract || null);
    setContractDefaultCompanyId(defaultCompId);
    setIsContractModalOpen(true);
  };

  const handleContractSaved = async (savedContract: CompanyContract, isEdit: boolean) => {
    setContracts(prev => {
      if (isEdit) {
        return prev.map(c => (c.id === savedContract.id ? savedContract : c));
      }
      return [savedContract, ...prev];
    });
    setCompanyStatusFeedback({
      type: 'success',
      message: isEdit
        ? `Contrato "${savedContract.code}" atualizado com sucesso.`
        : `Contrato "${savedContract.code}" cadastrado com sucesso.`
    });
    await refreshContracts();
  };

  const handleContractUpdatedFromAction = async (
    updatedContract: CompanyContract,
    actionLabel: string
  ) => {
    setContracts(prev =>
      prev.map(c => (c.id === updatedContract.id ? updatedContract : c))
    );
    setCompanyStatusFeedback({
      type: 'success',
      message: `${actionLabel} (${updatedContract.code}) registrado no histórico do contrato.`
    });
    await refreshContracts();
  };

  const handleDeleteContract = (contract: CompanyContract) => {
    requestAdminConfirmation({
      title: 'Excluir Rascunho de Contrato',
      itemDescription: `Contrato "${contract.code} — ${contract.title}"`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        try {
          await api.deleteCompanyContract(contract.id, adminPassword);
          setContracts(prev => prev.filter(c => c.id !== contract.id));
          if (selectedContractId === contract.id) {
            setSelectedContractId(null);
          }
          setCompanyStatusFeedback({
            type: 'success',
            message: `Rascunho "${contract.code}" excluído com sucesso.`
          });
        } catch (err: any) {
          const msg = formatApiErrorMessage(err, 'Não foi possível excluir o contrato.');
          setCompanyStatusFeedback({
            type: 'error',
            message: msg
          });
          throw err;
        }
      }
    });
  };

  const handleOpenConvertModal = (opp: CrmOpportunity) => {
    setConvertingCrmOpportunity(opp);
    setIsCrmConvertModalOpen(true);
  };

  const handleCrmOpportunityConverted = async (response: CrmConvertOpportunityResponse) => {
    setCrmOpportunities(prev =>
      prev.map(item => (item.id === response.opportunity.id ? response.opportunity : item))
    );
    setCompanies(prev => {
      const exists = prev.some(c => c.id === response.company.id);
      return exists
        ? prev.map(c => (c.id === response.company.id ? response.company : c))
        : [response.company, ...prev];
    });

    try {
      const [refreshedCompanies, refreshedOpportunities] = await Promise.all([
        api.getCompanies().catch(() => null),
        api.getCrmOpportunities().catch(() => null)
      ]);
      if (refreshedCompanies) setCompanies(refreshedCompanies);
      if (refreshedOpportunities) setCrmOpportunities(refreshedOpportunities);
    } catch (err) {
      console.error('Erro ao atualizar listas após conversão CRM:', err);
    }
  };

  const handleViewConvertedCompany = (companyId: string) => {
    setSelectedCrmOpportunityId(null);
    resetTabFilters('empresas');
    setActiveTab('empresas');
    setSelectedCompanyId(companyId);
  };

  // Atualiza pipeline após registro de nova atividade append-only
  const handleCrmActivityUpdated = async (updatedOpp: CrmOpportunity) => {
    setCrmOpportunities(prev =>
      prev.map(item => (item.id === updatedOpp.id ? updatedOpp : item))
    );
    try {
      const refreshed = await api.getCrmOpportunities();
      setCrmOpportunities(refreshed || []);
    } catch (err) {
      console.error('Erro ao atualizar pipeline CRM após atividade:', err);
    }
  };

  // Abrir modal de oportunidade CRM (nova ou edição)
  const handleOpenCrmModal = (opp?: CrmOpportunity) => {
    setEditingCrmOpportunity(opp || null);
    setIsCrmModalOpen(true);
  };

  // Atualiza lista e indicadores do CRM após salvar mantendo histórico preservado
  const handleCrmOpportunitySaved = async (savedOpp: CrmOpportunity, isEdit: boolean) => {
    setCrmOpportunities(prev => {
      if (isEdit) {
        return prev.map(item =>
          item.id === savedOpp.id
            ? {
                ...savedOpp,
                activities: Array.isArray(savedOpp.activities)
                  ? savedOpp.activities
                  : item.activities || []
              }
            : item
        );
      }
      return [savedOpp, ...prev];
    });

    try {
      const refreshed = await api.getCrmOpportunities();
      setCrmOpportunities(refreshed || []);
    } catch (err) {
      console.error('Erro ao atualizar pipeline CRM:', err);
    }
  };

  // Abrir modal de empresa (nova ou edição)
  const handleOpenCompanyModal = (comp?: Company) => {
    setEditingCompany(comp || null);
    setIsCompanyModalOpen(true);
  };

  // Atualiza lista local de empresas e propaga nome atual para equipamentos vinculados sem alterar snapshots históricos de contratos
  const handleCompanySaved = (savedCompany: Company, isEdit: boolean) => {
    if (isEdit) {
      const nextCompanyName = savedCompany.tradeName || savedCompany.corporateName;
      setCompanies(prev => prev.map(c => c.id === savedCompany.id ? savedCompany : c));
      setEquipments(prev =>
        prev.map(e => (e.companyId === savedCompany.id ? { ...e, companyName: nextCompanyName } : e))
      );
      void refreshContracts();
    } else {
      setCompanies(prev => [savedCompany, ...prev]);
    }
  };

  // Solicita confirmação e executa Inativação / Reativação de empresa preservando vínculos e histórico
  const handleRequestToggleCompanyActive = (company: Company) => {
    const currentlyActive = isCompanyActive(company);
    setCompanyStatusFeedback(null);
    setPendingStatusToggleCompany({
      company,
      nextActive: !currentlyActive
    });
  };

  const handleConfirmToggleCompanyActive = async () => {
    if (!pendingStatusToggleCompany || isTogglingCompanyStatus) return;
    const { company, nextActive } = pendingStatusToggleCompany;
    const displayName = company.tradeName || company.corporateName;

    setIsTogglingCompanyStatus(true);
    setCompanyStatusFeedback(null);
    try {
      const updated = await api.updateCompany(company.id, { active: nextActive });
      setCompanies(prev => prev.map(c => (c.id === updated.id ? updated : c)));
      setPendingStatusToggleCompany(null);
      setCompanyStatusFeedback({
        type: 'success',
        message: nextActive
          ? `Empresa "${displayName}" reativada com sucesso. Todos os dados e vínculos foram preservados.`
          : `Empresa "${displayName}" inativada com sucesso. Contratos, clientes, equipamentos, manutenções e oportunidades do CRM permanecem preservados.`
      });
      void refreshContracts();
    } catch (err: any) {
      setPendingStatusToggleCompany(null);
      setCompanyStatusFeedback({
        type: 'error',
        message: `Erro ao ${nextActive ? 'reativar' : 'inativar'} empresa: ${err?.message || 'Falha na requisição'}`
      });
    } finally {
      setIsTogglingCompanyStatus(false);
    }
  };

  // Excluir Empresa
  const handleDeleteCompany = (id: string, name: string) => {
    const totalEq = equipments.filter(e => e.companyId === id).length;
    let desc = `Empresa "${name}"`;
    if (totalEq > 0) {
      desc += ` (Possui ${totalEq} equipamento(s) no parque)`;
    }
    requestAdminConfirmation({
      title: 'Excluir Empresa',
      itemDescription: desc,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        try {
          await api.deleteCompany(id, adminPassword);
          setCompanies(prev => prev.filter(c => c.id !== id));
          if (selectedCompanyId === id) setSelectedCompanyId(null);
        } catch (err: any) {
          alert(`Erro ao excluir empresa: ${err.message}`);
        }
      }
    });
  };

  // Abrir modal de plano (novo ou edição)
  const handleOpenPlanModal = (pl?: CompanyPlan) => {
    setEditingPlan(pl || null);
    setIsPlanModalOpen(true);
  };

  // Atualiza lista local após salvar plano no modal independente
  const handlePlanSaved = (savedPlan: CompanyPlan, isEdit: boolean) => {
    if (isEdit) {
      setPlans(prev => prev.map(p => p.id === savedPlan.id ? savedPlan : p));
    } else {
      setPlans(prev => [...prev, savedPlan]);
    }
  };

  // Excluir Plano
  const handleDeletePlan = (id: string, name: string) => {
    requestAdminConfirmation({
      title: 'Excluir Plano Corporativo',
      itemDescription: `Plano "${name}"`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        try {
          await api.deleteCompanyPlan(id, adminPassword);
          setPlans(prev => prev.filter(p => p.id !== id));
        } catch (err: any) {
          alert(`Erro ao excluir plano: ${err.message}`);
        }
      }
    });
  };

  // Abrir modal de equipamento (novo ou edição)
  const handleOpenEquipmentModal = (eq?: CompanyEquipment, defaultCompanyId?: string) => {
    setEditingEquipment(eq || null);
    setEquipmentDefaultCompanyId(defaultCompanyId || selectedCompany?.id || undefined);
    setIsEquipmentModalOpen(true);
  };

  // Atualiza lista local após salvar equipamento no modal independente (seleção de histórico deriva de equipments)
  const handleEquipmentSaved = (savedEquipment: CompanyEquipment, isEdit: boolean) => {
    if (isEdit) {
      setEquipments(prev => prev.map(e => e.id === savedEquipment.id ? savedEquipment : e));
    } else {
      setEquipments(prev => [...prev, savedEquipment]);
    }
  };

  // Excluir Equipamento
  const handleDeleteEquipment = (id: string, pat: string) => {
    requestAdminConfirmation({
      title: 'Excluir Equipamento do Parque',
      itemDescription: `Equipamento Patrimônio [${pat}]`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        try {
          await api.deleteCompanyEquipment(id, adminPassword);
          setEquipments(prev => prev.filter(e => e.id !== id));
          if (selectedEquipmentForHistoryId === id) {
            setSelectedEquipmentForHistoryId(null);
          }
        } catch (err: any) {
          alert(`Erro ao excluir equipamento: ${err.message}`);
        }
      }
    });
  };

  // Abrir modal de manutenção (com dinâmica de OS)
  const handleOpenMaintenanceModal = (
    maint?: CompanyEquipmentMaintenance,
    targetEquipment?: CompanyEquipment
  ) => {
    setEditingMaintenance(maint || null);
    setMaintenanceTargetOrDefault(maint, targetEquipment);
  };

  const setMaintenanceTargetOrDefault = (
    maint?: CompanyEquipmentMaintenance,
    targetEquipment?: CompanyEquipment
  ) => {
    setMaintenanceDefaultEquipment(targetEquipment || (!maint ? selectedEquipmentForHistory : null));
    setIsMaintenanceModalOpen(true);
  };

  // Atualiza lista local de manutenções e status do equipamento após salvar no modal independente
  const handleMaintenanceSaved = (
    savedMaintenance: CompanyEquipmentMaintenance,
    isEdit: boolean,
    submittedStatus: WorkOrderStatus
  ) => {
    if (isEdit) {
      setMaintenances(prev => prev.map(m => m.id === savedMaintenance.id ? savedMaintenance : m));
    } else {
      setMaintenances(prev => [savedMaintenance, ...prev]);
    }

    // Atualiza status local do equipamento
    if (['concluida', 'entregue'].includes(submittedStatus)) {
      setEquipments(prev =>
        prev.map(e => (e.id === savedMaintenance.equipmentId ? { ...e, status: 'operacional' } : e))
      );
    } else if (['aberta', 'analise', 'orcamento', 'aprovada', 'manutencao', 'aguardando_peca'].includes(submittedStatus)) {
      setEquipments(prev =>
        prev.map(e => (e.id === savedMaintenance.equipmentId ? { ...e, status: 'em_manutencao' } : e))
      );
    }
  };

  // Atualização rápida de status da manutenção (mesma dinâmica da OS)
  const handleQuickStatusChange = async (maint: CompanyEquipmentMaintenance, newStatus: WorkOrderStatus) => {
    try {
      const updated = await api.updateCompanyMaintenance(maint.id, {
        status: newStatus,
        completionDate: (newStatus === 'concluida' || newStatus === 'entregue') ? (maint.completionDate || new Date().toISOString().substring(0, 10)) : maint.completionDate,
        deliveredDate: newStatus === 'entregue' ? new Date().toISOString().substring(0, 10) : maint.deliveredDate
      });
      setMaintenances(prev => prev.map(m => m.id === updated.id ? updated : m));

      if (['concluida', 'entregue'].includes(newStatus)) {
        setEquipments(prev => prev.map(e => e.id === maint.equipmentId ? { ...e, status: 'operacional' } : e));
      } else if (['aberta', 'analise', 'orcamento', 'aprovada', 'manutencao', 'aguardando_peca'].includes(newStatus)) {
        setEquipments(prev => prev.map(e => e.id === maint.equipmentId ? { ...e, status: 'em_manutencao' } : e));
      }
    } catch (err: any) {
      alert(`Erro ao alterar status: ${err.message}`);
    }
  };

  // Excluir manutenção
  const handleDeleteMaintenance = (id: string, num: number) => {
    requestAdminConfirmation({
      title: 'Excluir Registro de Manutenção',
      itemDescription: `Registro de Manutenção #${num}`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        try {
          await api.deleteCompanyMaintenance(id, adminPassword);
          setMaintenances(prev => prev.filter(m => m.id !== id));
        } catch (err: any) {
          alert(`Erro ao excluir manutenção: ${err.message}`);
        }
      }
    });
  };

  // Impressão
  const handlePrintDocument = (doc: {
    type: 'etiqueta_patrimonio' | 'ordem_manutencao' | 'relatorio_empresa';
    company?: Company;
    equipment?: CompanyEquipment;
    maintenance?: CompanyEquipmentMaintenance;
  }) => {
    setPrintDocument(doc);
    setIsPrintModalOpen(true);
  };

  // Métricas de topo (MRR considera apenas empresas ativas com contrato ativo)
  const metrics = useMemo(
    () => calculateCompaniesMetrics(companies, equipments, maintenances),
    [companies, equipments, maintenances]
  );

  // Filtragem de Empresas (aba Empresas)
  const filteredCompanies = useMemo(
    () => filterCompanies(companies, filtersByTab.empresas),
    [companies, filtersByTab.empresas]
  );

  // Filtragem de Equipamentos (aba Equipamentos)
  const filteredEquipments = useMemo(
    () => filterEquipments(equipments, companies, filtersByTab.equipamentos),
    [equipments, companies, filtersByTab.equipamentos]
  );

  // Filtragem de Manutenções (aba Manutenções)
  const filteredMaintenances = useMemo(
    () => filterMaintenances(maintenances, filtersByTab.manutencoes),
    [maintenances, filtersByTab.manutencoes]
  );

  // Filtragem de Planos (aba Planos)
  const filteredPlans = useMemo(
    () => filterPlans(plans, filtersByTab.planos),
    [plans, filtersByTab.planos]
  );

  // Equipamentos da empresa selecionada no painel de detalhes
  const selectedCompanyEquipments = useMemo(() => {
    if (!selectedCompany) return [];
    return equipments.filter(e => e.companyId === selectedCompany.id);
  }, [equipments, selectedCompany]);

  // Manutenções do equipamento selecionado para histórico
  const selectedEquipmentMaintenances = useMemo(() => {
    if (!selectedEquipmentForHistory) return [];
    return maintenances.filter(m => m.equipmentId === selectedEquipmentForHistory.id);
  }, [maintenances, selectedEquipmentForHistory]);

  const getEquipmentStatusBadge = (status: EquipmentStatus) => {
    switch (status) {
      case 'operacional':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
            Operacional
          </span>
        );
      case 'em_manutencao':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
            Em Manutenção
          </span>
        );
      case 'reserva':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/15 text-blue-400 border border-blue-500/30">
            Reserva Técnica
          </span>
        );
      case 'baixado':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700">
            Baixado / Desativado
          </span>
        );
      default:
        return null;
    }
  };

  const getPlanStatusBadge = (status: string) => {
    switch (status) {
      case 'ativo':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
            Contrato Ativo
          </span>
        );
      case 'em_negociacao':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
            Em Negociação
          </span>
        );
      case 'suspenso':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30">
            Suspenso
          </span>
        );
      case 'cancelado':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700">
            Cancelado
          </span>
        );
      default:
        return null;
    }
  };

  const getMaintenanceTypeBadge = (type: MaintenanceType) => {
    switch (type) {
      case 'preventiva':
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
            Preventiva (Plano)
          </span>
        );
      case 'corretiva':
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
            Corretiva
          </span>
        );
      case 'upgrade':
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
            Upgrade / Peças
          </span>
        );
      case 'instalacao':
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
            Instalação
          </span>
        );
      case 'suporte_remoto':
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
            Suporte Remoto
          </span>
        );
      case 'visita_tecnica':
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
            Visita Técnica
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex-1 bg-slate-900 overflow-y-auto p-4 md:p-6 space-y-6">
      <CompaniesHeader
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        companiesCount={companies.length}
        contractsCount={contracts.length}
        equipmentsCount={equipments.length}
        maintenancesCount={maintenances.length}
        plansCount={plans.length}
        crmOpportunitiesCount={crmOpportunities.length}
        onOpenPlanModal={() => handleOpenPlanModal()}
        onOpenEquipmentModal={() => handleOpenEquipmentModal()}
        onOpenCompanyModal={() => handleOpenCompanyModal()}
      />

      <CompaniesMetricsCards metrics={metrics} />

      {companyStatusFeedback && (
        <div
          data-testid="company-status-feedback"
          role="status"
          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            companyStatusFeedback.type === 'success'
              ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {companyStatusFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{companyStatusFeedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setCompanyStatusFeedback(null)}
            aria-label="Fechar aviso"
            className="text-slate-400 hover:text-white shrink-0 p-1 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {activeTab !== 'crm' && activeTab !== 'contratos' && (
        <CompaniesFilterBar
          activeTab={activeTab}
          filters={filtersByTab[activeTab]}
          companies={companies}
          plans={plans}
          onFilterChange={(patch) => updateTabFilters(activeTab, patch)}
          onResetFilters={() => resetTabFilters(activeTab)}
        />
      )}

      {/* ============================================================== */}
      {/* ABA 1: EMPRESAS CADASTRADAS */}
      {/* ============================================================== */}
      {activeTab === 'empresas' && (
        <div className="space-y-4">
          {filteredCompanies.length === 0 ? (
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-12 text-center space-y-3">
              <Building2 className="w-12 h-12 text-slate-600 mx-auto" />
              <h3 className="text-base font-bold text-white">Nenhuma empresa encontrada</h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Cadastre suas empresas conveniadas, contratos de TI e controle o parque de máquinas de cada cliente corporativo.
              </p>
              <button
                type="button"
                onClick={() => handleOpenCompanyModal()}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Cadastrar Primeira Empresa</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredCompanies.map(comp => {
                const compEquips = equipments.filter(e => e.companyId === comp.id);
                const compMaints = maintenances.filter(m => m.companyId === comp.id);
                const openMaints = compMaints.filter(m => !['concluida', 'entregue', 'cancelada'].includes(m.status)).length;
                const pl = plans.find(p => p.id === comp.planId);
                const compIsActive = isCompanyActive(comp);

                return (
                  <div
                    key={comp.id}
                    data-testid={`company-card-${comp.id}`}
                    className={`bg-slate-950/90 border rounded-2xl p-5 space-y-4 flex flex-col justify-between transition shadow-lg group ${
                      compIsActive
                        ? 'border-slate-800 hover:border-slate-700'
                        : 'border-amber-500/30 bg-slate-950/60 opacity-90'
                    }`}
                  >
                    <div className="space-y-3">
                      {/* Topo do Card */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[10px] font-mono text-slate-500 uppercase tracking-wider block">
                            {formatCNPJ(comp.cnpj) || 'CNPJ NÃO INFORMADO'}
                          </span>
                          <h3 className="text-sm font-black text-white group-hover:text-blue-400 transition leading-snug line-clamp-1">
                            {comp.tradeName || comp.corporateName}
                          </h3>
                          {comp.tradeName && comp.corporateName !== comp.tradeName && (
                            <p className="text-[11px] text-slate-400 truncate">{comp.corporateName}</p>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          {getPlanStatusBadge(comp.planStatus)}
                          {!compIsActive && (
                            <span
                              data-testid={`company-inactive-badge-${comp.id}`}
                              className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30"
                            >
                              Cadastro Inativo
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Informações do Plano e Vencimento */}
                      <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800/80 space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400 text-[11px] flex items-center gap-1">
                            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                            <span>Plano de TI:</span>
                          </span>
                          <strong className="text-white text-[11px] truncate max-w-[140px]">
                            {pl?.name || comp.planName || 'Sem Plano Vinculado'}
                          </strong>
                        </div>
                        <div className="flex items-center justify-between border-t border-slate-800/60 pt-1.5">
                          <span className="text-slate-400 text-[11px]">Mensalidade:</span>
                          <strong className="text-emerald-400 font-mono font-bold text-xs">
                            R$ {(comp.planValue || pl?.monthlyFee || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                          </strong>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>Vencimento:</span>
                          <span className="text-slate-300 font-medium">Dia {comp.billingDay || 10} de cada mês</span>
                        </div>
                      </div>

                      {/* Contato & Localização */}
                      <div className="space-y-1.5 text-xs text-slate-300">
                        {comp.contactName && (
                          <div className="flex items-center gap-1.5 text-slate-300 truncate">
                            <User className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span className="truncate">
                              {comp.contactName} {comp.contactRole ? `(${comp.contactRole})` : ''}
                            </span>
                          </div>
                        )}
                        {(comp.contactPhone || comp.contactWhatsapp) && (
                          <div className="flex items-center gap-1.5 text-slate-300 truncate">
                            <Phone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span>{comp.contactWhatsapp || comp.contactPhone}</span>
                          </div>
                        )}
                        {comp.city && (
                          <div className="flex items-center gap-1.5 text-slate-400 text-[11px] truncate">
                            <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span className="truncate">
                              {comp.neighborhood ? `${comp.neighborhood}, ` : ''}{comp.city}/{comp.state}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Contadores de Parque de Máquinas */}
                      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800/80">
                        <button
                          type="button"
                          onClick={() => {
                            updateTabFilters('equipamentos', { companyFilter: comp.id });
                            handleSelectTab('equipamentos');
                          }}
                          className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800/80 border border-slate-800 text-left transition"
                          title="Ver equipamentos cadastrados desta empresa"
                        >
                          <span className="text-[10px] text-slate-500 block uppercase font-bold">Equipamentos</span>
                          <span className="text-sm font-black text-emerald-400 flex items-center gap-1">
                            <Tag className="w-3.5 h-3.5" />
                            <span>{compEquips.length} Máquinas</span>
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            updateTabFilters('manutencoes', { companyFilter: comp.id });
                            handleSelectTab('manutencoes');
                          }}
                          className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800/80 border border-slate-800 text-left transition"
                          title="Ver chamados e manutenções desta empresa"
                        >
                          <span className="text-[10px] text-slate-500 block uppercase font-bold">Chamados</span>
                          <span className="text-sm font-black text-purple-400 flex items-center gap-1">
                            <Wrench className="w-3.5 h-3.5" />
                            <span>{openMaints} Abertos</span>
                          </span>
                        </button>
                      </div>

                      {(() => {
                        const compContracts = contracts.filter(c => c.companyId === comp.id);
                        const activeCompContracts = compContracts.filter(c => c.status === 'ativo').length;
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              setContractFilters(createDefaultContractFilters({ companyFilter: comp.id }));
                              handleSelectTab('contratos');
                            }}
                            data-testid={`company-contracts-shortcut-${comp.id}`}
                            className="w-full px-3 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 flex items-center justify-between text-[11px] transition"
                            title="Abrir contratos desta empresa"
                          >
                            <span className="text-slate-400 flex items-center gap-1.5">
                              <FileText className="w-3.5 h-3.5 text-cyan-400" />
                              <span>Contratos cadastrados:</span>
                            </span>
                            <span className="font-bold text-cyan-300">
                              {compContracts.length} ({activeCompContracts} ativo{activeCompContracts === 1 ? '' : 's'})
                            </span>
                          </button>
                        );
                      })()}
                    </div>

                    {/* Rodapé de Ações do Card da Empresa */}
                    <div className="flex items-center justify-between gap-1 pt-3 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCompanyId(comp.id);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-600/15 hover:bg-blue-600/30 text-blue-400 text-xs font-bold inline-flex items-center gap-1 transition"
                        title="Abrir detalhes, máquinas e histórico completo desta empresa"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>Ver Parque</span>
                      </button>

                      <div className="flex items-center gap-1 flex-wrap justify-end">
                        <button
                          type="button"
                          onClick={() => handleRequestToggleCompanyActive(comp)}
                          data-testid={`company-toggle-active-${comp.id}`}
                          className={`px-2 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition border ${
                            compIsActive
                              ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/30'
                              : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'
                          }`}
                          title={compIsActive ? 'Inativar empresa' : 'Reativar empresa'}
                          aria-label={compIsActive ? 'Inativar empresa' : 'Reativar empresa'}
                        >
                          <Power className="w-3 h-3" />
                          <span>{compIsActive ? 'Inativar' : 'Reativar'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrintDocument({ type: 'relatorio_empresa', company: comp })}
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white transition"
                          title="Imprimir Relatório do Parque e Contrato"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenCompanyModal(comp)}
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white transition"
                          title="Editar Cadastro da Empresa"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCompany(comp.id, comp.tradeName || comp.corporateName)}
                          data-testid={`company-delete-${comp.id}`}
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 transition"
                          title="Excluir Empresa"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* ABA 2: PARQUE DE EQUIPAMENTOS (COM PATRIMÔNIO) */}
      {/* ============================================================== */}
      {activeTab === 'equipamentos' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2">
                <span>Inventário de Equipamentos & Patrimônio</span>
                <span className="text-xs text-slate-400 font-normal">
                  ({filteredEquipments.length} {filteredEquipments.length === 1 ? 'item' : 'itens'})
                </span>
              </h2>
              {filtersByTab.equipamentos.companyFilter !== 'todos' && (
                <p className="text-xs text-blue-400">
                  Filtrando pela empresa:{' '}
                  <strong>
                    {companies.find(c => c.id === filtersByTab.equipamentos.companyFilter)?.tradeName ||
                      companies.find(c => c.id === filtersByTab.equipamentos.companyFilter)?.corporateName}
                  </strong>
                  <button
                    type="button"
                    onClick={() => updateTabFilters('equipamentos', { companyFilter: 'todos' })}
                    className="ml-2 text-slate-400 hover:text-white underline text-[11px]"
                  >
                    (Limpar filtro de empresa)
                  </button>
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                handleOpenEquipmentModal(
                  undefined,
                  filtersByTab.equipamentos.companyFilter !== 'todos' ? filtersByTab.equipamentos.companyFilter : undefined
                )
              }
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-lg shadow-emerald-600/30 flex items-center gap-1.5 transition active:scale-[0.98]"
            >
              <Plus className="w-4 h-4" />
              <span>+ Cadastrar Equipamento</span>
            </button>
          </div>

          {filteredEquipments.length === 0 ? (
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-12 text-center space-y-3">
              <Tag className="w-12 h-12 text-slate-600 mx-auto" />
              <h3 className="text-base font-bold text-white">Nenhum equipamento com patrimônio encontrado</h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Registre os computadores, notebooks, servidores e periféricos das empresas com número de patrimônio e especificações completas.
              </p>
              <button
                type="button"
                onClick={() => handleOpenEquipmentModal()}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Cadastrar Primeiro Equipamento</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredEquipments.map(eq => {
                const comp = companies.find(c => c.id === eq.companyId);
                const eqMaints = maintenances.filter(m => m.equipmentId === eq.id);
                const openMaints = eqMaints.filter(m => !['concluida', 'entregue', 'cancelada'].includes(m.status)).length;

                return (
                  <div
                    key={eq.id}
                    className="bg-slate-950/90 border border-slate-800 hover:border-slate-700 rounded-2xl p-4 space-y-3 flex flex-col justify-between transition shadow-lg group"
                  >
                    <div className="space-y-2.5">
                      {/* Cabeçalho do Equipamento com Patrimônio em Destaque */}
                      <div className="flex items-start justify-between gap-2 border-b border-slate-800/80 pb-2.5">
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 font-mono font-black text-xs border border-amber-500/40 shadow-sm flex items-center gap-1">
                            <Tag className="w-3.5 h-3.5 text-amber-400" />
                            <span>{eq.patrimonio}</span>
                          </span>
                          <span className="text-xs text-slate-400 font-semibold">{eq.type}</span>
                        </div>
                        {getEquipmentStatusBadge(eq.status)}
                      </div>

                      {/* Título e Modelo */}
                      <div>
                        <h4 className="text-sm font-bold text-white group-hover:text-emerald-400 transition leading-snug">
                          {eq.brand} {eq.model}
                        </h4>
                        <p className="text-xs text-blue-400 font-medium truncate flex items-center gap-1 mt-0.5">
                          <Building2 className="w-3 h-3 text-blue-400 shrink-0" />
                          <span className="truncate">{comp?.tradeName || comp?.corporateName || eq.companyName}</span>
                        </p>
                      </div>

                      {/* Setor, Sala e Usuário */}
                      <div className="grid grid-cols-2 gap-2 text-xs bg-slate-900/80 p-2.5 rounded-xl border border-slate-800/70">
                        <div>
                          <span className="text-[10px] text-slate-500 block uppercase font-bold">Setor / Local</span>
                          <span className="text-slate-200 font-semibold truncate block">
                            {eq.sector || 'Geral'} {eq.location ? `• ${eq.location}` : ''}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-500 block uppercase font-bold">Usuário / Operador</span>
                          <span className="text-slate-200 font-semibold truncate block">
                            {eq.responsibleUser || 'Não atribuído'}
                          </span>
                        </div>
                      </div>

                      {/* Especificações e Número de Série */}
                      <div className="space-y-1 text-xs text-slate-300">
                        {eq.serialNumber && (
                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            <span>Nº de Série / Tag:</span>
                            <span className="font-mono text-slate-200 font-semibold">{eq.serialNumber}</span>
                          </div>
                        )}
                        {eq.specifications && (
                          <p className="text-[11px] text-slate-400 bg-slate-900/40 p-2 rounded-lg border border-slate-800/40 line-clamp-2 leading-relaxed">
                            {eq.specifications}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Rodapé de Ações do Equipamento */}
                    <div className="space-y-2 pt-2 border-t border-slate-800/80">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500 text-[11px] flex items-center gap-1">
                          <Wrench className="w-3 h-3 text-purple-400" />
                          <span>{eqMaints.length} chamados no histórico</span>
                        </span>
                        {openMaints > 0 && (
                          <span className="text-[10px] font-bold text-amber-300 px-1.5 py-0.5 rounded bg-amber-500/20">
                            {openMaints} em aberto
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedEquipmentForHistoryId(eq.id);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-purple-600/15 hover:bg-purple-600/30 text-purple-300 text-xs font-bold inline-flex items-center gap-1 transition"
                          title="Abrir histórico de ordens de serviço deste equipamento"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>Histórico (OS)</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenMaintenanceModal(undefined, eq)}
                          className="px-2.5 py-1.5 rounded-lg bg-blue-600/15 hover:bg-blue-600/30 text-blue-300 text-xs font-bold inline-flex items-center gap-1 transition"
                          title="Abrir novo chamado de manutenção para este patrimônio"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Nova Manutenção</span>
                        </button>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handlePrintDocument({ type: 'etiqueta_patrimonio', equipment: eq, company: comp })}
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white transition"
                            title="Imprimir Etiqueta de Patrimônio com Código"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEquipmentModal(eq)}
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white transition"
                            title="Editar Dados do Equipamento"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteEquipment(eq.id, eq.patrimonio)}
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 transition"
                            title="Remover Equipamento"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* ABA 3: HISTÓRICO DE MANUTENÇÕES / OS DOS EQUIPAMENTOS */}
      {/* ============================================================== */}
      {activeTab === 'manutencoes' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2">
                <span>Histórico de Chamados & Ordens de Manutenção</span>
                <span className="text-xs text-slate-400 font-normal">
                  ({filteredMaintenances.length} registros)
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Acompanhamento completo de manutenções preventivas e corretivas com dinâmica idêntica às Ordens de Serviço.
              </p>
            </div>

            <button
              type="button"
              onClick={() => handleOpenMaintenanceModal()}
              className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-600/30 flex items-center gap-1.5 transition active:scale-[0.98]"
            >
              <Plus className="w-4 h-4" />
              <span>+ Novo Chamado / Manutenção</span>
            </button>
          </div>

          {filteredMaintenances.length === 0 ? (
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-12 text-center space-y-3">
              <Wrench className="w-12 h-12 text-slate-600 mx-auto" />
              <h3 className="text-base font-bold text-white">Nenhum chamado de manutenção registrado</h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Registre preventivas e corretivas vinculadas aos patrimônios das empresas para manter o laudo e histórico sempre em dia.
              </p>
              <button
                type="button"
                onClick={() => handleOpenMaintenanceModal()}
                className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Abrir Primeira Manutenção</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMaintenances.map(maint => {
                const bStyle = getStatusBadgeStyle(
                  maint.status,
                  storeSettings?.statusColors,
                  storeSettings?.badgeFontSize,
                  storeSettings?.badgePadding
                );
                const statusLabel = STATUS_LABELS[maint.status] || maint.status;
                const eq = equipments.find(e => e.id === maint.equipmentId);
                const comp = companies.find(c => c.id === maint.companyId);

                return (
                  <div
                    key={maint.id}
                    className="bg-slate-950/90 border border-slate-800 hover:border-slate-700 rounded-2xl p-4 transition shadow-md space-y-3"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="px-3 py-1 rounded-xl bg-purple-600/20 text-purple-300 font-mono font-black text-sm border border-purple-500/30">
                          OS #{maint.orderNumber}
                        </span>

                        <span className="px-2.5 py-0.5 rounded-lg bg-amber-500/20 text-amber-300 font-mono font-black text-xs border border-amber-500/40 flex items-center gap-1">
                          <Tag className="w-3.5 h-3.5 text-amber-400" />
                          <span>{maint.patrimonio}</span>
                        </span>

                        {getMaintenanceTypeBadge(maint.type)}

                        {maint.coveredByPlan ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/15 text-blue-300 border border-blue-500/30">
                            ✓ Coberto pelo Plano
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
                            Cobrança Avulsa
                          </span>
                        )}
                      </div>

                      {/* Status Dinâmico da Manutenção */}
                      <div className="flex items-center gap-2">
                        <span style={bStyle}>
                          {statusLabel}
                        </span>

                        {/* Botões rápidos de transição de status da OS */}
                        <div className="flex items-center gap-1">
                          {maint.status === 'aberta' && (
                            <button
                              type="button"
                              onClick={() => handleQuickStatusChange(maint, 'analise')}
                              className="px-2 py-1 rounded bg-purple-900/40 hover:bg-purple-800/60 text-purple-300 text-[11px] font-semibold transition"
                              title="Passar para Em Análise"
                            >
                              Iniciar Análise →
                            </button>
                          )}
                          {maint.status === 'analise' && (
                            <button
                              type="button"
                              onClick={() => handleQuickStatusChange(maint, 'manutencao')}
                              className="px-2 py-1 rounded bg-amber-900/40 hover:bg-amber-800/60 text-amber-300 text-[11px] font-semibold transition"
                              title="Passar para Na Bancada"
                            >
                              Bancada →
                            </button>
                          )}
                          {maint.status === 'manutencao' && (
                            <button
                              type="button"
                              onClick={() => handleQuickStatusChange(maint, 'concluida')}
                              className="px-2 py-1 rounded bg-emerald-900/40 hover:bg-emerald-800/60 text-emerald-300 text-[11px] font-semibold transition"
                              title="Marcar como Concluída"
                            >
                              Concluir ✓
                            </button>
                          )}
                          {maint.status === 'concluida' && (
                            <button
                              type="button"
                              onClick={() => handleQuickStatusChange(maint, 'entregue')}
                              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition"
                              title="Marcar como Entregue à empresa"
                            >
                              Entregar →
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Dados da Empresa & Equipamento */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs bg-slate-900/80 p-3 rounded-xl border border-slate-800/70">
                      <div>
                        <span className="text-[10px] text-slate-500 block uppercase font-bold">Empresa</span>
                        <strong className="text-white text-xs block truncate">
                          {comp?.tradeName || comp?.corporateName || maint.companyName}
                        </strong>
                        <span className="text-slate-400 text-[11px] block">
                          Setor: {maint.sector || eq?.sector || 'Geral'}
                        </span>
                      </div>

                      <div>
                        <span className="text-[10px] text-slate-500 block uppercase font-bold">Equipamento</span>
                        <strong className="text-slate-200 text-xs block truncate">
                          {maint.equipmentDescription}
                        </strong>
                        <span className="text-slate-400 text-[11px] block">
                          Usuário: {maint.responsibleUser || eq?.responsibleUser || 'Não atribuído'}
                        </span>
                      </div>

                      <div className="flex flex-col justify-between md:items-end">
                        <span className="text-[10px] text-slate-500 block uppercase font-bold">Datas & Técnico</span>
                        <div className="text-right">
                          <span className="text-slate-300 text-[11px] block">
                            Entrada: {maint.entryDate ? new Date(maint.entryDate + 'T00:00:00').toLocaleDateString('pt-BR') : '-'}
                          </span>
                          <span className="text-slate-400 text-[10px] block">
                            Técnico: {maint.technicianName}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Defeito e Laudo Técnico */}
                    <div className="space-y-1.5 text-xs">
                      <div>
                        <span className="text-slate-400 font-semibold">Problema / Solicitação: </span>
                        <span className="text-slate-200">{maint.reportedIssue}</span>
                      </div>
                      {maint.technicalReport && (
                        <div>
                          <span className="text-emerald-400 font-semibold">Diagnóstico & Procedimentos: </span>
                          <span className="text-slate-300">{maint.technicalReport}</span>
                        </div>
                      )}
                    </div>

                    {/* Peças, Serviços e Totais */}
                    {maint.items && maint.items.length > 0 && (
                      <div className="border-t border-slate-800/80 pt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-slate-500 text-[11px]">Itens:</span>
                          {maint.items.map((it, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-300"
                            >
                              {it.quantity}x {it.description}
                            </span>
                          ))}
                        </div>

                        <div className="text-right">
                          <span className="text-slate-400 text-xs mr-2">Valor Total:</span>
                          <strong className="text-emerald-400 font-mono font-bold text-sm">
                            {maint.coveredByPlan ? 'R$ 0,00 (Plano)' : `R$ ${maint.total.toFixed(2)}`}
                          </strong>
                        </div>
                      </div>
                    )}

                    {/* Rodapé de Ações da Manutenção */}
                    <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handlePrintDocument({ type: 'ordem_manutencao', maintenance: maint, equipment: eq, company: comp })}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition"
                          title="Imprimir Comprovante / Ordem de Manutenção"
                        >
                          <Printer className="w-3.5 h-3.5 text-blue-400" />
                          <span>Imprimir OS</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenMaintenanceModal(maint)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition"
                          title="Editar Chamado / Ordem de Manutenção"
                        >
                          <Edit className="w-3.5 h-3.5 text-amber-400" />
                          <span>Editar</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDeleteMaintenance(maint.id, maint.orderNumber)}
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 transition"
                        title="Excluir Manutenção"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* ABA 4: PLANOS DE MANUTENÇÃO CORPORATIVOS */}
      {/* ============================================================== */}
      {activeTab === 'planos' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2">
                <span>Planos de Manutenção & Contratos de TI</span>
                <span className="text-xs text-slate-400 font-normal">({plans.length} planos)</span>
              </h2>
              <p className="text-xs text-slate-400">
                Cadastre pacotes de suporte com SLAs, limites de máquinas cobertas e visitas periódicas.
              </p>
            </div>

            <button
              type="button"
              onClick={() => handleOpenPlanModal()}
              className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-lg shadow-amber-500/20 flex items-center gap-1.5 transition active:scale-[0.98]"
            >
              <Plus className="w-4 h-4" />
              <span>+ Criar Novo Plano</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {filteredPlans.map(pl => {
              const compCount = companies.filter(
                c => c.planId === pl.id && isCompanyActive(c) && isCompanyContractActive(c)
              ).length;
              return (
                <div
                  key={pl.id}
                  className="bg-slate-950/90 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 space-y-4 flex flex-col justify-between transition shadow-lg"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        {pl.code && (
                          <span className="text-[10px] font-mono text-slate-500 font-bold block">{pl.code}</span>
                        )}
                        <h3 className="text-sm font-black text-white leading-snug">{pl.name}</h3>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        {compCount} empresas
                      </span>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
                      <span className="text-[10px] text-slate-400 block uppercase font-bold">Valor da Mensalidade</span>
                      <div className="flex items-baseline gap-1">
                        <span className="text-xs font-bold text-emerald-400">R$</span>
                        <span className="text-2xl font-black text-emerald-400">
                          {pl.monthlyFee.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                        </span>
                        <span className="text-xs text-slate-400">/ {pl.billingCycle}</span>
                      </div>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">{pl.description}</p>

                    <div className="space-y-2 text-xs border-t border-slate-800/80 pt-3">
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="text-slate-400">Tempo de Resposta (SLA):</span>
                        <strong className="text-white">Até {pl.slaHours || 24} horas</strong>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="text-slate-400">Limite de Máquinas:</span>
                        <strong className="text-white">
                          {pl.equipmentLimit && pl.equipmentLimit > 0 ? `Até ${pl.equipmentLimit} equipamentos` : 'Ilimitado'}
                        </strong>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="text-slate-400">Visitas Preventivas:</span>
                        <strong className="text-white">{pl.preventiveVisitsPerMonth || 1} visita(s) / mês</strong>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="text-slate-400">Suporte Remoto:</span>
                        <strong className={pl.includesRemoteSupport ? 'text-emerald-400' : 'text-slate-500'}>
                          {pl.includesRemoteSupport ? 'Incluso Ilimitado' : 'Não incluso'}
                        </strong>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="text-slate-400">Peças em Manutenções:</span>
                        <strong className={pl.includesParts ? 'text-emerald-400' : 'text-slate-400'}>
                          {pl.includesParts ? 'Inclusas no Plano' : 'Cobrança à parte'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => handleOpenPlanModal(pl)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition"
                    >
                      <Edit className="w-3.5 h-3.5 text-amber-400" />
                      <span>Editar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePlan(pl.id, pl.name)}
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 transition"
                      title="Excluir Plano"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* ABA: CONTRATOS CORPORATIVOS (FASE 3 - BLOCO 3.3)               */}
      {/* ============================================================== */}
      {activeTab === 'contratos' && (
        <ContractsSection
          contracts={contracts}
          companies={companies}
          plans={plans}
          filters={contractFilters}
          isLoading={isLoading}
          loadError={contractsLoadError}
          onFilterChange={updateContractFilters}
          onResetFilters={resetContractFilters}
          onNewContract={(defaultCompId) => handleOpenContractModal(undefined, defaultCompId)}
          onEditContract={(contract) => handleOpenContractModal(contract)}
          onOpenContractDetail={(contract) => setSelectedContractId(contract.id)}
          onOpenAdjustModal={(contract) => setAdjustingContractId(contract.id)}
          onOpenStatusModal={(contract) => setStatusChangingContractId(contract.id)}
          onDeleteContract={handleDeleteContract}
        />
      )}

      {/* ============================================================== */}
      {/* ABA 5: PROSPECÇÃO & CRM COMERCIAL                              */}
      {/* ============================================================== */}
      {activeTab === 'crm' && (
        <CrmPipelineSection
          opportunities={crmOpportunities}
          companies={companies}
          isLoading={isLoading}
          onNewOpportunity={() => handleOpenCrmModal()}
          onEditOpportunity={(opp) => handleOpenCrmModal(opp)}
          onOpenOpportunityDetail={(opp) => setSelectedCrmOpportunityId(opp.id)}
        />
      )}

      {/* ============================================================== */}
      {/* MODAL: VISUALIZAÇÃO DO PARQUE DA EMPRESA SELECIONADA */}
      {/* ============================================================== */}
      {selectedCompany && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={(e) => { if (e.target === e.currentTarget) setSelectedCompanyId(null); }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl overflow-hidden shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            {/* Cabeçalho */}
            <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-black text-white">
                      {selectedCompany.tradeName || selectedCompany.corporateName}
                    </h2>
                    {!isCompanyActive(selectedCompany) && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        Cadastro Inativo
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400">
                    CNPJ: {formatCNPJ(selectedCompany.cnpj)} • {selectedCompanyEquipments.length} máquinas no parque computacional
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <button
                  type="button"
                  onClick={() => handleRequestToggleCompanyActive(selectedCompany)}
                  data-testid="company-detail-toggle-active"
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition border ${
                    isCompanyActive(selectedCompany)
                      ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/30'
                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{isCompanyActive(selectedCompany) ? 'Inativar empresa' : 'Reativar empresa'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintDocument({ type: 'relatorio_empresa', company: selectedCompany })}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition"
                >
                  <Printer className="w-3.5 h-3.5 text-blue-400" />
                  <span>Imprimir Relatório</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCompanyId(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Conteúdo do Parque */}
            <div className="p-4 overflow-y-auto space-y-4 flex-1">
              {/* Barra com dados do plano e botão de cadastrar máquina */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-950 p-3 rounded-xl border border-slate-800">
                <div className="flex items-center gap-3">
                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase font-bold">Plano Contratado</span>
                    <strong className="text-white text-xs">
                      {selectedCompany.planName || 'Sem plano'} • R$ {(selectedCompany.planValue || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}/mês
                    </strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase font-bold">Vencimento</span>
                    <span className="text-slate-300 text-xs">Dia {selectedCompany.billingDay || 10}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setContractFilters(createDefaultContractFilters({ companyFilter: selectedCompany.id }));
                      setSelectedCompanyId(null);
                      handleSelectTab('contratos');
                    }}
                    className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>
                      Contratos ({contracts.filter(c => c.companyId === selectedCompany.id).length})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenContractModal(undefined, selectedCompany.id)}
                    className="px-3 py-2 bg-cyan-600/20 hover:bg-cyan-600/35 text-cyan-300 border border-cyan-500/30 font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ Novo Contrato</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenEquipmentModal(undefined, selectedCompany.id)}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span>+ Adicionar Equipamento à Empresa</span>
                  </button>
                </div>
              </div>

              {selectedCompanyEquipments.length === 0 ? (
                <div className="text-center py-8 text-slate-400 text-xs space-y-2">
                  <Tag className="w-8 h-8 text-slate-600 mx-auto" />
                  <p>Nenhum equipamento cadastrado no parque desta empresa ainda.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {selectedCompanyEquipments.map(eq => {
                    const eqMaints = maintenances.filter(m => m.equipmentId === eq.id);
                    return (
                      <div
                        key={eq.id}
                        className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2.5 flex flex-col justify-between"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono font-black text-xs border border-amber-500/40">
                              {eq.patrimonio}
                            </span>
                            {getEquipmentStatusBadge(eq.status)}
                          </div>
                          <h4 className="text-xs font-bold text-white">
                            {eq.brand} {eq.model} ({eq.type})
                          </h4>
                          <p className="text-[11px] text-slate-400">
                            Setor: <strong className="text-slate-300">{eq.sector || 'Geral'}</strong> {eq.location ? `• ${eq.location}` : ''}
                          </p>
                          {eq.responsibleUser && (
                            <p className="text-[11px] text-slate-400">
                              Usuário: <strong className="text-slate-300">{eq.responsibleUser}</strong>
                            </p>
                          )}
                          {eq.specifications && (
                            <p className="text-[10px] text-slate-500 line-clamp-1">{eq.specifications}</p>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs">
                          <button
                            type="button"
                            onClick={() => setSelectedEquipmentForHistoryId(eq.id)}
                            className="text-purple-400 hover:text-purple-300 font-semibold text-[11px] flex items-center gap-1"
                          >
                            <Clock className="w-3 h-3" />
                            <span>{eqMaints.length} Chamados (OS)</span>
                          </button>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenMaintenanceModal(undefined, eq)}
                              className="px-2 py-1 bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 rounded text-[11px] font-bold"
                            >
                              + Manutenção
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePrintDocument({ type: 'etiqueta_patrimonio', equipment: eq, company: selectedCompany })}
                              className="p-1 text-slate-400 hover:text-white"
                              title="Etiqueta"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEquipmentModal(eq)}
                              className="p-1 text-slate-400 hover:text-white"
                              title="Editar"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: HISTÓRICO DE MANUTENÇÕES DO EQUIPAMENTO (DINÂMICA DE OS) */}
      {/* ============================================================== */}
      {selectedEquipmentForHistory && (() => {
        const historyCompany = companies.find(c => c.id === selectedEquipmentForHistory.companyId);
        const historyCompanyName =
          historyCompany?.tradeName ||
          historyCompany?.corporateName ||
          selectedEquipmentForHistory.companyName;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
            onClick={(e) => { if (e.target === e.currentTarget) setSelectedEquipmentForHistoryId(null); }}
          >
            <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl overflow-hidden shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
              {/* Cabeçalho */}
              <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <span className="px-3 py-1.5 rounded-xl bg-amber-500/20 text-amber-300 font-mono font-black text-sm border border-amber-500/40">
                    {selectedEquipmentForHistory.patrimonio}
                  </span>
                  <div>
                    <h2 className="text-base font-black text-white flex items-center gap-2 flex-wrap">
                      <span>Histórico de Manutenções (OS) • {selectedEquipmentForHistory.brand} {selectedEquipmentForHistory.model}</span>
                      {getEquipmentStatusBadge(selectedEquipmentForHistory.status)}
                    </h2>
                    <p className="text-xs text-slate-400">
                      {historyCompanyName ? `${historyCompanyName} • ` : ''}Setor: {selectedEquipmentForHistory.sector || 'Geral'} • {selectedEquipmentMaintenances.length} chamados registrados
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenMaintenanceModal(undefined, selectedEquipmentForHistory)}
                    className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nova Manutenção (OS)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedEquipmentForHistoryId(null)}
                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

            {/* Lista de Manutenções do Equipamento */}
            <div className="p-4 overflow-y-auto space-y-3 flex-1">
              {selectedEquipmentMaintenances.length === 0 ? (
                <div className="text-center py-12 text-slate-400 text-xs space-y-2">
                  <Wrench className="w-8 h-8 text-slate-600 mx-auto" />
                  <p>Este equipamento ainda não possui histórico de manutenções registradas.</p>
                </div>
              ) : (
                selectedEquipmentMaintenances.map(maint => {
                  const bStyle = getStatusBadgeStyle(maint.status, storeSettings?.statusColors);
                  const statusLabel = STATUS_LABELS[maint.status] || maint.status;
                  return (
                    <div
                      key={maint.id}
                      className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-sm text-purple-400">
                            OS #{maint.orderNumber}
                          </span>
                          {getMaintenanceTypeBadge(maint.type)}
                          <span className="text-xs text-slate-400">
                            {maint.entryDate ? new Date(maint.entryDate + 'T00:00:00').toLocaleDateString('pt-BR') : '-'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span style={bStyle}>{statusLabel}</span>
                          <button
                            type="button"
                            onClick={() => handlePrintDocument({ type: 'ordem_manutencao', maintenance: maint, equipment: selectedEquipmentForHistory })}
                            className="p-1 text-slate-400 hover:text-white"
                            title="Imprimir"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenMaintenanceModal(maint, selectedEquipmentForHistory)}
                            className="p-1 text-slate-400 hover:text-white"
                            title="Editar"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="text-xs space-y-1">
                        <p className="text-slate-200">
                          <strong className="text-slate-400">Problema: </strong>{maint.reportedIssue}
                        </p>
                        {maint.technicalReport && (
                          <p className="text-slate-300">
                            <strong className="text-emerald-400">Laudo Técnico: </strong>{maint.technicalReport}
                          </p>
                        )}
                      </div>

                      {maint.items && maint.items.length > 0 && (
                        <div className="text-xs border-t border-slate-800/80 pt-2 flex justify-between items-center text-slate-400">
                          <span>{maint.items.length} itens aplicados</span>
                          <span className="font-mono font-bold text-emerald-400">
                            {maint.coveredByPlan ? 'R$ 0,00 (Plano)' : `R$ ${maint.total.toFixed(2)}`}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* ============================================================== */}
      {/* MODAL: CADASTRO / EDIÇÃO DE EMPRESA */}
      {/* ============================================================== */}
      <CompanyFormModal
        isOpen={isCompanyModalOpen}
        editingCompany={editingCompany}
        plans={plans}
        onClose={() => setIsCompanyModalOpen(false)}
        onSaved={handleCompanySaved}
      />

      {/* ============================================================== */}
      {/* MODAL: CADASTRO / EDIÇÃO DE EQUIPAMENTO (PATRIMÔNIO) */}
      {/* ============================================================== */}
      <EquipmentFormModal
        isOpen={isEquipmentModalOpen}
        editingEquipment={editingEquipment}
        defaultCompanyId={equipmentDefaultCompanyId}
        suggestedNextNumber={equipments.length + 1}
        companies={companies}
        onClose={() => setIsEquipmentModalOpen(false)}
        onSaved={handleEquipmentSaved}
      />

      {/* ============================================================== */}
      {/* MODAL: CADASTRO / EDIÇÃO DE MANUTENÇÃO (MESMA DINÂMICA DA OS) */}
      {/* ============================================================== */}
      <MaintenanceFormModal
        isOpen={isMaintenanceModalOpen}
        editingMaintenance={editingMaintenance}
        defaultEquipment={maintenanceDefaultEquipment}
        selectedCompany={selectedCompany}
        companies={companies}
        equipments={equipments}
        storeSettings={storeSettings}
        onClose={() => setIsMaintenanceModalOpen(false)}
        onSaved={handleMaintenanceSaved}
      />

      {/* ============================================================== */}
      {/* MODAL: CADASTRO / EDIÇÃO DE PLANO */}
      {/* ============================================================== */}
      <PlanFormModal
        isOpen={isPlanModalOpen}
        editingPlan={editingPlan}
        onClose={() => setIsPlanModalOpen(false)}
        onSaved={handlePlanSaved}
      />

      {/* ============================================================== */}
      {/* MODAL: DETALHES E TIMELINE DA OPORTUNIDADE CRM */}
      {/* ============================================================== */}
      <CrmOpportunityDetailModal
        opportunity={selectedCrmOpportunity}
        companies={companies}
        onClose={() => setSelectedCrmOpportunityId(null)}
        onEditOpportunity={(opp) => handleOpenCrmModal(opp)}
        onOpportunityUpdated={handleCrmActivityUpdated}
        onOpenConvertModal={handleOpenConvertModal}
        onViewConvertedCompany={handleViewConvertedCompany}
      />

      {/* ============================================================== */}
      {/* MODAL: CONVERSÃO DE OPORTUNIDADE EM EMPRESA CLIENTE */}
      {/* ============================================================== */}
      <CrmConvertCompanyModal
        isOpen={isCrmConvertModalOpen}
        opportunity={convertingCrmOpportunity}
        companies={companies}
        customers={customers}
        onClose={() => setIsCrmConvertModalOpen(false)}
        onConverted={handleCrmOpportunityConverted}
      />

      {/* ============================================================== */}
      {/* MODAL: CADASTRO / EDIÇÃO DE OPORTUNIDADE CRM */}
      {/* ============================================================== */}
      <CrmOpportunityModal
        isOpen={isCrmModalOpen}
        editingOpportunity={editingCrmOpportunity}
        companies={companies}
        plans={plans}
        onClose={() => setIsCrmModalOpen(false)}
        onSaved={handleCrmOpportunitySaved}
      />

      {/* ============================================================== */}
      {/* MODAL DE IMPRESSÃO: ETIQUETA DE PATRIMÔNIO / ORDEM / RELATÓRIO */}
      {/* ============================================================== */}
      {isPrintModalOpen && printDocument && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={(e) => { if (e.target === e.currentTarget) setIsPrintModalOpen(false); }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl space-y-4">
            <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between no-print">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Printer className="w-4 h-4 text-blue-400" />
                <span>
                  {printDocument.type === 'etiqueta_patrimonio'
                    ? 'Etiqueta de Patrimônio do Equipamento'
                    : printDocument.type === 'ordem_manutencao'
                    ? 'Ordem de Manutenção / Laudo Técnico Corporativo'
                    : 'Relatório do Parque & Contrato da Empresa'}
                </span>
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-lg transition flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimir Agora</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPrintModalOpen(false)}
                  className="p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Conteúdo Imprimível */}
            <div className="p-6 bg-white text-black font-sans text-xs rounded-xl max-h-[75vh] overflow-y-auto space-y-4 shadow-inner">
              {/* ETIQUETA DE PATRIMÔNIO */}
              {printDocument.type === 'etiqueta_patrimonio' && printDocument.equipment && (
                <div className="border-4 border-black p-5 rounded-2xl max-w-sm mx-auto text-center space-y-3 bg-amber-50">
                  <div className="border-b-2 border-black pb-2">
                    <span className="text-[10px] font-black uppercase tracking-wider block">
                      {storeSettings?.tradeName || 'ASSISTÊNCIA TÉCNICA & GESTÃO'}
                    </span>
                    <h3 className="text-xs font-bold uppercase truncate">
                      {printDocument.company?.tradeName || printDocument.company?.corporateName || 'CONTROLE DE PATRIMÔNIO'}
                    </h3>
                  </div>

                  <div className="py-2">
                    <span className="text-[10px] font-bold uppercase text-slate-700 block">Nº DE PATRIMÔNIO</span>
                    <span className="text-3xl font-black font-mono tracking-widest block text-black">
                      {printDocument.equipment.patrimonio}
                    </span>
                  </div>

                  <div className="text-left text-[11px] border-t-2 border-black pt-2 space-y-0.5">
                    <p><strong>Equipamento:</strong> {printDocument.equipment.brand} {printDocument.equipment.model}</p>
                    <p><strong>Setor:</strong> {printDocument.equipment.sector || 'Geral'}</p>
                    {printDocument.equipment.responsibleUser && (
                      <p><strong>Usuário:</strong> {printDocument.equipment.responsibleUser}</p>
                    )}
                    {printDocument.equipment.serialNumber && (
                      <p><strong>S/N:</strong> {printDocument.equipment.serialNumber}</p>
                    )}
                  </div>
                </div>
              )}

              {/* ORDEM DE MANUTENÇÃO CORPORATIVA */}
              {printDocument.type === 'ordem_manutencao' && printDocument.maintenance && (
                <div className="space-y-4">
                  <div className="flex justify-between items-center border-b-2 border-black pb-3">
                    <div>
                      <h2 className="text-base font-black uppercase">{storeSettings?.tradeName || 'POWER TECH'}</h2>
                      <p className="text-[10px] text-slate-600">{storeSettings?.phone || ''} • {storeSettings?.street || ''}</p>
                    </div>
                    <div className="text-right">
                      <span className="text-lg font-black font-mono block">OS #{printDocument.maintenance.orderNumber}</span>
                      <span className="text-[10px] font-bold uppercase">
                        {STATUS_LABELS[printDocument.maintenance.status] || printDocument.maintenance.status}
                      </span>
                    </div>
                  </div>

                  {/* Dados da Empresa e Patrimônio */}
                  <div className="grid grid-cols-2 gap-2 border border-black p-2.5 rounded-lg text-[11px]">
                    <div>
                      <p><strong>Empresa:</strong> {printDocument.maintenance.companyName}</p>
                      <p><strong>Patrimônio:</strong> <span className="font-mono font-black">{printDocument.maintenance.patrimonio}</span></p>
                      <p><strong>Equipamento:</strong> {printDocument.maintenance.equipmentDescription}</p>
                    </div>
                    <div>
                      <p><strong>Setor:</strong> {printDocument.maintenance.sector || '-'}</p>
                      <p><strong>Responsável:</strong> {printDocument.maintenance.responsibleUser || '-'}</p>
                      <p><strong>Data de Entrada:</strong> {printDocument.maintenance.entryDate ? new Date(printDocument.maintenance.entryDate + 'T00:00:00').toLocaleDateString('pt-BR') : '-'}</p>
                    </div>
                  </div>

                  {/* Laudo e Defeito */}
                  <div className="border border-black p-2.5 rounded-lg space-y-1 text-[11px]">
                    <p><strong>Problema Relatado / Solicitação:</strong></p>
                    <p className="text-slate-800">{printDocument.maintenance.reportedIssue}</p>
                    {printDocument.maintenance.technicalReport && (
                      <div className="pt-1.5 border-t border-slate-300">
                        <p><strong>Diagnóstico e Laudo Técnico:</strong></p>
                        <p className="text-slate-800">{printDocument.maintenance.technicalReport}</p>
                      </div>
                    )}
                  </div>

                  {/* Peças e Serviços */}
                  {printDocument.maintenance.items && printDocument.maintenance.items.length > 0 && (
                    <table className="w-full border-collapse border border-black text-[11px]">
                      <thead>
                        <tr className="bg-slate-100">
                          <th className="border border-black p-1 text-left">Item / Serviço</th>
                          <th className="border border-black p-1 text-center w-12">Qtd</th>
                          <th className="border border-black p-1 text-right w-20">Unit. (R$)</th>
                          <th className="border border-black p-1 text-right w-20">Total (R$)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {printDocument.maintenance.items.map((it, i) => (
                          <tr key={i}>
                            <td className="border border-black p-1">{it.description}</td>
                            <td className="border border-black p-1 text-center">{it.quantity}</td>
                            <td className="border border-black p-1 text-right">{it.unitPrice.toFixed(2)}</td>
                            <td className="border border-black p-1 text-right">{it.total.toFixed(2)}</td>
                          </tr>
                        ))}
                        <tr className="font-bold bg-slate-100">
                          <td colSpan={3} className="border border-black p-1 text-right">TOTAL:</td>
                          <td className="border border-black p-1 text-right">
                            {printDocument.maintenance.coveredByPlan ? 'R$ 0,00 (Plano)' : `R$ ${printDocument.maintenance.total.toFixed(2)}`}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  )}

                  {/* Assinaturas */}
                  <div className="grid grid-cols-2 gap-8 pt-8 text-center text-[10px]">
                    <div>
                      <div className="border-t border-black pt-1">
                        <strong>{printDocument.maintenance.technicianName}</strong>
                        <p>Técnico Responsável</p>
                      </div>
                    </div>
                    <div>
                      <div className="border-t border-black pt-1">
                        <strong>{printDocument.maintenance.companyName}</strong>
                        <p>Visto da Empresa / Responsável</p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* RELATÓRIO DO PARQUE DA EMPRESA */}
              {printDocument.type === 'relatorio_empresa' && printDocument.company && (
                <div className="space-y-4">
                  <div className="border-b-2 border-black pb-2 flex justify-between items-center">
                    <div>
                      <h2 className="text-base font-black uppercase">
                        {printDocument.company.tradeName || printDocument.company.corporateName}
                      </h2>
                      <p className="text-[10px] text-slate-600">CNPJ: {formatCNPJ(printDocument.company.cnpj)}</p>
                    </div>
                    <div className="text-right">
                      <span className="text-xs font-bold block">Relatório do Parque & Contrato de TI</span>
                      <span className="text-[10px] text-slate-500">Emitido em: {new Date().toLocaleDateString('pt-BR')}</span>
                    </div>
                  </div>

                  <div className="border border-black p-2.5 rounded-lg text-[11px] grid grid-cols-2 gap-2">
                    <div>
                      <p><strong>Plano Contratado:</strong> {printDocument.company.planName || 'Sem plano'}</p>
                      <p><strong>Status do Contrato:</strong> {printDocument.company.planStatus?.toUpperCase()}</p>
                    </div>
                    <div>
                      <p><strong>Mensalidade:</strong> R$ {(printDocument.company.planValue || 0).toFixed(2)}</p>
                      <p><strong>Dia do Vencimento:</strong> Todo dia {printDocument.company.billingDay || 10}</p>
                    </div>
                  </div>

                  <div>
                    <h3 className="font-bold text-xs uppercase mb-1">Equipamentos Cadastrados no Parque:</h3>
                    <table className="w-full border-collapse border border-black text-[10px]">
                      <thead>
                        <tr className="bg-slate-100">
                          <th className="border border-black p-1 text-center w-20">Patrimônio</th>
                          <th className="border border-black p-1 text-left">Equipamento</th>
                          <th className="border border-black p-1 text-left">Setor / Local</th>
                          <th className="border border-black p-1 text-left">Usuário</th>
                          <th className="border border-black p-1 text-center w-20">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {equipments.filter(e => e.companyId === printDocument.company?.id).map((eq, i) => (
                          <tr key={i}>
                            <td className="border border-black p-1 text-center font-mono font-bold">{eq.patrimonio}</td>
                            <td className="border border-black p-1">{eq.brand} {eq.model} ({eq.type})</td>
                            <td className="border border-black p-1">{eq.sector || 'Geral'}</td>
                            <td className="border border-black p-1">{eq.responsibleUser || '-'}</td>
                            <td className="border border-black p-1 text-center uppercase">{eq.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE CONFIRMAÇÃO: INATIVAR / REATIVAR EMPRESA */}
      {pendingStatusToggleCompany && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          data-testid="company-toggle-active-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isTogglingCompanyStatus) {
              setPendingStatusToggleCompany(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="company-toggle-active-title"
            className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl"
          >
            <div
              className={`h-1.5 w-full ${
                pendingStatusToggleCompany.nextActive
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                  : 'bg-gradient-to-r from-amber-500 to-orange-500'
              }`}
            />
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`p-2.5 rounded-xl border ${
                      pendingStatusToggleCompany.nextActive
                        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                    }`}
                  >
                    <Power className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 id="company-toggle-active-title" className="text-base font-bold text-white">
                      {pendingStatusToggleCompany.nextActive ? 'Reativar empresa' : 'Inativar empresa'}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {pendingStatusToggleCompany.nextActive
                        ? 'Restaurar empresa para operações ativas'
                        : 'Preserva o cadastro e todos os vínculos históricos'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingStatusToggleCompany(null)}
                  disabled={isTogglingCompanyStatus}
                  aria-label="Fechar confirmação"
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800 text-xs text-slate-300 space-y-2">
                <p className="font-bold text-white">
                  {pendingStatusToggleCompany.company.tradeName ||
                    pendingStatusToggleCompany.company.corporateName}
                </p>
                {pendingStatusToggleCompany.nextActive ? (
                  <p>
                    Deseja reativar esta empresa? O cadastro voltará a ser exibido como ativo e os contratos vinculados passarão a seguir normalmente o cálculo de MRR conforme o status contratual.
                  </p>
                ) : (
                  <p>
                    Esta ação <strong className="text-amber-300">não exclui</strong> a empresa. Todos os contratos, clientes vinculados, equipamentos, manutenções e oportunidades do CRM permanecerão preservados no histórico, e a empresa deixará de contabilizar no MRR ativo.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingStatusToggleCompany(null)}
                  disabled={isTogglingCompanyStatus}
                  data-testid="company-toggle-active-cancel"
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleConfirmToggleCompanyActive}
                  disabled={isTogglingCompanyStatus}
                  data-testid="company-toggle-active-confirm"
                  className={`px-4 py-2 rounded-xl text-white text-xs font-bold transition disabled:opacity-60 inline-flex items-center gap-1.5 ${
                    pendingStatusToggleCompany.nextActive
                      ? 'bg-emerald-600 hover:bg-emerald-500 shadow-lg shadow-emerald-600/25'
                      : 'bg-amber-600 hover:bg-amber-500 shadow-lg shadow-amber-600/25'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>
                    {isTogglingCompanyStatus
                      ? 'Salvando...'
                      : pendingStatusToggleCompany.nextActive
                      ? 'Reativar empresa'
                      : 'Inativar empresa'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAIS DE CONTRATOS CORPORATIVOS */}
      <ContractDetailModal
        contract={selectedContract}
        onClose={() => setSelectedContractId(null)}
        onEditContract={(ctr) => handleOpenContractModal(ctr)}
        onOpenAdjustModal={(ctr) => setAdjustingContractId(ctr.id)}
        onOpenStatusModal={(ctr) => setStatusChangingContractId(ctr.id)}
        onDeleteContract={handleDeleteContract}
        onOpenCompanyDetail={(companyId) => {
          resetTabFilters('empresas');
          setActiveTab('empresas');
          setSelectedCompanyId(companyId);
        }}
      />

      <ContractFormModal
        isOpen={isContractModalOpen}
        editingContract={editingContract}
        companies={companies}
        plans={plans}
        defaultCompanyId={contractDefaultCompanyId}
        onClose={() => {
          setIsContractModalOpen(false);
          setEditingContract(null);
          setContractDefaultCompanyId(undefined);
        }}
        onSaved={handleContractSaved}
      />

      <ContractAdjustModal
        contract={adjustingContract}
        onClose={() => setAdjustingContractId(null)}
        onAdjusted={(ctr) => handleContractUpdatedFromAction(ctr, 'Reajuste de contrato')}
      />

      <ContractStatusModal
        contract={statusChangingContract}
        onClose={() => setStatusChangingContractId(null)}
        onStatusUpdated={(ctr) => handleContractUpdatedFromAction(ctr, 'Transição de status')}
      />

      {/* MODAL DE SENHA DO ADMINISTRADOR PARA EXCLUSÕES */}
      <AdminPasswordModal {...adminModalProps} />
    </div>
  );
};
