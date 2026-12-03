import React from 'react';
import { RotateCcw, Search } from 'lucide-react';
import { Company, CompanyPlan } from '../../types';
import {
  CompanyFilterTabId,
  CompanyTabFilters,
  hasActiveFilters
} from '../../utils/companyHelpers';

interface CompaniesFilterBarProps {
  activeTab: CompanyFilterTabId;
  filters: CompanyTabFilters;
  companies: Company[];
  plans: CompanyPlan[];
  onFilterChange: (patch: Partial<CompanyTabFilters>) => void;
  onResetFilters: () => void;
}

export const CompaniesFilterBar: React.FC<CompaniesFilterBarProps> = ({
  activeTab,
  filters,
  companies,
  plans,
  onFilterChange,
  onResetFilters
}) => {
  const showReset = hasActiveFilters(filters);

  const searchPlaceholder =
    activeTab === 'empresas'
      ? 'Buscar por Razão Social, Nome Fantasia, CNPJ (numérico ou alfanumérico) ou Contato...'
      : activeTab === 'equipamentos'
      ? 'Buscar por Patrimônio, Modelo, Marca, Setor, Localização, Usuário ou Empresa...'
      : activeTab === 'manutencoes'
      ? 'Buscar por Nº da OS, Patrimônio, Empresa, Problema ou Técnico...'
      : 'Buscar plano corporativo por nome ou código...';

  return (
    <div className="flex flex-col lg:flex-row lg:items-center gap-3 bg-slate-950/70 p-3 rounded-xl border border-slate-800">
      <div className="relative flex-1 w-full">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          placeholder={searchPlaceholder}
          value={filters.searchTerm}
          onChange={(e) => onFilterChange({ searchTerm: e.target.value })}
          className="w-full bg-slate-900 border border-slate-700/80 focus:border-blue-500 rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
        />
      </div>

      {/* Filtros específicos da aba Empresas */}
      {activeTab === 'empresas' && (
        <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto">
          <select
            value={filters.planFilter}
            onChange={(e) => onFilterChange({ planFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-blue-500"
          >
            <option value="todos">Todos os Planos</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={filters.statusFilter}
            onChange={(e) => onFilterChange({ statusFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-blue-500"
          >
            <option value="todos">Todos os Status</option>
            <option value="ativo">Contrato Ativo</option>
            <option value="em_negociacao">Em Negociação</option>
            <option value="suspenso">Suspenso</option>
            <option value="cancelado">Cancelado</option>
            <option value="inativas">Somente Inativas</option>
          </select>

          <label className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={filters.includeInactive}
              onChange={(e) => onFilterChange({ includeInactive: e.target.checked })}
              className="w-3.5 h-3.5 rounded bg-slate-950 border-slate-600 text-blue-500"
            />
            <span>Exibir inativas</span>
          </label>
        </div>
      )}

      {/* Filtros específicos da aba Equipamentos */}
      {activeTab === 'equipamentos' && (
        <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto">
          <select
            value={filters.companyFilter}
            onChange={(e) => onFilterChange({ companyFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-emerald-500 max-w-[220px]"
          >
            <option value="todos">Todas as Empresas</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.tradeName || c.corporateName}
              </option>
            ))}
          </select>

          <select
            value={filters.statusFilter}
            onChange={(e) => onFilterChange({ statusFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
          >
            <option value="todos">Todos os Status</option>
            <option value="operacional">Operacional</option>
            <option value="em_manutencao">Em Manutenção</option>
            <option value="reserva">Reserva Técnica</option>
            <option value="baixado">Baixado / Inativo</option>
          </select>

          <label className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={filters.includeInactive}
              onChange={(e) => onFilterChange({ includeInactive: e.target.checked })}
              className="w-3.5 h-3.5 rounded bg-slate-950 border-slate-600 text-emerald-500"
            />
            <span>Exibir baixados</span>
          </label>
        </div>
      )}

      {/* Filtros específicos da aba Manutenções */}
      {activeTab === 'manutencoes' && (
        <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto">
          <select
            value={filters.companyFilter}
            onChange={(e) => onFilterChange({ companyFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-purple-500 max-w-[220px]"
          >
            <option value="todos">Todas as Empresas</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.tradeName || c.corporateName}
              </option>
            ))}
          </select>

          <select
            value={filters.statusFilter}
            onChange={(e) => onFilterChange({ statusFilter: e.target.value })}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none focus:border-purple-500"
          >
            <option value="todos">Todos os Status</option>
            <option value="aberta">Aberta</option>
            <option value="analise">Em Análise</option>
            <option value="orcamento">Orçamento</option>
            <option value="aprovada">Aprovada</option>
            <option value="manutencao">Na Bancada</option>
            <option value="aguardando_peca">Aguardando Peça</option>
            <option value="concluida">Pronta Retirada</option>
            <option value="entregue">Entregue</option>
            <option value="sem_reparo">Sem Reparo</option>
            <option value="cancelada">Cancelada</option>
          </select>
        </div>
      )}

      {/* Filtros específicos da aba Planos */}
      {activeTab === 'planos' && (
        <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto">
          <label className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={filters.includeInactive}
              onChange={(e) => onFilterChange({ includeInactive: e.target.checked })}
              className="w-3.5 h-3.5 rounded bg-slate-950 border-slate-600 text-amber-500"
            />
            <span>Exibir planos inativos</span>
          </label>
        </div>
      )}

      {showReset && (
        <button
          type="button"
          onClick={onResetFilters}
          className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition shrink-0"
          title="Limpar filtros desta aba"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Limpar</span>
        </button>
      )}
    </div>
  );
};
