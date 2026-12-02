import { LIMITS } from './catalog';
import { formatDecimal, parseDecimal } from './decimal';
import type { CustomFieldDefinition, JsonValue } from './definition';

/** A decimal with exactly the field's scale, e.g. "12.50". Stored as Decimal128. */
export class DecimalValue {
  constructor(readonly value: string) {}
}

export type CustomFieldValue = string | number | boolean | readonly string[] | Date | DecimalValue;
export type CustomFieldValues = Readonly<Record<string, CustomFieldValue>>;

export type IssueCode =
  | 'NOT_AN_OBJECT'
  | 'UNKNOWN_FIELD'
  | 'INACTIVE_FIELD'
  | 'REQUIRED'
  | 'INVALID_TYPE'
  | 'INVALID_FORMAT'
  | 'TOO_SHORT'
  | 'TOO_LONG'
  | 'TOO_SMALL'
  | 'TOO_LARGE'
  | 'TOO_PRECISE'
  | 'INVALID_OPTION'
  | 'DUPLICATE_OPTION'
  | 'TOO_FEW'
  | 'TOO_MANY';

export interface ValueIssue {
  readonly key: string;
  readonly code: IssueCode;
  readonly message: string;
}

export type ValueField = Pick<
  CustomFieldDefinition,
  'key' | 'type' | 'validation' | 'options' | 'required' | 'status'
>;

type Parsed =
  { ok: true; value: CustomFieldValue | null } | { ok: false; code: IssueCode; message: string };

const ok = (value: CustomFieldValue | null): Parsed => ({ ok: true, value });
const bad = (code: IssueCode, message: string): Parsed => ({ ok: false, code, message });

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const PHONE = /^\+?[0-9 ()./-]+$/;

export function isCalendarDate(text: string): boolean {
  if (!DATE.test(text)) return false;
  const [year = 0, month = 0, day = 0] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** ISO 8601 with a zone, as a Date. Null when invalid. */
export function parseDateTime(text: string): Date | null {
  if (!DATE_TIME.test(text) || !isCalendarDate(text.slice(0, 10))) return null;
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time);
}

function text(raw: unknown, max: number, min = 0): Parsed {
  if (typeof raw !== 'string') return bad('INVALID_TYPE', 'Must be text');
  const value = raw.trim();
  if (value === '') return ok(null);
  if (value.length < min) return bad('TOO_SHORT', `Must have at least ${min} characters`);
  if (value.length > max) return bad('TOO_LONG', `Must have at most ${max} characters`);
  return ok(value);
}

function number(field: ValueField, raw: unknown): Parsed {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
    return bad('INVALID_TYPE', 'Must be a whole number');
  }
  const { min, max } = field.validation;
  if (typeof min === 'number' && raw < min) return bad('TOO_SMALL', `Must be at least ${min}`);
  if (typeof max === 'number' && raw > max) return bad('TOO_LARGE', `Must be at most ${max}`);
  return ok(raw);
}

function decimal(field: ValueField, raw: unknown): Parsed {
  if (typeof raw !== 'string') return bad('INVALID_TYPE', 'Must be a decimal number as a string');
  const parsed = parseDecimal(raw.trim());
  if (!parsed) return bad('INVALID_FORMAT', 'Must be a decimal number like 12.50');
  const scale = field.validation.scale ?? LIMITS.defaultScale;
  if (parsed.fractionDigits > scale) {
    return bad('TOO_PRECISE', `Must have at most ${scale} decimal places`);
  }
  if (parsed.integerDigits > LIMITS.decimalIntegerDigits) {
    return bad(
      'TOO_LARGE',
      `Must have at most ${LIMITS.decimalIntegerDigits} digits before the point`,
    );
  }
  const { min, max } = field.validation;
  const lower = typeof min === 'string' ? parseDecimal(min) : null;
  const upper = typeof max === 'string' ? parseDecimal(max) : null;
  if (lower && parsed.units < lower.units) return bad('TOO_SMALL', `Must be at least ${min}`);
  if (upper && parsed.units > upper.units) return bad('TOO_LARGE', `Must be at most ${max}`);
  return ok(new DecimalValue(formatDecimal(parsed.units, scale)));
}

function date(field: ValueField, raw: unknown): Parsed {
  if (typeof raw !== 'string') return bad('INVALID_TYPE', 'Must be a date as YYYY-MM-DD');
  if (!isCalendarDate(raw)) return bad('INVALID_FORMAT', 'Must be a date as YYYY-MM-DD');
  const { min, max } = field.validation;
  if (typeof min === 'string' && raw < min) return bad('TOO_SMALL', `Must be on or after ${min}`);
  if (typeof max === 'string' && raw > max) return bad('TOO_LARGE', `Must be on or before ${max}`);
  return ok(raw);
}

function dateTime(field: ValueField, raw: unknown): Parsed {
  if (typeof raw !== 'string') return bad('INVALID_TYPE', 'Must be a date and time');
  const value = parseDateTime(raw);
  if (!value) return bad('INVALID_FORMAT', 'Must be ISO 8601 with a time zone');
  const { min, max } = field.validation;
  if (typeof min === 'string' && value.getTime() < Date.parse(min)) {
    return bad('TOO_SMALL', `Must be at or after ${min}`);
  }
  if (typeof max === 'string' && value.getTime() > Date.parse(max)) {
    return bad('TOO_LARGE', `Must be at or before ${max}`);
  }
  return ok(value);
}

