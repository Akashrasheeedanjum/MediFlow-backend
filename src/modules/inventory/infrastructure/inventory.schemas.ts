import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import {
  appendOnly,
  tenantOwned,
} from '../../../infrastructure/database/models/tenant-owned.plugin';
import { MOVEMENT_KINDS, type MovementKind } from '../domain/stock';
import { TRANSFER_STATUSES, type TransferStatus } from '../domain/transfer';

export const BATCH_MODEL = 'Batch';
export const BALANCE_MODEL = 'StockBalance';
export const MOVEMENT_MODEL = 'StockMovement';
export const GUARD_MODEL = 'StockLocationGuard';
export const OPENING_STOCK_MODEL = 'StockAdjustment';
export const TRANSFER_MODEL = 'StockTransfer';
export const REORDER_LEVEL_MODEL = 'StockReorderLevel';

const date = { type: String, match: /^\d{4}-\d{2}-\d{2}$/ };
const whole = { type: Number, required: true, validate: Number.isSafeInteger };

interface CostRecord {
  amount: number;
  perQuantity: number;
}
const costSchema = new Schema(
  {
    amount: { ...whole, min: 0 },
    perQuantity: { ...whole, min: 1 },
  },
  { _id: false, strict: 'throw' },
);

export interface BatchRecord {
  tenantId: Types.ObjectId;
  productId: Types.ObjectId;
  batchNumber: string;
  batchKey: string;
  expiryDate: string;
  manufacturingDate: string | null;
  cost: CostRecord | null;
}

export const batchSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    batchNumber: { type: String, required: true, maxlength: 40, immutable: true },
    batchKey: { type: String, required: true, maxlength: 40, immutable: true },
    expiryDate: { ...date, required: true, immutable: true },
    manufacturingDate: { ...date, default: null },
    cost: { type: costSchema, default: null },
  },
  schemaOptions('batches'),
);
tenantOwned(batchSchema);
// Rule R1: a batch number is unique per product within a company.
batchSchema.index({ tenantId: 1, productId: 1, batchKey: 1 }, { unique: true });
batchSchema.index({ tenantId: 1, productId: 1, expiryDate: 1 });
batchSchema.index({ tenantId: 1, expiryDate: 1 });

export interface BalanceRecord {
  tenantId: Types.ObjectId;
  locationId: Types.ObjectId;
  productId: Types.ObjectId;
  batchId: Types.ObjectId | null;
  expiryDate: string | null;
  available: number;
  reserved: number;
  damaged: number;
  /** Missing on balances written before 3f; read as 0. */
  inTransit?: number;
}

const bucket = { type: Number, default: 0, min: 0, validate: Number.isSafeInteger };

export const balanceSchema = new Schema(
  {
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    productId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    batchId: { type: Schema.Types.ObjectId, default: null, immutable: true },
    expiryDate: { ...date, default: null },
    available: bucket,
    reserved: bucket,
    damaged: bucket,
    inTransit: bucket,
  },
  schemaOptions('stock_balances'),
);
tenantOwned(balanceSchema);
balanceSchema.index({ tenantId: 1, locationId: 1, productId: 1, batchId: 1 }, { unique: true });
balanceSchema.index({ tenantId: 1, productId: 1 });
balanceSchema.index({ tenantId: 1, batchId: 1 });
balanceSchema.index({ tenantId: 1, locationId: 1, expiryDate: 1 });
// Stock views of 3d: expiry lists across locations.
balanceSchema.index({ tenantId: 1, expiryDate: 1 });

interface BucketsRecord {
  available: number;
  reserved: number;
  damaged: number;
  inTransit?: number;
}
const bucketsSchema = new Schema(
  { available: whole, reserved: whole, damaged: whole, inTransit: { ...whole, default: 0 } },
  { _id: false, strict: 'throw' },
);

export interface MovementRecord {
  tenantId: Types.ObjectId;
  kind: MovementKind;
  locationId: Types.ObjectId;
  productId: Types.ObjectId;
  batchId: Types.ObjectId | null;
  delta: BucketsRecord;
  after: BucketsRecord;
  entered: {
    packagingId: Types.ObjectId;
    unitId: Types.ObjectId;
    factor: number;
    quantity: number;
  };
  cost: CostRecord | null;
  document: { type: string; id: Types.ObjectId; number: string };
  actorId: Types.ObjectId;
}

