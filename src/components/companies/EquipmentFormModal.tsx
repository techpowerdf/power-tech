import React, { useEffect, useRef, useState } from 'react';
import { Tag, X } from 'lucide-react';
import { Company, CompanyEquipment, EquipmentStatus } from '../../types';
import { api } from '../../services/api';

export const EQUIPMENT_TYPE_OPTIONS = [
  { value: 'Computador', label: 'Computador / Desktop' },
  { value: 'Notebook', label: 'Notebook' },
  { value: 'Servidor', label: 'Servidor' },
  { value: 'Impressora', label: 'Impressora' },
  { value: 'Monitor', label: 'Monitor' },
  { value: 'Rede', label: 'Roteador / Switch' },
  { value: 'Nobreak', label: 'Nobreak' },
  { value: 'Outro', label: 'Outro' }
] as const;

export function normalizeEquipmentTypeForForm(rawType?: string | null): string {
  const trimmed = (rawType || '').trim();
  if (!trimmed) return 'Computador';

  const normalized = trimmed.toLowerCase();
  const matchedOption = EQUIPMENT_TYPE_OPTIONS.find(
    (opt) => opt.value.toLowerCase() === normalized
  );
  if (matchedOption) {
    return matchedOption.value;
  }

  return trimmed;
}

export function extractPatrimonioNumber(patrimonio?: string | null): number | null {
  const trimmed = (patrimonio || '').trim();
  if (!trimmed) return null;

  const match = /^PAT-(\d+)$/i.exec(trimmed);
  if (!match) return null;

  const num = Number(match[1]);
  if (!Number.isSafeInteger(num) || num < 0) return null;

  return num;
}

export function formatPatrimonioCode(num: number): string {
  const safeNum = Number.isFinite(num) && num >= 1 ? Math.floor(num) : 1;
  return `PAT-${String(safeNum).padStart(4, '0')}`;
}

export function calculateNextPatrimonio(equipments: Array<Pick<CompanyEquipment, 'patrimonio'>>): string {
  let maxNumber = 0;

  for (const eq of equipments || []) {
    const parsed = extractPatrimonioNumber(eq?.patrimonio);
    if (parsed !== null && parsed > maxNumber) {
      maxNumber = parsed;
    }
  }

  return formatPatrimonioCode(maxNumber + 1);
}

interface EquipmentFormModalProps {
  isOpen: boolean;
  editingEquipment: CompanyEquipment | null;
  defaultCompanyId?: string;
  suggestedNextNumber: number;
  companies: Company[];
  onClose: () => void;
  onSaved: (equipment: CompanyEquipment, isEdit: boolean) => void;
}

