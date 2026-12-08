import React from 'react';
import { Users, User, Building2, History, AlertCircle } from 'lucide-react';
import { CustomerFilterCategory } from './customerHelpers';

export interface CustomersMetrics {
  total: number;
  pf: number;
  pj: number;
  withHistory: number;
  withoutHistory: number;
  incomplete: number;
}

interface CustomersSummaryCardsProps {
  metrics: CustomersMetrics;
  activeFilter: CustomerFilterCategory;
  onSelectFilter: (filter: CustomerFilterCategory) => void;
}

export const CustomersSummaryCards: React.FC<CustomersSummaryCardsProps> = ({
  metrics,
  activeFilter,
  onSelectFilter
}) => {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      {/* 1. Total de clientes */}
      <button
        type="button"
        onClick={() => onSelectFilter('todos')}
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          activeFilter === 'todos'
            ? 'bg-blue-500/10 border-blue-500 shadow-lg shadow-blue-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-blue-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Total de clientes
          </span>
          <span className="p-1.5 rounded-lg bg-blue-500/10 text-blue-400 border border-blue-500/20">
            <Users className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-white leading-tight">
          {metrics.total}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5">
          Cadastros ativos
        </span>
      </button>

      {/* 2. Pessoa Física */}
      <button
        type="button"
        onClick={() => onSelectFilter('pf')}
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          activeFilter === 'pf'
            ? 'bg-blue-500/10 border-blue-500 shadow-lg shadow-blue-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-blue-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-400">
            Pessoa Física
          </span>
          <span className="p-1.5 rounded-lg bg-blue-500/10 text-blue-400 border border-blue-500/20">
            <User className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-blue-400 leading-tight">
          {metrics.pf}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
          Consumidores / CPF
        </span>
      </button>

      {/* 3. Pessoa Jurídica */}
      <button
        type="button"
        onClick={() => onSelectFilter('pj')}
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          activeFilter === 'pj'
            ? 'bg-purple-500/10 border-purple-500 shadow-lg shadow-purple-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-purple-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-purple-400">
            Pessoa Jurídica
          </span>
          <span className="p-1.5 rounded-lg bg-purple-500/10 text-purple-400 border border-purple-500/20">
            <Building2 className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-purple-400 leading-tight">
          {metrics.pj}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
          Empresas / CNPJ
        </span>
      </button>

      {/* 4. Clientes com histórico */}
      <button
        type="button"
        onClick={() => onSelectFilter('com_historico')}
        title="Clientes com pelo menos 1 OS ou venda vinculada"
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          activeFilter === 'com_historico'
            ? 'bg-emerald-500/10 border-emerald-500 shadow-lg shadow-emerald-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-emerald-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
            Com histórico
          </span>
          <span className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <History className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-emerald-400 leading-tight">
          {metrics.withHistory}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
          Com OS ou vendas
        </span>
      </button>

      {/* 5. Cadastros incompletos */}
      <button
        type="button"
        onClick={() => onSelectFilter('incompletos')}
        title="Clientes sem identificação nominal ou sem telefone/WhatsApp e e-mail de contato"
        className={`text-left p-3.5 rounded-2xl border transition-all col-span-2 sm:col-span-1 ${
          activeFilter === 'incompletos'
            ? 'bg-amber-500/10 border-amber-500 shadow-lg shadow-amber-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-amber-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
            Incompletos
          </span>
          <span className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <AlertCircle className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-amber-400 leading-tight">
          {metrics.incomplete}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
          Sem contato básico
        </span>
      </button>
    </div>
  );
};
