import { Customer, Quote, Sale, WorkOrder } from '../../types';
import {
  cleanCnpj,
  cleanDigits,
  formatCNPJ,
  isCnpjLike,
  validateCnpj
} from '../../services/cnpj';

export type CustomerPersonType = 'pf' | 'pj';

export type CustomerFilterCategory =
  | 'todos'
  | 'pf'
  | 'pj'
  | 'com_historico'
  | 'sem_historico'
  | 'incompletos';

export interface CustomerDocumentValidation {
  valid: boolean;
  normalized: string;
  formatted: string;
  detectedType: CustomerPersonType;
  error?: string;
}

export interface CepLookupData {
  cep: string;
  street: string;
  neighborhood: string;
  city: string;
  state: string;
  complement?: string;
}

export interface CepLookupResult {
  status: 'success' | 'invalid_cep' | 'not_found' | 'unavailable';
  data: CepLookupData | null;
  message: string;
}

export type DuplicateMatchReason = 'cpf' | 'cnpj' | 'phone' | 'whatsapp';

export interface CustomerDuplicateMatch {
  customer: Customer;
  reasons: DuplicateMatchReason[];
}

export interface CustomerActivitySummary {
  personType: CustomerPersonType;
  osCount: number;
  salesCount: number;
  quotesCount: number;
  totalOperations: number;
  hasHistory: boolean;
  isIncomplete: boolean;
}

export function normalizeText(value?: string | null): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function normalizeUpperText(value?: string | null): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

/**
 * Infere PF/PJ sem exigir alteração em registros legados sem personType ou sem CPF/CNPJ.
 */
export function resolveCustomerPersonType(customer?: Partial<Customer> | null): CustomerPersonType {
  if (!customer) return 'pf';
  if (customer.personType === 'pf' || customer.personType === 'pj') {
    return customer.personType;
  }
  if (
    isCnpjLike(customer.document) ||
    Boolean(customer.tradeName?.trim()) ||
    Boolean(customer.cnae?.trim()) ||
    Boolean(customer.stateRegistration?.trim()) ||
    Boolean(customer.legalNature?.trim()) ||
    Boolean(customer.porte?.trim()) ||
    Boolean(customer.simplesNacional?.trim())
  ) {
    return 'pj';
  }
  return 'pf';
}

export function formatCpf(value?: string | null): string {
  const digits = cleanDigits(value);
  if (!digits) return '';
  if (digits.length > 11) return digits;
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

export function formatCep(value?: string | null): string {
  const digits = cleanDigits(value).slice(0, 8);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export function formatPhoneBr(value?: string | null): string {
  const digits = cleanDigits(value);
  if (!digits) return '';
  const local = digits.length >= 12 && digits.startsWith('55') ? digits.slice(2) : digits;
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  return value ? value.trim() : digits;
}

export function validateCpf(value?: string | null): { valid: boolean; normalized: string; error?: string } {
  const raw = String(value || '').trim();
  if (!raw) {
    return { valid: false, normalized: '', error: 'Informe o CPF.' };
  }
  if (/[A-Za-z]/.test(raw)) {
    return { valid: false, normalized: cleanDigits(raw), error: 'CPF inválido: deve conter apenas números.' };
  }
  const digits = cleanDigits(raw);
  if (digits.length !== 11) {
    return {
      valid: false,
      normalized: digits,
      error: `CPF inválido: deve conter exatamente 11 dígitos (informado: ${digits.length}).`
    };
  }
  if (/^(\d)\1{10}$/.test(digits)) {
    return {
      valid: false,
      normalized: digits,
      error: 'CPF inválido: sequência de dígitos repetidos não é permitida.'
    };
  }

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits[i]) * (10 - i);
  }
  let remainder = (sum * 10) % 11;
  if (remainder === 10 || remainder === 11) remainder = 0;
  if (remainder !== Number(digits[9])) {
    return { valid: false, normalized: digits, error: 'CPF inválido: dígitos verificadores não conferem.' };
  }

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * (11 - i);
  }
  remainder = (sum * 10) % 11;
  if (remainder === 10 || remainder === 11) remainder = 0;
  if (remainder !== Number(digits[10])) {
    return { valid: false, normalized: digits, error: 'CPF inválido: dígitos verificadores não conferem.' };
  }

  return { valid: true, normalized: digits };
}

export function isValidCpf(value?: string | null): boolean {
  return validateCpf(value).valid;
}

/**
 * Valida CPF ou CNPJ (numérico ou alfanumérico) permitindo documento vazio.
 */
