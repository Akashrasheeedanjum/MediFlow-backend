/**
 * Every business entity that can carry custom fields. An entity becomes available when its
 * module stores and validates the values. Adding one is a code change, never a migration.
 */
export const CUSTOM_FIELD_ENTITIES = [
  'product',
  'category',
  'supplier',
  'customer',
  'purchase-order',
  'sale',
  'employee',
  'location',
] as const;
export type CustomFieldEntity = (typeof CUSTOM_FIELD_ENTITIES)[number];

/** In the order the custom field page offers them. New entities go to the end. */
export const AVAILABLE_ENTITIES: readonly CustomFieldEntity[] = [
  'employee',
  'location',
  'product',
  'category',
];

export const isAvailable = (entity: CustomFieldEntity) => AVAILABLE_ENTITIES.includes(entity);

export const FIELD_TYPES = [
  'text',
  'long_text',
  'number',
  'decimal',
  'boolean',
  'date',
  'date_time',
  'select',
  'multi_select',
  'email',
  'phone',
  'url',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export type RuleName =
  'minLength' | 'maxLength' | 'min' | 'max' | 'scale' | 'minItems' | 'maxItems';

/** The validation rules each type accepts, and whether it has options. */
export const TYPE_RULES: Readonly<Record<FieldType, { rules: RuleName[]; options: boolean }>> = {
  text: { rules: ['minLength', 'maxLength'], options: false },
  long_text: { rules: ['minLength', 'maxLength'], options: false },
  number: { rules: ['min', 'max'], options: false },
  decimal: { rules: ['scale', 'min', 'max'], options: false },
  boolean: { rules: [], options: false },
  date: { rules: ['min', 'max'], options: false },
  date_time: { rules: ['min', 'max'], options: false },
  select: { rules: [], options: true },
  multi_select: { rules: ['minItems', 'maxItems'], options: true },
  email: { rules: [], options: false },
  phone: { rules: [], options: false },
  url: { rules: [], options: false },
};

export const LIMITS = {
  /** Definitions per company and entity, active or not. */
  fieldsPerEntity: 100,
  optionsPerField: 100,
  textLength: 500,
  longTextLength: 5000,
  maxScale: 6,
  defaultScale: 2,
  /** Digits before the decimal point. Decimal128 holds 34 digits in all. */
  decimalIntegerDigits: 15,
  emailLength: 254,
  phoneLength: 40,
  urlLength: 2048,
} as const;

export const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/;
export const OPTION_KEY = /^[a-z0-9][a-z0-9_-]{0,39}$/;