export const movementSchema = new Schema(
  {
    kind: { type: String, enum: MOVEMENT_KINDS, required: true },
    locationId: { type: Schema.Types.ObjectId, required: true },
    productId: { type: Schema.Types.ObjectId, required: true },
    batchId: { type: Schema.Types.ObjectId, default: null },
    delta: { type: bucketsSchema, required: true },
    after: { type: bucketsSchema, required: true },
    entered: {
      type: new Schema(
        {
          packagingId: { type: Schema.Types.ObjectId, required: true },
          unitId: { type: Schema.Types.ObjectId, required: true },
          factor: { ...whole, min: 1 },
          quantity: whole,
        },
        { _id: false, strict: 'throw' },
      ),
      required: true,
    },
    cost: { type: costSchema, default: null },
    document: {
      type: new Schema(
        {
          type: { type: String, required: true },
          id: { type: Schema.Types.ObjectId, required: true },
          number: { type: String, required: true },
        },
        { _id: false, strict: 'throw' },
      ),
      required: true,
    },
    actorId: { type: Schema.Types.ObjectId, required: true },
  },
  { ...schemaOptions('stock_movements'), timestamps: { createdAt: true, updatedAt: false } },
);
tenantOwned(movementSchema);
appendOnly(movementSchema);
movementSchema.index({ tenantId: 1, locationId: 1, createdAt: -1 });
movementSchema.index({ tenantId: 1, productId: 1, createdAt: -1 });
movementSchema.index({ tenantId: 1, batchId: 1, createdAt: 1 });
movementSchema.index({ tenantId: 1, 'document.type': 1, 'document.id': 1 });
// Movement history of 3d, newest first across all locations.
movementSchema.index({ tenantId: 1, createdAt: -1 });

export interface GuardRecord {
  tenantId: Types.ObjectId;
  locationId: Types.ObjectId;
  version: number;
}

export const guardSchema = new Schema(
  {
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    version: { type: Number, required: true, default: 0 },
  },
  schemaOptions('stock_location_guards'),
);
tenantOwned(guardSchema);
guardSchema.index({ tenantId: 1, locationId: 1 }, { unique: true });

export interface OpeningLineRecord {
  productId: Types.ObjectId;
  sku: string;
  productName: string;
  packagingId: Types.ObjectId;
  unitId: Types.ObjectId;
  factor: number;
  quantity: number;
  baseQuantity: number;
  batchId: Types.ObjectId | null;
  batchNumber: string | null;
  expiryDate: string | null;
  cost: CostRecord | null;
  /** Adjustments only (3e). */
  direction?: 'increase' | 'decrease';
}

const openingLineSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, required: true },
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    packagingId: { type: Schema.Types.ObjectId, required: true },
    unitId: { type: Schema.Types.ObjectId, required: true },
    factor: { ...whole, min: 1 },
    quantity: { ...whole, min: 1 },
    baseQuantity: { ...whole, min: 1 },
    batchId: { type: Schema.Types.ObjectId, default: null },
    batchNumber: { type: String, default: null },
    expiryDate: { ...date, default: null },
    cost: { type: costSchema, default: null },
    direction: { type: String, enum: ['increase', 'decrease'], default: undefined },
  },
  { _id: false, strict: 'throw' },
);

export interface OpeningStockRecord {
  tenantId: Types.ObjectId;
  kind: 'opening' | 'adjustment';
  status: 'posted';
  number: string;
  locationId: Types.ObjectId;
  /** Adjustments only (3e). */
  reason?: string | null;
  note: string;
  lines: OpeningLineRecord[];
  currency: string | null;
  clientRequestId: string | null;
  postedBy: Types.ObjectId;
  postedAt: Date;
}

/**
 * Stock documents posted at once: opening stock (3c) and adjustments (3e). Both are numbered
 * from the ADJ series and are never changed.
 */
export const openingStockSchema = new Schema(
  {
    kind: { type: String, enum: ['opening', 'adjustment'], required: true, immutable: true },
    status: { type: String, enum: ['posted'], required: true },
    number: { type: String, required: true, immutable: true },
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    reason: { type: String, default: null, maxlength: 40 },
    note: { type: String, default: '', maxlength: 500 },
    lines: { type: [openingLineSchema], required: true },
    currency: { type: String, default: null },
    clientRequestId: { type: String, default: null, maxlength: 64 },
    postedBy: { type: Schema.Types.ObjectId, required: true },
    postedAt: { type: Date, required: true },
  },
  schemaOptions('stock_adjustments'),
);
tenantOwned(openingStockSchema);
openingStockSchema.index({ tenantId: 1, number: 1 }, { unique: true });
openingStockSchema.index(
  { tenantId: 1, clientRequestId: 1 },
  { unique: true, partialFilterExpression: { clientRequestId: { $type: 'string' } } },
);
openingStockSchema.index({ tenantId: 1, locationId: 1, postedAt: -1 });
openingStockSchema.index({ tenantId: 1, kind: 1, postedAt: -1 });

const transferLineSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, required: true },
    sku: { type: String, required: true },
    productName: { type: String, required: true },
    packagingId: { type: Schema.Types.ObjectId, required: true },
    unitId: { type: Schema.Types.ObjectId, required: true },
    factor: { ...whole, min: 1 },
    quantity: { ...whole, min: 1 },
    baseQuantity: { ...whole, min: 1 },
    basePackagingId: { type: Schema.Types.ObjectId, required: true },
    baseUnitId: { type: Schema.Types.ObjectId, required: true },
    batchId: { type: Schema.Types.ObjectId, default: null },
    batchNumber: { type: String, default: null },
    expiryDate: { ...date, default: null },
    dispatched: { ...whole, min: 0 },
    received: { ...whole, min: 0 },
    returned: { ...whole, min: 0 },
  },
  { strict: 'throw' },
);

