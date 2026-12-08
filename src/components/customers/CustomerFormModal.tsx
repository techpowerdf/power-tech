import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Users,
  Building2,
  User,
  Search,
  Loader2,
  CheckCircle,
  AlertCircle,
  AlertTriangle,
  MapPin,
  X,
  ExternalLink
} from 'lucide-react';
import { Customer } from '../../types';
import {
  lookupCNPJDetailed,
  formatCNPJ,
  cleanDigits,
  cleanCnpj,
  isCnpjLike
} from '../../services/cnpj';
import {
  CepLookupData,
  CustomerPersonType,
  DuplicateMatchReason,
  findPotentialCustomerDuplicates,
  formatCep,
  formatCpf,
  formatCustomerDocumentDisplay,
  lookupCep,
  resolveCustomerPersonType,
  validateCustomerDocument
} from './customerHelpers';

interface CustomerFormModalProps {
  isOpen: boolean;
  editingCustomer: Customer | null;
  customers: Customer[];
  onClose: () => void;
  onSave: (customerData: Partial<Customer>) => Promise<any>;
  onSelectExistingCustomer?: (customer: Customer) => void;
}

const DUPLICATE_REASON_LABEL: Record<DuplicateMatchReason, string> = {
  cpf: 'Mesmo CPF',
  cnpj: 'Mesmo CNPJ',
  phone: 'Mesmo Telefone',
  whatsapp: 'Mesmo WhatsApp'
};

