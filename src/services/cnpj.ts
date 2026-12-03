import { api } from './api';

export interface CNPJData {
  cnpj: string;
  formattedCnpj: string;
  name: string;
  razaoSocial: string;
  nomeFantasia: string;
  phone: string;
  whatsapp: string;
  email: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  cep: string;
  address: string;
  stateRegistration?: string;
  status: string;
  openingDate?: string;
  cnae?: string;
  legalNature?: string;
  porte?: string;
  tipo?: string;
  simplesNacional?: string;
  mei?: string;
  partners?: string;
}

export interface CnpjValidationResult {
  valid: boolean;
  normalized: string;
  isAlphanumeric: boolean;
  error?: string;
}

export type CnpjLookupStatus =
  | 'success'
  | 'invalid_cnpj'
  | 'not_found'
  | 'external_unavailable';

export interface CnpjLookupDetailedResult {
  status: CnpjLookupStatus;
  data: CNPJData | null;
  message: string;
  validation: CnpjValidationResult;
}

export class CnpjValidationError extends Error {
  code = 'INVALID_CNPJ';
  constructor(message: string) {
    super(message);
    this.name = 'CnpjValidationError';
  }
}

export class CnpjExternalUnavailableError extends Error {
  code = 'EXTERNAL_UNAVAILABLE';
  constructor(message: string) {
    super(message);
    this.name = 'CnpjExternalUnavailableError';
  }
}

const CNPJ_STRUCTURE_REGEX = /^[A-Z0-9]{12}[0-9]{2}$/;
const REPEATED_CNPJ_REGEX = /^([A-Z0-9])\1{13}$/;
const WEIGHTS_DV1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const WEIGHTS_DV2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

/**
 * Extrai apenas dígitos numéricos (mantido para CPF, telefone, WhatsApp e CEP).
 */
export function cleanDigits(value?: string | null): string {
  return (value || '').replace(/\D/g, '');
}

/**
 * Normaliza entrada de CNPJ removendo apenas pontuação permitida (., -, /) e espaços,
 * convertendo letras para maiúsculas. NÃO trunca entradas com mais de 14 caracteres.
 */
export function cleanCnpj(value?: string | null): string {
  return String(value || '')
    .replace(/[.\-\/\s]/g, '')
    .toUpperCase();
}

/**
 * Calcula um dígito verificador de CNPJ pelo algoritmo oficial Módulo 11 (ASCII - 48).
 */
function calculateCnpjDv(base: string, weights: number[]): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    const charValue = base.charCodeAt(i) - 48;
    sum += charValue * weights[i];
  }
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

/**
 * Valida CNPJ numérico tradicional ou alfanumérico (padrão oficial Receita Federal - Julho/2026)
 * utilizando Módulo 11 com conversão ASCII - 48.
 */
export function validateCnpj(value?: string | null): CnpjValidationResult {
  const normalized = cleanCnpj(value);
  const isAlphanumeric = /[A-Z]/.test(normalized);

  if (!normalized) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: 'Informe o CNPJ.'
    };
  }

  if (!/^[A-Z0-9]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: 'CNPJ contém caracteres não permitidos. Use apenas letras (A-Z) e números (0-9).'
    };
  }

  if (normalized.length !== 14) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: `CNPJ inválido: deve conter exatamente 14 caracteres (informado: ${normalized.length}).`
    };
  }

  if (!CNPJ_STRUCTURE_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: 'CNPJ inválido: os dois últimos dígitos verificadores devem ser exclusivamente numéricos.'
    };
  }

  if (REPEATED_CNPJ_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: 'CNPJ inválido: sequência de caracteres repetidos não é permitida.'
    };
  }

  const dv1 = calculateCnpjDv(normalized.slice(0, 12), WEIGHTS_DV1);
  const dv2 = calculateCnpjDv(normalized.slice(0, 12) + String(dv1), WEIGHTS_DV2);

  if (Number(normalized[12]) !== dv1 || Number(normalized[13]) !== dv2) {
    return {
      valid: false,
      normalized,
      isAlphanumeric,
      error: 'CNPJ inválido: dígitos verificadores não conferem.'
    };
  }

  return {
    valid: true,
    normalized,
    isAlphanumeric
  };
}

export function isValidCnpj(value?: string | null): boolean {
  return validateCnpj(value).valid;
}

/**
 * Identifica se um documento possui estrutura de CNPJ (numérico de 14 dígitos ou alfanumérico).
 */
