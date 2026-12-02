import type { TenantScope } from '../../../core/tenancy/tenant-scope';

export type TaxRounding = 'line' | 'document';

/** Company-wide basics that money, dates and tax depend on. No country is assumed. */
export interface CompanySettings {
  /** ISO 4217 code, or null until the company has chosen one. */
  readonly currency: string | null;
  /** IANA time zone. Days of reports and document dates begin and end in it. */
  readonly timeZone: string;
  /** True: entered prices contain tax. False: tax is added on top. */
  readonly pricesIncludeTax: boolean;
  /** Round tax on every line, or once per rate for the whole document. */
  readonly taxRounding: TaxRounding;
  /** Days before expiry at which stock counts as expiring, largest first. */
  readonly expiryWindows: readonly number[];
}

/** Settings as stored, with the state that only the system changes. */
export interface StoredCompanySettings extends CompanySettings {
  /** Set when the first price or cost is saved. The currency can never change afterwards. */
  readonly currencyLocked: boolean;
}

export const DEFAULT_EXPIRY_WINDOWS: readonly number[] = [90, 60, 30];
export const EXPIRY_WINDOW_LIMITS = { count: 5, minDays: 1, maxDays: 730 } as const;

export const DEFAULT_COMPANY_SETTINGS: StoredCompanySettings = {
  currency: null,
  timeZone: 'UTC',
  pricesIncludeTax: false,
  taxRounding: 'line',
  expiryWindows: DEFAULT_EXPIRY_WINDOWS,
  currencyLocked: false,
};

/** 1 to 5 different whole numbers of days, from 1 to 730, sorted from largest. Null if invalid. */
export function normalizeExpiryWindows(windows: readonly number[]): number[] | null {
  const { count, minDays, maxDays } = EXPIRY_WINDOW_LIMITS;
  if (windows.length < 1 || windows.length > count) return null;
  if (!windows.every((d) => Number.isInteger(d) && d >= minDays && d <= maxDays)) return null;
  if (new Set(windows).size !== windows.length) return null;
  return [...windows].sort((a, b) => b - a);
}

const CURRENCIES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'));
const TIME_ZONES: ReadonlySet<string> = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC']);

export const isCurrency = (code: string): boolean => CURRENCIES.has(code);
export const isTimeZone = (zone: string): boolean => TIME_ZONES.has(zone);
export const currencyCodes = (): string[] => [...CURRENCIES].sort();
export const timeZoneNames = (): string[] => [...TIME_ZONES].sort();

// ISO 4217 minor units. Intl is not used: it follows CLDR, which differs for some currencies.
const MINOR_UNITS: Readonly<Record<number, readonly string[]>> = {
  0: [
    'BIF',
    'CLP',
    'DJF',
    'GNF',
    'ISK',
    'JPY',
    'KMF',
    'KRW',
    'PYG',
    'RWF',
    'UGX',
    'UYI',
    'VND',
    'VUV',
    'XAF',
    'XOF',
    'XPF',
  ],
  3: ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'],
  4: ['CLF', 'UYW'],
};

/** Digits after the decimal point. Amounts are stored as integers in this unit. */
export function currencyDigits(code: string): number {
  for (const [digits, codes] of Object.entries(MINOR_UNITS)) {
    if (codes.includes(code)) return Number(digits);
  }
  return 2;
}

export abstract class CompanySettingsRepository {
  /** Defaults when the company has saved nothing yet, and for settings added later. */
  abstract get(scope: TenantScope): Promise<StoredCompanySettings>;
  /** Never changes `currencyLocked`. */
  abstract save(scope: TenantScope, settings: CompanySettings): Promise<StoredCompanySettings>;
  /**
   * Marks the currency as locked if it is still `currency`. Writes the record even when it was
   * locked already, so that it conflicts with a concurrent change of the currency. Returns
   * whether the record had this currency, and whether it was locked before.
   */
  abstract lockCurrency(
    scope: TenantScope,
    currency: string,
  ): Promise<{ matched: boolean; wasLocked: boolean }>;
}
