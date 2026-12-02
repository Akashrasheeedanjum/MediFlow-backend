import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import { tenantOwned } from '../../../infrastructure/database/models/tenant-owned.plugin';
import type { ImportRowStatus, ImportStatus, ImportTotals } from '../domain/product-import';

export const PRODUCT_IMPORT_MODEL = 'ProductImport';
export const PRODUCT_IMPORT_ROW_MODEL = 'ProductImportRow';

const count = { type: Number, required: true, min: 0, default: 0 };

export interface ProductImportRecord {
  tenantId: Types.ObjectId;
  fileName: string;
  fileType: 'xlsx' | 'csv';
  status: ImportStatus;
  totals: ImportTotals;
  issues: Record<string, number>;
  columns: string[];
  ignoredColumns: string[];
  createdBy: Types.ObjectId;
  confirmedBy: Types.ObjectId | null;
  confirmedAt: Date | null;
  completedAt: Date | null;
  failure: string | null;
  leaseUntil: Date | null;
}

/** One upload: its preview, then its result. Never deleted, so the history stays. */
export const productImportSchema = new Schema(
  {
    fileName: { type: String, required: true, maxlength: 255 },
    fileType: { type: String, enum: ['xlsx', 'csv'], required: true },
    status: {
      type: String,
      enum: ['validated', 'importing', 'completed', 'failed'],
      required: true,
    },
    totals: {
      type: new Schema(
        { rows: count, valid: count, invalid: count, imported: count, failed: count },
        { _id: false, strict: 'throw' },
      ),
      required: true,
    },
    issues: { type: Schema.Types.Mixed, default: {} },
    columns: { type: [String], default: [] },
    ignoredColumns: { type: [String], default: [] },
    createdBy: { type: Schema.Types.ObjectId, required: true },
    confirmedBy: { type: Schema.Types.ObjectId, default: null },
    confirmedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    failure: { type: String, default: null, maxlength: 500 },
    leaseUntil: { type: Date, default: null },
  },
  schemaOptions('product_imports'),
);
tenantOwned(productImportSchema);
productImportSchema.index({ tenantId: 1, createdAt: -1 });

export interface ProductImportRowRecord {
  tenantId: Types.ObjectId;
  importId: Types.ObjectId;
  rowNumber: number;
  status: ImportRowStatus;
  values: Record<string, string>;
  /** Named so because mongoose reserves `errors`. */
  problems: { column: string; code: string; message: string }[];
  productId: Types.ObjectId | null;
}

/** One spreadsheet row with its values as read, its problems and, once created, its product. */
export const productImportRowSchema = new Schema(
  {
    importId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    rowNumber: { type: Number, required: true, min: 1, immutable: true },
    status: { type: String, enum: ['valid', 'invalid', 'imported', 'failed'], required: true },
    values: { type: Schema.Types.Mixed, default: {} },
    problems: {
      type: [
        new Schema(
          {
            column: { type: String, required: true },
            code: { type: String, required: true },
            message: { type: String, required: true },
          },
          { _id: false, strict: 'throw' },
        ),
      ],
      default: [],
    },
    productId: { type: Schema.Types.ObjectId, default: null },
  },
  schemaOptions('product_import_rows'),
);
tenantOwned(productImportRowSchema);
productImportRowSchema.index({ tenantId: 1, importId: 1, rowNumber: 1 }, { unique: true });
productImportRowSchema.index({ tenantId: 1, importId: 1, status: 1, rowNumber: 1 });

export const PRODUCT_IMPORT_MODELS = [
  { name: PRODUCT_IMPORT_MODEL, schema: productImportSchema },
  { name: PRODUCT_IMPORT_ROW_MODEL, schema: productImportRowSchema },
];