export const EquipmentFormModal: React.FC<EquipmentFormModalProps> = ({
  isOpen,
  editingEquipment,
  defaultCompanyId,
  suggestedNextNumber,
  companies,
  onClose,
  onSaved
}) => {
  const [eqCompanyId, setEqCompanyId] = useState<string>('');
  const [eqPatrimonio, setEqPatrimonio] = useState<string>('');
  const [eqType, setEqType] = useState<string>('Computador');
  const [eqBrand, setEqBrand] = useState<string>('');
  const [eqModel, setEqModel] = useState<string>('');
  const [eqSerial, setEqSerial] = useState<string>('');
  const [eqSector, setEqSector] = useState<string>('Administrativo');
  const [eqLocation, setEqLocation] = useState<string>('');
  const [eqUser, setEqUser] = useState<string>('');
  const [eqSpecs, setEqSpecs] = useState<string>('');
  const [eqStatus, setEqStatus] = useState<EquipmentStatus>('operacional');
  const [eqAcquisitionDate, setEqAcquisitionDate] = useState<string>('');
  const [eqWarrantyUntil, setEqWarrantyUntil] = useState<string>('');
  const [eqNotes, setEqNotes] = useState<string>('');
  const patrimonioEditedManuallyRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;

    patrimonioEditedManuallyRef.current = false;

    if (editingEquipment) {
      setEqCompanyId(editingEquipment.companyId);
      setEqPatrimonio(editingEquipment.patrimonio);
      setEqType(normalizeEquipmentTypeForForm(editingEquipment.type));
      setEqBrand(editingEquipment.brand || '');
      setEqModel(editingEquipment.model || '');
      setEqSerial(editingEquipment.serialNumber || '');
      setEqSector(editingEquipment.sector || 'Geral');
      setEqLocation(editingEquipment.location || '');
      setEqUser(editingEquipment.responsibleUser || '');
      setEqSpecs(editingEquipment.specifications || '');
      setEqStatus(editingEquipment.status || 'operacional');
      setEqAcquisitionDate(editingEquipment.acquisitionDate || '');
      setEqWarrantyUntil(editingEquipment.warrantyUntil || '');
      setEqNotes(editingEquipment.notes || '');
      return;
    }

    setEqCompanyId(defaultCompanyId || (companies[0]?.id || ''));
    setEqPatrimonio(formatPatrimonioCode(suggestedNextNumber));
    setEqType('Computador');
    setEqBrand('Dell');
    setEqModel('OptiPlex 7090');
    setEqSerial('');
    setEqSector('Administrativo');
    setEqLocation('Sala 01');
    setEqUser('');
    setEqSpecs('Intel Core i5, 16GB RAM, SSD 512GB, Windows 11 Pro');
    setEqStatus('operacional');
    setEqAcquisitionDate(new Date().toISOString().substring(0, 10));
    setEqWarrantyUntil('');
    setEqNotes('');

    let isActive = true;
    api
      .getCompanyEquipments()
      .then((allEquipments) => {
        if (!isActive || patrimonioEditedManuallyRef.current) return;
        setEqPatrimonio(calculateNextPatrimonio(allEquipments || []));
      })
      .catch(() => {
        // Mantém a sugestão fallback caso a listagem não esteja disponível
      });

    return () => {
      isActive = false;
    };
  }, [isOpen, editingEquipment, defaultCompanyId]);

  if (!isOpen) return null;

  const hasUnknownCustomType =
    Boolean(eqType.trim()) && !EQUIPMENT_TYPE_OPTIONS.some((opt) => opt.value === eqType);

  const handleSaveEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eqPatrimonio.trim()) {
      alert('O número de patrimônio do equipamento é obrigatório.');
      return;
    }
    if (!eqCompanyId) {
      alert('Selecione a empresa proprietária do equipamento.');
      return;
    }

    const payload: Partial<CompanyEquipment> = {
      companyId: eqCompanyId,
      patrimonio: eqPatrimonio.trim(),
      type: eqType,
      brand: eqBrand,
      model: eqModel,
      serialNumber: eqSerial,
      sector: eqSector,
      location: eqLocation,
      responsibleUser: eqUser,
      specifications: eqSpecs,
      status: eqStatus,
      acquisitionDate: eqAcquisitionDate,
      warrantyUntil: eqWarrantyUntil,
      notes: eqNotes
    };

    try {
      if (editingEquipment) {
        const updated = await api.updateCompanyEquipment(editingEquipment.id, payload);
        onSaved(updated, true);
      } else {
        const created = await api.createCompanyEquipment(payload);
        onSaved(created, false);
      }
      onClose();
    } catch (err: any) {
      alert(`Erro ao salvar equipamento: ${err.message}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl overflow-hidden shadow-2xl">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Tag className="w-4 h-4 text-emerald-400" />
            <span>{editingEquipment ? 'Editar Equipamento / Patrimônio' : 'Cadastrar Novo Equipamento no Parque'}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSaveEquipment} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
          {/* Empresa Proprietária */}
          <div>
            <label className="text-slate-300 font-bold block mb-1">Empresa Proprietária *</label>
            <select
              required
              value={eqCompanyId}
              onChange={(e) => setEqCompanyId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="">Selecione a empresa...</option>
              {companies.map(c => (
                <option key={c.id} value={c.id}>{c.tradeName || c.corporateName}</option>
              ))}
            </select>
          </div>

          {/* Patrimônio (DESTAQUE) & Tipo */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-amber-950/20 p-3 rounded-xl border border-amber-500/30">
            <div>
              <label className="text-amber-300 font-black block mb-1 flex items-center gap-1">
                <Tag className="w-3.5 h-3.5 text-amber-400" />
                <span>Nº de Patrimônio / Tombamento *</span>
              </label>
              <input
                type="text"
                required
                value={eqPatrimonio}
                onChange={(e) => {
                  patrimonioEditedManuallyRef.current = true;
                  setEqPatrimonio(e.target.value);
                }}
                placeholder="Ex: PAT-001, TI-042, NB-105"
                className="w-full bg-slate-950 border border-amber-500/50 rounded-xl px-3 py-2 text-amber-300 font-mono font-black text-sm focus:outline-none focus:border-amber-400"
              />
              <p className="text-[10px] text-slate-400 mt-1">Identificação na plaqueta física do aparelho.</p>
            </div>

            <div>
              <label className="text-slate-300 font-bold block mb-1">Tipo de Equipamento</label>
              <select
                value={eqType}
                onChange={(e) => setEqType(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              >
                {EQUIPMENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                {hasUnknownCustomType && (
                  <option value={eqType}>{eqType} (Tipo existente)</option>
                )}
              </select>
            </div>
          </div>

          {/* Marca e Modelo */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-slate-300 font-bold block mb-1">Marca</label>
              <input
                type="text"
                value={eqBrand}
                onChange={(e) => setEqBrand(e.target.value)}
                placeholder="Ex: Dell, Lenovo, HP"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Modelo</label>
              <input
                type="text"
                value={eqModel}
                onChange={(e) => setEqModel(e.target.value)}
                placeholder="Ex: Latitude 3420, OptiPlex 7090"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Setor, Sala e Usuário Responsável */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-slate-300 font-bold block mb-1">Setor / Departamento</label>
              <input
                type="text"
                value={eqSector}
                onChange={(e) => setEqSector(e.target.value)}
                placeholder="Ex: Financeiro, TI"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Localização / Sala</label>
              <input
                type="text"
                value={eqLocation}
                onChange={(e) => setEqLocation(e.target.value)}
                placeholder="Ex: Sala 03, Andar 2"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Usuário do Aparelho</label>
              <input
                type="text"
                value={eqUser}
                onChange={(e) => setEqUser(e.target.value)}
                placeholder="Ex: Maria Souza"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Número de Série e Status Operacional */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-slate-300 font-bold block mb-1">Nº de Série / Service Tag</label>
              <input
                type="text"
                value={eqSerial}
                onChange={(e) => setEqSerial(e.target.value)}
                placeholder="Ex: 5CD1234XYZ"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Status Operacional</label>
              <select
                value={eqStatus}
                onChange={(e) => setEqStatus(e.target.value as EquipmentStatus)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="operacional">Operacional (Em Uso)</option>
                <option value="em_manutencao">Em Manutenção</option>
                <option value="reserva">Reserva Técnica (Backup)</option>
                <option value="baixado">Baixado / Desativado</option>
              </select>
            </div>
          </div>

          {/* Especificações Técnicas */}
          <div>
            <label className="text-slate-300 font-bold block mb-1">Especificações Técnicas (Hardware & SO)</label>
            <textarea
              rows={2}
              value={eqSpecs}
              onChange={(e) => setEqSpecs(e.target.value)}
              placeholder="Ex: Intel Core i7 11ª Gen, 16GB RAM DDR4, SSD NVMe 512GB, Windows 11 Pro 64 bits"
              className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-white focus:outline-none focus:border-emerald-500 leading-relaxed"
            />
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
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold shadow-lg shadow-emerald-600/30"
            >
              {editingEquipment ? 'Salvar Alterações' : 'Cadastrar Equipamento'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
