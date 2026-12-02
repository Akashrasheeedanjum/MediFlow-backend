import type { TenantScope } from '../../../core/tenancy/tenant-scope';

/** Letters, digits, space, ".", "/", "_" and "-", up to 40, as printed on the pack. */
export const BATCH_NUMBER = /^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,39}$/;

/**
 * Comparison form of a batch number: single spaces, capitals. Together with the product and the
 * company it identifies a batch (rule R1).
 */
export const batchKeyOf = (batchNumber: string): string =>
  batchNumber.trim().replace(/\s+/g, ' ').toUpperCase();

/** A real calendar day as YYYY-MM-DD. */
export function isCalendarDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1900 || year > 2200) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** The exact cost of a batch: `amount` minor units for `perQuantity` base units (D-13). */
export interface BatchCost {
  readonly amount: number;
  readonly perQuantity: number;
}

export interface Batch {
  readonly id: string;
  readonly productId: string;
  readonly batchNumber: string;
  readonly batchKey: string;
  /** Last day the batch may be used, YYYY-MM-DD. */
  readonly expiryDate: string;
  readonly manufacturingDate: string | null;
  /** Readable with `catalog.costs.read` only. */
  readonly cost: BatchCost | null;
  readonly createdAt: Date;
}

export interface BatchInput {
  readonly productId: string;
  readonly batchNumber: string;
  readonly expiryDate: string;
  readonly manufacturingDate: string | null;
  readonly cost: BatchCost | null;
}

export abstract class BatchRepository {
  /** Earliest expiry first (first-expiry-first-out). */
  abstract list(
    scope: TenantScope,
    filter: { productId?: string; q?: string },
    limit: number,
  ): Promise<Batch[]>;
  abstract findByIds(scope: TenantScope, ids: readonly string[]): Promise<Batch[]>;
  abstract findByKey(
    scope: TenantScope,
    productId: string,
    batchKey: string,
  ): Promise<Batch | null>;
  /** A concurrent creation of the same batch makes the transaction run again. */
  abstract create(scope: TenantScope, input: BatchInput): Promise<Batch>;
}