export function validateCustomerDocument(
  rawValue?: string | null,
  explicitPersonType?: CustomerPersonType
): CustomerDocumentValidation {
  const raw = String(rawValue || '').trim();
  const fallbackType: CustomerPersonType = explicitPersonType || 'pf';
  if (!raw) {
    return {
      valid: true,
      normalized: '',
      formatted: '',
      detectedType: fallbackType
    };
  }

  const cleanedCnpj = cleanCnpj(raw);
  const hasLetters = /[A-Z]/.test(cleanedCnpj);
  const treatAsCnpj =
    explicitPersonType === 'pj' ||
    (!explicitPersonType && (hasLetters || cleanedCnpj.length > 11));

  if (treatAsCnpj) {
    const cnpjResult = validateCnpj(raw);
    return {
      valid: cnpjResult.valid,
      normalized: cnpjResult.normalized,
      formatted: cnpjResult.valid ? formatCNPJ(cnpjResult.normalized) : raw.toUpperCase(),
      detectedType: 'pj',
      error: cnpjResult.error
    };
  }

  const cpfResult = validateCpf(raw);
  return {
    valid: cpfResult.valid,
    normalized: cpfResult.normalized,
    formatted: cpfResult.valid ? formatCpf(cpfResult.normalized) : raw,
    detectedType: 'pf',
    error: cpfResult.error
  };
}

/**
 * Critério seguro e retrocompatível para cadastro incompleto:
 * exige identificação nominal e pelo menos um canal de contato básico (telefone/WhatsApp >= 8 dígitos ou e-mail).
 * Clientes antigos sem CPF/CNPJ não são classificados como incompletos/inválidos.
 */
export function isCustomerIncomplete(customer?: Partial<Customer> | null): boolean {
  if (!customer) return true;
  const hasName = Boolean(String(customer.name || '').trim());
  const phoneLen = cleanDigits(customer.phone).length;
  const waLen = cleanDigits(customer.whatsapp).length;
  const hasContact = Math.max(phoneLen, waLen) >= 8 || Boolean(String(customer.email || '').trim());
  return !hasName || !hasContact;
}

export function formatCustomerDocumentDisplay(document?: string | null): string {
  const raw = String(document || '').trim();
  if (!raw) return 'Não informado';
  if (isCnpjLike(raw)) return formatCNPJ(raw);
  const digits = cleanDigits(raw);
  if (digits.length === 11 && !/[A-Za-z]/.test(raw)) return formatCpf(digits);
  return raw;
}

export function matchesCustomerSearch(customer: Customer, rawQuery: string): boolean {
  const query = String(rawQuery || '').trim();
  if (!query) return true;

  const normQuery = normalizeText(query);
  const cleanAlnumQuery = cleanCnpj(query).toLowerCase();
  const digitsQuery = cleanDigits(query);

  const textFields = [
    customer.name,
    customer.tradeName,
    customer.email,
    customer.city,
    customer.neighborhood,
    customer.notes
  ];

  if (textFields.some((field) => field && normalizeText(field).includes(normQuery))) {
    return true;
  }

  if (customer.document) {
    if (normalizeText(customer.document).includes(normQuery)) {
      return true;
    }
    const cleanDoc = cleanCnpj(customer.document).toLowerCase();
    if (cleanAlnumQuery.length >= 2 && cleanDoc.includes(cleanAlnumQuery)) {
      return true;
    }
  }

  if (digitsQuery.length >= 2) {
    const phoneDigits = cleanDigits(customer.phone);
    const waDigits = cleanDigits(customer.whatsapp);
    const docDigits = cleanDigits(customer.document);
    if (
      (phoneDigits && phoneDigits.includes(digitsQuery)) ||
      (waDigits && waDigits.includes(digitsQuery)) ||
      (docDigits && docDigits.includes(digitsQuery))
    ) {
      return true;
    }
  }

  return false;
}

function normalizePhoneCompareKey(phone?: string | null): string {
  const d = cleanDigits(phone);
  if (!d) return '';
  if (d.length >= 12 && d.startsWith('55')) {
    return d.slice(2);
  }
  return d;
}

export function phonesMatchNormalized(a?: string | null, b?: string | null): boolean {
  const keyA = normalizePhoneCompareKey(a);
  const keyB = normalizePhoneCompareKey(b);
  if (keyA.length < 8 || keyB.length < 8) return false;
  if (keyA === keyB) return true;
  if (keyA.length >= 10 && keyB.length >= 10) {
    return keyA === keyB;
  }
  return keyA.endsWith(keyB) || keyB.endsWith(keyA);
}

/**
 * Detecta possíveis clientes duplicados por CPF, CNPJ, telefone ou WhatsApp normalizados.
 * Nunca considera duplicidade apenas por nome semelhante.
 */
export function findPotentialCustomerDuplicates(
  customers: Customer[],
  candidate: {
    document?: string;
    phone?: string;
    whatsapp?: string;
    excludeId?: string;
  }
): CustomerDuplicateMatch[] {
  const candDoc = cleanCnpj(candidate.document);
  const candIsCnpj = isCnpjLike(candDoc);
  const candDocDigits = cleanDigits(candidate.document);
  const hasDocKey = candIsCnpj || (!/[A-Z]/.test(candDoc) && candDocDigits.length === 11);

  const phoneCandidates = [candidate.phone, candidate.whatsapp].filter(
    (v) => cleanDigits(v).length >= 8
  );

  const matches: CustomerDuplicateMatch[] = [];

  for (const existing of customers) {
    if (!existing) continue;
    if (candidate.excludeId && existing.id === candidate.excludeId) continue;

    const reasons = new Set<DuplicateMatchReason>();

    if (hasDocKey && existing.document) {
      const existingDoc = cleanCnpj(existing.document);
      if (candIsCnpj && existingDoc === candDoc) {
        reasons.add('cnpj');
      } else if (!candIsCnpj && !/[A-Z]/.test(existingDoc) && cleanDigits(existing.document) === candDocDigits) {
        reasons.add('cpf');
      }
    }

    for (const p of phoneCandidates) {
      if (existing.phone && phonesMatchNormalized(p, existing.phone)) {
        reasons.add('phone');
      }
      if (existing.whatsapp && phonesMatchNormalized(p, existing.whatsapp)) {
        reasons.add('whatsapp');
      }
    }

    if (reasons.size > 0) {
      matches.push({
        customer: existing,
        reasons: Array.from(reasons)
      });
    }
  }

  return matches;
}

