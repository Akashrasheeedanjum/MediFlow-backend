/**
 * Stock is counted in whole base units. A packaging level holds `factor` base units, so every
 * conversion is exact integer arithmetic.
 */
export const MAX_FACTOR = 100_000;

/** Base units in `quantity` levels of `factor`. Throws for fractions or overflow. */
export function toBaseUnits(quantity: number, factor: number): number {
  if (!Number.isInteger(factor) || factor < 1 || factor > MAX_FACTOR) {
    throw new RangeError('A factor is a whole number from 1 to 100000');
  }
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new RangeError('A quantity is a whole number of at least 0');
  }
  const base = quantity * factor;
  if (!Number.isSafeInteger(base)) throw new RangeError('The quantity is too large');
  return base;
}

/** Whole levels and the base units left over: 125 tablets are 1 box of 100 and 25 tablets. */
export function splitBaseUnits(base: number, factor: number): { whole: number; rest: number } {
  if (!Number.isSafeInteger(base) || base < 0) throw new RangeError('Invalid base quantity');
  toBaseUnits(0, factor);
  return { whole: Math.floor(base / factor), rest: base % factor };
}
