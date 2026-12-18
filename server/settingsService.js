const {
  InfinitePayFeeValidationError,
  validateAndNormalizeInfinitePayFees
} = require('./infinitePayFeeService');

class SettingsServiceError extends Error {
  constructor(message, statusCode = 400, code = 'SETTINGS_VALIDATION_ERROR', extra = {}) {
    super(message);
    this.name = 'SettingsServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.extra = extra;
  }
}

const VALID_PIX_TYPES = new Set(['cpf', 'cnpj', 'telefone', 'email', 'aleatoria']);
const VALID_PRINTER_TYPES = new Set(['termica_80mm', 'termica_58mm', 'a4']);
const VALID_SALE_COPIES = new Set([1, 2]);
const VALID_SALE_A4_LAYOUTS = new Set(['meia_folha', 'folha_inteira']);
const VALID_OS_COPIES_MODES = new Set(['inteira', 'ambas', 'cliente']);
const VALID_THEME_MODES = new Set(['escuro', 'claro', 'misto']);
const VALID_FONT_FAMILIES = new Set(['system', 'inter', 'roboto', 'segoe', 'poppins', 'opensans', 'fira']);
const VALID_FONT_SIZE_TEXT = new Set(['pequeno', 'padrao', 'medio', 'grande', 'extra_grande']);
const VALID_FONT_SIZE_HEADING = new Set(['compacto', 'padrao', 'grande', 'destaque']);
const VALID_FONT_SIZE_FOOTER = new Set(['pequeno', 'padrao', 'medio', 'grande']);
const VALID_BADGE_PADDINGS = new Set(['compacto', 'padrao', 'amplo', 'destaque']);
const VALID_UI_DENSITIES = new Set(['padrao', 'compacta']);

const PERMISSION_KEYS = [
  'dashboard',
  'workOrders',
  'workOrdersDelete',
  'pos',
  'quotes',
  'inventory',
  'services',
  'customers',
  'companies',
  'expenses',
  'reports',
  'fiscal',
  'backup',
  'settings'
];

const SERVER_READONLY_SETTINGS_KEYS = new Set([
  'publicTrackingUrl',
  'tunnelActive',
  'detectedLocalIp',
  'isPort80Active',
  'detectedLocalUrl',
  'updatedAt',
  'settingsVersion',
  '_expectedVersion',
  'expectedVersion'
]);

const EXPENSE_SETTINGS_KEYS = new Set(['expenseCategories', 'recurringExpenses']);

const USER_PREFERENCE_KEYS = new Set([
  'themeMode',
  'fontFamily',
  'fontSizeText',
  'fontSizeHeading',
  'fontSizeFooter',
  'uiDensity',
  'sidebarCollapsed',
  'dashboardLogoSize',
  'storeNameFontSize',
  'storeNameColor',
  'selectionTabFontSize',
  'selectionTabActiveColor',
  'selectionTabTextColor',
  'iconSizeGeneral',
  'iconColorGeneral',
  'badgeFontSize',
  'badgePadding',
  'priceHighlightColor',
  'primaryColor',
  'statusColors',
  'customerNameFontSize',
  'customerNameColor',
  'osNumberFontSize',
  'osNumberColor',
  'actionIconSize'
]);

const GLOBAL_STORE_SETTINGS_KEYS = new Set([
  'storeName',
  'tradeName',
  'cnpj',
  'ie',
  'phone',
  'whatsapp',
  'email',
  'street',
  'number',
  'neighborhood',
  'city',
  'state',
  'cep',
  'pixKey',
  'pixType',
  'warrantyTerms',
  'printerType',
  'autoPrintAfterSave',
  'defaultSaleCopies',
  'defaultSaleA4Layout',
  'defaultOsCopiesMode',
  'infinitePayFees',
  'defaultTechnicianName',
  'quoteDefaultValidDays',
  'quoteDefaultNotes',
  'documentFooterNote',
  'osDeliveredMessageEnabled',
  'osDeliveredMessageTemplate',
  'osReadyMessageEnabled',
  'osReadyMessageTemplate',
  'osReviewMessageEnabled',
  'osReviewMessageTemplate',
  'posSaleMessageEnabled',
  'posSaleMessageTemplate',
  'posReviewMessageEnabled',
  'posReviewMessageTemplate',
  'googleReviewUrl',
  'autoSendPdfWhatsApp',
  'posAutoSendPdfWhatsApp',
  'osAutoSendPdfWhatsApp',
  'documentsDirectory',
  'systemUrl'
]);

