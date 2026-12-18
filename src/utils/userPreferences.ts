import {
  AuthUser,
  FontFamily,
  FontSizeFooter,
  FontSizeHeading,
  FontSizeText,
  StoreSettings,
  ThemeMode,
  UiDensity,
  UserVisualPreferences
} from '../types';

const USER_PREFS_STORAGE_PREFIX = 'powertech_user_prefs_';

export const GLOBAL_FALLBACK_VISUAL_DEFAULTS: Required<
  Pick<
    UserVisualPreferences,
    | 'themeMode'
    | 'fontFamily'
    | 'fontSizeText'
    | 'fontSizeHeading'
    | 'fontSizeFooter'
    | 'uiDensity'
    | 'sidebarCollapsed'
  >
> = {
  themeMode: 'escuro',
  fontFamily: 'system',
  fontSizeText: 'padrao',
  fontSizeHeading: 'padrao',
  fontSizeFooter: 'padrao',
  uiDensity: 'padrao',
  sidebarCollapsed: false
};

export function normalizeHeadingFontScale(value?: string): FontSizeHeading {
  if (value === 'pequeno') return 'compacto';
  if (value === 'medio') return 'grande';
  if (value === 'extra_grande') return 'destaque';
  if (value === 'compacto' || value === 'padrao' || value === 'grande' || value === 'destaque') {
    return value;
  }
  return 'padrao';
}

export function getUserPreferencesStorageKey(userId?: string | null): string {
  return `${USER_PREFS_STORAGE_PREFIX}${userId || 'anon'}`;
}

export function readLocalUserPreferences(userId?: string | null): UserVisualPreferences {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getUserPreferencesStorageKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLocalUserPreferences(
  userId: string | undefined | null,
  prefs: Partial<UserVisualPreferences>
): UserVisualPreferences {
  if (typeof window === 'undefined') return { ...prefs };
  const current = readLocalUserPreferences(userId);
  const next: UserVisualPreferences = { ...current, ...prefs };
  try {
    localStorage.setItem(getUserPreferencesStorageKey(userId), JSON.stringify(next));
    if (next.themeMode) localStorage.setItem('powertech_theme', next.themeMode);
    if (next.fontFamily) localStorage.setItem('powertech_font_family', next.fontFamily);
    if (next.fontSizeText) localStorage.setItem('powertech_font_size_text', next.fontSizeText);
    if (next.fontSizeHeading) localStorage.setItem('powertech_font_size_heading', next.fontSizeHeading);
    if (next.fontSizeFooter) localStorage.setItem('powertech_font_size_footer', next.fontSizeFooter);
    if (next.uiDensity) localStorage.setItem('powertech_ui_density', next.uiDensity);
    if (typeof next.sidebarCollapsed === 'boolean') {
      localStorage.setItem('powertech_sidebar_collapsed', String(next.sidebarCollapsed));
    }
  } catch {
    // ignore restricted storage errors
  }
  return next;
}

export function resolveEffectiveUserPreferences(
  user?: AuthUser | null,
  storeSettings?: Partial<StoreSettings> | null
): UserVisualPreferences {
  const localGlobal: UserVisualPreferences =
    typeof window === 'undefined'
      ? {}
      : {
          themeMode: (localStorage.getItem('powertech_theme') as ThemeMode) || undefined,
          fontFamily: (localStorage.getItem('powertech_font_family') as FontFamily) || undefined,
          fontSizeText: (localStorage.getItem('powertech_font_size_text') as FontSizeText) || undefined,
          fontSizeHeading: localStorage.getItem('powertech_font_size_heading')
            ? normalizeHeadingFontScale(localStorage.getItem('powertech_font_size_heading') || undefined)
            : undefined,
          fontSizeFooter: (localStorage.getItem('powertech_font_size_footer') as FontSizeFooter) || undefined,
          uiDensity: (localStorage.getItem('powertech_ui_density') as UiDensity) || undefined,
          sidebarCollapsed:
            localStorage.getItem('powertech_sidebar_collapsed') === 'true'
              ? true
              : localStorage.getItem('powertech_sidebar_collapsed') === 'false'
              ? false
              : undefined
        };

  const localPerUser = readLocalUserPreferences(user?.id);
  const serverPerUser = (user?.preferences && typeof user.preferences === 'object') ? user.preferences : {};

  // Precedência: preferências individuais no servidor > preferências locais do usuário > padrão global da loja > legado global localStorage > defaults
  return {
    ...GLOBAL_FALLBACK_VISUAL_DEFAULTS,
    ...(storeSettings || {}),
    ...localGlobal,
    ...localPerUser,
    ...serverPerUser,
    fontSizeHeading: normalizeHeadingFontScale(
      serverPerUser.fontSizeHeading ||
        localPerUser.fontSizeHeading ||
        storeSettings?.fontSizeHeading ||
        localGlobal.fontSizeHeading
    )
  };
}

export function applyUserLayoutAttributes(prefs: Partial<UserVisualPreferences>): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (prefs.themeMode) root.setAttribute('data-theme', prefs.themeMode);
  if (prefs.fontFamily) root.setAttribute('data-font-family', prefs.fontFamily);
  if (prefs.fontSizeText) root.setAttribute('data-font-size-text', prefs.fontSizeText);
  if (prefs.fontSizeHeading) {
    root.setAttribute('data-font-size-heading', normalizeHeadingFontScale(prefs.fontSizeHeading));
  }
  if (prefs.fontSizeFooter) root.setAttribute('data-font-size-footer', prefs.fontSizeFooter);
  if (prefs.uiDensity) root.setAttribute('data-density', prefs.uiDensity);
}
