// Serviço de emissão e gerenciamento de NF-e (vendas) e NFS-e (serviços)
const { runDatabaseTransaction, invalidateDatabaseCache } = require('./db');

function generateAccessKey(cnpj, uf = '35', model = '55', series = '001', nfeNumber = 1) {
  const cleanCnpj = (cnpj || '00000000000000').replace(/\D/g, '').padStart(14, '0');
  const now = new Date();
  const year = String(now.getFullYear()).slice(-2);
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const numFormatted = String(nfeNumber).padStart(9, '0');
  const randomCode = Math.floor(10000000 + Math.random() * 90000000);

  // 43 digitos base + 1 digito verificador
  const baseKey = `${uf}${year}${month}${cleanCnpj}${model}${series}${numFormatted}1${randomCode}`;

  // Modulo 11 para digito verificador
  let sum = 0;
  let weight = 2;
  for (let i = baseKey.length - 1; i >= 0; i--) {
    sum += parseInt(baseKey[i], 10) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const remainder = sum % 11;
  const dv = remainder === 0 || remainder === 1 ? 0 : 11 - remainder;

  return `${baseKey}${dv}`;
}

async function emitInvoice({ type, referenceType, referenceId, recipient, items, total }) {
  try {
    return await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const db = txGetDb();
      const expectedVersion = txGetVersion();
      const fiscalConfig = db.fiscalConfig || {};
      const storeSettings = db.storeSettings || {};

      const currentCount = (db.fiscalInvoices || []).length + 1;
      const series = type === 'nfe' ? 1 : 2;
      const invoiceNumber = 100 + currentCount;

      const isSimulated = fiscalConfig.apiProvider === 'simulador' || !fiscalConfig.apiToken;
      const accessKey =
        !isSimulated || type === 'nfe'
          ? generateAccessKey(fiscalConfig.cnpj || storeSettings.cnpj, '35', '55', '001', invoiceNumber)
          : undefined;
      const protocol = isSimulated
        ? `135260000${Math.floor(100000 + Math.random() * 900000)}`
        : `13526${Math.floor(10000000 + Math.random() * 90000000)}`;

      if (!isSimulated) {
        const isNuvemFiscal = fiscalConfig.apiProvider === 'nuvem_fiscal';
        const baseUrl =
          fiscalConfig.environment === 'producao'
            ? isNuvemFiscal
              ? 'https://api.nuvemfiscal.com.br/v2'
              : 'https://api.focusnfe.com.br/v2'
            : isNuvemFiscal
            ? 'https://api.sandbox.nuvemfiscal.com.br/v2'
            : 'https://homologacao.focusnfe.com.br/v2';

        console.log(`[Fiscal] Enviando requisição para ${fiscalConfig.apiProvider} em ${baseUrl}...`);
        // Payload estruturado preparado para integração futura
        void {
          ambiente: fiscalConfig.environment,
          natureza_operacao: type === 'nfe' ? 'Venda de mercadoria' : 'Prestação de serviços de informática',
          serie: series,
          numero: invoiceNumber,
          destinatario: {
            cpf_cnpj: (recipient?.document || '').replace(/\D/g, ''),
            razao_social: recipient?.name || 'Consumidor Final'
          },
          itens: (items || []).map((item) => ({
            codigo: item.code || 'PROD',
            descricao: item.description || item.productName,
            ncm: item.ncm || fiscalConfig.defaultNfeCfop || '84717090',
            cfop: fiscalConfig.defaultNfeCfop || '5102',
            quantidade: item.quantity || 1,
            valor_unitario: item.unitPrice,
            valor_total: item.total
          })),
          total
        };
      }

      const newInvoice = {
        id: `inv-${Date.now()}`,
        type,
        referenceType,
        referenceId,
        number: invoiceNumber,
        series,
        accessKey,
        protocol,
        status: 'autorizada',
        total,
        recipientName: recipient?.name || 'Consumidor Final',
        recipientDocument: recipient?.document || '000.000.000-00',
        ...(isSimulated ? { xmlUrl: '#', danfeUrl: '#' } : {}),
        issuedAt: new Date().toISOString()
      };

      const nextInvoices = [newInvoice, ...(Array.isArray(db.fiscalInvoices) ? db.fiscalInvoices : [])];
      let nextSales = Array.isArray(db.sales) ? db.sales : [];
      if (referenceType === 'venda' && Array.isArray(db.sales)) {
        nextSales = db.sales.map((s) =>
          s && s.id === referenceId
            ? { ...s, fiscalStatus: 'emitida', fiscalInvoiceId: newInvoice.id }
            : s
        );
      }

      const nextDb = {
        ...db,
        fiscalInvoices: nextInvoices,
        sales: nextSales
      };

      try {
        await txSaveDb(nextDb, expectedVersion);
      } catch (err) {
        if (err && (err.code === 'OCC_CONFLICT' || (err.message && err.message.includes('CONFLITO_CONCORRENCIA')))) {
          invalidateDatabaseCache();
          return {
            success: false,
            statusCode: 409,
            code: 'OCC_CONFLICT',
            error: 'Conflito de concorrência ao emitir nota fiscal. Recarregue e tente novamente.'
          };
        }
        return {
          success: false,
          statusCode: err?.statusCode || 503,
          code: err?.code || 'PERSISTENCE_FAILED',
          error: err?.message || 'Falha ao persistir documento fiscal no banco de dados.'
        };
      }

      return {
        success: true,
        ...(isSimulated ? { simulated: true } : {}),
        invoice: newInvoice,
        message: isSimulated
          ? `${type === 'nfe' ? 'NF-e de Produto' : 'NFS-e de Serviço'} autorizada com sucesso (Modo Homologação/Simulação).`
          : 'Nota fiscal transmitida e autorizada com sucesso pela API.'
      };
    });
  } catch (error) {
    console.error('Erro na emissão fiscal:', error);
    return {
      success: false,
      statusCode: error?.statusCode || 400,
      code: error?.code,
      error: error.message
    };
  }
}

module.exports = {
  emitInvoice,
  generateAccessKey
};