const ALLOWED_SETTINGS_KEYS = new Set([
  ...EXPENSE_SETTINGS_KEYS,
  ...USER_PREFERENCE_KEYS,
  ...GLOBAL_STORE_SETTINGS_KEYS
]);

/**
 * Returns canonical default permissions for a role including all 14 system modules.
 */
function buildDefaultUserPermissions(role = 'operador') {
  if (role === 'admin') {
    return {
      dashboard: true,
      workOrders: true,
      workOrdersDelete: true,
      pos: true,
      quotes: true,
      inventory: true,
      services: true,
      customers: true,
      companies: true,
      expenses: true,
      reports: true,
      fiscal: true,
      backup: true,
      settings: true
    };
  }
  return {
    dashboard: true,
    workOrders: true,
    workOrdersDelete: false,
    pos: true,
    quotes: true,
    inventory: false,
    services: false,
    customers: true,
    companies: true,
    expenses: true,
    reports: true,
    fiscal: false,
    backup: false,
    settings: false
  };
}

/**
 * Merges and restricts user permission maps to known boolean module keys.
 */
function normalizeUserPermissions(rawPermissions, role = 'operador') {
  const defaults = buildDefaultUserPermissions(role);
  if (!rawPermissions || typeof rawPermissions !== 'object' || Array.isArray(rawPermissions)) {
    return defaults;
  }
  const merged = { ...defaults };
  for (const key of PERMISSION_KEYS) {
    if (key in rawPermissions && typeof rawPermissions[key] === 'boolean') {
      merged[key] = rawPermissions[key];
    }
  }
  return merged;
}

function normalizeFontSizeHeading(value) {
  if (value === 'pequeno') return 'compacto';
  if (value === 'medio') return 'grande';
  if (value === 'extra_grande') return 'destaque';
  return value;
}

function validateClampedNumber(value, fieldName, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new SettingsServiceError(`Valor numérico inválido para ${fieldName}.`, 400, 'INVALID_SETTINGS_NUMBER');
  }
  return Math.min(max, Math.max(min, num));
}

