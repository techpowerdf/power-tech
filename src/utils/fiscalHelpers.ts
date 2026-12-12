import type { AuthUser, FiscalConfig, FiscalInvoice } from '../types';

export function canAccessFiscalForUser(user?: AuthUser | null): boolean {
  if (!user) return false;
  if (user.role === 'admin' || !user.permissions) return true;
  return user.permissions.fiscal !== false;
}

export async function loadFiscalStartupData(
  user: AuthUser | null | undefined,
  apiClient: {
    getFiscalInvoices: () => Promise<FiscalInvoice[]>;
    getFiscalConfig: () => Promise<FiscalConfig>;
  }
): Promise<{ invoices: FiscalInvoice[]; config: FiscalConfig | null }> {
  if (!canAccessFiscalForUser(user)) {
    return { invoices: [], config: null };
  }

  const [invoices, config] = await Promise.all([
    apiClient.getFiscalInvoices().catch((fiscalErr: any) => {
      if (fiscalErr?.status === 403 || fiscalErr?.code === 'FORBIDDEN_FISCAL_PERMISSION') {
        return [] as FiscalInvoice[];
      }
      throw fiscalErr;
    }),
    apiClient.getFiscalConfig().catch((fiscalErr: any) => {
      if (fiscalErr?.status === 403 || fiscalErr?.code === 'FORBIDDEN_FISCAL_PERMISSION') {
        return null;
      }
      throw fiscalErr;
    })
  ]);

  return { invoices, config };
}
