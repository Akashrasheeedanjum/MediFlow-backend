import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { BatchCost } from './batch';

/**
 * Stock at a location is split into buckets. On hand = available + reserved + damaged. Stock is
 * never edited: every change is a movement, and the balances are kept with it in one transaction.
 */
export const BUCKETS = ['available', 'reserved', 'damaged'] as const;
export type Bucket = (typeof BUCKETS)[number];
export type Buckets = Readonly<Record<Bucket, number>>;

/** Why stock moved. Later sub-phases add their kinds. */
export const MOVEMENT_KINDS = ['opening'] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

/** One record per location, product and batch (null for products without batches). */
export interface BalanceKey {
  readonly locationId: string;
  readonly productId: string;
  readonly batchId: string | null;
}

export interface Balance extends BalanceKey, Buckets {
  readonly id: string;
  readonly expiryDate: string | null;
}

/** What a person entered: a quantity of one packaging level. */
export interface EnteredQuantity {
  readonly packagingId: string;
  readonly unitId: string;
  readonly factor: number;
  readonly quantity: number;
}

export interface DocumentReference {
  readonly type: string;
  readonly id: string;
  readonly number: string;
}

export interface LedgerLine extends BalanceKey {
  readonly expiryDate: string | null;
  /** Changes in whole base units. Negative only when enough is there. */
  readonly delta: Partial<Buckets>;
  readonly entered: EnteredQuantity;
  readonly cost: BatchCost | null;
}

export interface Movement extends BalanceKey {
  readonly id: string;
  readonly kind: MovementKind;
  readonly delta: Buckets;
  /** The balance right after this movement. */
  readonly after: Buckets;
  readonly entered: EnteredQuantity;
  readonly cost: BatchCost | null;
  readonly document: DocumentReference;
  readonly actorId: string;
  readonly createdAt: Date;
}

export const MAX_DOCUMENT_LINES = 200;

/** A full set of buckets, missing ones 0, checked to be whole numbers. */
export function bucketsOf(delta: Partial<Buckets>): Buckets {
  const full = { available: 0, reserved: 0, damaged: 0, ...delta };
  for (const value of Object.values(full)) {
    if (!Number.isSafeInteger(value)) throw new RangeError('Stock changes are whole base units');
  }
  return full;
}

/** Same order for every transaction, so that two of them meet their records in the same order. */
export const byBalanceKey = (a: BalanceKey, b: BalanceKey): number =>
  a.locationId.localeCompare(b.locationId) ||
  a.productId.localeCompare(b.productId) ||
  (a.batchId ?? '').localeCompare(b.batchId ?? '');

export abstract class BalanceRepository {
  /**
   * Applies the change and returns the new balance. A decrease applies only where enough is
   * there; then null is returned and nothing changes. Never creates a negative bucket.
   */
  abstract change(
    scope: TenantScope,
    key: BalanceKey,
    expiryDate: string | null,
    delta: Buckets,
  ): Promise<Buckets | null>;
  abstract find(scope: TenantScope, key: BalanceKey): Promise<Balance | null>;
  abstract listForProduct(scope: TenantScope, productId: string): Promise<Balance[]>;
  /** Balances with stock in any bucket at the location. */
  abstract countHeldAt(scope: TenantScope, locationId: string): Promise<number>;
  abstract existsForProduct(scope: TenantScope, productId: string): Promise<boolean>;
}

export abstract class MovementRepository {
  abstract append(
    scope: TenantScope,
    movement: Omit<Movement, 'id' | 'createdAt'>,
  ): Promise<Movement>;
  abstract listForDocument(scope: TenantScope, document: DocumentReference): Promise<Movement[]>;
  abstract listForProduct(scope: TenantScope, productId: string): Promise<Movement[]>;
}

/**
 * One record per location. Every stock write at a location and every deactivation of it write
 * this record, so the two can never both commit (rule R3).
 */
export abstract class LocationGuardRepository {
  abstract touch(scope: TenantScope, locationId: string): Promise<void>;
}