function validateVisualPreferenceEntries(entries, out) {
  const numericBounds = {
    dashboardLogoSize: [24, 120],
    storeNameFontSize: [10, 36],
    selectionTabFontSize: [10, 24],
    iconSizeGeneral: [12, 36],
    badgeFontSize: [8, 20],
    customerNameFontSize: [10, 26],
    osNumberFontSize: [10, 28],
    actionIconSize: [10, 28]
  };

  for (const [key, rawVal] of entries) {
    if (key === 'themeMode') {
      if (!VALID_THEME_MODES.has(rawVal)) {
        throw new SettingsServiceError('Tema inválido. Utilize escuro, claro ou misto.', 400, 'INVALID_THEME_MODE');
      }
      out.themeMode = rawVal;
    } else if (key === 'fontFamily') {
      if (!VALID_FONT_FAMILIES.has(rawVal)) {
        throw new SettingsServiceError('Família de fonte inválida.', 400, 'INVALID_FONT_FAMILY');
      }
      out.fontFamily = rawVal;
    } else if (key === 'fontSizeText') {
      if (!VALID_FONT_SIZE_TEXT.has(rawVal)) {
        throw new SettingsServiceError('Tamanho de fonte de texto inválido.', 400, 'INVALID_FONT_SIZE');
      }
      out.fontSizeText = rawVal;
    } else if (key === 'fontSizeHeading') {
      const normalized = normalizeFontSizeHeading(rawVal);
      if (!VALID_FONT_SIZE_HEADING.has(normalized)) {
        throw new SettingsServiceError('Tamanho de fonte de títulos inválido.', 400, 'INVALID_FONT_SIZE');
      }
      out.fontSizeHeading = normalized;
    } else if (key === 'fontSizeFooter') {
      if (!VALID_FONT_SIZE_FOOTER.has(rawVal)) {
        throw new SettingsServiceError('Tamanho de fonte de rodapé inválido.', 400, 'INVALID_FONT_SIZE');
      }
      out.fontSizeFooter = rawVal;
    } else if (key === 'uiDensity') {
      if (!VALID_UI_DENSITIES.has(rawVal)) {
        throw new SettingsServiceError('Densidade de interface inválida.', 400, 'INVALID_UI_DENSITY');
      }
      out.uiDensity = rawVal;
    } else if (key === 'sidebarCollapsed') {
      if (typeof rawVal !== 'boolean') {
        throw new SettingsServiceError('sidebarCollapsed deve ser booleano.', 400, 'INVALID_BOOLEAN_FIELD');
      }
      out.sidebarCollapsed = rawVal;
    } else if (key === 'badgePadding') {
      if (!VALID_BADGE_PADDINGS.has(rawVal)) {
        throw new SettingsServiceError('Espaçamento de badge inválido.', 400, 'INVALID_BADGE_PADDING');
      }
      out.badgePadding = rawVal;
    } else if (key === 'statusColors') {
      if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) {
        throw new SettingsServiceError('statusColors deve ser um mapa de cores válido.', 400, 'INVALID_STATUS_COLORS');
      }
      const cleanColors = {};
      for (const [stKey, hexVal] of Object.entries(rawVal)) {
        if (typeof hexVal === 'string' && hexVal.trim().length > 0 && hexVal.trim().length <= 32) {
          cleanColors[String(stKey).slice(0, 40)] = hexVal.trim();
        }
      }
      out.statusColors = cleanColors;
    } else if (key in numericBounds) {
      const [min, max] = numericBounds[key];
      out[key] = validateClampedNumber(rawVal, key, min, max);
    } else if (
      key === 'storeNameColor' ||
      key === 'selectionTabActiveColor' ||
      key === 'selectionTabTextColor' ||
      key === 'iconColorGeneral' ||
      key === 'priceHighlightColor' ||
      key === 'primaryColor' ||
      key === 'customerNameColor' ||
      key === 'osNumberColor'
    ) {
      if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string') {
        throw new SettingsServiceError(`Cor inválida para ${key}.`, 400, 'INVALID_COLOR_FIELD');
      }
      out[key] = String(rawVal || '').trim().slice(0, 32);
    }
  }
}

