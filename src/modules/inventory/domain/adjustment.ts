import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { BatchCost } from './batch';

export type AdjustmentDirection = 'increase' | 'decrease';

/**
 * The controlled list of reasons (D-26 proposal: adjustments with a reason). Fixed in code like
 * dosage forms, so reports can group by them; `other` needs a note. Each reason allows the
 * directions that make sense for it.
 */
export const ADJUSTMENT_REASONS = {
  count_correction: ['increase', 'decrease'],
  damaged: ['decrease'],
  expired: ['decrease'],
  lost: ['decrease'],
  theft: ['decrease'],
  found: ['increase'],
  returned_to_stock: ['increase'],
  data_entry_error: ['increase', 'decrease'],
  other: ['increase', 'decrease'],
} as const satisfies Record<string, readonly AdjustmentDirection[]>;
export type AdjustmentReason = keyof typeof ADJUSTMENT_REASONS;
export const ADJUSTMENT_REASON_KEYS = Object.keys(ADJUSTMENT_REASONS) as AdjustmentReason[];

export const isReason = (value: string): value is AdjustmentReason =>
  Object.prototype.hasOwnProperty.call(ADJUSTMENT_REASONS, value);

export const allows = (reason: AdjustmentReason, direction: AdjustmentDirection): boolean =>
  (ADJUSTMENT_REASONS[reason] as readonly AdjustmentDirection[]).includes(direction);

export interface AdjustmentLine {
  readonly direction: AdjustmentDirection;
  readonly productId: string;
  /** Copies, so the document stays as it was when the product changes later. */
  readonly sku: string;
  readonly productName: string;
  readonly packagingId: string;
  readonly unitId: string;
  readonly factor: number;
  readonly quantity: number;
  readonly baseQuantity: number;
  readonly batchId: string | null;
  readonly batchNumber: string | null;
  readonly expiryDate: string | null;
  /** The batch cost at posting, for valuation reports. Readable with costs only. */
  readonly cost: BatchCost | null;
}

/**
 * A stock adjustment: posted at once, never changed or deleted. A wrong adjustment is corrected
 * by another one in the other direction. Stored next to opening stock (kind `adjustment`), with
 * numbers from the same ADJ series.
 */
export interface StockAdjustment {
  readonly id: string;
  readonly number: string;
  readonly locationId: string;
  readonly reason: AdjustmentReason;
  readonly note: string;
  readonly lines: readonly AdjustmentLine[];
  readonly clientRequestId: string | null;
  readonly postedBy: string;
  readonly postedAt: Date;
}

export interface AdjustmentFilter {
  locationId?: string;
  reason?: AdjustmentReason;
  productId?: string;
  from?: Date;
  to?: Date;
}

export abstract class AdjustmentRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'postedAt'>,
    filter: AdjustmentFilter,
  ): Promise<Page<StockAdjustment>>;
  abstract findById(scope: LocationScope, id: string): Promise<StockAdjustment | null>;
  abstract findByRequest(
    scope: TenantScope,
    clientRequestId: string,
  ): Promise<StockAdjustment | null>;
  /** A second document with the same `clientRequestId` makes the transaction run again. */
  abstract create(
    scope: TenantScope,
    input: Omit<StockAdjustment, 'id' | 'postedAt'>,
  ): Promise<StockAdjustment>;
}
