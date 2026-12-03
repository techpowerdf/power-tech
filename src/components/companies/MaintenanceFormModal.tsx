import React, { useEffect, useState } from 'react';
import { Wrench, X } from 'lucide-react';
import {
  Company,
  CompanyEquipment,
  CompanyEquipmentMaintenance,
  MaintenanceType,
  StoreSettings,
  WorkOrderItem,
  WorkOrderStatus
} from '../../types';
import { api } from '../../services/api';

interface MaintenanceFormModalProps {
  isOpen: boolean;
  editingMaintenance: CompanyEquipmentMaintenance | null;
  defaultEquipment?: CompanyEquipment | null;
  selectedCompany?: Company | null;
  companies: Company[];
  equipments: CompanyEquipment[];
  storeSettings?: StoreSettings;
  onClose: () => void;
  onSaved: (
    maintenance: CompanyEquipmentMaintenance,
    isEdit: boolean,
    submittedStatus: WorkOrderStatus
  ) => void;
}

export const MaintenanceFormModal: React.FC<MaintenanceFormModalProps> = ({
  isOpen,
  editingMaintenance,
  defaultEquipment,
  selectedCompany,
  companies,
  equipments,
  storeSettings,
  onClose,
  onSaved
}) => {
  // Formulário de Manutenção (Mesma dinâmica da OS)
  const [maintCompanyId, setMaintCompanyId] = useState<string>('');
  const [maintEquipmentId, setMaintEquipmentId] = useState<string>('');
  const [maintPatrimonio, setMaintPatrimonio] = useState<string>('');
  const [maintType, setMaintType] = useState<MaintenanceType>('preventiva');
  const [maintStatus, setMaintStatus] = useState<WorkOrderStatus>('aberta');
  const [maintReportedIssue, setMaintReportedIssue] = useState<string>('');
  const [maintTechnicalReport, setMaintTechnicalReport] = useState<string>('');
  const [maintActionsTaken, setMaintActionsTaken] = useState<string>('');
  const [maintCoveredByPlan, setMaintCoveredByPlan] = useState<boolean>(true);
  const [maintTechnicianName, setMaintTechnicianName] = useState<string>('');
  const [maintWarrantyDays, setMaintWarrantyDays] = useState<number>(90);
  const [maintEntryDate, setMaintEntryDate] = useState<string>('');
  const [maintCompletionDate, setMaintCompletionDate] = useState<string>('');
  const [maintItems, setMaintItems] = useState<WorkOrderItem[]>([]);
  const [maintNotes, setMaintNotes] = useState<string>('');

  // Item de manutenção temporário
  const [newItemDesc, setNewItemDesc] = useState<string>('');
  const [newItemType, setNewItemType] = useState<'peca' | 'servico'>('servico');
  const [newItemQty, setNewItemQty] = useState<number>(1);
  const [newItemPrice, setNewItemPrice] = useState<number>(0);

  useEffect(() => {
    if (!isOpen) return;

    const eq =
      defaultEquipment ||
      (editingMaintenance ? equipments.find(e => e.id === editingMaintenance.equipmentId) : null);
    const comp = eq ? companies.find(c => c.id === eq.companyId) : selectedCompany;

    if (editingMaintenance) {
      setMaintCompanyId(editingMaintenance.companyId);
      setMaintEquipmentId(editingMaintenance.equipmentId);
      setMaintPatrimonio(editingMaintenance.patrimonio);
      setMaintType(editingMaintenance.type);
      setMaintStatus(editingMaintenance.status);
      setMaintReportedIssue(editingMaintenance.reportedIssue || '');
      setMaintTechnicalReport(editingMaintenance.technicalReport || '');
      setMaintActionsTaken(editingMaintenance.actionsTaken || '');
      setMaintCoveredByPlan(editingMaintenance.coveredByPlan);
      setMaintTechnicianName(editingMaintenance.technicianName || storeSettings?.storeName || 'Técnico');
      setMaintWarrantyDays(editingMaintenance.warrantyDays || 90);
      setMaintEntryDate(editingMaintenance.entryDate || new Date().toISOString().substring(0, 10));
      setMaintCompletionDate(editingMaintenance.completionDate || '');
      setMaintItems(editingMaintenance.items || []);
      setMaintNotes(editingMaintenance.notes || '');
    } else {
      setMaintCompanyId(comp?.id || eq?.companyId || '');
      setMaintEquipmentId(eq?.id || '');
      setMaintPatrimonio(eq?.patrimonio || '');
      setMaintType('preventiva');
      setMaintStatus('aberta');
      setMaintReportedIssue('Revisão preventiva periódica de hardware, limpeza técnica interna e otimização do sistema.');
      setMaintTechnicalReport('');
      setMaintActionsTaken('');
      setMaintCoveredByPlan(Boolean(comp?.planId));
      setMaintTechnicianName(storeSettings?.storeName || 'Técnico Responsável');
      setMaintWarrantyDays(90);
      setMaintEntryDate(new Date().toISOString().substring(0, 10));
      setMaintCompletionDate('');
      setMaintItems([]);
      setMaintNotes('');
    }
    setNewItemDesc('');
    setNewItemPrice(0);
    setNewItemQty(1);
  }, [isOpen, editingMaintenance, defaultEquipment]);

  if (!isOpen) return null;

  // Adicionar item na manutenção
  const handleAddMaintItem = () => {
    if (!newItemDesc.trim()) {
      alert('Informe a descrição da peça ou serviço.');
      return;
    }
    const item: WorkOrderItem = {
      id: `it-${Date.now()}`,
      description: newItemDesc.trim(),
      type: newItemType,
      quantity: Math.max(1, Number(newItemQty)),
      unitPrice: Math.max(0, Number(newItemPrice)),
      total: Math.max(1, Number(newItemQty)) * Math.max(0, Number(newItemPrice))
    };
    setMaintItems(prev => [...prev, item]);
    setNewItemDesc('');
    setNewItemPrice(0);
    setNewItemQty(1);
  };

  const handleRemoveMaintItem = (itemId: string) => {
    setMaintItems(prev => prev.filter(it => it.id !== itemId));
  };

  // Salvar Manutenção
  const handleSaveMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!maintEquipmentId) {
      alert('Selecione o equipamento e patrimônio correspondente.');
      return;
    }

    const eq = equipments.find(e => e.id === maintEquipmentId);
    const comp = companies.find(c => c.id === (eq?.companyId || maintCompanyId));

    const partsTot = maintItems.filter(i => i.type === 'peca').reduce((sum, i) => sum + i.total, 0);
    const servTot = maintItems.filter(i => i.type === 'servico').reduce((sum, i) => sum + i.total, 0);
    const subtotal = partsTot + servTot;
    const finalTotal = maintCoveredByPlan ? 0 : subtotal;

    const payload: Partial<CompanyEquipmentMaintenance> = {
      companyId: comp?.id || maintCompanyId,
      companyName: comp?.tradeName || comp?.corporateName || 'Empresa',
      equipmentId: maintEquipmentId,
      patrimonio: eq?.patrimonio || maintPatrimonio,
      equipmentDescription: eq ? `${eq.brand} ${eq.model} (${eq.type})` : 'Equipamento',
      sector: eq?.sector || '',
      responsibleUser: eq?.responsibleUser || '',
      type: maintType,
      status: maintStatus,
      reportedIssue: maintReportedIssue,
      technicalReport: maintTechnicalReport,
      actionsTaken: maintActionsTaken,
      coveredByPlan: maintCoveredByPlan,
      items: maintItems,
      partsTotal: partsTot,
      servicesTotal: servTot,
      discount: 0,
      total: finalTotal,
      warrantyDays: maintWarrantyDays,
      entryDate: maintEntryDate,
      completionDate: maintCompletionDate || (maintStatus === 'concluida' || maintStatus === 'entregue' ? new Date().toISOString().substring(0, 10) : undefined),
      deliveredDate: maintStatus === 'entregue' ? new Date().toISOString().substring(0, 10) : undefined,
      technicianName: maintTechnicianName,
      notes: maintNotes
    };

    try {
      if (editingMaintenance) {
        const updated = await api.updateCompanyMaintenance(editingMaintenance.id, payload);
        onSaved(updated, true, maintStatus);
      } else {
        const created = await api.createCompanyMaintenance(payload);
        onSaved(created, false, maintStatus);
      }
      onClose();
    } catch (err: any) {
      alert(`Erro ao salvar ordem de manutenção: ${err.message}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Wrench className="w-4 h-4 text-purple-400" />
            <span>
              {editingMaintenance
                ? `Editar Ordem de Manutenção #${editingMaintenance.orderNumber}`
                : 'Abertura de Chamado / Manutenção (OS Corporativa)'}
            </span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSaveMaintenance} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
          {/* Seleção de Equipamento & Patrimônio */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-950/80 p-3 rounded-xl border border-slate-800">
            <div>
              <label className="text-slate-300 font-bold block mb-1">Equipamento & Patrimônio *</label>
              <select
                required
                value={maintEquipmentId}
                onChange={(e) => {
                  const eqId = e.target.value;
                  setMaintEquipmentId(eqId);
                  const foundEq = equipments.find(x => x.id === eqId);
                  if (foundEq) {
                    setMaintPatrimonio(foundEq.patrimonio);
                    setMaintCompanyId(foundEq.companyId);
                    const comp = companies.find(c => c.id === foundEq.companyId);
                    setMaintCoveredByPlan(Boolean(comp?.planId));
                  }
                }}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-purple-500 font-medium"
              >
                <option value="">Selecione o equipamento...</option>
                {equipments.map(e => (
                  <option key={e.id} value={e.id}>
                    [{e.patrimonio}] {e.brand} {e.model} ({e.companyName || 'Empresa'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-slate-300 font-bold block mb-1">Tipo de Manutenção</label>
              <select
                value={maintType}
                onChange={(e) => setMaintType(e.target.value as MaintenanceType)}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-purple-500"
              >
                <option value="preventiva">Preventiva (Coberta pelo Plano)</option>
                <option value="corretiva">Corretiva (Reparo / Defeito)</option>
                <option value="upgrade">Upgrade de Hardware / Peças</option>
                <option value="instalacao">Instalação / Configuração</option>
                <option value="suporte_remoto">Suporte Remoto</option>
                <option value="visita_tecnica">Visita Técnica Presencial</option>
              </select>
            </div>
          </div>

          {/* Status da OS e Cobertura do Plano */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-purple-950/15 p-3 rounded-xl border border-purple-500/30">
            <div>
              <label className="text-purple-300 font-bold block mb-1">Status da Ordem de Serviço</label>
              <select
                value={maintStatus}
                onChange={(e) => setMaintStatus(e.target.value as WorkOrderStatus)}
                className="w-full bg-slate-950 border border-purple-500/40 rounded-xl px-3 py-2 text-white font-bold focus:outline-none focus:border-purple-400"
              >
                <option value="aberta">Aberta</option>
                <option value="analise">Em Análise</option>
                <option value="orcamento">Em Orçamento</option>
                <option value="aprovada">Aprovada</option>
                <option value="manutencao">Na Bancada (Em Manutenção)</option>
                <option value="aguardando_peca">Aguardando Peça</option>
                <option value="concluida">Pronta Retirada / Concluída</option>
                <option value="entregue">Entregue à Empresa</option>
                <option value="sem_reparo">Sem Reparo</option>
                <option value="cancelada">Cancelada</option>
              </select>
            </div>

            <div className="flex items-center gap-2 pt-5">
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={maintCoveredByPlan}
                  onChange={(e) => setMaintCoveredByPlan(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
              </label>
              <div>
                <span className="text-xs font-bold text-white block">Incluso no Plano da Empresa</span>
                <span className="text-[10px] text-slate-400">Se ativo, zera o valor a ser faturado (R$ 0,00).</span>
              </div>
            </div>
          </div>

          {/* Defeito Relatado / Solicitação */}
          <div>
            <label className="text-slate-300 font-bold block mb-1">Problema Relatado / Solicitação da Empresa *</label>
            <textarea
              required
              rows={2}
              value={maintReportedIssue}
              onChange={(e) => setMaintReportedIssue(e.target.value)}
              placeholder="Descreva o defeito apresentado ou o checklist da visita preventiva..."
              className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-white focus:outline-none focus:border-purple-500 leading-relaxed"
            />
          </div>

          {/* Laudo Técnico e Procedimentos */}
          <div>
            <label className="text-slate-300 font-bold block mb-1">Laudo Técnico & Procedimentos Executados</label>
            <textarea
              rows={2}
              value={maintTechnicalReport}
              onChange={(e) => setMaintTechnicalReport(e.target.value)}
              placeholder="Diagnóstico constatado, testes efetuados e procedimentos de resolução..."
              className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-white focus:outline-none focus:border-purple-500 leading-relaxed"
            />
          </div>

          {/* Tabela de Peças e Serviços */}
          <div className="space-y-2 bg-slate-950/70 p-3 rounded-xl border border-slate-800">
            <span className="text-slate-300 font-bold block text-xs">Peças & Serviços Utilizados</span>

            {/* Linha de Inserção de Item */}
            <div className="flex flex-col md:flex-row gap-2">
              <input
                type="text"
                placeholder="Descrição da peça ou serviço (ex: SSD 480GB, Limpeza Técnica)..."
                value={newItemDesc}
                onChange={(e) => setNewItemDesc(e.target.value)}
                className="flex-1 bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-white focus:outline-none"
              />
              <select
                value={newItemType}
                onChange={(e) => setNewItemType(e.target.value as 'peca' | 'servico')}
                className="bg-slate-900 border border-slate-800 rounded-xl px-2 py-1.5 text-white"
              >
                <option value="servico">Serviço</option>
                <option value="peca">Peça</option>
              </select>
              <input
                type="number"
                min="1"
                placeholder="Qtd"
                value={newItemQty}
                onChange={(e) => setNewItemQty(Number(e.target.value))}
                className="w-16 bg-slate-900 border border-slate-800 rounded-xl px-2 py-1.5 text-white text-center"
              />
              <input
                type="number"
                step="0.01"
                placeholder="Valor R$"
                value={newItemPrice || ''}
                onChange={(e) => setNewItemPrice(Number(e.target.value))}
                className="w-24 bg-slate-900 border border-slate-800 rounded-xl px-2 py-1.5 text-emerald-400 font-mono font-bold text-right"
              />
              <button
                type="button"
                onClick={handleAddMaintItem}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl transition"
              >
                + Adicionar
              </button>
            </div>

            {/* Lista de itens inseridos */}
            {maintItems.length > 0 && (
              <div className="space-y-1 pt-2">
                {maintItems.map(it => (
                  <div
                    key={it.id}
                    className="flex items-center justify-between p-2 rounded-lg bg-slate-900 text-xs border border-slate-800/80"
                  >
                    <div className="flex items-center gap-2">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${it.type === 'peca' ? 'bg-amber-500/20 text-amber-300' : 'bg-blue-500/20 text-blue-300'}`}>
                        {it.type === 'peca' ? 'Peça' : 'Serviço'}
                      </span>
                      <span className="text-white font-medium">{it.quantity}x {it.description}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-emerald-400">
                        R$ {it.total.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveMaintItem(it.id)}
                        className="text-slate-400 hover:text-rose-400"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Técnico Responsável e Garantia */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-slate-300 font-bold block mb-1">Técnico Responsável</label>
              <input
                type="text"
                value={maintTechnicianName}
                onChange={(e) => setMaintTechnicianName(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-purple-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Garantia (Dias)</label>
              <input
                type="number"
                value={maintWarrantyDays}
                onChange={(e) => setMaintWarrantyDays(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-purple-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Data de Entrada</label>
              <input
                type="date"
                value={maintEntryDate}
                onChange={(e) => setMaintEntryDate(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-purple-500"
              />
            </div>
          </div>

          {/* Botões do Formulário */}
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
              className="px-5 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl font-bold shadow-lg shadow-purple-600/30"
            >
              {editingMaintenance ? 'Salvar Ordem' : 'Salvar Chamado de Manutenção'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
