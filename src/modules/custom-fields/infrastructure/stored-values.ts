import { Schema, Types } from 'mongoose';
import { DecimalValue, type CustomFieldValue, type CustomFieldValues } from '../domain/values';

/**
 * For the schema of every record that carries custom fields. No default: records saved before
 * their entity had custom fields are never rewritten and read as `{}`.
 */
export const customFieldsPath = { type: Schema.Types.Mixed } as const;

export type StoredCustomFields = Record<string, unknown>;

/** Decimals become Decimal128, so they keep every digit and sort as numbers. */
export function toStoredValues(values: CustomFieldValues): StoredCustomFields {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      value instanceof DecimalValue ? Types.Decimal128.fromString(value.value) : value,
    ]),
  );
}

function fromStored(value: unknown): CustomFieldValue | undefined {
  if (value instanceof Types.Decimal128) return new DecimalValue(value.toString());
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
    return [...value];
  }
  return undefined;
}

export function fromStoredValues(stored: unknown): CustomFieldValues {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
  const values: Record<string, CustomFieldValue> = {};
  for (const [key, raw] of Object.entries(stored)) {
    const value = fromStored(raw);
    if (value !== undefined) values[key] = value;
  }
  return values;
}
