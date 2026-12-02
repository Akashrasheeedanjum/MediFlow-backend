import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import { tenantOwned } from '../../../infrastructure/database/models/tenant-owned.plugin';
import type { CompanySettings } from '../domain/company-settings';
import {
  DOCUMENT_TYPES,
  MAX_PADDING,
  MIN_PADDING,
  type DocumentSeries,
} from '../domain/document-number';
import { MAX_RATE, type TaxClassStatus } from '../domain/tax';

export interface CompanySettingsRecord extends Omit<CompanySettings, 'expiryWindows'> {
  tenantId: Types.ObjectId;
  /** Missing in records saved before phase 3a: the defaults apply. */
  expiryWindows?: number[];
  currencyLocked?: boolean;
  /** Written by every lock, so that a lock and a currency change conflict. */
  currencyLockCheckedAt?: Date;
}

export interface TaxClassRecord {
  tenantId: Types.ObjectId;
  code: string;
  name: string;
  rate: number;
  status: TaxClassStatus;
  isDefault: boolean;
}

export interface DocumentSeriesRecord extends DocumentSeries {
  tenantId: Types.ObjectId;
}

export interface DocumentCounterRecord {
  tenantId: Types.ObjectId;
  type: string;
  locationId: Types.ObjectId | null;
  value: number;
}

export const COMPANY_SETTINGS_MODEL = 'CompanySettings';
export const TAX_CLASS_MODEL = 'TaxClass';
export const DOCUMENT_SERIES_MODEL = 'DocumentSeries';
export const DOCUMENT_COUNTER_MODEL = 'DocumentCounter';

export const companySettingsSchema = new Schema(
  {
    currency: { type: String, default: null, match: /^[A-Z]{3}$/ },
    timeZone: { type: String, required: true, maxlength: 64 },
    pricesIncludeTax: { type: Boolean, required: true },
    taxRounding: { type: String, enum: ['line', 'document'], required: true },
    expiryWindows: { type: [Number], default: undefined },
    currencyLocked: { type: Boolean },
    currencyLockCheckedAt: { type: Date },
  },
  schemaOptions('company_settings'),
);
tenantOwned(companySettingsSchema);
companySettingsSchema.index({ tenantId: 1 }, { unique: true });

export const taxClassSchema = new Schema(
  {
    code: { type: String, required: true, match: /^[A-Z0-9][A-Z0-9-]{0,19}$/, immutable: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    rate: { type: Number, required: true, min: 0, max: MAX_RATE, validate: Number.isInteger },
    status: { type: String, enum: ['active', 'inactive'], default: 'active', required: true },
    isDefault: { type: Boolean, default: false, required: true },
  },
  schemaOptions('tax_classes'),
);
tenantOwned(taxClassSchema);
taxClassSchema.index({ tenantId: 1, code: 1 }, { unique: true });
// At most one default per company.
taxClassSchema.index(
  { tenantId: 1, isDefault: 1 },
  { unique: true, partialFilterExpression: { isDefault: true } },
);

export const documentSeriesSchema = new Schema(
  {
    type: { type: String, enum: DOCUMENT_TYPES, required: true, immutable: true },
    prefix: { type: String, required: true, match: /^[A-Z0-9]{1,10}$/ },
    padding: { type: Number, required: true, min: MIN_PADDING, max: MAX_PADDING },
    perLocation: { type: Boolean, required: true },
  },
  schemaOptions('document_series'),
);
tenantOwned(documentSeriesSchema);
documentSeriesSchema.index({ tenantId: 1, type: 1 }, { unique: true });

export const documentCounterSchema = new Schema(
  {
    type: { type: String, enum: DOCUMENT_TYPES, required: true, immutable: true },
    locationId: { type: Schema.Types.ObjectId, default: null, immutable: true },
    value: { type: Number, required: true, default: 0, min: 0 },
  },
  schemaOptions('document_counters'),
);
tenantOwned(documentCounterSchema);
documentCounterSchema.index({ tenantId: 1, type: 1, locationId: 1 }, { unique: true });
