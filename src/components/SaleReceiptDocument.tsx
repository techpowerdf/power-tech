import React from 'react';
import { Sale, StoreSettings, Customer } from '../types';
import {
  computeAggregateWarrantyDays,
  formatDynamicWarrantyTerms,
  formatWarrantyLabel
} from '../utils/warrantyHelpers';
import { formatPixSummary } from '../utils/storeDocumentHelpers';

interface SaleReceiptDocumentProps {
  sale: Sale;
  storeSettings?: Partial<StoreSettings>;
  customer?: Customer;
  viaLabel?: string;
  isPublicView?: boolean;
  variant?: 'compact' | 'full_a4';
}

export const SaleReceiptDocument: React.FC<SaleReceiptDocumentProps> = ({
  sale,
  storeSettings,
  customer,
  viaLabel = 'RECIBO DE VENDA',
  isPublicView = false,
  variant = 'compact'
}) => {
  const isFullA4 = variant === 'full_a4';
  const store = storeSettings || {};
  const saleWarrantyDays =
    sale.warrantyDays !== undefined && sale.warrantyDays !== null
      ? Math.max(0, Number(sale.warrantyDays))
      : computeAggregateWarrantyDays(sale.items || []);

  const customerCpf =
    (sale as any).customerCpfMasked ||
    sale.customerCpf ||
    customer?.document ||
    (customer as any)?.cpfCnpj ||
    'NÃO INFORMADO';

  const customerAddress =
    sale.customerAddress ||
    (customer
      ? [
          customer.street,
          customer.number,
          customer.neighborhood,
          customer.city ? `${customer.city}/${customer.state || ''}` : ''
        ]
          .filter(Boolean)
          .join(', ')
      : 'NÃO INFORMADO');

  const customerPhone =
    sale.customerPhone ||
    customer?.whatsapp ||
    customer?.phone ||
    '';

  const storeAddress = [
    store.street,
    store.number,
    store.neighborhood,
    store.city ? `${store.city}/${store.state || ''}` : ''
  ]
    .filter(Boolean)
    .join(' - ');

  return (
    <div
      data-sale-variant={variant}
      data-public-view={isPublicView ? 'true' : 'false'}
      className={`w-full bg-white text-slate-900 flex flex-col justify-between h-auto font-sans ${
        isFullA4
          ? 'p-6 sm:p-8 text-xs leading-relaxed min-h-[268mm]'
          : 'p-4 sm:p-5 text-[10.5px] leading-snug min-h-[110mm]'
      }`}
      style={{ width: '100%', boxSizing: 'border-box' }}
    >
      <div>
        {/* Header da Venda */}
        <div
          className={`border-b border-slate-200 flex justify-between items-start gap-3 ${
            isFullA4 ? 'pb-4 mb-4' : 'pb-2 mb-2'
          }`}
        >
          <div className={`flex items-center ${isFullA4 ? 'gap-3.5' : 'gap-2.5'}`}>
            <div
              className={`rounded border border-slate-200 flex items-center justify-center shrink-0 bg-white shadow-xs ${
                isFullA4 ? 'w-16 h-16 p-1 rounded-lg' : 'w-11 h-11 p-0.5'
              }`}
            >
              <img src="/logo.png" alt="Power Tech Logo" className="w-full h-full object-contain" />
            </div>
            <div>
              <h2
                className={`font-black tracking-tight uppercase text-blue-900 leading-none ${
                  isFullA4 ? 'text-xl mb-1' : 'text-sm mb-0.5'
                }`}
              >
                {store.storeName || store.tradeName || 'Power Tech - Assistência Técnica & Vendas'}
              </h2>
              <p className={`font-semibold text-slate-700 ${isFullA4 ? 'text-xs' : 'text-[9.5px]'}`}>
                {store.cnpj ? `CNPJ: ${store.cnpj}` : ''} {store.ie ? `| IE: ${store.ie}` : ''}
              </p>
              {storeAddress && (
                <p
                  className={`text-slate-600 break-words leading-tight ${
                    isFullA4 ? 'text-[11px] max-w-[140mm] mt-0.5' : 'text-[9px] max-w-[150mm]'
                  }`}
                >
                  {storeAddress}
                </p>
              )}
              <p className={`text-slate-600 ${isFullA4 ? 'text-[11px] mt-0.5' : 'text-[9px]'}`}>
                {store.phone ? `Tel/WhatsApp: ${store.phone}` : ''}{' '}
                {store.pixKey ? `| PIX (${formatPixSummary(store.pixKey, store.pixType)})` : ''}
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span
              className={`inline-block font-bold rounded uppercase tracking-wide ${
                isFullA4 ? 'px-3 py-1 text-[10.5px] mb-1' : 'px-2.5 py-0.5 text-[9.5px] mb-0.5'
              } ${sale.status === 'cancelada' ? 'bg-rose-700 text-white' : 'bg-emerald-700 text-white'}`}
            >
              {sale.status === 'cancelada' ? 'CANCELADO' : viaLabel}
            </span>
            <p className={`font-black text-slate-900 leading-none ${isFullA4 ? 'text-xl' : 'text-base'}`}>
              RECIBO #{sale.number}
            </p>
            <p className={`text-slate-500 ${isFullA4 ? 'text-[11px] mt-1' : 'text-[9px] mt-0.5'}`}>
              {new Date(sale.createdAt).toLocaleString('pt-BR')}
            </p>
          </div>
        </div>

        {sale.status === 'cancelada' && (
          <div
            className={`bg-rose-50 border border-rose-300 text-rose-700 font-black uppercase text-center rounded tracking-wider ${
              isFullA4 ? 'mb-4 p-2.5 text-xs' : 'mb-2 p-1.5 text-[10.5px]'
            }`}
          >
            *** VENDA CANCELADA / ESTORNADA ***
          </div>
        )}

        {/* Dados do Consumidor e Condição de Pagamento */}
        <div
          className={`grid grid-cols-2 bg-slate-50 rounded border border-slate-200 ${
            isFullA4 ? 'gap-4 p-3.5 mb-4 text-[11px]' : 'gap-2 p-2.5 mb-2 text-[10px]'
          }`}
        >
          <div className={isFullA4 ? 'space-y-1' : ''}>
            {isFullA4 && (
              <h4 className="font-bold uppercase text-[10px] text-blue-900 border-b border-slate-200 pb-1 mb-1.5">
                Dados do Consumidor
              </h4>
            )}
            <p>
              <strong className="font-bold text-slate-700">CLIENTE:</strong>{' '}
              <span className="font-semibold text-slate-900">{sale.customerName || 'CONSUMIDOR FINAL'}</span>
            </p>
            <p>
              <strong className="font-bold text-slate-700">CPF/CNPJ:</strong>{' '}
              <span className="font-semibold text-slate-800">{customerCpf}</span>
              {isFullA4 && customerPhone ? (
                <span className="text-slate-700">
                  {' '}
                  | <strong className="font-bold">FONE:</strong> {customerPhone}
                </span>
              ) : null}
            </p>
            <p className={`break-words leading-tight ${isFullA4 ? 'max-w-[115mm]' : 'max-w-[120mm]'}`}>
              <strong className="font-bold text-slate-700">ENDEREÇO:</strong>{' '}
              <span className="text-slate-800">{customerAddress}</span>
            </p>
            <p>
              <strong className="font-bold text-slate-700">EMISSÃO:</strong>{' '}
              <span className="text-slate-800">{new Date(sale.createdAt).toLocaleString('pt-BR')}</span>
            </p>
          </div>
          <div className={`text-right ${isFullA4 ? 'space-y-1' : ''}`}>
            {isFullA4 && (
              <h4 className="font-bold uppercase text-[10px] text-blue-900 border-b border-slate-200 pb-1 mb-1.5">
                Condição de Pagamento
              </h4>
            )}
            <p>
              <strong className="font-bold text-slate-700">FORMA DE PAGAMENTO:</strong>{' '}
              <span className="uppercase font-bold text-emerald-800">{sale.paymentMethod}</span>
            </p>
            <p className={`${isFullA4 ? 'text-[10.5px]' : 'text-[9px]'} text-slate-600`}>
              {sale.installments && sale.installments > 1
                ? `PARCELADO EM ${sale.installments}X NO CARTÃO`
                : 'PAGAMENTO À VISTA'}
              {sale.changeAmount && sale.changeAmount > 0
                ? ` (TROCO: R$ ${Number(sale.changeAmount).toFixed(2)})`
                : ''}
            </p>
            {isFullA4 && sale.sellerName && (
              <p className="text-[10.5px] text-slate-700">
                <strong className="font-bold">ATENDENTE:</strong> {sale.sellerName}
              </p>
            )}
          </div>
        </div>

        {/* Tabela de Itens Vendidos */}
        <div className={isFullA4 ? 'mb-4' : 'mb-2'}>
          <table className={`w-full border-collapse border border-slate-200 ${isFullA4 ? 'text-[11px]' : 'text-[10px]'}`}>
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-left font-bold text-slate-800">
                <th className={`border-r border-slate-200 ${isFullA4 ? 'p-2 px-2.5 w-20' : 'p-1 px-1.5 w-16'}`}>Cód</th>
                <th className={`border-r border-slate-200 ${isFullA4 ? 'p-2 px-2.5' : 'p-1 px-1.5'}`}>Produto / Peça / Serviço</th>
                <th className={`border-r border-slate-200 text-center ${isFullA4 ? 'p-2 px-2.5 w-14' : 'p-1 px-1.5 w-10'}`}>Qtd</th>
                <th className={`border-r border-slate-200 text-right ${isFullA4 ? 'p-2 px-2.5 w-24' : 'p-1 px-1.5 w-20'}`}>Vl. Unit.</th>
                <th className={`text-right ${isFullA4 ? 'p-2 px-2.5 w-24' : 'p-1 px-1.5 w-20'}`}>Total</th>
              </tr>
            </thead>
            <tbody>
              {(sale.items || []).map((it, idx) => (
                <tr key={idx} className="border-b border-slate-200">
                  <td
                    className={`border-r border-slate-200 font-mono text-slate-600 ${
                      isFullA4 ? 'p-2 px-2.5 text-[10px]' : 'p-1 px-1.5 text-[9px]'
                    }`}
                  >
                    {it.code || (it as any).id || '-'}
                  </td>
                  <td
                    className={`border-r border-slate-200 font-medium text-slate-900 break-words whitespace-normal leading-snug ${
                      isFullA4 ? 'p-2 px-2.5' : 'p-1 px-1.5'
                    }`}
                  >
                    {it.productName || (it as any).description || 'Item'}
                    {it.warrantyDays !== undefined && (
                      <span
                        className={`block text-slate-500 font-normal ${
                          isFullA4 ? 'text-[9.5px] mt-0.5' : 'text-[8px]'
                        }`}
                      >
                        Garantia: {formatWarrantyLabel(it.warrantyDays)}
                      </span>
                    )}
                  </td>
                  <td
                    className={`border-r border-slate-200 text-center text-slate-800 font-semibold ${
                      isFullA4 ? 'p-2 px-2.5' : 'p-1 px-1.5'
                    }`}
                  >
                    {it.quantity}
                  </td>
                  <td
                    className={`border-r border-slate-200 text-right text-slate-800 ${
                      isFullA4 ? 'p-2 px-2.5' : 'p-1 px-1.5'
                    }`}
                  >
                    R$ {Number(it.unitPrice).toFixed(2)}
                  </td>
                  <td
                    className={`text-right font-bold text-slate-900 ${
                      isFullA4 ? 'p-2 px-2.5' : 'p-1 px-1.5'
                    }`}
                  >
                    R$ {Number(it.total).toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={`bg-slate-100 border-t border-slate-200 font-bold ${isFullA4 ? 'text-[11px]' : 'text-[10px]'}`}>
                <td colSpan={3} className={`text-left text-slate-700 ${isFullA4 ? 'p-2 px-2.5' : 'p-1 px-1.5'}`}>
                  SUBTOTAL: R$ {Number(sale.subtotal || sale.total).toFixed(2)}
                  {sale.discount > 0 && (
                    <span className="text-rose-600 ml-2 font-bold">
                      DESCONTO: -R$ {Number(sale.discount).toFixed(2)}
                    </span>
                  )}
                </td>
                <td
                  className={`text-right font-bold text-slate-800 ${
                    isFullA4 ? 'p-2 px-2.5 text-xs' : 'p-1 px-1.5 text-[10.5px]'
                  }`}
                >
                  TOTAL PAGO:
                </td>
                <td
                  className={`text-right font-black text-slate-900 ${
                    isFullA4 ? 'p-2 px-2.5 text-sm' : 'p-1 px-1.5 text-xs'
                  }`}
                >
                  R$ {Number(sale.total).toFixed(2)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Rodapé: Observação, Termos de Garantia e Assinaturas (em Folha Inteira A4) */}
      <div>
        {sale.notes && (
          <p
            className={`leading-tight text-slate-800 bg-amber-50 rounded border border-amber-200 ${
              isFullA4 ? 'text-[10px] p-2.5 mb-3' : 'text-[8.5px] p-1 mb-1'
            }`}
          >
            <strong>OBSERVAÇÕES:</strong> {sale.notes}
          </p>
        )}

        <p
          className={`leading-relaxed text-slate-600 bg-slate-50 rounded border border-slate-200 ${
            isFullA4 ? 'text-[10px] p-3 mb-6' : 'text-[8.5px] leading-tight p-1.5'
          }`}
        >
          <strong>TERMO DE GARANTIA:</strong> {formatDynamicWarrantyTerms(saleWarrantyDays, store.warrantyTerms, 'sale')}
        </p>

        {isFullA4 && (
          <div className="grid grid-cols-2 gap-8 mt-8 pt-2 text-center text-xs">
            <div>
              <div className="border-t border-slate-400 pt-1">
                <p className="font-bold text-slate-800">
                  {store.storeName || store.tradeName || 'Power Tech - Assistência Técnica & Vendas'}
                </p>
                <p className="text-[10px] text-slate-500">Estabelecimento / Vendedor</p>
              </div>
            </div>
            <div>
              <div className="border-t border-slate-400 pt-1">
                <p className="font-bold text-slate-800 truncate">{sale.customerName || 'CONSUMIDOR FINAL'}</p>
                <p className="text-[10px] text-slate-500">Assinatura do Cliente</p>
              </div>
            </div>
          </div>
        )}

        {store.documentFooterNote && (
          <p
            className={`leading-tight text-slate-500 text-center font-medium ${
              isFullA4 ? 'text-[10px] mt-4 pt-2 border-t border-slate-200' : 'text-[8px] mt-1'
            }`}
          >
            {store.documentFooterNote}
          </p>
        )}
      </div>
    </div>
  );
};
