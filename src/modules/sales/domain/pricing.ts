import { MAX_AMOUNT } from '../../catalog/domain/product';
import type { TaxRounding } from '../../settings/domain/company-settings';
import { MAX_RATE, taxOf } from '../../settings/domain/tax';
import type { SaleTotals } from './sales';

/**
 * Sale arithmetic, all in integer minor units. Prices come from the catalog, rates from the tax
 * classes and the rules from the company settings; nothing here trusts amounts from a client.
 */

export const isAmount = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= MAX_AMOUNT;

/** `amount × part ÷ whole`, rounded half up, exact for any safe integers. */
export function proportion(amount: number, part: number, whole: number): number {
  if (whole <= 0) return 0;
  const numerator = BigInt(amount) * BigInt(part) * 2n + BigInt(whole);
  return Number(numerator / (BigInt(whole) * 2n));
}

/**
 * Splits `total` over the weights in proportion, by largest remainder: the parts are whole
 * numbers that add up to `total` exactly. Equal remainders go to the earlier entry.
 */
export function allocate(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total === 0 || sum === 0) return weights.map(() => 0);
  const big = BigInt(total);
  const whole = BigInt(sum);
  const parts = weights.map((w) => (big * BigInt(w)) / whole);
  const remainders = weights.map((w, index) => ({ index, rest: (big * BigInt(w)) % whole }));
  let left = big - parts.reduce((a, b) => a + b, 0n);
  remainders.sort((a, b) => (a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1));
  for (const { index } of remainders) {
    if (left === 0n) break;
    parts[index]! += 1n;
    left -= 1n;
  }
  return parts.map(Number);
}

export interface PricingLine {
  /** Quantity × catalog unit price. */
  readonly gross: number;
  readonly lineDiscount: number;
  /** Basis points. */
  readonly taxRate: number;
}

export interface PricedLine extends PricingLine {
  readonly saleDiscount: number;
  readonly tax: number;
  readonly total: number;
}

export type PricingResult =
  | { ok: true; lines: PricedLine[]; totals: SaleTotals }
  | { ok: false; issues: { line: number; code: string }[] };

/**
 * Line discount first, then the sale discount spread over the lines in proportion to what is
 * left of them, then tax on the rest. With `inclusive`, prices contain tax and the tax is taken
 * out of the amount; otherwise it is added. `document` rounding taxes each rate's sum once and
 * spreads that tax over its lines, so line taxes always add up to the sale's tax.
 */
export function priceSale(
  lines: readonly PricingLine[],
  saleDiscount: number,
  inclusive: boolean,
  rounding: TaxRounding,
): PricingResult {
  const issues: { line: number; code: string }[] = [];
  lines.forEach((line, index) => {
    if (!isAmount(line.gross)) issues.push({ line: index, code: 'AMOUNT_INVALID' });
    else if (!isAmount(line.lineDiscount)) issues.push({ line: index, code: 'DISCOUNT_INVALID' });
    else if (line.lineDiscount > line.gross) {
      issues.push({ line: index, code: 'DISCOUNT_TOO_HIGH' });
    }
    if (!Number.isInteger(line.taxRate) || line.taxRate < 0 || line.taxRate > MAX_RATE) {
      issues.push({ line: index, code: 'TAX_RATE_INVALID' });
    }
  });
  if (!isAmount(saleDiscount)) issues.push({ line: -1, code: 'SALE_DISCOUNT_INVALID' });
  if (issues.length > 0) return { ok: false, issues };

  const bases = lines.map((l) => l.gross - l.lineDiscount);
  const remaining = bases.reduce((a, b) => a + b, 0);
  if (saleDiscount > remaining) {
    return { ok: false, issues: [{ line: -1, code: 'SALE_DISCOUNT_TOO_HIGH' }] };
  }
  const shares = allocate(saleDiscount, bases);
  const amounts = bases.map((base, index) => base - shares[index]!);

  const taxes =
    rounding === 'line'
      ? amounts.map((amount, index) => taxOf(amount, lines[index]!.taxRate, inclusive).tax)
      : documentTaxes(amounts, lines, inclusive);

  const priced = lines.map((line, index): PricedLine => ({
    ...line,
    saleDiscount: shares[index]!,
    tax: taxes[index]!,
    total: inclusive ? amounts[index]! : amounts[index]! + taxes[index]!,
  }));
  const totals: SaleTotals = {
    subtotal: priced.reduce((sum, l) => sum + l.gross, 0),
    discount: priced.reduce((sum, l) => sum + l.lineDiscount, 0) + saleDiscount,
    tax: priced.reduce((sum, l) => sum + l.tax, 0),
    total: priced.reduce((sum, l) => sum + l.total, 0),
  };
  if (!Object.values(totals).every(isAmount)) {
    return { ok: false, issues: [{ line: -1, code: 'AMOUNT_INVALID' }] };
  }
  return { ok: true, lines: priced, totals };
}

function documentTaxes(
  amounts: readonly number[],
  lines: readonly PricingLine[],
  inclusive: boolean,
): number[] {
  const taxes = amounts.map(() => 0);
  const rates = [...new Set(lines.map((l) => l.taxRate))];
  for (const rate of rates) {
    const members = lines.map((l, index) => index).filter((i) => lines[i]!.taxRate === rate);
    const sum = members.reduce((total, i) => total + amounts[i]!, 0);
    const tax = taxOf(sum, rate, inclusive).tax;
    allocate(
      tax,
      members.map((i) => amounts[i]!),
    ).forEach((part, k) => (taxes[members[k]!] = part));
  }
  return taxes;
}

/**
 * The credit for returning `quantity` of a line's base units: its share of the line total, and
 * for the last units exactly what is left, so a full return credits the total to the unit.
 */
export function returnValueOf(
  line: { total: number; baseQuantity: number; returned: number; returnedValue: number },
  quantity: number,
): number {
  if (line.returned + quantity >= line.baseQuantity) return line.total - line.returnedValue;
  return Math.min(
    proportion(line.total, quantity, line.baseQuantity),
    line.total - line.returnedValue,
  );
}
