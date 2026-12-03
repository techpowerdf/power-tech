import React, { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { CompanyPlan } from '../../types';
import { api } from '../../services/api';

interface PlanFormModalProps {
  isOpen: boolean;
  editingPlan: CompanyPlan | null;
  onClose: () => void;
  onSaved: (plan: CompanyPlan, isEdit: boolean) => void;
}

export const PlanFormModal: React.FC<PlanFormModalProps> = ({
  isOpen,
  editingPlan,
  onClose,
  onSaved
}) => {
  const [planName, setPlanName] = useState<string>('');
  const [planCode, setPlanCode] = useState<string>('');
  const [planDesc, setPlanDesc] = useState<string>('');
  const [planMonthlyFee, setPlanMonthlyFee] = useState<number>(0);
  const [planBillingCycle, setPlanBillingCycle] = useState<'mensal' | 'trimestral' | 'semestral' | 'anual'>('mensal');
  const [planSlaHours, setPlanSlaHours] = useState<number>(24);
  const [planEquipmentLimit, setPlanEquipmentLimit] = useState<number>(0);
  const [planPreventiveVisits, setPlanPreventiveVisits] = useState<number>(1);
  const [planIncludesRemote, setPlanIncludesRemote] = useState<boolean>(true);
  const [planIncludesParts, setPlanIncludesParts] = useState<boolean>(false);
  const [planCoverageDetails, setPlanCoverageDetails] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;

    if (editingPlan) {
      setPlanName(editingPlan.name);
      setPlanCode(editingPlan.code || '');
      setPlanDesc(editingPlan.description || '');
      setPlanMonthlyFee(editingPlan.monthlyFee || 0);
      setPlanBillingCycle(editingPlan.billingCycle || 'mensal');
      setPlanSlaHours(editingPlan.slaHours || 24);
      setPlanEquipmentLimit(editingPlan.equipmentLimit || 0);
      setPlanPreventiveVisits(editingPlan.preventiveVisitsPerMonth || 1);
      setPlanIncludesRemote(editingPlan.includesRemoteSupport !== false);
      setPlanIncludesParts(Boolean(editingPlan.includesParts));
      setPlanCoverageDetails(editingPlan.coverageDetails || '');
    } else {
      setPlanName('');
      setPlanCode('');
      setPlanDesc('');
      setPlanMonthlyFee(500);
      setPlanBillingCycle('mensal');
      setPlanSlaHours(24);
      setPlanEquipmentLimit(10);
      setPlanPreventiveVisits(1);
      setPlanIncludesRemote(true);
      setPlanIncludesParts(false);
      setPlanCoverageDetails('');
    }
  }, [isOpen, editingPlan]);

  if (!isOpen) return null;

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planName.trim()) {
      alert('Informe o nome do plano de manutenção.');
      return;
    }

    const payload: Partial<CompanyPlan> = {
      name: planName,
      code: planCode,
      description: planDesc,
      monthlyFee: Number(planMonthlyFee || 0),
      billingCycle: planBillingCycle,
      slaHours: Number(planSlaHours || 24),
      equipmentLimit: Number(planEquipmentLimit || 0),
      preventiveVisitsPerMonth: Number(planPreventiveVisits || 1),
      includesRemoteSupport: planIncludesRemote,
      includesParts: planIncludesParts,
      coverageDetails: planCoverageDetails,
      active: true
    };

    try {
      if (editingPlan) {
        const updated = await api.updateCompanyPlan(editingPlan.id, payload);
        onSaved(updated, true);
      } else {
        const created = await api.createCompanyPlan(payload);
        onSaved(created, false);
      }
      onClose();
    } catch (err: any) {
      alert(`Erro ao salvar plano: ${err.message}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-400" />
            <span>{editingPlan ? 'Editar Plano Corporativo' : 'Criar Novo Plano Corporativo'}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSavePlan} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
          <div>
            <label className="text-slate-300 font-bold block mb-1">Nome do Plano *</label>
            <input
              type="text"
              required
              value={planName}
              onChange={(e) => setPlanName(e.target.value)}
              placeholder="Ex: Plano Ouro - Gestão de TI 24h"
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-slate-300 font-bold block mb-1">Valor da Mensalidade (R$) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={planMonthlyFee}
                onChange={(e) => setPlanMonthlyFee(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-emerald-400 font-mono font-bold focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Periodicidade de Cobrança</label>
              <select
                value={planBillingCycle}
                onChange={(e) => setPlanBillingCycle(e.target.value as any)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-amber-500"
              >
                <option value="mensal">Mensal</option>
                <option value="trimestral">Trimestral</option>
                <option value="semestral">Semestral</option>
                <option value="anual">Anual</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-slate-300 font-bold block mb-1">Descrição Comercial do Plano</label>
            <textarea
              rows={2}
              value={planDesc}
              onChange={(e) => setPlanDesc(e.target.value)}
              placeholder="Resumo dos serviços e vantagens deste contrato..."
              className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-slate-300 font-bold block mb-1">SLA Atendimento</label>
              <input
                type="number"
                min="1"
                value={planSlaHours}
                onChange={(e) => setPlanSlaHours(Number(e.target.value))}
                placeholder="Horas (ex: 8)"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-center focus:outline-none"
              />
              <span className="text-[10px] text-slate-500 block text-center mt-0.5">horas</span>
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Limite Máquinas</label>
              <input
                type="number"
                min="0"
                value={planEquipmentLimit}
                onChange={(e) => setPlanEquipmentLimit(Number(e.target.value))}
                placeholder="0 = ilimitado"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-center focus:outline-none"
              />
              <span className="text-[10px] text-slate-500 block text-center mt-0.5">0 = ilimitado</span>
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Visitas Mensais</label>
              <input
                type="number"
                min="0"
                value={planPreventiveVisits}
                onChange={(e) => setPlanPreventiveVisits(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-center focus:outline-none"
              />
              <span className="text-[10px] text-slate-500 block text-center mt-0.5">preventivas</span>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={planIncludesRemote}
                onChange={(e) => setPlanIncludesRemote(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 bg-slate-900 border-slate-700"
              />
              <span className="text-slate-200">Suporte Remoto Ilimitado em Horário Comercial</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={planIncludesParts}
                onChange={(e) => setPlanIncludesParts(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 bg-slate-900 border-slate-700"
              />
              <span className="text-slate-200">Peças de Reparo Inclusas no Plano (Sem Custo Adicional)</span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-semibold"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl font-bold shadow-lg shadow-amber-500/20"
            >
              {editingPlan ? 'Salvar Alterações' : 'Criar Plano'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