export const CustomerFormModal: React.FC<CustomerFormModalProps> = ({
  isOpen,
  editingCustomer,
  customers,
  onClose,
  onSave,
  onSelectExistingCustomer
}) => {
  const [personType, setPersonType] = useState<CustomerPersonType>('pf');
  const [name, setName] = useState<string>('');
  const [tradeName, setTradeName] = useState<string>('');
  const [document, setDocument] = useState<string>('');
  const [stateRegistration, setStateRegistration] = useState<string>('');
  const [status, setStatus] = useState<string>('');
  const [openingDate, setOpeningDate] = useState<string>('');
  const [cnae, setCnae] = useState<string>('');
  const [legalNature, setLegalNature] = useState<string>('');
  const [porte, setPorte] = useState<string>('');
  const [simplesNacional, setSimplesNacional] = useState<string>('');
  const [partners, setPartners] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [whatsapp, setWhatsapp] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [cep, setCep] = useState<string>('');
  const [street, setStreet] = useState<string>('');
  const [number, setNumber] = useState<string>('');
  const [complement, setComplement] = useState<string>('');
  const [neighborhood, setNeighborhood] = useState<string>('');
  const [city, setCity] = useState<string>('');
  const [state, setState] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  const [isSearchingCnpj, setIsSearchingCnpj] = useState<boolean>(false);
  const [cnpjFeedback, setCnpjFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  const [isSearchingCep, setIsSearchingCep] = useState<boolean>(false);
  const [cepFeedback, setCepFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [pendingCepAddress, setPendingCepAddress] = useState<CepLookupData | null>(null);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmDuplicateOverride, setConfirmDuplicateOverride] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const lastAutoCepRef = useRef<string>('');
  const lastAutoCnpjRef = useRef<string>('');
  const modalSessionRef = useRef<number>(0);

  // Inicializa campos ao abrir ou trocar registro
  useEffect(() => {
    if (!isOpen) return;
    modalSessionRef.current += 1;
    setValidationError(null);
    setConfirmDuplicateOverride(false);
    setIsSaving(false);
    setIsSearchingCnpj(false);
    setCnpjFeedback(null);
    setIsSearchingCep(false);
    setCepFeedback(null);
    setPendingCepAddress(null);

    if (editingCustomer) {
      const resolvedType = resolveCustomerPersonType(editingCustomer);
      setPersonType(resolvedType);
      setName(editingCustomer.name || '');
      setTradeName(editingCustomer.tradeName || '');
      setDocument(editingCustomer.document || '');
      setStateRegistration(editingCustomer.stateRegistration || '');
      setStatus(editingCustomer.status || '');
      setOpeningDate(editingCustomer.openingDate || '');
      setCnae(editingCustomer.cnae || '');
      setLegalNature(editingCustomer.legalNature || '');
      setPorte(editingCustomer.porte || '');
      setSimplesNacional(editingCustomer.simplesNacional || '');
      setPartners(editingCustomer.partners || '');
      setPhone(editingCustomer.phone || '');
      setWhatsapp(editingCustomer.whatsapp || '');
      setEmail(editingCustomer.email || '');
      setCep(editingCustomer.cep || '');
      setStreet(editingCustomer.street || '');
      setNumber(editingCustomer.number || '');
      setComplement(editingCustomer.complement || '');
      setNeighborhood(editingCustomer.neighborhood || '');
      setCity(editingCustomer.city || '');
      setState(editingCustomer.state || '');
      setNotes(editingCustomer.notes || '');
      lastAutoCepRef.current = cleanDigits(editingCustomer.cep);
      lastAutoCnpjRef.current = cleanCnpj(editingCustomer.document);
    } else {
      setPersonType('pf');
      setName('');
      setTradeName('');
      setDocument('');
      setStateRegistration('');
      setStatus('');
      setOpeningDate('');
      setCnae('');
      setLegalNature('');
      setPorte('');
      setSimplesNacional('');
      setPartners('');
      setPhone('');
      setWhatsapp('');
      setEmail('');
      setCep('');
      setStreet('');
      setNumber('');
      setComplement('');
      setNeighborhood('');
      setCity('');
      setState('');
      setNotes('');
      lastAutoCepRef.current = '';
      lastAutoCnpjRef.current = '';
    }
  }, [isOpen, editingCustomer]);

  // Fechar modal com ESC
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSaving, onClose]);

  const potentialDuplicates = useMemo(() => {
    if (!isOpen) return [];
    return findPotentialCustomerDuplicates(customers, {
      document,
      phone,
      whatsapp,
      excludeId: editingCustomer?.id
    });
  }, [isOpen, customers, document, phone, whatsapp, editingCustomer]);

  // Resetar confirmação de duplicidade se os identificadores mudarem
  useEffect(() => {
    setConfirmDuplicateOverride(false);
  }, [document, phone, whatsapp]);

  const performCnpjLookup = async (cnpjValue: string) => {
    const clean = cleanCnpj(cnpjValue);
    if (!clean) return;
    const session = modalSessionRef.current;

    setIsSearchingCnpj(true);
    setCnpjFeedback({ type: 'info', message: 'Validando e consultando dados do CNPJ...' });

    try {
      const result = await lookupCNPJDetailed(clean);
      if (modalSessionRef.current !== session) return;

      if (result.status === 'success' && result.data && (result.data.name || result.data.razaoSocial)) {
        const data = result.data;
        setPersonType('pj');
        setName(data.razaoSocial || data.name);
        setTradeName(data.nomeFantasia || data.razaoSocial || data.name);
        setStateRegistration(data.stateRegistration || 'ISENTO');
        setStatus(data.status || 'ATIVA');
        if (data.openingDate) setOpeningDate(data.openingDate);
        if (data.cnae) setCnae(data.cnae);
        if (data.legalNature) setLegalNature(data.legalNature);
        if (data.porte) setPorte(data.porte);
        if (data.simplesNacional) setSimplesNacional(data.simplesNacional);
        if (data.partners) setPartners(data.partners);
        if (data.phone) setPhone(data.phone);
        if (data.whatsapp || data.phone) setWhatsapp(data.whatsapp || data.phone);
        if (data.email) setEmail(data.email);
        if (data.street) setStreet(data.street);
        setNumber(data.number || 'S/N');
        if (data.complement) setComplement(data.complement);
        if (data.neighborhood) setNeighborhood(data.neighborhood);
        if (data.city) setCity(data.city);
        if (data.state) setState(data.state);
        if (data.cep) {
          setCep(data.cep);
          lastAutoCepRef.current = cleanDigits(data.cep);
        }
        if (data.status) {
          setNotes((prev) => {
            const tag = `SITUAÇÃO RECEITA: ${data.status}`;
            if (prev.includes(tag)) return prev;
            return prev ? `${prev} | ${tag}` : tag;
          });
        }
        setCnpjFeedback({
          type: 'success',
          message: `Dados da empresa carregados com sucesso: ${data.nomeFantasia || data.razaoSocial || data.name}`
        });
      } else if (result.status === 'invalid_cnpj') {
        setCnpjFeedback({
          type: 'error',
          message: result.message
        });
      } else {
        setCnpjFeedback({
          type: 'info',
          message: result.message
        });
      }
    } catch {
      if (modalSessionRef.current !== session) return;
      setCnpjFeedback({
        type: 'info',
        message: 'Consulta externa indisponível no momento. Preencha os dados manualmente.'
      });
    } finally {
      if (modalSessionRef.current === session) {
        setIsSearchingCnpj(false);
      }
    }
  };

  const applyCepAddress = (data: CepLookupData, overwriteAll: boolean) => {
    setCep(data.cep || cep);
    if (overwriteAll || !street.trim()) setStreet(data.street);
    if (overwriteAll || !neighborhood.trim()) setNeighborhood(data.neighborhood);
    if (overwriteAll || !city.trim()) setCity(data.city);
    if (overwriteAll || !state.trim()) setState(data.state);
    if (data.complement && (overwriteAll || !complement.trim())) {
      setComplement(data.complement);
    }
    setPendingCepAddress(null);
  };

  const performCepLookup = async (rawCep: string, forceApply = false) => {
    const digits = cleanDigits(rawCep);
    if (digits.length !== 8) {
      setCepFeedback({
        type: 'error',
        message: 'Informe um CEP com 8 dígitos para buscar o endereço.'
      });
      return;
    }

    const session = modalSessionRef.current;
    setIsSearchingCep(true);
    setPendingCepAddress(null);
    setCepFeedback({ type: 'info', message: 'Consultando CEP no ViaCEP...' });

    const result = await lookupCep(digits);
    if (modalSessionRef.current !== session) return;
    setIsSearchingCep(false);

    if (result.status === 'success' && result.data) {
      const data = result.data;
      const hasManualAddress =
        Boolean(street.trim()) ||
        Boolean(neighborhood.trim()) ||
        Boolean(city.trim()) ||
        Boolean(state.trim());

      const differsFromCurrent =
        (street.trim() && data.street && street.trim().toUpperCase() !== data.street) ||
        (neighborhood.trim() && data.neighborhood && neighborhood.trim().toUpperCase() !== data.neighborhood) ||
        (city.trim() && data.city && city.trim().toUpperCase() !== data.city);

      if (!hasManualAddress || forceApply || !differsFromCurrent) {
        applyCepAddress(data, true);
        setCepFeedback({
          type: 'success',
          message: `Endereço carregado: ${[data.street, data.neighborhood, data.city].filter(Boolean).join(', ')}/${data.state}.`
        });
      } else {
        setPendingCepAddress(data);
        setCepFeedback({
          type: 'info',
          message: 'CEP encontrado. Confirme se deseja substituir os dados de endereço já digitados.'
        });
      }
    } else if (result.status === 'invalid_cep') {
      setCepFeedback({ type: 'error', message: result.message });
    } else {
      setCepFeedback({ type: 'info', message: result.message });
    }
  };

  const handleDocumentChange = (value: string) => {
    setValidationError(null);
    const cleanedAlnum = cleanCnpj(value);
    const digitsOnly = cleanDigits(value);
    const hasLetters = /[A-Z]/.test(cleanedAlnum);

    if (personType === 'pj' || hasLetters || digitsOnly.length > 11) {
      if (hasLetters || cleanedAlnum.length === 14) {
        setPersonType('pj');
      }
      setDocument(formatCNPJ(value));
    } else {
      setDocument(formatCpf(value));
    }

    if (cleanedAlnum.length > 14) {
      setCnpjFeedback({
        type: 'error',
        message: `CNPJ inválido: deve conter exatamente 14 caracteres (informado: ${cleanedAlnum.length}).`
      });
      return;
    }

    if (isCnpjLike(cleanedAlnum)) {
      if (lastAutoCnpjRef.current !== cleanedAlnum) {
        lastAutoCnpjRef.current = cleanedAlnum;
        performCnpjLookup(cleanedAlnum);
      }
    } else {
      lastAutoCnpjRef.current = '';
      setCnpjFeedback(null);
    }
  };

  const handleCepChange = (value: string) => {
    const formatted = formatCep(value);
    setCep(formatted);
    setPendingCepAddress(null);
    const digits = cleanDigits(formatted);
    if (digits.length === 8 && digits !== lastAutoCepRef.current) {
      lastAutoCepRef.current = digits;
      performCepLookup(digits, false);
    } else if (digits.length < 8) {
      lastAutoCepRef.current = '';
      setCepFeedback(null);
    }
  };

  const handlePersonTypeSwitch = (nextType: CustomerPersonType) => {
    setPersonType(nextType);
    setValidationError(null);
    setCnpjFeedback(null);
    if (document.trim()) {
      const alnum = cleanCnpj(document);
      if (nextType === 'pf' && !/[A-Z]/.test(alnum) && cleanDigits(document).length <= 11) {
        setDocument(formatCpf(document));
      } else if (nextType === 'pj') {
        setDocument(formatCNPJ(document));
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (!name.trim()) {
      setValidationError(
        personType === 'pj'
          ? 'Informe a Razão Social do cliente.'
          : 'Informe o nome completo do cliente.'
      );
      return;
    }

    // Validação matemática de CPF ou CNPJ (vazio continua permitido)
    const docCheck = validateCustomerDocument(document, personType);
    if (!docCheck.valid) {
      setValidationError(docCheck.error || 'Documento informado é inválido.');
      return;
    }

    // Aviso de possível duplicidade para novos cadastros (ou edição que alterou chave para outra já existente)
    if (potentialDuplicates.length > 0 && !confirmDuplicateOverride) {
      setValidationError(
        'Possível cliente duplicado detectado abaixo. Abra o cadastro existente ou marque a confirmação para salvar um novo registro.'
      );
      return;
    }

    setIsSaving(true);
    try {
      await onSave({
        ...(editingCustomer ? { id: editingCustomer.id } : {}),
        personType,
        name: name.trim().toUpperCase(),
        tradeName: personType === 'pj' ? tradeName.trim().toUpperCase() : '',
        document: docCheck.formatted.toUpperCase(),
        stateRegistration: personType === 'pj' ? stateRegistration.trim().toUpperCase() : '',
        status: personType === 'pj' ? status.trim().toUpperCase() : '',
        openingDate: personType === 'pj' ? openingDate.trim().toUpperCase() : '',
        cnae: personType === 'pj' ? cnae.trim().toUpperCase() : '',
        legalNature: personType === 'pj' ? legalNature.trim().toUpperCase() : '',
        porte: personType === 'pj' ? porte.trim().toUpperCase() : '',
        simplesNacional: personType === 'pj' ? simplesNacional.trim().toUpperCase() : '',
        partners: personType === 'pj' ? partners.trim().toUpperCase() : '',
        phone: phone.trim(),
        whatsapp: (whatsapp || phone).trim(),
        email: email.trim().toLowerCase(),
        street: street.trim().toUpperCase(),
        number: number.trim().toUpperCase(),
        complement: complement.trim().toUpperCase(),
        neighborhood: neighborhood.trim().toUpperCase(),
        city: city.trim().toUpperCase(),
        state: state.trim().toUpperCase(),
        cep: cep.trim().toUpperCase(),
        notes: notes.trim().toUpperCase()
      });
      onClose();
    } catch (err: any) {
      setValidationError(err?.message || 'Erro ao salvar cliente. Verifique os dados informados.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const isPj = personType === 'pj';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col my-auto">
        {/* Cabeçalho do Modal */}
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30">
              {isPj ? <Building2 className="w-5 h-5" /> : <Users className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                {editingCustomer ? 'Editar Cliente' : 'Novo Cliente'}
              </h3>
              <p className="text-[11px] text-slate-400">
                {isPj
                  ? 'Pessoa Jurídica (Empresa / CNPJ — numérico ou alfanumérico)'
                  : 'Pessoa Física (Consumidor / CPF opcional para atendimento rápido)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition"
            aria-label="Fechar janela"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Seleção Explícita PF / PJ */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-950/80 border border-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => handlePersonTypeSwitch('pf')}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition ${
                !isPj
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                  : 'text-slate-300 hover:text-white hover:bg-slate-500/15'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              <span>Pessoa Física (PF)</span>
            </button>

            <button
              type="button"
              onClick={() => handlePersonTypeSwitch('pj')}
              className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition ${
                isPj
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                  : 'text-slate-300 hover:text-white hover:bg-slate-500/15'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Pessoa Jurídica (PJ)</span>
            </button>
          </div>

          {/* Bloco Documento + Receita */}
          <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-xs font-bold text-blue-400 flex items-center gap-1.5 uppercase tracking-wide">
                {isPj ? <Building2 className="w-4 h-4" /> : <User className="w-4 h-4" />}
                <span>{isPj ? 'CNPJ da Empresa (Opcional)' : 'CPF do Cliente (Opcional)'}</span>
              </label>

              {(isPj || isCnpjLike(document)) && (
                <button
                  type="button"
                  onClick={() => performCnpjLookup(document)}
                  disabled={isSearchingCnpj || !document.trim()}
                  className="text-xs text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1 bg-blue-500/10 hover:bg-blue-500/20 px-2.5 py-1 rounded-lg transition disabled:opacity-50"
                >
                  {isSearchingCnpj ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  <span>{isSearchingCnpj ? 'Consultando...' : 'Consultar Dados na Receita'}</span>
                </button>
              )}
            </div>

            <div className="relative">
              <input
                type="text"
                value={document}
                onChange={(e) => handleDocumentChange(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-xs text-white pr-10 font-mono tracking-wider focus:outline-none focus:border-blue-500"
                placeholder={
                  isPj
                    ? 'Digite o CNPJ (14 caracteres — numérico ou alfanumérico)'
                    : 'Digite o CPF (11 dígitos) ou deixe em branco no cadastro rápido'
                }
                autoFocus
              />
              {isSearchingCnpj && (
                <div className="absolute right-3 top-1/2 -translate-y-1/2">
                  <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
                </div>
              )}
            </div>

            {cnpjFeedback && (
              <div
                className={`text-xs flex items-center gap-2 font-medium px-3 py-2 rounded-lg border ${
                  cnpjFeedback.type === 'success'
                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                    : cnpjFeedback.type === 'error'
                    ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                    : 'bg-blue-500/10 text-blue-400 border-blue-500/30'
                }`}
              >
                {cnpjFeedback.type === 'success' && (
                  <CheckCircle className="w-4 h-4 shrink-0 text-emerald-400" />
                )}
                {cnpjFeedback.type === 'error' && (
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
                )}
                {cnpjFeedback.type === 'info' && (
                  <Loader2 className="w-4 h-4 shrink-0 animate-spin text-blue-400" />
                )}
                <span>{cnpjFeedback.message}</span>
              </div>
            )}
          </div>

          {/* Alerta de Possível Duplicidade */}
          {potentialDuplicates.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/40 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <strong className="text-amber-400 block font-bold">
                    Possível cliente duplicado encontrado ({potentialDuplicates.length})
                  </strong>
                  <span className="text-slate-300 text-[11px]">
                    Já existe cadastro com o mesmo documento ou telefone/WhatsApp. Verifique antes de criar outro registro.
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                {potentialDuplicates.map(({ customer: dup, reasons }) => (
                  <div
                    key={dup.id}
                    className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <strong className="text-white truncate">{dup.name}</strong>
                        {reasons.map((r) => (
                          <span
                            key={r}
                            className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30"
                          >
                            {DUPLICATE_REASON_LABEL[r]}
                          </span>
                        ))}
                      </div>
                      <span className="text-[11px] text-slate-400 block mt-0.5">
                        {dup.document ? `${formatCustomerDocumentDisplay(dup.document)} • ` : ''}
                        {dup.whatsapp || dup.phone || 'Sem telefone'}
                      </span>
                    </div>

                    {onSelectExistingCustomer && (
                      <button
                        type="button"
                        onClick={() => onSelectExistingCustomer(dup)}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 text-blue-400 border border-blue-500/30 font-semibold text-[11px] flex items-center gap-1 shrink-0 transition"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Abrir cadastro</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <label className="flex items-center gap-2 text-[11px] text-amber-400 font-medium cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={confirmDuplicateOverride}
                  onChange={(e) => setConfirmDuplicateOverride(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950 text-blue-600 focus:ring-0"
                />
                <span>Confirmo que não se trata de duplicidade e desejo salvar como cadastro separado</span>
              </label>
            </div>
          )}

          {/* Bloco Identificação */}
          {isPj ? (
            <div className="space-y-3 bg-slate-950/80 p-3.5 rounded-xl border border-slate-800">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wide block">
                Identificação & Dados Empresariais
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-300 font-semibold block mb-1">
                    Razão Social / Nome Empresarial *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500 uppercase font-semibold"
                    placeholder="Razão Social completa"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-300 font-semibold block mb-1">
                    Nome Fantasia
                  </label>
                  <input
                    type="text"
                    value={tradeName}
                    onChange={(e) => setTradeName(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500 uppercase"
                    placeholder="Nome Comercial da Empresa"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Inscrição Estadual (IE)
                  </label>
                  <input
                    type="text"
                    value={stateRegistration}
                    onChange={(e) => setStateRegistration(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono uppercase"
                    placeholder="Isento ou Nº Estadual"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Situação Cadastral
                  </label>
                  <input
                    type="text"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-emerald-400 font-bold uppercase"
                    placeholder="Ex: ATIVA"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Data de Abertura
                  </label>
                  <input
                    type="text"
                    value={openingDate}
                    onChange={(e) => setOpeningDate(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                    placeholder="DD/MM/AAAA"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    CNAE Principal
                  </label>
                  <input
                    type="text"
                    value={cnae}
                    onChange={(e) => setCnae(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                    placeholder="Código e Descrição da Atividade"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Natureza Jurídica
                  </label>
                  <input
                    type="text"
                    value={legalNature}
                    onChange={(e) => setLegalNature(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                    placeholder="Ex: Sociedade Empresária Limitada"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Porte</label>
                  <input
                    type="text"
                    value={porte}
                    onChange={(e) => setPorte(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                    placeholder="Ex: ME, EPP, DEMAIS"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Simples Nacional
                  </label>
                  <input
                    type="text"
                    value={simplesNacional}
                    onChange={(e) => setSimplesNacional(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                    placeholder="SIM / NÃO OPTANTE"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Sócios / Administradores (QSA)
                </label>
                <input
                  type="text"
                  value={partners}
                  onChange={(e) => setPartners(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-300 uppercase"
                  placeholder="Sócios ou representantes"
                />
              </div>
            </div>
          ) : (
            <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 space-y-2">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wide block">
                Identificação
              </span>
              <div>
                <label className="text-[11px] text-slate-300 font-semibold block mb-1">
                  Nome Completo do Cliente *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-blue-500 uppercase font-semibold"
                  placeholder="Ex: Carlos Silva"
                />
              </div>
            </div>
          )}

          {/* Bloco Contatos */}
          <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 space-y-2.5">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wide block">
              Contatos
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Telefone Fixo / Comercial
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                  placeholder="(61) 3333-4444"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  WhatsApp / Celular
                </label>
                <input
                  type="text"
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                  placeholder="(61) 99999-8888"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  {isPj ? 'E-mail Corporativo' : 'E-mail'}
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                  placeholder="cliente@email.com"
                />
              </div>
            </div>
          </div>

          {/* Bloco Endereço com ViaCEP */}
          <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wide flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-blue-400" />
                <span>Endereço Cadastral (Opcional)</span>
              </span>
              <button
                type="button"
                onClick={() => performCepLookup(cep, false)}
                disabled={isSearchingCep || cleanDigits(cep).length !== 8}
                className="text-[11px] text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1 bg-blue-500/10 hover:bg-blue-500/20 px-2.5 py-1 rounded-lg transition disabled:opacity-50"
              >
                {isSearchingCep ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Search className="w-3 h-3" />
                )}
                <span>{isSearchingCep ? 'Buscando CEP...' : 'Buscar CEP'}</span>
              </button>
            </div>

            {cepFeedback && (
              <div
                className={`text-[11px] px-3 py-2 rounded-lg border flex flex-col gap-2 ${
                  cepFeedback.type === 'success'
                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                    : cepFeedback.type === 'error'
                    ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                    : 'bg-blue-500/10 text-blue-400 border-blue-500/30'
                }`}
              >
                <span>{cepFeedback.message}</span>
                {pendingCepAddress && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        applyCepAddress(pendingCepAddress, true);
                        setCepFeedback({
                          type: 'success',
                          message: 'Endereço atualizado pelos dados do CEP.'
                        });
                      }}
                      className="px-2.5 py-1 rounded-md bg-blue-600 text-white font-semibold text-[11px] hover:bg-blue-500 transition"
                    >
                      Aplicar endereço encontrado
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingCepAddress(null);
                        setCepFeedback(null);
                      }}
                      className="px-2.5 py-1 rounded-md bg-slate-800 text-slate-300 font-semibold text-[11px] hover:bg-slate-700 transition"
                    >
                      Manter endereço digitado
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 sm:gap-3">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">CEP</label>
                <input
                  type="text"
                  value={cep}
                  onChange={(e) => handleCepChange(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                  placeholder="00000-000"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="text-[11px] text-slate-400 block mb-1">
                  Rua / Logradouro
                </label>
                <input
                  type="text"
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                  placeholder="Ex: Quadra / Rua / Avenida"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Número</label>
                <input
                  type="text"
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                  placeholder="Nº ou S/N"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Complemento
                </label>
                <input
                  type="text"
                  value={complement}
                  onChange={(e) => setComplement(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                  placeholder="Sala, Apto, Bloco..."
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Bairro</label>
                <input
                  type="text"
                  value={neighborhood}
                  onChange={(e) => setNeighborhood(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                  placeholder="Bairro"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
              <div className="sm:col-span-2">
                <label className="text-[11px] text-slate-400 block mb-1">
                  Cidade / Município
                </label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
                  placeholder="Cidade"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Estado (UF)
                </label>
                <input
                  type="text"
                  maxLength={2}
                  value={state}
                  onChange={(e) => setState(e.target.value.toUpperCase())}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase text-center font-bold"
                  placeholder="UF"
                />
              </div>
            </div>
          </div>

          {/* Bloco Observações */}
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">
              Observações Internas do Cliente
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white uppercase"
              placeholder="Ex: Preferência de contato por WhatsApp..."
            />
          </div>

          {validationError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-400 flex items-center gap-2 font-medium">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          {/* Rodapé de Ações */}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2 border-t border-slate-800 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="w-full sm:w-auto px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-lg transition text-center"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="w-full sm:w-auto px-6 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-lg shadow-md shadow-blue-600/30 transition text-center flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isSaving ? 'Salvando...' : 'Salvar Cliente'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
