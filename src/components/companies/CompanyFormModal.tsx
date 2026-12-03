import React, { useEffect, useRef, useState } from 'react';
import { Building2, X } from 'lucide-react';
import { Company, CompanyPlan } from '../../types';
import { api } from '../../services/api';
import { cleanCnpj, lookupCNPJ } from '../../services/cnpj';

interface CompanyFormModalProps {
  isOpen: boolean;
  editingCompany: Company | null;
  plans: CompanyPlan[];
  onClose: () => void;
  onSaved: (company: Company, isEdit: boolean) => void;
}

export const CompanyFormModal: React.FC<CompanyFormModalProps> = ({
  isOpen,
  editingCompany,
  plans,
  onClose,
  onSaved
}) => {
  const [compCnpj, setCompCnpj] = useState<string>('');
  const [compCorporateName, setCompCorporateName] = useState<string>('');
  const [compTradeName, setCompTradeName] = useState<string>('');
  const [compIe, setCompIe] = useState<string>('');
  const [compIm, setCompIm] = useState<string>('');
  const [compContactName, setCompContactName] = useState<string>('');
  const [compContactRole, setCompContactRole] = useState<string>('');
  const [compPhone, setCompPhone] = useState<string>('');
  const [compWhatsapp, setCompWhatsapp] = useState<string>('');
  const [compEmail, setCompEmail] = useState<string>('');
  const [compStreet, setCompStreet] = useState<string>('');
  const [compNumber, setCompNumber] = useState<string>('');
  const [compComplement, setCompComplement] = useState<string>('');
  const [compNeighborhood, setCompNeighborhood] = useState<string>('');
  const [compCity, setCompCity] = useState<string>('São Paulo');
  const [compState, setCompState] = useState<string>('SP');
  const [compCep, setCompCep] = useState<string>('');
  const [compPlanId, setCompPlanId] = useState<string>('');
  const [compPlanStatus, setCompPlanStatus] = useState<'ativo' | 'suspenso' | 'cancelado' | 'em_negociacao'>('ativo');
  const [compPlanValue, setCompPlanValue] = useState<number>(0);
  const [compBillingDay, setCompBillingDay] = useState<number>(10);
  const [compContractStartDate, setCompContractStartDate] = useState<string>('');
  const [compContractEndDate, setCompContractEndDate] = useState<string>('');
  const [compNotes, setCompNotes] = useState<string>('');
  const [isSearchingCnpj, setIsSearchingCnpj] = useState<boolean>(false);
  const [cnpjFeedback, setCnpjFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const isOpenRef = useRef<boolean>(isOpen);
  const modalSessionRef = useRef<number>(0);
  const lookupSeqRef = useRef<number>(0);
  const corporateNameRef = useRef<string>('');
  const tradeNameRef = useRef<string>('');
  const corporateNameRevisionRef = useRef<number>(0);
  const tradeNameRevisionRef = useRef<number>(0);
  const corporateNameUserEditedRef = useRef<boolean>(false);
  const tradeNameUserEditedRef = useRef<boolean>(false);

  isOpenRef.current = isOpen;

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (!isOpen) {
      modalSessionRef.current += 1;
      lookupSeqRef.current += 1;
      setIsSearchingCnpj(false);
      return;
    }

    modalSessionRef.current += 1;
    lookupSeqRef.current += 1;
    corporateNameRevisionRef.current = 0;
    tradeNameRevisionRef.current = 0;
    corporateNameUserEditedRef.current = false;
    tradeNameUserEditedRef.current = false;

    if (editingCompany) {
      const initialCorporate = editingCompany.corporateName || '';
      const initialTrade = editingCompany.tradeName || '';
      corporateNameRef.current = initialCorporate;
      tradeNameRef.current = initialTrade;

      setCompCnpj(editingCompany.cnpj || '');
      setCompCorporateName(initialCorporate);
      setCompTradeName(initialTrade);
      setCompIe(editingCompany.stateRegistration || '');
      setCompIm(editingCompany.municipalRegistration || '');
      setCompContactName(editingCompany.contactName || '');
      setCompContactRole(editingCompany.contactRole || '');
      setCompPhone(editingCompany.contactPhone || '');
      setCompWhatsapp(editingCompany.contactWhatsapp || '');
      setCompEmail(editingCompany.contactEmail || '');
      setCompStreet(editingCompany.street || '');
      setCompNumber(editingCompany.number || '');
      setCompComplement(editingCompany.complement || '');
      setCompNeighborhood(editingCompany.neighborhood || '');
      setCompCity(editingCompany.city || 'São Paulo');
      setCompState(editingCompany.state || 'SP');
      setCompCep(editingCompany.cep || '');
      setCompPlanId(editingCompany.planId || '');
      const existingPlanStatus = editingCompany.planStatus;
      setCompPlanStatus(
        existingPlanStatus === 'ativo' ||
          existingPlanStatus === 'em_negociacao' ||
          existingPlanStatus === 'suspenso' ||
          existingPlanStatus === 'cancelado'
          ? existingPlanStatus
          : 'ativo'
      );
      setCompPlanValue(editingCompany.planValue || 0);
      setCompBillingDay(editingCompany.billingDay || 10);
      setCompContractStartDate(editingCompany.contractStartDate || '');
      setCompContractEndDate(editingCompany.contractEndDate || '');
      setCompNotes(editingCompany.notes || '');
    } else {
      corporateNameRef.current = '';
      tradeNameRef.current = '';

      setCompCnpj('');
      setCompCorporateName('');
      setCompTradeName('');
      setCompIe('');
      setCompIm('');
      setCompContactName('');
      setCompContactRole('');
      setCompPhone('');
      setCompWhatsapp('');
      setCompEmail('');
      setCompStreet('');
      setCompNumber('');
      setCompComplement('');
      setCompNeighborhood('');
      setCompCity('São Paulo');
      setCompState('SP');
      setCompCep('');
      setCompPlanId(plans[0]?.id || '');
      setCompPlanStatus('ativo');
      setCompPlanValue(plans[0]?.monthlyFee || 0);
      setCompBillingDay(10);
      setCompContractStartDate(new Date().toISOString().substring(0, 10));
      setCompContractEndDate('');
      setCompNotes('');
    }
    setCnpjFeedback(null);
    setIsSearchingCnpj(false);
  }, [isOpen, editingCompany]);

  if (!isOpen) return null;

  const isCurrentLookupActive = (sessionId: number, seqId: number) =>
    isOpenRef.current && modalSessionRef.current === sessionId && lookupSeqRef.current === seqId;

  // Consulta CNPJ automática (preservando edição manual e bloqueando respostas obsoletas)
  const handleCnpjLookup = async (cnpjValue: string, trigger: 'blur' | 'button' = 'blur') => {
    const clean = cleanCnpj(cnpjValue);
    if (!clean) return;
    if (trigger === 'blur' && clean.length !== 14) return;

    const requestSession = modalSessionRef.current;
    const requestSeq = ++lookupSeqRef.current;
    const startCorporateRevision = corporateNameRevisionRef.current;
    const startTradeRevision = tradeNameRevisionRef.current;

    setIsSearchingCnpj(true);
    setCnpjFeedback({ type: 'info', message: 'Consultando Receita Federal...' });

    try {
      const data = await lookupCNPJ(clean);
      if (!isCurrentLookupActive(requestSession, requestSeq)) return;

      if (data && (data.name || data.razaoSocial)) {
        const razao = data.razaoSocial || data.name || '';
        const fantasia = data.nomeFantasia || razao;

        const canUpdateCorporateName =
          corporateNameRevisionRef.current === startCorporateRevision &&
          !(corporateNameUserEditedRef.current && Boolean(corporateNameRef.current.trim()));
        const canUpdateTradeName =
          tradeNameRevisionRef.current === startTradeRevision &&
          !(tradeNameUserEditedRef.current && Boolean(tradeNameRef.current.trim()));

        if (canUpdateCorporateName) {
          corporateNameRef.current = razao;
          setCompCorporateName(razao);
        }
        if (canUpdateTradeName) {
          tradeNameRef.current = fantasia;
          setCompTradeName(fantasia);
        }

        setCompIe(data.stateRegistration || 'ISENTO');
        if (data.phone) setCompPhone(data.phone);
        if (data.whatsapp || data.phone) setCompWhatsapp(data.whatsapp || data.phone);
        if (data.email) setCompEmail(data.email);
        if (data.street) setCompStreet(data.street);
        if (data.number) setCompNumber(data.number);
        if (data.complement) setCompComplement(data.complement);
        if (data.neighborhood) setCompNeighborhood(data.neighborhood);
        if (data.city) setCompCity(data.city);
        if (data.state) setCompState(data.state);
        if (data.cep) setCompCep(data.cep);
        setCnpjFeedback({ type: 'success', message: 'Dados da empresa importados com sucesso!' });
      } else {
        setCnpjFeedback({ type: 'error', message: 'Empresa não encontrada para este CNPJ.' });
      }
    } catch (e: any) {
      if (!isCurrentLookupActive(requestSession, requestSeq)) return;
      setCnpjFeedback({ type: 'error', message: e.message || 'Erro ao consultar CNPJ.' });
    } finally {
      if (isCurrentLookupActive(requestSession, requestSeq)) {
        setIsSearchingCnpj(false);
      }
    }
  };

  // Salvar Empresa
  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!compCorporateName.trim()) {
      alert('Por favor, informe a Razão Social da empresa.');
      return;
    }

    const selectedPl = plans.find(p => p.id === compPlanId);
    const planNameVal = selectedPl ? selectedPl.name : '';

    const payload: Partial<Company> = {
      cnpj: compCnpj,
      corporateName: compCorporateName,
      tradeName: compTradeName || compCorporateName,
      stateRegistration: compIe,
      municipalRegistration: compIm,
      contactName: compContactName || 'Responsável',
      contactRole: compContactRole,
      contactPhone: compPhone,
      contactWhatsapp: compWhatsapp,
      contactEmail: compEmail,
      street: compStreet,
      number: compNumber,
      complement: compComplement,
      neighborhood: compNeighborhood,
      city: compCity,
      state: compState,
      cep: compCep,
      planId: compPlanId || undefined,
      planName: planNameVal,
      planStatus: compPlanStatus,
      planValue: Number(compPlanValue || 0),
      billingDay: Number(compBillingDay || 10),
      contractStartDate: compContractStartDate,
      contractEndDate: compContractEndDate,
      notes: compNotes
    };

    try {
      if (editingCompany) {
        const updated = await api.updateCompany(editingCompany.id, payload);
        onSaved(updated, true);
      } else {
        const created = await api.createCompany(payload);
        onSaved(created, false);
      }
      onClose();
    } catch (err: any) {
      alert(`Erro ao salvar empresa: ${err.message || 'Falha na requisição'}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-400" />
            <span>{editingCompany ? 'Editar Cadastro da Empresa' : 'Cadastrar Nova Empresa (B2B)'}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSaveCompany} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
          {/* CNPJ com Busca Automática */}
          <div>
            <label className="text-slate-300 font-bold block mb-1">
              CNPJ da Empresa <span className="text-blue-400">(Preencha para buscar dados automaticamente na Receita)</span>
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={compCnpj}
                onChange={(e) => setCompCnpj(e.target.value)}
                onBlur={(e) => handleCnpjLookup(e.target.value, 'blur')}
                placeholder="00.000.000/0000-00"
                className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={() => handleCnpjLookup(compCnpj, 'button')}
                disabled={isSearchingCnpj}
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl transition"
              >
                {isSearchingCnpj ? 'Buscando...' : 'Buscar CNPJ'}
              </button>
            </div>
            {cnpjFeedback && (
              <p className={`text-[11px] mt-1 font-semibold ${cnpjFeedback.type === 'error' ? 'text-rose-400' : 'text-emerald-400'}`}>
                {cnpjFeedback.message}
              </p>
            )}
          </div>

          {/* Razão Social e Nome Fantasia */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-slate-300 font-bold block mb-1">Razão Social *</label>
              <input
                type="text"
                required
                value={compCorporateName}
                onChange={(e) => {
                  const val = e.target.value;
                  corporateNameRef.current = val;
                  corporateNameRevisionRef.current += 1;
                  corporateNameUserEditedRef.current = val.trim().length > 0;
                  setCompCorporateName(val);
                }}
                placeholder="Nome oficial da empresa"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Nome Fantasia</label>
              <input
                type="text"
                value={compTradeName}
                onChange={(e) => {
                  const val = e.target.value;
                  tradeNameRef.current = val;
                  tradeNameRevisionRef.current += 1;
                  tradeNameUserEditedRef.current = val.trim().length > 0;
                  setCompTradeName(val);
                }}
                placeholder="Nome comercial / Fantasia"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {/* Contato Principal na Empresa */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-950/70 p-3 rounded-xl border border-slate-800">
            <div>
              <label className="text-slate-300 font-bold block mb-1">Responsável / Contato *</label>
              <input
                type="text"
                value={compContactName}
                onChange={(e) => setCompContactName(e.target.value)}
                placeholder="Nome do gestor de TI ou diretor"
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Cargo / Departamento</label>
              <input
                type="text"
                value={compContactRole}
                onChange={(e) => setCompContactRole(e.target.value)}
                placeholder="Ex: Gerente de TI, Administrativo"
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">WhatsApp / Celular</label>
              <input
                type="text"
                value={compWhatsapp}
                onChange={(e) => setCompWhatsapp(e.target.value)}
                placeholder="(00) 00000-0000"
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Email Corporativo</label>
              <input
                type="email"
                value={compEmail}
                onChange={(e) => setCompEmail(e.target.value)}
                placeholder="contato@empresa.com.br"
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {/* Plano Contratado, Status e Vencimento */}
          <div className="bg-slate-950/70 p-3 rounded-xl border border-slate-800 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="text-slate-300 font-bold block mb-1">Plano de Manutenção</label>
                <select
                  aria-label="Plano de Manutenção"
                  value={compPlanId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setCompPlanId(pid);
                    const pl = plans.find(p => p.id === pid);
                    if (pl) setCompPlanValue(pl.monthlyFee);
                  }}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
                >
                  <option value="">Sem plano vinculado</option>
                  {plans.map(p => (
                    <option key={p.id} value={p.id}>{p.name} (R$ {p.monthlyFee})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Status do Contrato</label>
                <select
                  aria-label="Status do Contrato"
                  data-testid="company-plan-status-select"
                  value={compPlanStatus}
                  onChange={(e) =>
                    setCompPlanStatus(
                      e.target.value as 'ativo' | 'suspenso' | 'cancelado' | 'em_negociacao'
                    )
                  }
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
                >
                  <option value="ativo">Contrato Ativo</option>
                  <option value="em_negociacao">Em Negociação</option>
                  <option value="suspenso">Suspenso</option>
                  <option value="cancelado">Cancelado</option>
                </select>
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Valor Acordado (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  aria-label="Valor Acordado"
                  value={compPlanValue}
                  onChange={(e) => setCompPlanValue(Number(e.target.value))}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-emerald-400 font-mono font-bold focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-slate-300 font-bold block mb-1">Dia do Vencimento</label>
                <input
                  type="number"
                  min="1"
                  max="31"
                  aria-label="Dia do Vencimento"
                  value={compBillingDay}
                  onChange={(e) => setCompBillingDay(Number(e.target.value))}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {editingCompany && editingCompany.active === false && (
              <p
                data-testid="company-inactive-mrr-notice"
                className="text-[11px] text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-lg px-2.5 py-1.5"
              >
                Cadastro da empresa está inativo: alterações no contrato não são contabilizadas na Receita Mensal Recorrente (MRR) enquanto o cadastro permanecer inativo.
              </p>
            )}
          </div>

          {/* Endereço */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="text-slate-300 font-bold block mb-1">Endereço / Rua</label>
              <input
                type="text"
                value={compStreet}
                onChange={(e) => setCompStreet(e.target.value)}
                placeholder="Rua, Avenida..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Número</label>
              <input
                type="text"
                value={compNumber}
                onChange={(e) => setCompNumber(e.target.value)}
                placeholder="123 ou S/N"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Bairro</label>
              <input
                type="text"
                value={compNeighborhood}
                onChange={(e) => setCompNeighborhood(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">Cidade</label>
              <input
                type="text"
                value={compCity}
                onChange={(e) => setCompCity(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-slate-300 font-bold block mb-1">UF / Estado</label>
              <input
                type="text"
                value={compState}
                onChange={(e) => setCompState(e.target.value)}
                maxLength={2}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white uppercase focus:outline-none focus:border-blue-500"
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
              className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold shadow-lg shadow-blue-600/30"
            >
              {editingCompany ? 'Salvar Alterações' : 'Cadastrar Empresa'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
