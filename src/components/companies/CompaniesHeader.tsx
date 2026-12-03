import React from 'react';
import {
  Building2,
  FileText,
  Plus,
  ShieldCheck,
  Tag,
  TrendingUp,
  Wrench
} from 'lucide-react';
import { CompanyTabId } from '../../utils/companyHelpers';

interface CompaniesHeaderProps {
  activeTab: CompanyTabId;
  onSelectTab: (tab: CompanyTabId) => void;
  companiesCount: number;
  contractsCount: number;
  equipmentsCount: number;
  maintenancesCount: number;
  plansCount: number;
  crmOpportunitiesCount: number;
  onOpenPlanModal: () => void;
  onOpenEquipmentModal: () => void;
  onOpenCompanyModal: () => void;
}

export const CompaniesHeader: React.FC<CompaniesHeaderProps> = ({
  activeTab,
  onSelectTab,
  companiesCount,
  contractsCount,
  equipmentsCount,
  maintenancesCount,
  plansCount,
  crmOpportunitiesCount,
  onOpenPlanModal,
  onOpenEquipmentModal,
  onOpenCompanyModal
}) => {
  return (
    <>
      {/* Cabeçalho do Módulo */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30">
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl md:text-2xl font-black text-white tracking-tight flex items-center gap-2 flex-wrap">
                <span>Gestão de Empresas & Planos Corporativos</span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-400 border border-blue-500/30">
                  B2B
                </span>
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Contratos corporativos, parque de equipamentos com controle de patrimônio e histórico de manutenções.
              </p>
            </div>
          </div>
        </div>

        {/* Botões de Ação Global */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onOpenPlanModal}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition active:scale-[0.98]"
          >
            <ShieldCheck className="w-4 h-4 text-amber-400" />
            <span>Planos ({plansCount})</span>
          </button>

          <button
            type="button"
            onClick={onOpenEquipmentModal}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition active:scale-[0.98]"
          >
            <Tag className="w-4 h-4 text-emerald-400" />
            <span>+ Novo Patrimônio</span>
          </button>

          <button
            type="button"
            onClick={onOpenCompanyModal}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-lg shadow-blue-600/30 flex items-center gap-1.5 transition active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" />
            <span>+ Nova Empresa</span>
          </button>
        </div>
      </div>

      {/* Navegação entre Abas do Módulo */}
      <div className="flex items-center gap-1 border-b border-slate-800 overflow-x-auto whitespace-nowrap pb-1 scrollbar-thin scrollbar-thumb-slate-800">
        <button
          type="button"
          data-testid="companies-tab-empresas"
          onClick={() => onSelectTab('empresas')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-2 ${
            activeTab === 'empresas'
              ? 'border-blue-500 text-blue-400 bg-blue-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Empresas Cadastradas ({companiesCount})</span>
        </button>

        <button
          type="button"
          data-testid="companies-tab-contratos"
          onClick={() => onSelectTab('contratos')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-2 ${
            activeTab === 'contratos'
              ? 'border-cyan-500 text-cyan-400 bg-cyan-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>Contratos ({contractsCount})</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('equipamentos')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-2 ${
            activeTab === 'equipamentos'
              ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <Tag className="w-4 h-4" />
          <span>Parque & Patrimônio ({equipmentsCount})</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('manutencoes')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-2 ${
            activeTab === 'manutencoes'
              ? 'border-purple-500 text-purple-400 bg-purple-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <Wrench className="w-4 h-4" />
          <span>Histórico de Manutenções / OS ({maintenancesCount})</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('planos')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-2 ${
            activeTab === 'planos'
              ? 'border-amber-500 text-amber-400 bg-amber-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Planos de Manutenção ({plansCount})</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('crm')}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-2 ${
            activeTab === 'crm'
              ? 'border-indigo-500 text-indigo-400 bg-indigo-500/10 rounded-t-lg'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          <span>Prospecção & CRM ({crmOpportunitiesCount})</span>
        </button>
      </div>
    </>
  );
};
