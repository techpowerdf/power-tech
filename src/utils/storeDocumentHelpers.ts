import { StoreSettings } from '../types';

export const PIX_TYPE_LABELS: Record<StoreSettings['pixType'], string> = {
  cpf: 'CPF',
  cnpj: 'CNPJ',
  telefone: 'Celular/WhatsApp',
  email: 'E-mail',
  aleatoria: 'Chave Aleatória'
};

export function formatPixTypeLabel(pixType?: StoreSettings['pixType']): string {
  if (!pixType) return 'Chave';
  return PIX_TYPE_LABELS[pixType] || 'Chave';
}

export function formatPixSummary(pixKey?: string, pixType?: StoreSettings['pixType']): string {
  const cleanKey = (pixKey || '').trim();
  if (!cleanKey) return '';
  if (pixType && PIX_TYPE_LABELS[pixType]) {
    return `${PIX_TYPE_LABELS[pixType]}: ${cleanKey}`;
  }
  return cleanKey;
}

export function resolveInitialPrintFormat(
  docType: 'os' | 'sale' | 'quote',
  storeSettings?: Partial<StoreSettings>
): 'a4' | 'termica' {
  if (
    docType === 'sale' &&
    (storeSettings?.printerType === 'termica_80mm' || storeSettings?.printerType === 'termica_58mm')
  ) {
    return 'termica';
  }
  return 'a4';
}

export function resolveThermalPaperWidth(storeSettings?: Partial<StoreSettings>): '58mm' | '80mm' {
  return storeSettings?.printerType === 'termica_58mm' ? '58mm' : '80mm';
}

export type SaleCopiesMode = 'inteira' | 'meia' | 'duas_vias';

export function resolveDefaultSaleCopies(storeSettings?: Partial<StoreSettings>): 1 | 2 {
  return storeSettings?.defaultSaleCopies === 2 ? 2 : 1;
}

export function resolveDefaultSaleCopiesMode(
  storeSettings?: Partial<StoreSettings>,
  initialMode?: SaleCopiesMode
): SaleCopiesMode {
  if (initialMode === 'inteira' || initialMode === 'meia' || initialMode === 'duas_vias') {
    return initialMode;
  }
  if (storeSettings?.defaultSaleCopies === 2) {
    return 'duas_vias';
  }
  if (storeSettings?.defaultSaleA4Layout === 'folha_inteira') {
    return 'inteira';
  }
  return 'meia';
}

export function resolveDefaultOsCopiesMode(
  initialOSCopiesMode?: 'inteira' | 'ambas' | 'cliente',
  storeSettings?: Partial<StoreSettings>
): 'inteira' | 'ambas' | 'cliente' {
  if (initialOSCopiesMode) return initialOSCopiesMode;
  if (
    storeSettings?.defaultOsCopiesMode === 'inteira' ||
    storeSettings?.defaultOsCopiesMode === 'ambas' ||
    storeSettings?.defaultOsCopiesMode === 'cliente'
  ) {
    return storeSettings.defaultOsCopiesMode;
  }
  return 'inteira';
}

export function resolveQuoteDefaults(storeSettings?: Partial<StoreSettings>): {
  validDays: number;
  notes: string;
} {
  const rawDays = Number(storeSettings?.quoteDefaultValidDays);
  const validDays = Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 365 ? Math.round(rawDays) : 10;
  const notes =
    storeSettings?.quoteDefaultNotes !== undefined
      ? storeSettings.quoteDefaultNotes
      : 'Condições: Pagamento em até 3x no cartão ou 5% de desconto no PIX.';
  return { validDays, notes };
}

export function resolveDefaultTechnicianName(storeSettings?: Partial<StoreSettings>): string {
  const configured = (storeSettings?.defaultTechnicianName || '').trim();
  return configured ? configured.toUpperCase() : 'TÉCNICO RESPONSÁVEL';
}