function validateAndSanitizeSettingsPatch(patch = {}) {
  const sanitized = {};
  const visualEntries = [];

  for (const [key, value] of Object.entries(patch)) {
    if (SERVER_READONLY_SETTINGS_KEYS.has(key)) {
      continue;
    }
    if (!ALLOWED_SETTINGS_KEYS.has(key)) {
      throw new SettingsServiceError(
        `Campo de configuração não permitido: ${key}`,
        400,
        'INVALID_SETTINGS_FIELD'
      );
    }

    if (USER_PREFERENCE_KEYS.has(key)) {
      if (value !== undefined) {
        visualEntries.push([key, value]);
      }
      continue;
    }

    if (value === undefined) continue;

    if (key === 'pixType') {
      if (!VALID_PIX_TYPES.has(value)) {
        throw new SettingsServiceError('Tipo de chave PIX inválido.', 400, 'INVALID_PIX_TYPE');
      }
      sanitized.pixType = value;
    } else if (key === 'printerType') {
      if (!VALID_PRINTER_TYPES.has(value)) {
        throw new SettingsServiceError('Formato de impressora inválido.', 400, 'INVALID_PRINTER_TYPE');
      }
      sanitized.printerType = value;
    } else if (key === 'defaultSaleCopies') {
      const num = Number(value);
      if (!VALID_SALE_COPIES.has(num)) {
        throw new SettingsServiceError('Número padrão de vias da venda deve ser 1 ou 2.', 400, 'INVALID_SALE_COPIES');
      }
      sanitized.defaultSaleCopies = num;
    } else if (key === 'defaultSaleA4Layout') {
      if (!VALID_SALE_A4_LAYOUTS.has(value)) {
        throw new SettingsServiceError('Layout padrão A4 do recibo inválido.', 400, 'INVALID_SALE_A4_LAYOUT');
      }
      sanitized.defaultSaleA4Layout = value;
    } else if (key === 'defaultOsCopiesMode') {
      if (!VALID_OS_COPIES_MODES.has(value)) {
        throw new SettingsServiceError('Modo padrão de impressão de OS inválido.', 400, 'INVALID_OS_COPIES_MODE');
      }
      sanitized.defaultOsCopiesMode = value;
    } else if (key === 'quoteDefaultValidDays') {
      const num = Math.round(Number(value));
      if (!Number.isFinite(num) || num < 1 || num > 365) {
        throw new SettingsServiceError('Validade padrão de orçamento deve estar entre 1 e 365 dias.', 400, 'INVALID_QUOTE_VALID_DAYS');
      }
      sanitized.quoteDefaultValidDays = num;
    } else if (
      key === 'autoPrintAfterSave' ||
      key === 'osDeliveredMessageEnabled' ||
      key === 'osReadyMessageEnabled' ||
      key === 'osReviewMessageEnabled' ||
      key === 'posSaleMessageEnabled' ||
      key === 'posReviewMessageEnabled' ||
      key === 'autoSendPdfWhatsApp' ||
      key === 'posAutoSendPdfWhatsApp' ||
      key === 'osAutoSendPdfWhatsApp'
    ) {
      if (typeof value !== 'boolean') {
        throw new SettingsServiceError(`Campo ${key} deve ser booleano.`, 400, 'INVALID_BOOLEAN_FIELD');
      }
      sanitized[key] = value;
    } else if (key === 'expenseCategories') {
      if (!Array.isArray(value) || value.length === 0) {
        throw new SettingsServiceError('É necessário manter ao menos uma categoria de despesa.', 400, 'INVALID_EXPENSE_CATEGORIES');
      }
      sanitized.expenseCategories = value.map((cat) => {
        if (!cat || typeof cat !== 'object' || !String(cat.id || '').trim() || !String(cat.label || '').trim()) {
          throw new SettingsServiceError('Categoria de despesa inválida.', 400, 'INVALID_EXPENSE_CATEGORIES');
        }
        return {
          id: String(cat.id).trim(),
          label: String(cat.label).trim().slice(0, 80),
          shortLabel: String(cat.shortLabel || cat.label).trim().slice(0, 40),
          iconName: String(cat.iconName || 'Receipt').trim().slice(0, 40),
          color: String(cat.color || 'text-slate-400').trim().slice(0, 40),
          bgColor: String(cat.bgColor || 'bg-slate-500/15').trim().slice(0, 40),
          borderColor: String(cat.borderColor || 'border-slate-500/30').trim().slice(0, 40)
        };
      });
    } else if (key === 'recurringExpenses') {
      if (!Array.isArray(value)) {
        throw new SettingsServiceError('recurringExpenses deve ser uma lista.', 400, 'INVALID_RECURRING_EXPENSES');
      }
      sanitized.recurringExpenses = value;
    } else if (key === 'infinitePayFees') {
      try {
        sanitized.infinitePayFees = validateAndNormalizeInfinitePayFees(value);
      } catch (feeErr) {
        if (feeErr instanceof InfinitePayFeeValidationError || feeErr?.name === 'InfinitePayFeeValidationError') {
          throw new SettingsServiceError(feeErr.message, feeErr.statusCode || 400, feeErr.code || 'INVALID_INFINITEPAY_FEES', feeErr.extra || {});
        }
        throw feeErr;
      }
    } else if (key === 'storeName') {
      const clean = String(value ?? '').trim();
      if (!clean) {
        throw new SettingsServiceError('Razão Social / Nome da loja é obrigatório.', 400, 'STORE_NAME_REQUIRED');
      }
      sanitized.storeName = clean.slice(0, 160);
    } else {
      if (value !== null && typeof value !== 'string') {
        throw new SettingsServiceError(`Campo ${key} deve ser texto.`, 400, 'INVALID_STRING_FIELD');
      }
      const trimmed = String(value ?? '').trim();
      sanitized[key] = trimmed.slice(0, 6000);
    }
  }

  validateVisualPreferenceEntries(visualEntries, sanitized);
  return sanitized;
}

/**
 * Validates permission scope, optimistic concurrency version, and applies settings patch transactionally.
 */
