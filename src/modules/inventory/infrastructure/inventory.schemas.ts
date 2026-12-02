import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import {
  appendOnly,
  tenantOwned,
} from '../../../infrastructure/database/models/tenant-owned.plugin';
import { MOVEMENT_KINDS, type MovementKind } from '../domain/stock';

export const BATCH_MODEL = 'Batch';
export const BALANCE_MODEL = 'StockBalance';
export const MOVEMENT_MODEL = 'StockMovement';
export const GUARD_MODEL = 'StockLocationGuard';
export const OPENING_STOCK_MODEL = 'StockAdjustment';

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
  },
  schemaOptions('stock_balances'),
);
tenantOwned(balanceSchema);
balanceSchema.index({ tenantId: 1, locationId: 1, productId: 1, batchId: 1 }, { unique: true });
balanceSchema.index({ tenantId: 1, productId: 1 });
balanceSchema.index({ tenantId: 1, batchId: 1 });
balanceSchema.index({ tenantId: 1, locationId: 1, expiryDate: 1 });

interface BucketsRecord {
  available: number;
  reserved: number;
  damaged: number;
}
const bucketsSchema = new Schema(
  { available: whole, reserved: whole, damaged: whole },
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
  },
  { _id: false, strict: 'throw' },
);

export interface OpeningStockRecord {
  tenantId: Types.ObjectId;
  kind: 'opening';
  status: 'posted';
  number: string;
  locationId: Types.ObjectId;
  note: string;
  lines: OpeningLineRecord[];
  currency: string | null;
  clientRequestId: string | null;
  postedBy: Types.ObjectId;
  postedAt: Date;
}

/** Stock adjustments; phase 3c writes only opening stock (kind "opening"). */
export const openingStockSchema = new Schema(
  {
    kind: { type: String, enum: ['opening'], required: true, immutable: true },
    status: { type: String, enum: ['posted'], required: true },
    number: { type: String, required: true, immutable: true },
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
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

export const GUARD_MODELS = [
  { name: BALANCE_MODEL, schema: balanceSchema },
  { name: GUARD_MODEL, schema: guardSchema },
];
export const INVENTORY_MODELS = [
  { name: BATCH_MODEL, schema: batchSchema },
  { name: MOVEMENT_MODEL, schema: movementSchema },
  { name: OPENING_STOCK_MODEL, schema: openingStockSchema },
];
