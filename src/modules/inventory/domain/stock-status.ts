/**
 * Classes stock for the views of phase 3d. Pure functions: "today" is passed in, as a calendar day
 * in the company's time zone, and the expiry windows come from the company settings (3a).
 */

export type ExpiryStatus = 'expired' | 'expiring' | 'ok' | 'none';
export type StockStatus = 'in_stock' | 'low' | 'out';

const DAY = 86_400_000;

/** Today in a time zone, as YYYY-MM-DD. */
export function todayIn(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** A calendar day plus whole days, as YYYY-MM-DD. */
export function addDays(day: string, days: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date) + days * DAY).toISOString().slice(0, 10);
}

/** Whole days from `today` to `expiryDate`; negative once expired. */
export function daysUntil(today: string, expiryDate: string): number {
  const at = (day: string) => {
    const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((at(expiryDate) - at(today)) / DAY);
}

export interface ExpiryClass {
  readonly status: ExpiryStatus;
  /** The smallest configured window the batch is within, in days. Null when not expiring. */
  readonly window: number | null;
  readonly daysLeft: number | null;
}

/**
 * The expiry date is the last day the stock may be used, so a batch expiring today is not expired
 * yet. Windows are the company's (for example 90, 60, 30), any order.
 */
export function classifyExpiry(
  expiryDate: string | null,
  today: string,
  windows: readonly number[],
): ExpiryClass {
  if (!expiryDate) return { status: 'none', window: null, daysLeft: null };
  const daysLeft = daysUntil(today, expiryDate);
  if (daysLeft < 0) return { status: 'expired', window: null, daysLeft };
  const within = [...windows].sort((a, b) => a - b).find((window) => daysLeft <= window);
  return within === undefined
    ? { status: 'ok', window: null, daysLeft }
    : { status: 'expiring', window: within, daysLeft };
}

/** The bounds of an expiry filter, as inclusive YYYY-MM-DD dates. */
export function expiryRange(
  status: 'expired' | 'expiring' | 'ok',
  today: string,
  withinDays: number,
): { from?: string; to?: string } {
  if (status === 'expired') return { from: '0000-01-01', to: addDays(today, -1) };
  if (status === 'expiring') return { from: today, to: addDays(today, withinDays) };
  return { from: addDays(today, withinDays + 1) };
}

/**
 * Stock of a product at a location against its reorder level. Out: nothing available. Low:
 * available at or below the reorder level. No reorder level (or 0) is never low.
 */
export function stockStatus(available: number, reorderLevel: number | null): StockStatus {
  if (available <= 0) return 'out';
  if (reorderLevel !== null && reorderLevel > 0 && available <= reorderLevel) return 'low';
  return 'in_stock';
}

/** Value in minor units of `quantity` base units at a batch cost, rounded half up. */
export function valueOf(quantity: number, cost: { amount: number; perQuantity: number }): number {
  return Math.round((quantity * cost.amount) / cost.perQuantity);
}
