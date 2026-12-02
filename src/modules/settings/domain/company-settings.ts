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
}

export const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  currency: null,
  timeZone: 'UTC',
  pricesIncludeTax: false,
  taxRounding: 'line',
};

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
  /** Defaults when the company has saved nothing yet. */
  abstract get(scope: TenantScope): Promise<CompanySettings>;
  abstract save(scope: TenantScope, settings: CompanySettings): Promise<CompanySettings>;
}
