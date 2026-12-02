import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { BatchCost } from './batch';

/**
 * Stock that a location holds when it starts using MediFlow, or that arrives before goods
 * receiving exists (D-23). Posted at once and never changed; corrections are adjustments (3e).
 */
export interface OpeningStockLine {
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
  /** Cost per packaging level as entered, if any. */
  readonly cost: BatchCost | null;
}

export interface OpeningStock {
  readonly id: string;
  readonly number: string;
  readonly locationId: string;
  readonly note: string;
  readonly lines: readonly OpeningStockLine[];
  readonly currency: string | null;
  readonly clientRequestId: string | null;
  readonly postedBy: string;
  readonly postedAt: Date;
}

export abstract class OpeningStockRepository {
  abstract page(
    scope: LocationScope,
    query: PageQuery<'postedAt'>,
    filter: { locationId?: string },
  ): Promise<Page<OpeningStock>>;
  abstract findById(scope: LocationScope, id: string): Promise<OpeningStock | null>;
  abstract findByRequest(scope: TenantScope, clientRequestId: string): Promise<OpeningStock | null>;
  /** A second document with the same `clientRequestId` makes the transaction run again. */
  abstract create(
    scope: TenantScope,
    input: Omit<OpeningStock, 'id' | 'postedAt'>,
  ): Promise<OpeningStock>;
}
