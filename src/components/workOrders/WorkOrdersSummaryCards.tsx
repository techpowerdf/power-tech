import React, { useMemo } from 'react';
import { Wrench, Clock, FileText, HardDrive, CheckCircle2 } from 'lucide-react';
import { WorkOrder } from '../../types';

interface WorkOrdersSummaryCardsProps {
  workOrders: WorkOrder[];
  selectedStatus: string;
  onSelectStatus: (status: string) => void;
}

const IN_PROGRESS_STATUSES = new Set([
  'aberta',
  'analise',
  'aprovada',
  'manutencao'
]);

export const WorkOrdersSummaryCards: React.FC<WorkOrdersSummaryCardsProps> = ({
  workOrders,
  selectedStatus,
  onSelectStatus
}) => {
  const metrics = useMemo(() => {
    let inProgressCount = 0;
    let quoteCount = 0;
    let waitingPartsCount = 0;
    let readyForPickupCount = 0;

    for (const os of workOrders) {
      if (IN_PROGRESS_STATUSES.has(os.status)) {
        inProgressCount += 1;
      } else if (os.status === 'orcamento') {
        quoteCount += 1;
      } else if (os.status === 'aguardando_peca') {
        waitingPartsCount += 1;
      } else if (os.status === 'concluida' && !os.deliveredDate) {
        readyForPickupCount += 1;
      }
    }

    return {
      totalCount: workOrders.length,
      inProgressCount,
      quoteCount,
      waitingPartsCount,
      readyForPickupCount
    };
  }, [workOrders]);

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      {/* 1. Total de OS */}
      <button
        type="button"
        onClick={() => onSelectStatus('todas')}
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          selectedStatus === 'todas'
            ? 'bg-blue-500/10 border-blue-500 shadow-lg shadow-blue-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-blue-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Total de OS
          </span>
          <span className="p-1.5 rounded-lg bg-blue-500/10 text-blue-400 border border-blue-500/20">
            <Wrench className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-white leading-tight">
          {metrics.totalCount}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5">
          Ordens registradas
        </span>
      </button>

      {/* 2. Em andamento (aberta, analise, aprovada, manutencao) */}
      <button
        type="button"
        onClick={() => onSelectStatus('manutencao')}
        title="Inclui ordens Abertas, Em Análise, Aprovadas e Na Bancada. Clique para filtrar Na Bancada."
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          IN_PROGRESS_STATUSES.has(selectedStatus)
            ? 'bg-blue-500/10 border-blue-500 shadow-lg shadow-blue-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-blue-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-400">
            Em andamento
          </span>
          <span className="p-1.5 rounded-lg bg-blue-500/10 text-blue-400 border border-blue-500/20">
            <Clock className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-blue-400 leading-tight">
          {metrics.inProgressCount}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
          Abertas, análise e bancada
        </span>
      </button>

      {/* 3. Em orçamento */}
      <button
        type="button"
        onClick={() => onSelectStatus('orcamento')}
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          selectedStatus === 'orcamento'
            ? 'bg-purple-500/10 border-purple-500 shadow-lg shadow-purple-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-purple-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-purple-400">
            Em orçamento
          </span>
          <span className="p-1.5 rounded-lg bg-purple-500/10 text-purple-400 border border-purple-500/20">
            <FileText className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-purple-400 leading-tight">
          {metrics.quoteCount}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5">
          Aguardando aprovação
        </span>
      </button>

      {/* 4. Aguardando peças */}
      <button
        type="button"
        onClick={() => onSelectStatus('aguardando_peca')}
        className={`text-left p-3.5 rounded-2xl border transition-all ${
          selectedStatus === 'aguardando_peca'
            ? 'bg-amber-500/10 border-amber-500 shadow-lg shadow-amber-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-amber-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
            Aguardando peças
          </span>
          <span className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <HardDrive className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-amber-400 leading-tight">
          {metrics.waitingPartsCount}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5">
          Pendentes de componente
        </span>
      </button>

      {/* 5. Prontas para retirada (concluida e ainda nao entregue) */}
      <button
        type="button"
        onClick={() => onSelectStatus('concluida')}
        className={`text-left p-3.5 rounded-2xl border transition-all col-span-2 sm:col-span-1 ${
          selectedStatus === 'concluida'
            ? 'bg-emerald-500/10 border-emerald-500 shadow-lg shadow-emerald-500/10'
            : 'bg-slate-900 border-slate-800 hover:border-emerald-500/40 shadow-xl'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
            Prontas retirada
          </span>
          <span className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <CheckCircle2 className="w-3.5 h-3.5" />
          </span>
        </div>
        <p className="mt-1.5 text-xl font-black text-emerald-400 leading-tight">
          {metrics.readyForPickupCount}
        </p>
        <span className="text-[10px] text-slate-400 block mt-0.5">
          Concluídas sem entrega
        </span>
      </button>
    </div>
  );
};