function recordMatchesCustomer(
  record: { customerId?: string; customerCpf?: string; customerPhone?: string },
  customer: Customer,
  docIsCnpj: boolean,
  cleanDocKey: string
): boolean {
  if (record.customerId) {
    return record.customerId === customer.id;
  }

  if (cleanDocKey && cleanDocKey.length >= 11 && record.customerCpf) {
    const recDoc = docIsCnpj ? cleanCnpj(record.customerCpf) : cleanDigits(record.customerCpf);
    if (recDoc === cleanDocKey) return true;
  }

  if (record.customerPhone && cleanDigits(record.customerPhone).length >= 8) {
    if (
      phonesMatchNormalized(customer.phone, record.customerPhone) ||
      phonesMatchNormalized(customer.whatsapp, record.customerPhone)
    ) {
      return true;
    }
  }

  return false;
}

export function buildCustomerActivityMap(
  customers: Customer[],
  workOrders: WorkOrder[] = [],
  sales: Sale[] = [],
  quotes: Quote[] = []
): Map<string, CustomerActivitySummary> {
  const map = new Map<string, CustomerActivitySummary>();

  for (const c of customers) {
    const personType = resolveCustomerPersonType(c);
    const docIsCnpj = isCnpjLike(c.document);
    const cleanDocKey = docIsCnpj ? cleanCnpj(c.document) : cleanDigits(c.document);

    let osCount = 0;
    for (const o of workOrders) {
      if (recordMatchesCustomer(o, c, docIsCnpj, cleanDocKey)) {
        osCount += 1;
      }
    }

    let salesCount = 0;
    for (const s of sales) {
      if (recordMatchesCustomer(s, c, docIsCnpj, cleanDocKey)) {
        salesCount += 1;
      }
    }

    let quotesCount = 0;
    for (const q of quotes) {
      if (Boolean(q.customerId) && q.customerId === c.id) {
        quotesCount += 1;
      }
    }

    const totalOperations = osCount + salesCount + quotesCount;
    map.set(c.id, {
      personType,
      osCount,
      salesCount,
      quotesCount,
      totalOperations,
      hasHistory: osCount > 0 || salesCount > 0,
      isIncomplete: isCustomerIncomplete(c)
    });
  }

  return map;
}

export function resolveCustomerWhatsAppUrl(customer: Partial<Customer>, message?: string): string | null {
  const rawDigits = cleanDigits(customer.whatsapp || customer.phone);
  if (rawDigits.length < 8) return null;
  const full = rawDigits.startsWith('55') ? rawDigits : `55${rawDigits}`;
  const defaultMsg = message ?? `Olá ${customer.name || ''}, tudo bem?`.trim();
  return `https://wa.me/${full}?text=${encodeURIComponent(defaultMsg)}`;
}

export async function lookupCep(rawCep: string): Promise<CepLookupResult> {
  const digits = cleanDigits(rawCep);
  if (digits.length !== 8) {
    return {
      status: 'invalid_cep',
      data: null,
      message: 'CEP inválido: informe exatamente 8 dígitos numéricos.'
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`, {
      signal: controller.signal
    });
    if (!res.ok) {
      return {
        status: 'unavailable',
        data: null,
        message: 'Serviço ViaCEP indisponível no momento. Preencha o endereço manualmente.'
      };
    }
    const payload = await res.json();
    if (!payload || payload.erro) {
      return {
        status: 'not_found',
        data: null,
        message: 'CEP não localizado na base ViaCEP. Preencha o endereço manualmente.'
      };
    }

    return {
      status: 'success',
      data: {
        cep: formatCep(payload.cep || digits),
        street: String(payload.logradouro || '').trim().toUpperCase(),
        neighborhood: String(payload.bairro || '').trim().toUpperCase(),
        city: String(payload.localidade || '').trim().toUpperCase(),
        state: String(payload.uf || '').trim().toUpperCase(),
        complement: String(payload.complemento || '').trim().toUpperCase() || undefined
      },
      message: 'Endereço carregado automaticamente pelo CEP.'
    };
  } catch {
    return {
      status: 'unavailable',
      data: null,
      message: 'Consulta de CEP indisponível no momento. Preencha o endereço manualmente.'
    };
  } finally {
    clearTimeout(timeout);
  }
}
