import React, { useMemo, useState } from 'react';
import {
  Search,
  X,
  Phone,
  MapPin,
  History,
  Building2,
  User
} from 'lucide-react';
import { Customer, Quote, Sale, StoreSettings, WorkOrder } from '../types';
import { CustomerHistoryModal } from '../components/CustomerHistoryModal';
import { AdminPasswordModal, useAdminPasswordModal } from '../components/AdminPasswordModal';
import { CustomersHeader } from '../components/customers/CustomersHeader';
import {
  CustomersMetrics,
  CustomersSummaryCards
} from '../components/customers/CustomersSummaryCards';
import { CustomerFormModal } from '../components/customers/CustomerFormModal';
import { CustomerActionsMenu } from '../components/customers/CustomerActionsMenu';
import {
  buildCustomerActivityMap,
  CustomerFilterCategory,
  formatCustomerDocumentDisplay,
  matchesCustomerSearch,
  resolveCustomerWhatsAppUrl
} from '../components/customers/customerHelpers';

interface CustomersViewProps {
  customers: Customer[];
  workOrders?: WorkOrder[];
  sales?: Sale[];
  quotes?: Quote[];
  storeSettings?: StoreSettings;
  hideRevenue?: boolean;
  onToggleHideRevenue?: () => void;
  onSaveCustomer: (customer: Partial<Customer>) => Promise<any>;
  onDeleteCustomer: (id: string, adminPassword?: string) => Promise<void>;
  onPrintOS?: (os: WorkOrder) => void;
  onPrintSale?: (sale: Sale) => void;
  onPrintQuote?: (quote: Quote) => void;
  onNewOS?: (customer: Customer) => void;
  onNewSale?: (customer: Customer) => void;
}

const FILTER_TABS: Array<{ id: CustomerFilterCategory; label: string }> = [
  { id: 'todos', label: 'Todos' },
  { id: 'pf', label: 'Pessoa Física' },
  { id: 'pj', label: 'Pessoa Jurídica' },
  { id: 'com_historico', label: 'Com histórico' },
  { id: 'sem_historico', label: 'Sem histórico' },
  { id: 'incompletos', label: 'Cadastro incompleto' }
];

