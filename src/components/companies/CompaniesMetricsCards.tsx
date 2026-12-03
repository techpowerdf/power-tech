import React from 'react';
import { Building2, DollarSign, Tag, Wrench } from 'lucide-react';
import { CompaniesMetrics } from '../../utils/companyHelpers';

interface CompaniesMetricsCardsProps {
  metrics: CompaniesMetrics;
}

export const CompaniesMetricsCards: React.FC<CompaniesMetricsCardsProps> = ({ metrics }) => {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
      <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
            Empresas Ativas
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-black text-white">{metrics.activeCompanies}</span>
            <span className="text-xs text-slate-500">/ {metrics.totalCompanies} cadastradas</span>
          </div>
          {(metrics.inactiveCompanies > 0 || metrics.suspendedOrCanceledCompanies > 0) && (
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              {metrics.inactiveCompanies > 0 ? `${metrics.inactiveCompanies} inativa(s)` : ''}
              {metrics.inactiveCompanies > 0 && metrics.suspendedOrCanceledCompanies > 0 ? ' • ' : ''}
              {metrics.suspendedOrCanceledCompanies > 0 ? `${metrics.suspendedOrCanceledCompanies} susp./canc.` : ''}
            </span>
          )}
        </div>
        <div className="w-10 h-10 shrink-0 rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center border border-blue-500/20">
          <Building2 className="w-5 h-5" />
        </div>
      </div>

      <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
            Parque de Equipamentos
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-black text-emerald-400">{metrics.activeEquipments}</span>
            <span className="text-xs text-slate-500">ativos</span>
          </div>
          {metrics.decommissionedEquipments > 0 ? (
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              {metrics.decommissionedEquipments} baixado(s) • {metrics.totalEquipments} no total
            </span>
          ) : (
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              {metrics.totalEquipments} patrimônio(s)
            </span>
          )}
        </div>
        <div className="w-10 h-10 shrink-0 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center border border-emerald-500/20">
          <Tag className="w-5 h-5" />
        </div>
      </div>

      <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
            Receita Mensal Recorrente
          </span>
          <div className="flex items-baseline gap-1 mt-1">
            <span className="text-xs font-bold text-amber-400">R$</span>
            <span className="text-2xl font-black text-amber-400 truncate">
              {metrics.monthlyRevenue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </span>
          </div>
          <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
            Contratos ativos e não inativados
          </span>
        </div>
        <div className="w-10 h-10 shrink-0 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center border border-amber-500/20">
          <DollarSign className="w-5 h-5" />
        </div>
      </div>

      <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
            Chamados / OS Abertos
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-black text-purple-400">{metrics.openMaintenances}</span>
            <span className="text-xs text-slate-500">em andamento</span>
          </div>
          {metrics.inMaintenanceEquipments > 0 && (
            <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
              {metrics.inMaintenanceEquipments} máquina(s) em bancada
            </span>
          )}
        </div>
        <div className="w-10 h-10 shrink-0 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center border border-purple-500/20">
          <Wrench className="w-5 h-5" />
        </div>
      </div>
    </div>
  );
};
