import React from 'react';
import {
  User,
  Building2,
  Phone,
  MessageSquare,
  Mail,
  MapPin,
  FileText,
  Edit,
  Calendar
} from 'lucide-react';
import { Customer } from '../../types';
import {
  formatCustomerDocumentDisplay,
  resolveCustomerPersonType
} from './customerHelpers';

interface CustomerProfileProps {
  customer: Customer;
  onEditCustomer?: (customer: Customer) => void;
}

export const CustomerProfile: React.FC<CustomerProfileProps> = ({
  customer,
  onEditCustomer
}) => {
  const personType = resolveCustomerPersonType(customer);
  const isPj = personType === 'pj';
  const createdFormatted = customer.createdAt
    ? new Date(customer.createdAt).toLocaleDateString('pt-BR')
    : 'Não registrada';

  const hasAddress = Boolean(
    customer.cep ||
      customer.street ||
      customer.number ||
      customer.complement ||
      customer.neighborhood ||
      customer.city ||
      customer.state
  );

  const hasCorporateData = Boolean(
    isPj ||
      customer.stateRegistration ||
      customer.status ||
      customer.openingDate ||
      customer.cnae ||
      customer.legalNature ||
      customer.porte ||
      customer.simplesNacional ||
      customer.partners
  );

  return (
    <div className="space-y-4 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Ficha Cadastral Completa
        </span>
        {onEditCustomer && (
          <button
            type="button"
            onClick={() => onEditCustomer(customer)}
            className="px-3 py-1.5 rounded-lg bg-blue-600/15 hover:bg-blue-600/25 text-blue-400 border border-blue-500/30 font-semibold flex items-center gap-1.5 transition"
          >
            <Edit className="w-3.5 h-3.5" />
            <span>Editar Cadastro</span>
          </button>
        )}
      </div>

      {/* 1. Identificação */}
      <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
        <div className="flex items-center gap-2 text-blue-400 font-bold text-[11px] uppercase tracking-wider">
          {isPj ? <Building2 className="w-3.5 h-3.5" /> : <User className="w-3.5 h-3.5" />}
          <span>Identificação</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">
              {isPj ? 'Razão Social' : 'Nome Completo'}
            </span>
            <strong className="text-white font-bold text-xs block mt-0.5">
              {customer.name}
            </strong>
          </div>

          {customer.tradeName && (
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Nome Fantasia
              </span>
              <span className="text-slate-200 font-semibold block mt-0.5">
                {customer.tradeName}
              </span>
            </div>
          )}

          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">
              Tipo de Pessoa
            </span>
            <span className="text-slate-200 font-semibold block mt-0.5">
              {isPj ? 'Pessoa Jurídica (PJ)' : 'Pessoa Física (PF)'}
            </span>
          </div>

          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">
              {isPj ? 'CNPJ' : 'CPF / Documento'}
            </span>
            <span className="text-slate-200 font-mono block mt-0.5">
              {formatCustomerDocumentDisplay(customer.document)}
            </span>
          </div>

          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">
              Data de Cadastro
            </span>
            <span className="text-slate-300 flex items-center gap-1 mt-0.5">
              <Calendar className="w-3 h-3 text-slate-500" />
              {createdFormatted}
            </span>
          </div>
        </div>
      </div>

      {/* 2. Contato */}
      <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
        <div className="flex items-center gap-2 text-emerald-400 font-bold text-[11px] uppercase tracking-wider">
          <Phone className="w-3.5 h-3.5" />
          <span>Contato</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">
              Telefone Fixo / Comercial
            </span>
            <span className="text-slate-200 font-mono flex items-center gap-1 mt-0.5">
              <Phone className="w-3 h-3 text-slate-500" />
              {customer.phone || 'Não informado'}
            </span>
          </div>

          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">
              WhatsApp / Celular
            </span>
            <span className="text-slate-200 font-mono flex items-center gap-1 mt-0.5">
              <MessageSquare className="w-3 h-3 text-emerald-400" />
              {customer.whatsapp || 'Não informado'}
            </span>
          </div>

          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">
              E-mail
            </span>
            <span className="text-slate-200 flex items-center gap-1 mt-0.5 break-all">
              <Mail className="w-3 h-3 text-blue-400 shrink-0" />
              {customer.email || 'Não informado'}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Endereço */}
      <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
        <div className="flex items-center gap-2 text-amber-400 font-bold text-[11px] uppercase tracking-wider">
          <MapPin className="w-3.5 h-3.5" />
          <span>Endereço</span>
        </div>

        {hasAddress ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">CEP</span>
              <span className="text-slate-200 font-mono block mt-0.5">{customer.cep || '-'}</span>
            </div>
            <div className="sm:col-span-2">
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Logradouro
              </span>
              <span className="text-slate-200 block mt-0.5">{customer.street || '-'}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">Número</span>
              <span className="text-slate-200 block mt-0.5">{customer.number || 'S/N'}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Complemento
              </span>
              <span className="text-slate-200 block mt-0.5">{customer.complement || '-'}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">Bairro</span>
              <span className="text-slate-200 block mt-0.5">{customer.neighborhood || '-'}</span>
            </div>
            <div className="sm:col-span-2">
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Cidade / Município
              </span>
              <span className="text-slate-200 block mt-0.5">{customer.city || '-'}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">UF</span>
              <span className="text-slate-200 font-bold block mt-0.5">{customer.state || '-'}</span>
            </div>
          </div>
        ) : (
          <p className="text-slate-400 text-[11px]">Endereço não informado neste cadastro.</p>
        )}
      </div>

      {/* 4. Dados Empresariais (quando PJ ou possuir campos corporativos) */}
      {hasCorporateData && (
        <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
          <div className="flex items-center gap-2 text-purple-400 font-bold text-[11px] uppercase tracking-wider">
            <Building2 className="w-3.5 h-3.5" />
            <span>Dados Empresariais</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Inscrição Estadual
              </span>
              <span className="text-slate-200 font-mono block mt-0.5">
                {customer.stateRegistration || 'Não informada'}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Situação Cadastral
              </span>
              <span className="text-emerald-400 font-bold block mt-0.5">
                {customer.status || '-'}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Data de Abertura
              </span>
              <span className="text-slate-200 font-mono block mt-0.5">
                {customer.openingDate || '-'}
              </span>
            </div>
            <div className="sm:col-span-2">
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                CNAE Principal
              </span>
              <span className="text-slate-200 block mt-0.5">{customer.cnae || '-'}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">Porte</span>
              <span className="text-slate-200 block mt-0.5">{customer.porte || '-'}</span>
            </div>
            <div className="sm:col-span-2">
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Natureza Jurídica
              </span>
              <span className="text-slate-200 block mt-0.5">{customer.legalNature || '-'}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                Simples Nacional
              </span>
              <span className="text-slate-200 block mt-0.5">
                {customer.simplesNacional || '-'}
              </span>
            </div>
            {customer.partners && (
              <div className="sm:col-span-3">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                  Quadro Societário (QSA)
                </span>
                <span className="text-slate-200 block mt-0.5">{customer.partners}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. Observações */}
      <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
        <div className="flex items-center gap-2 text-slate-300 font-bold text-[11px] uppercase tracking-wider">
          <FileText className="w-3.5 h-3.5" />
          <span>Observações Internas</span>
        </div>
        <p className="text-slate-300 whitespace-pre-wrap leading-relaxed">
          {customer.notes || 'Nenhuma observação registrada para este cliente.'}
        </p>
      </div>
    </div>
  );
};