export function isCnpjLike(value?: string | null): boolean {
  const normalized = cleanCnpj(value);
  return normalized.length === 14 && CNPJ_STRUCTURE_REGEX.test(normalized);
}

/**
 * Formata CNPJ numérico ou alfanumérico no padrão XX.XXX.XXX/XXXX-DD.
 * Não trunca entradas acima de 14 caracteres para não mascarar erros de tamanho.
 */
export function formatCNPJ(value?: string | null): string {
  const clean = cleanCnpj(value);
  if (!clean) return '';
  if (clean.length > 14 || !/^[A-Z0-9]+$/.test(clean)) return clean;
  if (clean.length <= 2) return clean;
  if (clean.length <= 5) return `${clean.slice(0, 2)}.${clean.slice(2)}`;
  if (clean.length <= 8) return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5)}`;
  if (clean.length <= 12) return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8)}`;
  return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12)}`;
}

function mapExternalPayload(raw: any, clean: string, formattedCnpj: string): CNPJData {
  const phone = [raw.ddd_telefone_1, raw.ddd_telefone_2].filter(Boolean)[0] || '';
  const formattedPhone = phone
    ? String(phone).replace(/\D/g, '').replace(/(\d{2})(\d{4,5})(\d{4})/, '($1) $2-$3')
    : '';

  const street =
    [raw.descricao_tipo_de_logradouro, raw.logradouro].filter(Boolean).join(' ').trim().toUpperCase() ||
    (raw.logradouro || '').trim().toUpperCase();
  const num = (raw.numero || 'S/N').trim().toUpperCase();
  const comp = (raw.complemento || '').trim().toUpperCase();
  const neigh = (raw.bairro || '').trim().toUpperCase();
  const city = (raw.municipio || '').trim().toUpperCase();
  const uf = (raw.uf || '').trim().toUpperCase();
  const cep = (raw.cep || '').replace(/\D/g, '').replace(/(\d{5})(\d{3})/, '$1-$2');

  let openingDate = raw.data_inicio_atividade || raw.abertura || '';
  if (openingDate && openingDate.includes('-') && openingDate.length >= 10) {
    const [y, m, d] = openingDate.split('T')[0].split('-');
    openingDate = `${d}/${m}/${y}`;
  }

  const cnae =
    raw.cnae_fiscal && raw.cnae_fiscal_descricao
      ? `${raw.cnae_fiscal} - ${raw.cnae_fiscal_descricao}`.toUpperCase()
      : (raw.cnae_fiscal_descricao || '').toUpperCase();

  let partners = '';
  if (Array.isArray(raw.qsa) && raw.qsa.length > 0) {
    partners = raw.qsa
      .map((s: any) =>
        `${s.nome_socio || s.nome || ''}${s.qualificacao_socio || s.qual ? ` (${s.qualificacao_socio || s.qual})` : ''}`
          .trim()
          .toUpperCase()
      )
      .filter(Boolean)
      .slice(0, 3)
      .join(', ');
  }

  const addressParts = [
    street ? `${street}, ${num}` : '',
    comp,
    neigh,
    city && uf ? `${city} - ${uf}` : city || uf,
    cep ? `CEP: ${cep}` : ''
  ].filter(Boolean);

  return {
    cnpj: clean,
    formattedCnpj,
    name: (raw.razao_social || raw.nome_fantasia || '').trim().toUpperCase(),
    razaoSocial: (raw.razao_social || '').trim().toUpperCase(),
    nomeFantasia: (raw.nome_fantasia || raw.razao_social || '').trim().toUpperCase(),
    stateRegistration: (raw.inscricao_estadual || raw.ie || 'ISENTO').trim().toUpperCase(),
    phone: formattedPhone,
    whatsapp: formattedPhone,
    email: (raw.email || '').trim().toLowerCase(),
    street,
    number: num,
    complement: comp,
    neighborhood: neigh,
    city,
    state: uf,
    cep,
    address: addressParts.join(', ').toUpperCase(),
    status: (raw.descricao_situacao_cadastral || 'ATIVA').trim().toUpperCase(),
    openingDate,
    cnae,
    legalNature: (raw.natureza_juridica || '').trim().toUpperCase(),
    porte: (raw.porte || '').trim().toUpperCase(),
    tipo: (raw.descricao_identificador_matriz_filial || '').trim().toUpperCase(),
    simplesNacional: raw.opcao_pelo_simples === true ? 'SIM' : raw.opcao_pelo_simples === false ? 'NÃO' : 'NÃO OPTANTE',
    mei: raw.data_opcao_pelo_mei ? 'SIM' : 'NÃO',
    partners
  };
}

/**
 * Consulta detalhada de CNPJ diferenciando:
 * - Erro de validação matemática/estrutural (invalid_cnpj)
 * - Ausência na base externa (not_found)
 * - Indisponibilidade ou incompatibilidade de consulta externa (external_unavailable)
 * - Sucesso (success)
 */
export async function lookupCNPJDetailed(rawCnpj: string): Promise<CnpjLookupDetailedResult> {
  const validation = validateCnpj(rawCnpj);
  if (!validation.valid) {
    return {
      status: 'invalid_cnpj',
      data: null,
      message: validation.error || 'CNPJ inválido.',
      validation
    };
  }

  const clean = validation.normalized;
  const formattedCnpj = formatCNPJ(clean);

  let hadNotFound = false;
  let hadUnavailable = false;

  // 1. Tentar via backend autenticado (/api/cnpj/:cnpj)
  try {
    const data = await api.lookupCnpj(clean);
    if (data && (data.name || data.razaoSocial)) {
      return {
        status: 'success',
        data: {
          ...data,
          cnpj: clean,
          formattedCnpj: data.formattedCnpj || formattedCnpj
        } as CNPJData,
        message: 'Dados da empresa importados com sucesso!',
        validation
      };
    }
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.includes('404') || msg.toLowerCase().includes('não localizado')) {
      hadNotFound = true;
    } else {
      hadUnavailable = true;
    }
  }

  // 2. Fallback direto 1: Minha Receita (https://minhareceita.org)
  try {
    const res = await fetch(`https://minhareceita.org/${clean}`);
    if (res.ok) {
      const r = await res.json();
      if (r && (r.razao_social || r.nome_fantasia)) {
        return {
          status: 'success',
          data: mapExternalPayload(r, clean, formattedCnpj),
          message: 'Dados da empresa importados com sucesso!',
          validation
        };
      }
    } else if (res.status === 404) {
      hadNotFound = true;
    } else {
      hadUnavailable = true;
    }
  } catch {
    hadUnavailable = true;
  }

  // 3. Fallback direto 2: Brasil API
  try {
    const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${clean}`);
    if (res.ok) {
      const b = await res.json();
      if (b && (b.razao_social || b.nome_fantasia)) {
        return {
          status: 'success',
          data: mapExternalPayload(b, clean, formattedCnpj),
          message: 'Dados da empresa importados com sucesso!',
          validation
        };
      }
    } else if (res.status === 404) {
      hadNotFound = true;
    } else {
      hadUnavailable = true;
    }
  } catch {
    hadUnavailable = true;
  }

  if (hadUnavailable && !hadNotFound) {
    return {
      status: 'external_unavailable',
      data: null,
      message: validation.isAlphanumeric
        ? 'CNPJ alfanumérico válido matematicamente, mas a consulta externa está indisponível para este formato no momento. Preencha os dados manualmente.'
        : 'CNPJ válido matematicamente, mas a consulta externa está indisponível no momento. Preencha os dados manualmente.',
      validation
    };
  }

  return {
    status: 'not_found',
    data: null,
    message: validation.isAlphanumeric
      ? 'CNPJ alfanumérico válido matematicamente, mas não localizado ou sem retorno na consulta externa atual. Preencha os dados manualmente.'
      : 'CNPJ válido matematicamente, porém não localizado na consulta externa da Receita Federal.',
    validation
  };
}

/**
 * Consulta dados cadastrais completos de CNPJ preservando compatibilidade com chamadores existentes.
 * Lança CnpjValidationError se o CNPJ for matematicamente inválido e
 * CnpjExternalUnavailableError se a consulta externa estiver indisponível para um CNPJ válido.
 */
export async function lookupCNPJ(rawCnpj: string): Promise<CNPJData | null> {
  const result = await lookupCNPJDetailed(rawCnpj);
  if (result.status === 'invalid_cnpj') {
    throw new CnpjValidationError(result.message);
  }
  if (result.status === 'external_unavailable') {
    throw new CnpjExternalUnavailableError(result.message);
  }
  if (result.status === 'not_found') {
    return null;
  }
  return result.data;
}
