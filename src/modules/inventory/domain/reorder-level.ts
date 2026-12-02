import type { LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';

/**
 * Reorder threshold of a product at one location, in whole base units. At or below it the stock
 * is low. Setting it to 0 removes the threshold. Configuration, not stock: the ledger is not
 * involved.
 */
export interface ReorderLevel {
  readonly locationId: string;
  readonly productId: string;
  readonly reorderLevel: number;
  readonly updatedAt: Date;
}

export const MAX_REORDER_LEVEL = 1_000_000_000;

export abstract class ReorderLevelRepository {
  /** Thresholds above 0 at the permitted locations, optionally of some products only. */
  abstract list(
    scope: LocationScope,
    filter: { locationId?: string; productIds?: readonly string[] },
  ): Promise<ReorderLevel[]>;
  abstract set(
    scope: TenantScope,
    locationId: string,
    productId: string,
    reorderLevel: number,
  ): Promise<ReorderLevel>;
}
