import type { Page, PageQuery } from '../../../core/contracts/pagination';
import type { LocationScope } from '../../../core/tenancy/location-scope';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';

/**
 * Stock transfers between two locations of a company (3f).
 *
 * draft ──dispatch──▶ dispatched ──receive part──▶ partially_received ──receive rest──▶ received
 *   │                     │                              │
 *   └──cancel──▶ cancelled ◀──cancel (rest returns)──────┘
 *
 * A draft moves no stock. Dispatch takes the stock from the source and puts it in transit towards
 * the destination; receiving moves it from in transit to available there. Cancelling after
 * dispatch returns whatever is still in transit to the source. Transfers are never deleted.
 */
export const TRANSFER_STATUSES = [
  'draft',
  'dispatched',
  'partially_received',
  'received',
  'cancelled',
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

/** Statuses that keep both locations from being deactivated (rule R3). */
export const OPEN_TRANSFER_STATUSES: readonly TransferStatus[] = [
  'draft',
  'dispatched',
  'partially_received',
];

export interface TransferLine {
  readonly id: string;
  readonly productId: string;
  readonly sku: string;
  readonly productName: string;
  readonly packagingId: string;
  readonly unitId: string;
  readonly factor: number;
  /** As entered, in the packaging level. */
  readonly quantity: number;
  /** All following quantities are whole base units. */
  readonly baseQuantity: number;
  /** The product's base level, which receipts and returns count in. */
  readonly basePackagingId: string;
  readonly baseUnitId: string;
  readonly batchId: string | null;
  readonly batchNumber: string | null;
  readonly expiryDate: string | null;
  readonly dispatched: number;
  readonly received: number;
  /** Returned to the source by a cancellation after dispatch. */
  readonly returned: number;
}

/** In transit: dispatched and neither received nor returned. */
export const outstanding = (line: TransferLine): number =>
  line.dispatched - line.received - line.returned;

export interface TransferReceipt {
  readonly id: string;
  readonly clientRequestId: string | null;
  readonly lines: readonly { readonly lineId: string; readonly quantity: number }[];
  readonly note: string;
  readonly receivedBy: string;
  readonly receivedAt: Date;
}

export interface TransferEvent {
  readonly status: TransferStatus;
  readonly by: string;
  readonly at: Date;
}

export interface StockTransfer {
  readonly id: string;
  readonly number: string;
  readonly status: TransferStatus;
  readonly sourceLocationId: string;
  readonly destinationLocationId: string;
  readonly note: string;
  readonly lines: readonly TransferLine[];
  readonly receipts: readonly TransferReceipt[];
  readonly history: readonly TransferEvent[];
  readonly cancelReason: string | null;
  readonly clientRequestId: string | null;
  /** Increases with every change; every change filters on it. */
  readonly version: number;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly dispatchedAt: Date | null;
  readonly closedAt: Date | null;
}

export interface TransferFilter {
  locationId?: string;
  /** `outgoing`: the location is the source; `incoming`: the destination. */
  direction?: 'outgoing' | 'incoming';
  status?: TransferStatus;
  productId?: string;
  from?: Date;
  to?: Date;
}

export type TransferChange = Pick<
  StockTransfer,
  'status' | 'lines' | 'receipts' | 'history' | 'cancelReason' | 'dispatchedAt' | 'closedAt'
>;

export abstract class TransferRepository {
  /** Transfers whose source or destination is permitted. */
  abstract page(
    scope: LocationScope,
    query: PageQuery<'createdAt'>,
    filter: TransferFilter,
  ): Promise<Page<StockTransfer>>;
  abstract findById(scope: LocationScope, id: string): Promise<StockTransfer | null>;
  abstract findByIdIn(scope: TenantScope, id: string): Promise<StockTransfer | null>;
  abstract findByRequest(
    scope: TenantScope,
    clientRequestId: string,
  ): Promise<StockTransfer | null>;
  abstract create(
    scope: TenantScope,
    input: Omit<
      StockTransfer,
      'id' | 'version' | 'createdAt' | 'receipts' | 'dispatchedAt' | 'closedAt' | 'cancelReason'
    >,
  ): Promise<StockTransfer>;
  /** Null when the transfer changed since `expectedVersion`. */
  abstract update(
    scope: TenantScope,
    id: string,
    expectedVersion: number,
    change: TransferChange,
  ): Promise<StockTransfer | null>;
  /** Open transfers with this location at either end (rule R3). */
  abstract countOpenAt(scope: TenantScope, locationId: string): Promise<number>;
}
