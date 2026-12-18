import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Cpu,
  Plus,
  Search,
  Edit,
  Trash2,
  X,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Receipt,
  ArrowUpDown,
  Lock
} from 'lucide-react';
import { ServiceItem } from '../types';
import { generateClientRequestId, formatStockApiError } from '../services/api';
import { WarrantySelect } from '../components/WarrantySelect';
import { formatWarrantyLabel } from '../utils/warrantyHelpers';
import { AdminPasswordModal, useAdminPasswordModal } from '../components/AdminPasswordModal';
import {
  SERVICE_CATEGORIES,
  formatServiceCategoryLabel,
  buildServiceSavePayload
} from '../utils/productFormHelpers';

interface ServicesViewProps {
  services: ServiceItem[];
  canViewReports?: boolean;
  canManageServices?: boolean;
  hideRevenue?: boolean;
  onSaveService: (service: Partial<ServiceItem> & { clientRequestId?: string }) => Promise<ServiceItem | void>;
  onDeleteService: (id: string, adminPassword?: string) => Promise<void>;
}

type ServiceSortOption =
  | 'padrao'
  | 'nome_asc'
  | 'codigo_asc'
  | 'preco_asc'
  | 'preco_desc'
  | 'garantia_desc';

function hasAnyFiscalInfo(service: ServiceItem): boolean {
  return Boolean(
    (service.serviceCode && service.serviceCode.trim() !== '') ||
      (service.cnae && service.cnae.trim() !== '') ||
      (service.municipalTaxCode && service.municipalTaxCode.trim() !== '') ||
      (service.issRate !== undefined && service.issRate !== null) ||
      Boolean(service.issRetention)
  );
}

function hasCompleteFiscalInfo(service: ServiceItem): boolean {
  return Boolean(
    service.serviceCode &&
      service.serviceCode.trim() !== '' &&
      service.cnae &&
      service.cnae.trim() !== '' &&
      service.municipalTaxCode &&
      service.municipalTaxCode.trim() !== '' &&
      service.issRate !== undefined &&
      service.issRate !== null
  );
}

