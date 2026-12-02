import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { TaxRounding } from './company-settings';

export type TaxClassStatus = 'active' | 'inactive';

/** 1 basis point is 0.01 %. 1700 is 17 %. */
export const MAX_RATE = 10_000;

export interface TaxClassDetails {
  readonly name: string;
  readonly rate: number;
}

export interface TaxClass extends TaxClassDetails {
  readonly id: string;
  readonly code: string;
  readonly status: TaxClassStatus;
  readonly isDefault: boolean;
  readonly createdAt: Date;
}

export abstract class TaxClassRepository {
  abstract list(scope: TenantScope): Promise<TaxClass[]>;
  abstract findById(scope: TenantScope, id: string): Promise<TaxClass | null>;
  /** Throws a conflict when the code is taken in this company. */
  abstract create(scope: TenantScope, input: TaxClassDetails & { code: string }): Promise<TaxClass>;
  abstract update(
    scope: TenantScope,
    id: string,
    details: TaxClassDetails,
  ): Promise<TaxClass | null>;
  /** Deactivating also removes the default mark. */
  abstract setStatus(
    scope: TenantScope,
    id: string,
    status: TaxClassStatus,
  ): Promise<TaxClass | null>;
  /** Marks one active class as default and unmarks the others. Null when it is missing or inactive. */
  abstract makeDefault(scope: TenantScope, id: string): Promise<TaxClass | null>;
}

/** Integer division rounded half away from zero. */
export function divideRounded(numerator: number, denominator: number): number {
  const quotient = Math.round(Math.abs(numerator) / denominator);
  return numerator < 0 ? -quotient : quotient;
}

export interface TaxedAmount {
  readonly net: number;
  readonly tax: number;
  readonly gross: number;
}

/** One amount in minor units. With `inclusive`, the amount is the gross price. */
export function taxOf(amount: number, rate: number, inclusive: boolean): TaxedAmount {
  if (!Number.isSafeInteger(amount)) throw new Error('Amounts are integers in minor units');
  if (!Number.isInteger(rate) || rate < 0 || rate > MAX_RATE) throw new Error('Invalid rate');
  if (inclusive) {
    const net = divideRounded(amount * MAX_RATE, MAX_RATE + rate);
    return { net, tax: amount - net, gross: amount };
  }
  const tax = divideRounded(amount * rate, MAX_RATE);
  return { net: amount, tax, gross: amount + tax };
}

export interface TaxLine {
  readonly amount: number;
  readonly rate: number;
}

/**
 * Totals of a document. `line` rounds every line. `document` adds the lines of each rate first
 * and rounds once per rate, so many small lines do not add up rounding differences.
 */
export function documentTax(
  lines: readonly TaxLine[],
  inclusive: boolean,
  rounding: TaxRounding,
): TaxedAmount {
  const groups =
    rounding === 'line'
      ? lines
      : [
          ...lines.reduce(
            (byRate, { amount, rate }) => byRate.set(rate, (byRate.get(rate) ?? 0) + amount),
            new Map<number, number>(),
          ),
        ].map(([rate, amount]) => ({ amount, rate }));
  return groups
    .map(({ amount, rate }) => taxOf(amount, rate, inclusive))
    .reduce(
      (sum, part) => ({
        net: sum.net + part.net,
        tax: sum.tax + part.tax,
        gross: sum.gross + part.gross,
      }),
      { net: 0, tax: 0, gross: 0 },
    );
}