export const CustomersView: React.FC<CustomersViewProps> = ({
  customers,
  workOrders = [],
  sales = [],
  quotes = [],
  storeSettings,
  hideRevenue = false,
  onToggleHideRevenue,
  onSaveCustomer,
  onDeleteCustomer,
  onPrintOS,
  onPrintSale,
  onPrintQuote,
  onNewOS,
  onNewSale
}) => {
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [activeFilter, setActiveFilter] = useState<CustomerFilterCategory>('todos');
  const [isFormModalOpen, setIsFormModalOpen] = useState<boolean>(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [selectedCustomerForHistory, setSelectedCustomerForHistory] = useState<Customer | null>(null);

  // Confirmação de Exclusão com Senha de Administrador
  const {
    requestConfirmation: requestAdminConfirmation,
    modalProps: adminModalProps
  } = useAdminPasswordModal();

  // Atividade, tipo PF/PJ e completude calculados em memória com useMemo
  const activityMap = useMemo(
    () => buildCustomerActivityMap(customers, workOrders, sales, quotes),
    [customers, workOrders, sales, quotes]
  );

  const metrics: CustomersMetrics = useMemo(() => {
    let pf = 0;
    let pj = 0;
    let withHistory = 0;
    let withoutHistory = 0;
    let incomplete = 0;

    for (const c of customers) {
      const info = activityMap.get(c.id);
      if (!info) continue;
      if (info.personType === 'pj') pj += 1;
      else pf += 1;
      if (info.hasHistory) withHistory += 1;
      else withoutHistory += 1;
      if (info.isIncomplete) incomplete += 1;
    }

    return {
      total: customers.length,
      pf,
      pj,
      withHistory,
      withoutHistory,
      incomplete
    };
  }, [customers, activityMap]);

  const filterCounts = useMemo<Record<CustomerFilterCategory, number>>(
    () => ({
      todos: metrics.total,
      pf: metrics.pf,
      pj: metrics.pj,
      com_historico: metrics.withHistory,
      sem_historico: metrics.withoutHistory,
      incompletos: metrics.incomplete
    }),
    [metrics]
  );

  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (!matchesCustomerSearch(c, searchTerm)) {
        return false;
      }

      const info = activityMap.get(c.id);
      switch (activeFilter) {
        case 'pf':
          return info?.personType === 'pf';
        case 'pj':
          return info?.personType === 'pj';
        case 'com_historico':
          return Boolean(info?.hasHistory);
        case 'sem_historico':
          return !info?.hasHistory;
        case 'incompletos':
          return Boolean(info?.isIncomplete);
        case 'todos':
        default:
          return true;
      }
    });
  }, [customers, searchTerm, activeFilter, activityMap]);

  const openNewModal = () => {
    setEditingCustomer(null);
    setIsFormModalOpen(true);
  };

  const openEditModal = (customer: Customer) => {
    setEditingCustomer(customer);
    setIsFormModalOpen(true);
  };

  const handleOpenWhatsApp = (customer: Customer) => {
    const url = resolveCustomerWhatsAppUrl(customer);
    if (!url) {
      alert('Cliente sem telefone cadastrado.');
      return;
    }
    window.open(url, '_blank');
  };

  const handleDeleteRequest = (customer: Customer) => {
    requestAdminConfirmation({
      title: 'Excluir Cliente',
      itemDescription: `Cliente "${customer.name}" (${customer.document || 'Sem documento'})`,
      actionType: 'delete',
      onConfirm: async (adminPassword) => {
        await onDeleteCustomer(customer.id, adminPassword);
      }
    });
  };

  const formatCityState = (c: Customer): string => {
    if (c.city && c.state) return `${c.city}/${c.state}`;
    if (c.city) return c.city;
    if (c.state) return c.state;
    return 'Não informada';
  };

  return (
    <div className="space-y-4">
      {/* Cabeçalho Padronizado */}
      <CustomersHeader
        totalCustomers={customers.length}
        onOpenCreateModal={openNewModal}
        hideRevenue={hideRevenue}
        onToggleHideRevenue={onToggleHideRevenue}
      />

      {/* 5 Indicadores Operacionais Compactos */}
      <CustomersSummaryCards
        metrics={metrics}
        activeFilter={activeFilter}
        onSelectFilter={setActiveFilter}
      />

      {/* Barra Unificada de Pesquisa Avançada e Filtros */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-3 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 sm:max-w-lg">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por nome, razão social, fantasia, CPF/CNPJ, telefone, e-mail, cidade, bairro ou obs..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-9 bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-8 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5 rounded"
                title="Limpar pesquisa"
                aria-label="Limpar pesquisa"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 text-[11px] text-slate-400 shrink-0">
            <span>
              Exibindo <strong className="text-white">{filteredCustomers.length}</strong> de{' '}
              <strong className="text-slate-200">{customers.length}</strong> clientes
            </span>
            {(activeFilter !== 'todos' || searchTerm.trim() !== '') && (
              <button
                type="button"
                onClick={() => {
                  setActiveFilter('todos');
                  setSearchTerm('');
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-500/20 text-blue-400 border border-slate-700 font-semibold transition-colors"
              >
                Limpar filtros
              </button>
            )}
          </div>
        </div>

        {/* Filtros Rápidos */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-2 border-t border-slate-800">
          {FILTER_TABS.map((tab) => {
            const isActive = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl font-semibold whitespace-nowrap transition flex items-center gap-1.5 shrink-0 ${
                  isActive
                    ? 'shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-500/10'
                }`}
                style={{
                  fontSize: 'var(--app-tab-font-size, 12px)',
                  backgroundColor: isActive ? 'var(--app-tab-active-color, #2563eb)' : undefined,
                  color: isActive ? 'var(--app-tab-active-text, #ffffff)' : undefined
                }}
              >
                <span>{tab.label}</span>
                <span
                  className="px-1.5 py-0.5 rounded-full font-bold"
                  style={{
                    fontSize: 'calc(var(--app-tab-font-size, 12px) - 2px)',
                    backgroundColor: isActive ? 'rgba(0,0,0,0.25)' : 'rgba(30,41,59,0.8)',
                    color: isActive ? '#ffffff' : '#94a3b8'
                  }}
                >
                  {filterCounts[tab.id]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Listagem Híbrida: Tabela Desktop (>= md) e Cards Mobile (< md) */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
        {/* Desktop: Tabela Compacta */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950/80 text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-2.5">Cliente</th>
                <th className="py-2.5 px-2">Tipo</th>
                <th className="py-2.5 px-2.5">CPF / CNPJ</th>
                <th className="py-2.5 px-2.5">Contato</th>
                <th className="py-2.5 px-2.5">Cidade / UF</th>
                <th className="py-2.5 px-2.5">Histórico</th>
                <th className="py-2.5 px-2.5 text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-medium">
              {filteredCustomers.length > 0 ? (
                filteredCustomers.map((c) => {
                  const info = activityMap.get(c.id);
                  const isPj = info?.personType === 'pj';
                  return (
                    <tr key={c.id} className="hover:bg-slate-800/40 transition">
                      <td className="py-2.5 px-2.5 max-w-[175px] align-top">
                        <button
                          type="button"
                          onClick={() => setSelectedCustomerForHistory(c)}
                          className="text-left font-bold text-white hover:text-blue-400 flex flex-col group transition max-w-full app-customer-name"
                          style={{
                            fontSize: 'var(--app-customer-name-size, 13px)',
                            color: 'var(--app-customer-name-color, #e2e8f0)'
                          }}
                          title="Abrir ficha e histórico completo do cliente"
                        >
                          <div className="flex items-center gap-1.5 max-w-full">
                            <span className="group-hover:underline truncate">{c.name}</span>
                            <History className="w-3 h-3 text-blue-400 opacity-70 group-hover:opacity-100 shrink-0" />
                          </div>
                          {c.tradeName && (
                            <span className="text-[10px] text-slate-400 font-normal truncate max-w-full">
                              {c.tradeName}
                            </span>
                          )}
                        </button>
                        {c.notes && (
                          <p className="text-[10px] text-slate-400 truncate mt-0.5 max-w-[165px]">
                            {c.notes}
                          </p>
                        )}
                      </td>

                      <td className="py-2.5 px-2 whitespace-nowrap align-top">
                        {isPj ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-purple-500/15 text-purple-400 border border-purple-500/25">
                            <Building2 className="w-3 h-3" />
                            <span>PJ</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/25">
                            <User className="w-3 h-3" />
                            <span>PF</span>
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-2.5 font-mono text-[11px] text-slate-300 max-w-[132px] truncate align-top">
                        {c.document ? (
                          formatCustomerDocumentDisplay(c.document)
                        ) : (
                          <span className="text-slate-400 font-sans">Não informado</span>
                        )}
                      </td>

                      <td className="py-2.5 px-2.5 max-w-[140px] align-top">
                        <span className="block text-slate-200 font-mono text-[11px] truncate">
                          {c.whatsapp || c.phone || 'Sem telefone'}
                        </span>
                        {c.email && (
                          <span className="text-[10px] text-slate-400 block truncate mt-0.5">
                            {c.email}
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-2.5 text-slate-300 max-w-[110px] truncate align-top">
                        {formatCityState(c)}
                      </td>

                      <td className="py-2.5 px-2.5 max-w-[115px] align-top">
                        <div className="flex items-center gap-1 flex-wrap">
                          {(info?.osCount || 0) > 0 && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 border border-blue-500/20">
                              {info!.osCount} {info!.osCount === 1 ? 'OS' : 'OSs'}
                            </span>
                          )}
                          {(info?.salesCount || 0) > 0 && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                              {info!.salesCount} {info!.salesCount === 1 ? 'Venda' : 'Vendas'}
                            </span>
                          )}
                          {(info?.quotesCount || 0) > 0 && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-400 border border-purple-500/20">
                              {info!.quotesCount} {info!.quotesCount === 1 ? 'Orç.' : 'Orçs.'}
                            </span>
                          )}
                          {!info?.hasHistory && (info?.quotesCount || 0) === 0 && (
                            <span className="text-[10px] text-slate-400">Sem histórico</span>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-2.5 text-center whitespace-nowrap align-top">
                        <CustomerActionsMenu
                          customer={c}
                          onViewProfile={(target) => setSelectedCustomerForHistory(target)}
                          onEdit={(target) => openEditModal(target)}
                          onWhatsApp={(target) => handleOpenWhatsApp(target)}
                          onNewOS={onNewOS}
                          onNewSale={onNewSale}
                          onDelete={handleDeleteRequest}
                        />
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Nenhum cliente encontrado para os filtros atuais.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile: Cards Responsivos (< md) */}
        <div className="md:hidden app-mobile-record-list p-2.5 space-y-2.5">
          {filteredCustomers.length === 0 ? (
            <div className="text-center py-8 text-slate-400 text-xs px-4">
              Nenhum cliente encontrado para os filtros atuais.
            </div>
          ) : (
            filteredCustomers.map((c) => {
              const info = activityMap.get(c.id);
              const isPj = info?.personType === 'pj';
              return (
                <div key={c.id} className="app-mobile-record-card rounded-xl border border-slate-800/70 p-3.5 space-y-2.5 bg-slate-900">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedCustomerForHistory(c)}
                      className="text-left font-bold text-white hover:text-blue-400 flex flex-col group transition flex-1 min-w-0 app-customer-name"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-bold group-hover:underline truncate">
                          {c.name}
                        </span>
                        <History className="w-3.5 h-3.5 text-blue-400 opacity-80 shrink-0" />
                      </div>
                      {c.tradeName && (
                        <span className="text-[11px] text-slate-400 font-normal truncate block">
                          {c.tradeName}
                        </span>
                      )}
                    </button>

                    {isPj ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-400 border border-purple-500/25 shrink-0">
                        <Building2 className="w-3 h-3" />
                        <span>PJ</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/25 shrink-0">
                        <User className="w-3 h-3" />
                        <span>PF</span>
                      </span>
                    )}
                  </div>

                  {/* Documento + Badges de Histórico */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {c.document && (
                      <span className="font-mono text-[10px] text-slate-300 bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                        {formatCustomerDocumentDisplay(c.document)}
                      </span>
                    )}
                    {(info?.osCount || 0) > 0 && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-500/15 text-blue-400 border border-blue-500/20">
                        {info!.osCount} {info!.osCount === 1 ? 'OS' : 'OSs'}
                      </span>
                    )}
                    {(info?.salesCount || 0) > 0 && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                        {info!.salesCount} {info!.salesCount === 1 ? 'Venda' : 'Vendas'}
                      </span>
                    )}
                    {(info?.quotesCount || 0) > 0 && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-purple-500/15 text-purple-400 border border-purple-500/20">
                        {info!.quotesCount} {info!.quotesCount === 1 ? 'Orç.' : 'Orçs.'}
                      </span>
                    )}
                    {!info?.hasHistory && (info?.quotesCount || 0) === 0 && (
                      <span className="text-[10px] text-slate-400">Sem histórico</span>
                    )}
                  </div>

                  {/* Contato e Cidade */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                    {(c.whatsapp || c.phone) && (
                      <span className="flex items-center gap-1.5 font-mono text-[11px]">
                        <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{c.whatsapp || c.phone}</span>
                      </span>
                    )}
                    {(c.city || c.state) && (
                      <span className="flex items-center gap-1 text-slate-400 text-[11px]">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{formatCityState(c)}</span>
                      </span>
                    )}
                  </div>

                  {/* Ações Mobile */}
                  <div className="flex items-center justify-end pt-2 border-t border-slate-800/80">
                    <CustomerActionsMenu
                      compact
                      customer={c}
                      onViewProfile={(target) => setSelectedCustomerForHistory(target)}
                      onEdit={(target) => openEditModal(target)}
                      onWhatsApp={(target) => handleOpenWhatsApp(target)}
                      onNewOS={onNewOS}
                      onNewSale={onNewSale}
                      onDelete={handleDeleteRequest}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Modal de Cadastro / Edição PF e PJ */}
      <CustomerFormModal
        isOpen={isFormModalOpen}
        editingCustomer={editingCustomer}
        customers={customers}
        onClose={() => setIsFormModalOpen(false)}
        onSave={onSaveCustomer}
        onSelectExistingCustomer={(existing) => {
          setIsFormModalOpen(false);
          setSelectedCustomerForHistory(existing);
        }}
      />

      {/* Modal de Ficha Detalhada & Histórico Cronológico */}
      <CustomerHistoryModal
        isOpen={Boolean(selectedCustomerForHistory)}
        onClose={() => setSelectedCustomerForHistory(null)}
        customer={selectedCustomerForHistory}
        workOrders={workOrders}
        sales={sales}
        quotes={quotes}
        storeSettings={storeSettings}
        hideRevenue={hideRevenue}
        onEditCustomer={(target) => openEditModal(target)}
        onPrintOS={onPrintOS}
        onPrintSale={onPrintSale}
        onPrintQuote={onPrintQuote}
        onNewOS={onNewOS}
        onNewSale={onNewSale}
      />

      {/* Modal de Senha do Administrador para Exclusão */}
      <AdminPasswordModal {...adminModalProps} />
    </div>
  );
};