function updateSettingsTransactional(db, payload, actorUser, options = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new SettingsServiceError('Payload de configurações inválido.', 400, 'INVALID_SETTINGS_PAYLOAD');
  }

  const prevSettings = (db && db.storeSettings && typeof db.storeSettings === 'object') ? db.storeSettings : {};
  const expectedVersionRaw = payload._expectedVersion ?? payload.expectedVersion ?? options.expectedVersion;
  if (expectedVersionRaw !== undefined && expectedVersionRaw !== null && expectedVersionRaw !== '') {
    const expectedNum = Number(expectedVersionRaw);
    const currentNum = Number(prevSettings.settingsVersion || 0);
    if (!Number.isFinite(expectedNum) || expectedNum !== currentNum) {
      throw new SettingsServiceError(
        'As configurações foram alteradas em outra sessão. Recarregue antes de salvar.',
        409,
        'SETTINGS_OCC_CONFLICT',
        { currentVersion: currentNum }
      );
    }
  }

  const sanitized = validateAndSanitizeSettingsPatch(payload);
  const changedKeys = Object.keys(sanitized);

  const isAdmin = actorUser?.role === 'admin';
  const perms = actorUser?.permissions;
  const hasSettingsPerm = isAdmin || !perms || perms.settings !== false;
  const hasExpensesPerm = isAdmin || !perms || perms.expenses !== false;

  const touchesGlobalOrVisual = changedKeys.some((k) => !EXPENSE_SETTINGS_KEYS.has(k));
  const touchesExpenses = changedKeys.some((k) => EXPENSE_SETTINGS_KEYS.has(k));

  if (touchesGlobalOrVisual && !hasSettingsPerm) {
    throw new SettingsServiceError(
      'Você não possui permissão para alterar configurações do sistema.',
      403,
      'FORBIDDEN_SETTINGS_PERMISSION'
    );
  }
  if (touchesExpenses && !hasExpensesPerm && !hasSettingsPerm) {
    throw new SettingsServiceError(
      'Você não possui permissão para alterar categorias ou despesas recorrentes.',
      403,
      'FORBIDDEN_SETTINGS_PERMISSION'
    );
  }

  const nextSettings = {
    ...prevSettings,
    ...sanitized,
    settingsVersion: Number(prevSettings.settingsVersion || 0) + 1,
    updatedAt: new Date().toISOString()
  };

  const nextDb = {
    ...db,
    storeSettings: nextSettings
  };

  return {
    nextDb,
    storeSettings: nextSettings
  };
}

/**
 * Updates individual UI preferences (theme, font, density, sidebar, visual tokens) for the authenticated user only.
 */
function updateUserPreferencesTransactional(db, userId, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new SettingsServiceError('Payload de preferências inválido.', 400, 'INVALID_PREFERENCES_PAYLOAD');
  }

  const users = Array.isArray(db?.users) ? db.users : [];
  const userIndex = users.findIndex((u) => u && u.id === userId);
  if (userIndex === -1) {
    throw new SettingsServiceError('Usuário não encontrado.', 404, 'USER_NOT_FOUND');
  }

  const entries = [];
  for (const [key, val] of Object.entries(payload)) {
    if (!USER_PREFERENCE_KEYS.has(key)) {
      throw new SettingsServiceError(
        `Preferência individual não permitida: ${key}`,
        400,
        'INVALID_PREFERENCE_FIELD'
      );
    }
    if (val !== undefined) {
      entries.push([key, val]);
    }
  }

  const sanitizedPrefs = {};
  validateVisualPreferenceEntries(entries, sanitizedPrefs);

  const prevUser = users[userIndex];
  const mergedPreferences = {
    ...(prevUser.preferences && typeof prevUser.preferences === 'object' ? prevUser.preferences : {}),
    ...sanitizedPrefs
  };

  const updatedUser = {
    ...prevUser,
    preferences: mergedPreferences,
    updatedAt: new Date().toISOString()
  };

  const nextUsers = [...users];
  nextUsers[userIndex] = updatedUser;

  return {
    nextDb: {
      ...db,
      users: nextUsers
    },
    preferences: mergedPreferences,
    user: updatedUser
  };
}

module.exports = {
  SettingsServiceError,
  PERMISSION_KEYS,
  EXPENSE_SETTINGS_KEYS,
  USER_PREFERENCE_KEYS,
  GLOBAL_STORE_SETTINGS_KEYS,
  ALLOWED_SETTINGS_KEYS,
  buildDefaultUserPermissions,
  normalizeUserPermissions,
  validateAndSanitizeSettingsPatch,
  updateSettingsTransactional,
  updateUserPreferencesTransactional
};
