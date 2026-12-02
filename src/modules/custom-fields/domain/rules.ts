import { DomainError } from '../../../core/contracts/domain-error';
import { LIMITS, OPTION_KEY, TYPE_RULES, type FieldType, type RuleName } from './catalog';
import { formatDecimal, parseDecimal } from './decimal';
import type {
  CustomFieldDefinition,
  CustomFieldDetails,
  FieldOption,
  FieldValidation,
} from './definition';
import { isCalendarDate, parseDateTime, parseValue, toJsonValue } from './values';

/** A definition as it arrives, after the shape checks of the API. */
export interface DefinitionInput {
  readonly label: string;
  readonly description?: string;
  readonly placeholder?: string;
  readonly required?: boolean;
  readonly validation?: { readonly [K in RuleName]?: unknown };
  readonly options?: readonly { key: string; label: string; status?: 'active' | 'inactive' }[];
  readonly defaultValue?: unknown;
}

export interface DefinitionIssue {
  readonly path: string;
  readonly message: string;
}

type Issues = DefinitionIssue[];

const isInt = (value: unknown): value is number => Number.isSafeInteger(value);

function integerRange(
  issues: Issues,
  rules: Readonly<Record<string, unknown>>,
  [lowName, highName]: [RuleName, RuleName],
  floor: number,
  ceiling: number,
): { low?: number; high?: number } {
  const range: { low?: number; high?: number } = {};
  for (const [name, side] of [
    [lowName, 'low'],
    [highName, 'high'],
  ] as const) {
    const value = rules[name];
    if (value === undefined) continue;
    if (!isInt(value) || value < floor || value > ceiling) {
      issues.push({
        path: `validation.${name}`,
        message: `Must be a whole number from ${floor} to ${ceiling}`,
      });
    } else range[side] = value;
  }
  if (range.low !== undefined && range.high !== undefined && range.low > range.high) {
    issues.push({ path: `validation.${lowName}`, message: `Must not be above ${highName}` });
  }
  return range;
}

/** Checks min and max with the type's own parser and returns them in their normal form. */
type Order = number | string | bigint;

function bounds(
  issues: Issues,
  rules: Readonly<Record<string, unknown>>,
  parse: (raw: unknown) => { normal: string | number; order: Order } | null,
  hint: string,
): { min?: string | number; max?: string | number } {
  const out: { min?: string | number; max?: string | number } = {};
  const order: { min?: Order; max?: Order } = {};
  for (const name of ['min', 'max'] as const) {
    if (rules[name] === undefined) continue;
    const parsed = parse(rules[name]);
    if (!parsed) issues.push({ path: `validation.${name}`, message: hint });
    else {
      out[name] = parsed.normal;
      order[name] = parsed.order;
    }
  }
  if (order.min !== undefined && order.max !== undefined && order.min > order.max) {
    issues.push({ path: 'validation.min', message: 'Must not be above max' });
  }
  return out;
}

function validationOf(issues: Issues, type: FieldType, rules: Readonly<Record<string, unknown>>) {
  const allowed: readonly string[] = TYPE_RULES[type].rules;
  for (const name of Object.keys(rules)) {
    if (!allowed.includes(name)) {
      issues.push({ path: `validation.${name}`, message: `Not a rule of the type ${type}` });
    }
  }
  const out: { -readonly [K in keyof FieldValidation]: FieldValidation[K] } = {};
  switch (type) {
    case 'text':
    case 'long_text': {
      const limit = type === 'text' ? LIMITS.textLength : LIMITS.longTextLength;
      const { low, high } = integerRange(issues, rules, ['minLength', 'maxLength'], 0, limit);
      if (high === 0) issues.push({ path: 'validation.maxLength', message: 'Must be at least 1' });
      if (low !== undefined) out.minLength = low;
      if (high !== undefined) out.maxLength = high;
      break;
    }
    case 'number':
      Object.assign(
        out,
        bounds(
          issues,
          rules,
          (raw) => (isInt(raw) ? { normal: raw, order: raw } : null),
          'Must be a whole number',
        ),
      );
      break;
    case 'decimal': {
      let scale: number = LIMITS.defaultScale;
      if (rules.scale !== undefined) {
        if (!isInt(rules.scale) || rules.scale < 0 || rules.scale > LIMITS.maxScale) {
          issues.push({
            path: 'validation.scale',
            message: `Must be from 0 to ${LIMITS.maxScale}`,
          });
        } else scale = rules.scale;
      }
      out.scale = scale;
      const parse = (raw: unknown) => {
        const parsed = typeof raw === 'string' ? parseDecimal(raw) : null;
        if (!parsed || parsed.fractionDigits > scale) return null;
        if (parsed.integerDigits > LIMITS.decimalIntegerDigits) return null;
        return { normal: formatDecimal(parsed.units, scale), order: parsed.units };
      };
      Object.assign(
        out,
        bounds(issues, rules, parse, `Must be a decimal string with at most ${scale} places`),
      );
      break;
    }
    case 'date': {
      const parse = (raw: unknown) =>
        typeof raw === 'string' && isCalendarDate(raw) ? { normal: raw, order: raw } : null;
      Object.assign(out, bounds(issues, rules, parse, 'Must be a date as YYYY-MM-DD'));
      break;
    }
    case 'date_time': {
      const parse = (raw: unknown) => {
        const date = typeof raw === 'string' ? parseDateTime(raw) : null;
        return date ? { normal: date.toISOString(), order: date.getTime() } : null;
      };
      Object.assign(out, bounds(issues, rules, parse, 'Must be ISO 8601 with a time zone'));
      break;
    }
    case 'multi_select': {
      const limit = LIMITS.optionsPerField;
      const { low, high } = integerRange(issues, rules, ['minItems', 'maxItems'], 0, limit);
      if (high === 0) issues.push({ path: 'validation.maxItems', message: 'Must be at least 1' });
      if (low !== undefined) out.minItems = low;
      if (high !== undefined) out.maxItems = high;
      break;
    }
    default:
      break;
  }
  return out;
}