const receiptSchema = new Schema(
  {
    clientRequestId: { type: String, default: null, maxlength: 64 },
    lines: {
      type: [
        new Schema(
          {
            lineId: { type: Schema.Types.ObjectId, required: true },
            quantity: { ...whole, min: 1 },
          },
          { _id: false, strict: 'throw' },
        ),
      ],
      required: true,
    },
    note: { type: String, default: '', maxlength: 500 },
    receivedBy: { type: Schema.Types.ObjectId, required: true },
    receivedAt: { type: Date, required: true },
  },
  { strict: 'throw' },
);

const eventSchema = new Schema(
  {
    status: { type: String, enum: TRANSFER_STATUSES, required: true },
    by: { type: Schema.Types.ObjectId, required: true },
    at: { type: Date, required: true },
  },
  { _id: false, strict: 'throw' },
);

export interface TransferLineRecord {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  sku: string;
  productName: string;
  packagingId: Types.ObjectId;
  unitId: Types.ObjectId;
  factor: number;
  quantity: number;
  baseQuantity: number;
  basePackagingId: Types.ObjectId;
  baseUnitId: Types.ObjectId;
  batchId: Types.ObjectId | null;
  batchNumber: string | null;
  expiryDate: string | null;
  dispatched: number;
  received: number;
  returned: number;
}

export interface TransferRecord {
  tenantId: Types.ObjectId;
  number: string;
  status: TransferStatus;
  sourceLocationId: Types.ObjectId;
  destinationLocationId: Types.ObjectId;
  note: string;
  lines: TransferLineRecord[];
  receipts: {
    _id: Types.ObjectId;
    clientRequestId: string | null;
    lines: { lineId: Types.ObjectId; quantity: number }[];
    note: string;
    receivedBy: Types.ObjectId;
    receivedAt: Date;
  }[];
  history: { status: TransferStatus; by: Types.ObjectId; at: Date }[];
  cancelReason: string | null;
  clientRequestId: string | null;
  version: number;
  createdBy: Types.ObjectId;
  dispatchedAt: Date | null;
  closedAt: Date | null;
}

/** Stock transfers (3f). Never deleted; every change filters on `version`. */
export const transferSchema = new Schema(
  {
    number: { type: String, required: true, immutable: true },
    status: { type: String, enum: TRANSFER_STATUSES, required: true },
    sourceLocationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    destinationLocationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    note: { type: String, default: '', maxlength: 500 },
    lines: { type: [transferLineSchema], required: true },
    receipts: { type: [receiptSchema], default: [] },
    history: { type: [eventSchema], default: [] },
    cancelReason: { type: String, default: null, maxlength: 500 },
    clientRequestId: { type: String, default: null, maxlength: 64 },
    version: { type: Number, required: true, default: 1 },
    createdBy: { type: Schema.Types.ObjectId, required: true },
    dispatchedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
  },
  schemaOptions('stock_transfers'),
);
tenantOwned(transferSchema);
transferSchema.index({ tenantId: 1, number: 1 }, { unique: true });
transferSchema.index(
  { tenantId: 1, clientRequestId: 1 },
  { unique: true, partialFilterExpression: { clientRequestId: { $type: 'string' } } },
);
transferSchema.index({ tenantId: 1, sourceLocationId: 1, status: 1 });
transferSchema.index({ tenantId: 1, destinationLocationId: 1, status: 1 });
transferSchema.index({ tenantId: 1, createdAt: -1 });

export interface ReorderLevelRecord {
  tenantId: Types.ObjectId;
  locationId: Types.ObjectId;
  productId: Types.ObjectId;
  reorderLevel: number;
}

/** Reorder thresholds per location and product, in base units (3d). */
export const reorderLevelSchema = new Schema(
  {
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    productId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    reorderLevel: { ...whole, min: 0 },
  },
  schemaOptions('stock_reorder_levels'),
);
tenantOwned(reorderLevelSchema);
reorderLevelSchema.index({ tenantId: 1, locationId: 1, productId: 1 }, { unique: true });
reorderLevelSchema.index({ tenantId: 1, productId: 1 });

/** Global through StockGuardModule: the location check of rule R3 reads balances and transfers. */
export const GUARD_MODELS = [
  { name: BALANCE_MODEL, schema: balanceSchema },
  { name: GUARD_MODEL, schema: guardSchema },
  { name: TRANSFER_MODEL, schema: transferSchema },
];
export const INVENTORY_MODELS = [
  { name: BATCH_MODEL, schema: batchSchema },
  { name: MOVEMENT_MODEL, schema: movementSchema },
  { name: OPENING_STOCK_MODEL, schema: openingStockSchema },
  { name: REORDER_LEVEL_MODEL, schema: reorderLevelSchema },
];