const activeOption = (field: ValueField, key: string) =>
  field.options.some((option) => option.key === key && option.status === 'active');

function select(field: ValueField, raw: unknown): Parsed {
  if (typeof raw !== 'string') return bad('INVALID_TYPE', 'Must be an option key');
  if (!activeOption(field, raw)) return bad('INVALID_OPTION', 'Is not an available option');
  return ok(raw);
}

function multiSelect(field: ValueField, raw: unknown): Parsed {
  if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== 'string')) {
    return bad('INVALID_TYPE', 'Must be a list of option keys');
  }
  const keys = raw as string[];
  if (keys.length === 0) return ok(null);
  if (new Set(keys).size !== keys.length) return bad('DUPLICATE_OPTION', 'Lists an option twice');
  if (!keys.every((key) => activeOption(field, key))) {
    return bad('INVALID_OPTION', 'Contains an option that is not available');
  }
  const { minItems, maxItems } = field.validation;
  if (minItems !== undefined && keys.length < minItems) {
    return bad('TOO_FEW', `Choose at least ${minItems}`);
  }
  if (maxItems !== undefined && keys.length > maxItems) {
    return bad('TOO_MANY', `Choose at most ${maxItems}`);
  }
  return ok([...keys]);
}

function formatted(raw: unknown, max: number, valid: (value: string) => boolean, hint: string) {
  const result = text(raw, max);
  if (!result.ok || result.value === null) return result;
  return valid(result.value as string) ? result : bad('INVALID_FORMAT', hint);
}

const isWebUrl = (value: string) => {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  return (protocol === 'https:' || protocol === 'http:') && hostname !== '';
};

const isPhone = (value: string) => PHONE.test(value) && value.replace(/\D/g, '').length >= 3;

/** Checks one value against its field. Empty text and empty lists mean "no value". */
export function parseValue(field: ValueField, raw: unknown): Parsed {
  const { minLength, maxLength } = field.validation;
  switch (field.type) {
    case 'text':
      return text(raw, maxLength ?? LIMITS.textLength, minLength);
    case 'long_text':
      return text(raw, maxLength ?? LIMITS.longTextLength, minLength);
    case 'number':
      return number(field, raw);
    case 'decimal':
      return decimal(field, raw);
    case 'boolean':
      return typeof raw === 'boolean' ? ok(raw) : bad('INVALID_TYPE', 'Must be true or false');
    case 'date':
      return date(field, raw);
    case 'date_time':
      return dateTime(field, raw);
    case 'select':
      return select(field, raw);
    case 'multi_select':
      return multiSelect(field, raw);
    case 'email':
      return formatted(raw, LIMITS.emailLength, (v) => EMAIL.test(v), 'Must be an email address');
    case 'phone':
      return formatted(raw, LIMITS.phoneLength, isPhone, 'Must be a phone number');
    case 'url':
      return formatted(raw, LIMITS.urlLength, isWebUrl, 'Must be an http or https address');
  }
}

/** The API form of a value. */
export function toJsonValue(value: CustomFieldValue): JsonValue {
  if (value instanceof DecimalValue) return value.value;
  if (value instanceof Date) return value.toISOString();
  return Array.isArray(value) ? [...(value as string[])] : value;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null);

export type Prepared =
  { ok: true; values: CustomFieldValues } | { ok: false; issues: ValueIssue[] };

/**
 * The values to store after a create (`stored` is null) or an edit through the record's form.
 *
 * - A key that is sent sets its value, `null` clears it, a missing key stays as it is.
 * - Unknown keys and keys of inactive fields are rejected. Stored values of inactive fields stay.
 * - Only the keys that are sent are checked, so old values survive stricter rules.
 * - Every active required field must have a value afterwards, also one added after the record.
 */
export function prepareValues(
  fields: readonly ValueField[],
  input: unknown,
  stored: CustomFieldValues | null,
): Prepared {
  const issues: ValueIssue[] = [];
  const result = new Map<string, CustomFieldValue>(Object.entries(stored ?? {}));
  const byKey = new Map(fields.map((field) => [field.key, field]));

  if (input !== undefined && input !== null && !isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ key: '', code: 'NOT_AN_OBJECT', message: 'Custom fields must be an object' }],
    };
  }
  for (const [key, raw] of Object.entries(input ?? {})) {
    const field = byKey.get(key);
    if (!field) {
      issues.push({ key, code: 'UNKNOWN_FIELD', message: 'There is no such field' });
      continue;
    }
    if (field.status !== 'active') {
      issues.push({ key, code: 'INACTIVE_FIELD', message: 'This field is inactive' });
      continue;
    }
    const parsed: Parsed = raw === null ? ok(null) : parseValue(field, raw);
    if (!parsed.ok) issues.push({ key, code: parsed.code, message: parsed.message });
    else if (parsed.value === null) result.delete(key);
    else result.set(key, parsed.value);
  }
  for (const field of fields) {
    if (field.status === 'active' && field.required && !result.has(field.key)) {
      if (!issues.some((issue) => issue.key === field.key)) {
        issues.push({ key: field.key, code: 'REQUIRED', message: 'This field is required' });
      }
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, values: Object.fromEntries(result) };
}
