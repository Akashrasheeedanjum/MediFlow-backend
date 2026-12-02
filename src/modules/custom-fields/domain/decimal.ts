import { LIMITS } from './catalog';

/**
 * Decimals travel as strings, so JSON never rounds them. Comparisons use BigInt at the highest
 * scale, never floating point.
 */
const SCALE = 10n ** BigInt(LIMITS.maxScale);

/** Accepts `-12`, `12.5`, `0.125`. Leading zeros and a missing integer part are rejected. */
const DECIMAL = /^-?(0|[1-9]\d*)(\.\d+)?$/;

export interface ParsedDecimal {
  readonly units: bigint;
  readonly fractionDigits: number;
  readonly integerDigits: number;
}

export function parseDecimal(text: string): ParsedDecimal | null {
  if (!DECIMAL.test(text)) return null;
  const negative = text.startsWith('-');
  const [integer = '', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  if (fraction.length > LIMITS.maxScale) return null;
  const units = BigInt(integer) * SCALE + BigInt(fraction.padEnd(LIMITS.maxScale, '0'));
  return {
    units: negative ? -units : units,
    fractionDigits: fraction.length,
    integerDigits: integer.length,
  };
}

/** Written with exactly `scale` decimal places. Minus zero becomes zero. */
export function formatDecimal(units: bigint, scale: number): string {
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const integer = absolute / SCALE;
  const fraction = (absolute % SCALE).toString().padStart(LIMITS.maxScale, '0').slice(0, scale);
  const text = scale > 0 ? `${integer}.${fraction}` : `${integer}`;
  return negative && /[1-9]/.test(text) ? `-${text}` : text;
}
