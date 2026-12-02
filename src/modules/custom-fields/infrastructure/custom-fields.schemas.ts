import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import { tenantOwned } from '../../../infrastructure/database/models/tenant-owned.plugin';
import {
  CUSTOM_FIELD_ENTITIES,
  FIELD_KEY,
  FIELD_TYPES,
  LIMITS,
  OPTION_KEY,
  type CustomFieldEntity,
} from '../domain/catalog';
import type { CustomFieldDetails, CustomFieldIdentity, FieldStatus } from '../domain/definition';

export interface CustomFieldRecord extends CustomFieldIdentity, CustomFieldDetails {
  tenantId: Types.ObjectId;
  order: number;
  status: FieldStatus;
}

export interface CustomFieldCounterRecord {
  tenantId: Types.ObjectId;
  entity: CustomFieldEntity;
  value: number;
}

export const CUSTOM_FIELD_MODEL = 'CustomFieldDefinition';
export const CUSTOM_FIELD_COUNTER_MODEL = 'CustomFieldCounter';

const status = { type: String, enum: ['active', 'inactive'], default: 'active', required: true };

const optionSchema = new Schema(
  {
    key: { type: String, required: true, match: OPTION_KEY },
    label: { type: String, required: true, trim: true, maxlength: 100 },
    status,
  },
  { _id: false, strict: 'throw' },
);

const validationSchema = new Schema(
  {
    minLength: Number,
    maxLength: Number,
    // A whole number, a decimal string or a date, depending on the type.
    min: Schema.Types.Mixed,
    max: Schema.Types.Mixed,
    scale: Number,
    minItems: Number,
    maxItems: Number,
  },
  { _id: false, strict: 'throw', minimize: false },
);

export const customFieldSchema = new Schema(
  {
    entity: { type: String, enum: CUSTOM_FIELD_ENTITIES, required: true, immutable: true },
    key: { type: String, required: true, match: FIELD_KEY, immutable: true },
    type: { type: String, enum: FIELD_TYPES, required: true, immutable: true },
    label: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    description: { type: String, default: '', maxlength: 500 },
    placeholder: { type: String, default: '', maxlength: 100 },
    required: { type: Boolean, required: true, default: false },
    order: { type: Number, required: true, min: 1 },
    status,
    validation: { type: validationSchema, default: () => ({}) },
    options: {
      type: [optionSchema],
      default: [],
      validate: (value: unknown[]) => value.length <= LIMITS.optionsPerField,
    },
    defaultValue: { type: Schema.Types.Mixed, default: null },
  },
  schemaOptions('custom_field_definitions'),
);
tenantOwned(customFieldSchema);
// Inactive fields keep their key, so stored values can never be read as another field.
customFieldSchema.index({ tenantId: 1, entity: 1, key: 1 }, { unique: true });
customFieldSchema.index({ tenantId: 1, entity: 1, status: 1, order: 1 });

/** Number of definitions per company and entity. Never decreases: definitions are not deleted. */
export const customFieldCounterSchema = new Schema(
  {
    entity: { type: String, enum: CUSTOM_FIELD_ENTITIES, required: true, immutable: true },
    value: { type: Number, required: true, default: 0, min: 0 },
  },
  schemaOptions('custom_field_counters'),
);
tenantOwned(customFieldCounterSchema);
customFieldCounterSchema.index({ tenantId: 1, entity: 1 }, { unique: true });