export const ServicesView: React.FC<ServicesViewProps> = ({
  services,
  canViewReports = true,
  canManageServices = true,
  hideRevenue = false,
  onSaveService,
  onDeleteService
}) => {
  const { requestConfirmation: requestAdminConfirmation, modalProps: adminModalProps } = useAdminPasswordModal();

  // Manter a ordem dos hooks iniciais compatível com os mocks de teste de renderização
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingService, setEditingService] = useState<ServiceItem | null>(null);
  const [costPrice, setCostPrice] = useState<number>(0);
  const [price, setPrice] = useState<number>(100);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('todas');
  const [zeroPriceOnly, setZeroPriceOnly] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<ServiceSortOption>('padrao');

  const isSubmittingRef = useRef<boolean>(false);
  const requestKeyRef = useRef<string>(generateClientRequestId('srv-view'));

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isModalOpen && !isSubmittingRef.current) {
        setIsModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen]);

  const [code, setCode] = useState<string>('');
  const [name, setName] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [category, setCategory] = useState<ServiceItem['category']>('formatacao');
  const [estimatedHours, setEstimatedHours] = useState<number>(2);
  const [defaultWarrantyDays, setDefaultWarrantyDays] = useState<number>(90);
  const [serviceCode, setServiceCode] = useState<string>('');
  const [cnae, setCnae] = useState<string>('');
  const [issRate, setIssRate] = useState<string>('');
  const [issRetention, setIssRetention] = useState<boolean>(false);
  const [municipalTaxCode, setMunicipalTaxCode] = useState<string>('');

  const metrics = useMemo(() => {
    const totalServices = services.length;
    const activeServices = services.filter((s) => (s as any)?.isActive !== false).length;
    const usedCategoriesCount = new Set(services.map((s) => s.category).filter(Boolean)).size;
    const zeroPriceCount = services.filter((s) => Number(s.price) === 0).length;
    const withFiscalCount = services.filter(hasAnyFiscalInfo).length;
    const withMunicipalCodeCount = services.filter(
      (s) => Boolean(s.municipalTaxCode && s.municipalTaxCode.trim() !== '')
    ).length;

    return {
      totalServices,
      activeServices,
      usedCategoriesCount,
      zeroPriceCount,
      withFiscalCount,
      withMunicipalCodeCount
    };
  }, [services]);

  const openNewModal = () => {
    if (!canManageServices) return;
    setEditingService(null);
    setCode(`SRV${Date.now().toString().slice(-4)}`);
    setName('');
    setDescription('');
    setCategory('formatacao');
    setCostPrice(0);
    setPrice(120);
    setEstimatedHours(2);
    setDefaultWarrantyDays(90);
    setServiceCode('');
    setCnae('');
    setIssRate('');
    setIssRetention(false);
    setMunicipalTaxCode('');
    setFormError(null);
    setIsSubmitting(false);
    isSubmittingRef.current = false;
    requestKeyRef.current = generateClientRequestId('srv-view');
    setIsModalOpen(true);
  };

  const openEditModal = (s: ServiceItem) => {
    if (!canManageServices) return;
    setEditingService(s);
    setCode(s.code || '');
    setName(s.name || '');
    setDescription(s.description || '');
    setCategory(s.category || 'outro');
    setCostPrice(canViewReports && !hideRevenue ? Number(s.costPrice || 0) : 0);
    setPrice(Number(s.price));
    setEstimatedHours(Number(s.estimatedHours || 1));
    setDefaultWarrantyDays(s.defaultWarrantyDays !== undefined ? Number(s.defaultWarrantyDays) : 90);
    setServiceCode(s.serviceCode ?? '');
    setCnae(s.cnae ?? '');
    setIssRate(s.issRate !== undefined && s.issRate !== null ? String(s.issRate) : '');
    setIssRetention(Boolean(s.issRetention));
    setMunicipalTaxCode(s.municipalTaxCode ?? '');
    setFormError(null);
    setIsSubmitting(false);
    isSubmittingRef.current = false;
    requestKeyRef.current = generateClientRequestId('srv-view');
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current || isSubmitting || !canManageServices) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Informe o nome/descrição do serviço.');
      return;
    }
    if (!Number.isFinite(Number(price)) || Number(price) < 0) {
      setFormError('Informe um preço de venda válido maior ou igual a zero.');
      return;
    }
    if (issRate.trim() !== '') {
      const parsedIss = Number(issRate);
      if (!Number.isFinite(parsedIss) || parsedIss < 0 || parsedIss > 100) {
        setFormError('A alíquota de ISS deve estar entre 0% e 100%.');
        return;
      }
    }

    const canManageCost = canViewReports && !hideRevenue;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setFormError(null);

    try {
      const payload = buildServiceSavePayload({
        editingService,
        hideRevenue,
        canViewCost: canManageCost,
        clientRequestId: requestKeyRef.current,
        draft: {
          code: code.trim(),
          name: trimmedName,
          description,
          category,
          ...(canManageCost ? { costPrice: Number(costPrice || 0) } : {}),
          price: Number(price),
          estimatedHours: Number(estimatedHours),
          defaultWarrantyDays: Number(defaultWarrantyDays),
          serviceCode,
          cnae,
          issRate,
          issRetention,
          municipalTaxCode
        }
      });

      await onSaveService(payload);

      setIsModalOpen(false);
      setFeedbackBanner({
        type: 'success',
        message: editingService
          ? `Serviço "${trimmedName.toUpperCase()}" atualizado com sucesso.`
          : `Serviço "${trimmedName.toUpperCase()}" cadastrado com sucesso.`
      });
    } catch (err: any) {
      if (err?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        requestKeyRef.current = generateClientRequestId('srv-view');
      }
      setFormError(formatStockApiError(err, 'Erro ao salvar serviço.'));
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleDeleteClick = (s: ServiceItem) => {
    if (!canManageServices) return;
    setFeedbackBanner(null);
    requestAdminConfirmation({
      title: 'Excluir Serviço',
      itemDescription: `Serviço "${s.name}" (${s.code || 'S/N'})`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        try {
          await onDeleteService(s.id, adminPassword);
          setFeedbackBanner({
            type: 'success',
            message: `Serviço "${s.name}" excluído com sucesso.`
          });
        } catch (err: any) {
          setFeedbackBanner({
            type: 'error',
            message: formatStockApiError(err, 'Não foi possível excluir o serviço.')
          });
          throw err;
        }
      }
    });
  };

  const filteredServices = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const list = services.filter((s) => {
      const matchesCategory = selectedCategory === 'todas' || s.category === selectedCategory;
      if (!matchesCategory) return false;
      if (zeroPriceOnly && Number(s.price) !== 0) return false;
      if (!term) return true;
      return (
        (s.name || '').toLowerCase().includes(term) ||
        (s.code || '').toLowerCase().includes(term) ||
        (s.description || '').toLowerCase().includes(term) ||
        (s.serviceCode || '').toLowerCase().includes(term) ||
        (s.cnae || '').toLowerCase().includes(term) ||
        (s.municipalTaxCode || '').toLowerCase().includes(term)
      );
    });

    if (sortBy === 'padrao') return list;
    return [...list].sort((a, b) => {
      if (sortBy === 'nome_asc') return (a.name || '').localeCompare(b.name || '', 'pt-BR');
      if (sortBy === 'codigo_asc') return (a.code || '').localeCompare(b.code || '', 'pt-BR');
      if (sortBy === 'preco_asc') return Number(a.price || 0) - Number(b.price || 0);
      if (sortBy === 'preco_desc') return Number(b.price || 0) - Number(a.price || 0);
      if (sortBy === 'garantia_desc') {
        return Number(b.defaultWarrantyDays ?? 90) - Number(a.defaultWarrantyDays ?? 90);
      }
      return 0;
    });
  }, [services, searchTerm, selectedCategory, zeroPriceOnly, sortBy]);

  const hasActiveFilters =
    searchTerm.trim() !== '' ||
    selectedCategory !== 'todas' ||
    zeroPriceOnly ||
    sortBy !== 'padrao';

  const clearFilters = () => {
    setSearchTerm('');
    setSelectedCategory('todas');
    setZeroPriceOnly(false);
    setSortBy('padrao');
  };

  return (
    <div className="space-y-4">
      {/* Cabeçalho Profissional */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30 shrink-0">
            <Cpu className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl md:text-2xl font-black text-white tracking-tight">
                Mão de Obra & Serviços
              </h1>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/25">
                {metrics.totalServices} {metrics.totalServices === 1 ? 'serviço cadastrado' : 'serviços cadastrados'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Catálogo unificado de serviços técnicos, preços operacionais, garantia padrão e tributação NFS-e
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {canManageServices ? (
            <button
              type="button"
              onClick={openNewModal}
              className="w-full sm:w-auto h-10 flex items-center justify-center gap-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-lg shadow-blue-600/30 transition shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Cadastrar Mão de Obra</span>
            </button>
          ) : (
            <span className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-400 shrink-0">
              Somente consulta
            </span>
          )}
        </div>
      </div>

      {/* Indicadores Resumidos (KPIs) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 shadow-sm">
          <span className="text-[11px] font-semibold text-slate-400 block">Total de Serviços</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-black text-white">{metrics.totalServices}</span>
            <span className="text-[11px] text-emerald-400 font-semibold">{metrics.activeServices} ativos</span>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 shadow-sm">
          <span className="text-[11px] font-semibold text-slate-400 block">Categorias</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-black text-blue-400">{metrics.usedCategoriesCount}</span>
            <span className="text-[11px] text-slate-400">de {SERVICE_CATEGORIES.length} disponíveis</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setZeroPriceOnly((prev) => !prev)}
          className={`text-left rounded-xl p-3.5 border transition shadow-sm ${
            zeroPriceOnly
              ? 'bg-amber-500/15 border-amber-500/50'
              : 'bg-slate-900 border-slate-800 hover:border-slate-700'
          }`}
        >
          <span className="text-[11px] font-semibold text-slate-400 block">Cortesia / Preço Zero</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-black text-amber-400">{metrics.zeroPriceCount}</span>
            <span className="text-[11px] text-slate-400">
              {zeroPriceOnly ? 'Filtro ativo' : 'Clique para filtrar'}
            </span>
          </div>
        </button>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 shadow-sm">
          <span className="text-[11px] font-semibold text-slate-400 block">Dados Fiscais NFS-e</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-black text-purple-400">{metrics.withFiscalCount}</span>
            <span className="text-[11px] text-slate-400">
              {metrics.withMunicipalCodeCount} com cód. municipal
            </span>
          </div>
        </div>
      </div>

      {/* Feedback Operacional */}
      {feedbackBanner && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedbackBanner.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{feedbackBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="p-1 rounded hover:bg-black/20 shrink-0"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Barra de Pesquisa, Ordenação e Filtro por 6 Categorias */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-3 shadow-xl">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por nome, código, descrição ou código LC 116..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-9 bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-xl px-2.5 h-9 flex-1 sm:flex-initial">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as ServiceSortOption)}
                aria-label="Ordenar serviços"
                className="bg-transparent text-xs text-slate-200 focus:outline-none w-full"
              >
                <option value="padrao" className="bg-slate-900">Ordenação padrão</option>
                <option value="nome_asc" className="bg-slate-900">Nome (A–Z)</option>
                <option value="codigo_asc" className="bg-slate-900">Código (A–Z)</option>
                <option value="preco_asc" className="bg-slate-900">Menor preço</option>
                <option value="preco_desc" className="bg-slate-900">Maior preço</option>
                <option value="garantia_desc" className="bg-slate-900">Maior garantia</option>
              </select>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="h-9 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold shrink-0 transition"
              >
                Limpar filtros
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto sm:overflow-visible sm:flex-wrap pb-1 sm:pb-0">
          <button
            type="button"
            onClick={() => setSelectedCategory('todas')}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition shrink-0 ${
              selectedCategory === 'todas'
                ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                : 'text-slate-400 hover:text-white bg-slate-950 border border-slate-800/80'
            }`}
          >
            Todas ({services.length})
          </button>
          {SERVICE_CATEGORIES.map((cat) => {
            const count = services.filter((s) => s.category === cat.id).length;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition shrink-0 ${
                  selectedCategory === cat.id
                    ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                    : 'text-slate-400 hover:text-white bg-slate-950 border border-slate-800/80'
                }`}
              >
                {cat.label} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {/* Tabela Desktop + Cards Mobile */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950/80 text-[11px] font-bold uppercase text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-3 px-3">Código</th>
                <th className="py-3 px-3">Descrição do Serviço / Mão de Obra</th>
                <th className="py-3 px-3">Categoria</th>
                <th className="py-3 px-3">Tempo / Garantia</th>
                <th className="py-3 px-3">Fiscal NFS-e</th>
                {canViewReports && <th className="py-3 px-3 text-right">Preço de Custo</th>}
                <th className="py-3 px-3 text-right">Preço de Tabela</th>
                <th className="py-3 px-3 text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-medium">
              {filteredServices.map((s) => {
                const isZeroPrice = Number(s.price) === 0;
                const fiscalAny = hasAnyFiscalInfo(s);
                const fiscalFull = hasCompleteFiscalInfo(s);
                return (
                  <tr key={s.id} className="hover:bg-slate-800/40 transition">
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                      {s.code || 'S/N'}
                    </td>
                    <td className="py-3 px-3 max-w-xs">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-white">{s.name}</span>
                        {isZeroPrice && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            Cortesia
                          </span>
                        )}
                      </div>
                      {s.description && s.description.trim() !== '' && (
                        <span className="text-[11px] text-slate-400 line-clamp-1 block mt-0.5" title={s.description}>
                          {s.description}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                      {formatServiceCategoryLabel(s.category)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="text-slate-300 block">{s.estimatedHours}h</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          s.defaultWarrantyDays === 0 ? 'text-amber-400' : 'text-slate-400'
                        }`}
                      >
                        {formatWarrantyLabel(s.defaultWarrantyDays)}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {fiscalAny ? (
                        <div className="inline-flex flex-col gap-0.5">
                          <div className="flex items-center gap-1 flex-wrap">
                            {s.serviceCode && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                                LC 116: {s.serviceCode}
                              </span>
                            )}
                            {fiscalFull && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                Completo
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-400">
                            {s.cnae ? `CNAE ${s.cnae}` : 'Sem CNAE'}
                            {s.issRate !== undefined && s.issRate !== null ? ` • ISS ${s.issRate}%` : ''}
                            {s.issRetention ? ' (Retido)' : ''}
                            {s.municipalTaxCode ? ` • Mun: ${s.municipalTaxCode}` : ''}
                          </span>
                        </div>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-800 text-slate-400 border border-slate-700">
                          Sem dados NFS-e
                        </span>
                      )}
                    </td>
                    {canViewReports && (
                      <td className="py-3 px-3 text-right font-semibold text-amber-400 whitespace-nowrap">
                        {hideRevenue ? 'R$ •••••' : `R$ ${Number(s.costPrice || 0).toFixed(2)}`}
                      </td>
                    )}
                    <td className="py-3 px-3 text-right font-bold whitespace-nowrap">
                      <span className={isZeroPrice ? 'text-amber-300' : 'text-emerald-400'}>
                        {`R$ ${Number(s.price).toFixed(2)}`}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      {canManageServices ? (
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(s)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                            title="Editar Serviço"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteClick(s)}
                            className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400"
                            title="Excluir Serviço"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[10px] text-slate-500">Somente consulta</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredServices.length === 0 && (
                <tr>
                  <td colSpan={canViewReports ? 8 : 7} className="py-10 text-center text-slate-500">
                    Nenhum serviço cadastrado com os filtros atuais.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Cards Mobile */}
        <div className="md:hidden app-mobile-record-list p-2.5 space-y-2.5">
          {filteredServices.length > 0 ? (
            filteredServices.map((s) => {
              const isZeroPrice = Number(s.price) === 0;
              const fiscalAny = hasAnyFiscalInfo(s);
              return (
                <div key={s.id} className="app-mobile-record-card rounded-xl border border-slate-800/70 p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h4 className="font-bold text-white text-xs">{s.name}</h4>
                        {isZeroPrice && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            Cortesia
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-400 mt-0.5">
                        Cód: {s.code || 'S/N'} • {formatServiceCategoryLabel(s.category)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className={`font-extrabold text-sm block ${isZeroPrice ? 'text-amber-300' : 'text-emerald-400'}`}>
                        {`R$ ${Number(s.price).toFixed(2)}`}
                      </span>
                      {canViewReports && (
                        <span className="text-[10px] text-amber-400 font-semibold block">
                          Custo: {hideRevenue ? 'R$ •••••' : `R$ ${Number(s.costPrice || 0).toFixed(2)}`}
                        </span>
                      )}
                    </div>
                  </div>

                  {s.description && s.description.trim() !== '' && (
                    <p className="text-[11px] text-slate-400 line-clamp-2 bg-slate-950/50 p-2 rounded-lg border border-slate-800/60">
                      {s.description}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] text-slate-300 font-medium">
                        {s.estimatedHours}h • {formatWarrantyLabel(s.defaultWarrantyDays)}
                      </span>
                      {fiscalAny ? (
                        <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                          {s.serviceCode ? `LC 116: ${s.serviceCode}` : 'NFS-e'}
                          {s.issRate !== undefined && s.issRate !== null ? ` • ISS ${s.issRate}%` : ''}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[9px] bg-slate-800 text-slate-400 border border-slate-700">
                          Sem NFS-e
                        </span>
                      )}
                    </div>

                    {canManageServices ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(s)}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Edit className="w-3 h-3" />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteClick(s)}
                          className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400"
                          title="Excluir Serviço"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <span className="text-[10px] text-slate-500">Somente consulta</span>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="py-8 text-center text-xs text-slate-500">
              Nenhum serviço cadastrado com os filtros atuais.
            </div>
          )}
        </div>
      </div>

      {/* Modal de Cadastro e Edição Unificado */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) setIsModalOpen(false);
          }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="shrink-0 p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Cpu className="w-5 h-5 text-blue-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {editingService ? 'Editar Serviço / Mão de Obra' : 'Cadastrar Serviço / Mão de Obra'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Dados operacionais do serviço e tributação fiscal (NFS-e)
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              id="services-view-form"
              onSubmit={handleSubmit}
              className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5"
            >
              {/* Seção 1: Dados Gerais */}
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-blue-400">
                    Dados Gerais
                  </h4>
                  <span className="text-[10px] text-slate-500">Campos com * são obrigatórios</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Código do Serviço *</label>
                    <input
                      type="text"
                      required
                      disabled={isSubmitting}
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Categoria *</label>
                    <select
                      disabled={isSubmitting}
                      value={category}
                      onChange={(e) => setCategory(e.target.value as ServiceItem['category'])}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                    >
                      {SERVICE_CATEGORIES.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.formLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Nome do Serviço *</label>
                  <input
                    type="text"
                    required
                    disabled={isSubmitting}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                    placeholder="Ex: Formatação com Backup e Instalação de Windows 11"
                  />
                </div>

                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Descrição Detalhada (opcional)
                  </label>
                  <textarea
                    rows={2}
                    disabled={isSubmitting}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                    placeholder="Detalhes técnicos executados no serviço e texto complementar da NFS-e..."
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {canViewReports && !hideRevenue && (
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Preço de Custo (R$)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={isSubmitting}
                        value={costPrice}
                        onChange={(e) => setCostPrice(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-amber-400 font-bold"
                        placeholder="0.00"
                      />
                    </div>
                  )}
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Preço Sugerido (R$) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      disabled={isSubmitting}
                      value={price}
                      onChange={(e) => setPrice(Number(e.target.value))}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-emerald-400 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Horas Estimadas</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      disabled={isSubmitting}
                      value={estimatedHours}
                      onChange={(e) => setEstimatedHours(Number(e.target.value))}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Garantia Padrão</label>
                    <WarrantySelect
                      value={defaultWarrantyDays}
                      onChange={setDefaultWarrantyDays}
                    />
                  </div>
                </div>

                {(!canViewReports || hideRevenue) && editingService && (
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2">
                    <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>
                      Custo interno protegido: o valor de custo armazenado será preservado ao salvar.
                    </span>
                  </div>
                )}
              </div>

              {/* Seção 2: Dados Fiscais — NFS-e */}
              <div className="bg-slate-950 p-4 rounded-xl border border-purple-900/60 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-purple-900/40 pb-2">
                  <div className="flex items-center gap-2 text-purple-400">
                    <Receipt className="w-4 h-4" />
                    <h4 className="text-xs font-bold uppercase tracking-wider">
                      Dados Fiscais — NFS-e
                    </h4>
                  </div>
                  <span className="text-[10px] text-slate-500">Campos opcionais</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">
                      Código de Serviço LC 116/03
                    </label>
                    <input
                      type="text"
                      list="services-lc116-options"
                      disabled={isSubmitting}
                      value={serviceCode}
                      onChange={(e) => setServiceCode(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                      placeholder="Ex: 14.01 (Opcional)"
                    />
                    <datalist id="services-lc116-options">
                      <option value="14.01">14.01 - Manutenção, conserto, restauração e revisão</option>
                      <option value="1.07">1.07 - Suporte técnico e configuração de programas</option>
                      <option value="1.03">1.03 - Processamento ou hospedagem de dados</option>
                      <option value="14.02">14.02 - Assistência técnica em eletrônicos</option>
                    </datalist>
                  </div>

                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">CNAE</label>
                    <input
                      type="text"
                      disabled={isSubmitting}
                      value={cnae}
                      onChange={(e) => setCnae(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                      placeholder="Ex: 9511-8/00 (Opcional)"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Alíquota ISS (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      disabled={isSubmitting}
                      value={issRate}
                      onChange={(e) => setIssRate(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white"
                      placeholder="Ex: 3.5"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Cód. Tributação Municipal</label>
                    <input
                      type="text"
                      disabled={isSubmitting}
                      value={municipalTaxCode}
                      onChange={(e) => setMunicipalTaxCode(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-white font-mono"
                      placeholder="Opcional (ex: 140101)"
                    />
                  </div>

                  <div className="flex items-center sm:pt-5">
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
                      <input
                        type="checkbox"
                        disabled={isSubmitting}
                        checked={issRetention}
                        onChange={(e) => setIssRetention(e.target.checked)}
                        className="rounded border-slate-700 text-blue-600 focus:ring-0"
                      />
                      <span>Retenção de ISS</span>
                    </label>
                  </div>
                </div>
              </div>

              {formError && (
                <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}
            </form>

            <div className="shrink-0 p-4 bg-slate-950 border-t border-slate-800 flex flex-col-reverse sm:flex-row justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsModalOpen(false)}
                className="w-full sm:w-auto px-4 py-2 bg-slate-800 text-slate-300 text-xs font-semibold rounded-xl disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="services-view-form"
                disabled={isSubmitting}
                className="w-full sm:w-auto px-6 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-md shadow-blue-600/30 disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isSubmitting ? 'Salvando...' : 'Salvar Serviço'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE SENHA DO ADMINISTRADOR PARA EXCLUSÃO */}
      <AdminPasswordModal {...adminModalProps} />
    </div>
  );
};