function optionsOf(
  issues: Issues,
  type: FieldType,
  input: DefinitionInput['options'],
  previous: readonly FieldOption[],
): FieldOption[] {
  const raw = input ?? [];
  if (!TYPE_RULES[type].options) {
    if (raw.length > 0)
      issues.push({ path: 'options', message: `The type ${type} has no options` });
    return [];
  }
  const options = raw.map(({ key, label, status }) => ({
    key,
    label: label.trim(),
    status: status ?? ('active' as const),
  }));
  if (options.length > LIMITS.optionsPerField) {
    issues.push({ path: 'options', message: `At most ${LIMITS.optionsPerField} options` });
  }
  if (!options.some((option) => option.status === 'active')) {
    issues.push({ path: 'options', message: 'At least one option must be active' });
  }
  const seen = new Set<string>();
  options.forEach(({ key, label }, index) => {
    if (!OPTION_KEY.test(key)) {
      issues.push({ path: `options.${index}.key`, message: 'Lower-case letters, digits, - and _' });
    }
    if (seen.has(key)) issues.push({ path: `options.${index}.key`, message: 'Is used twice' });
    seen.add(key);
    if (label.length < 1 || label.length > 100) {
      issues.push({ path: `options.${index}.label`, message: 'Must have 1 to 100 characters' });
    }
  });
  for (const { key } of previous) {
    if (!seen.has(key)) {
      issues.push({
        path: 'options',
        message: `The option ${key} cannot be removed. Deactivate it instead`,
      });
    }
  }
  return options;
}

function textOf(issues: Issues, path: string, value: string | undefined, min: number, max: number) {
  const text = (value ?? '').trim();
  if (text.length < min || text.length > max) {
    issues.push({ path, message: `Must have ${min} to ${max} characters` });
  }
  return text;
}

/**
 * Checks a new or changed definition and returns it in its normal form. `previous` is the stored
 * definition on an update: its options cannot be removed. Throws CUSTOM_FIELD_INVALID.
 */
export function checkDefinition(
  type: FieldType,
  input: DefinitionInput,
  previous: Pick<CustomFieldDefinition, 'options'> | null = null,
): CustomFieldDetails {
  const issues: Issues = [];
  const label = textOf(issues, 'label', input.label, 1, 100);
  const description = textOf(issues, 'description', input.description, 0, 500);
  const placeholder = textOf(issues, 'placeholder', input.placeholder, 0, 100);
  // A rule sent as null, or present but undefined, is the same as a rule left out.
  const rules = Object.fromEntries(
    Object.entries(input.validation ?? {}).filter(
      ([, value]) => value !== null && value !== undefined,
    ),
  );
  const validation = validationOf(issues, type, rules);
  const options = optionsOf(issues, type, input.options, previous?.options ?? []);

  if (type === 'multi_select' && validation.minItems !== undefined) {
    const active = options.filter((option) => option.status === 'active').length;
    if (validation.minItems > active) {
      issues.push({ path: 'validation.minItems', message: 'Is more than the active options' });
    }
  }

  let defaultValue: CustomFieldDetails['defaultValue'] = null;
  if (issues.length === 0 && input.defaultValue !== undefined && input.defaultValue !== null) {
    const field = {
      key: '',
      type,
      validation,
      options,
      required: false,
      status: 'active' as const,
    };
    const parsed = parseValue(field, input.defaultValue);
    if (!parsed.ok) issues.push({ path: 'defaultValue', message: parsed.message });
    else if (parsed.value !== null) defaultValue = toJsonValue(parsed.value);
  }

  if (issues.length > 0) {
    throw new DomainError(
      'validation',
      'CUSTOM_FIELD_INVALID',
      'The field definition is invalid',
      issues,
    );
  }
  return {
    label,
    description,
    placeholder,
    required: input.required ?? false,
    validation,
    options,
    defaultValue,
  };
}
