import { DomainError } from '../../src/core/contracts/domain-error';
import {
  FIELD_TYPES,
  TYPE_RULES,
  type FieldType,
} from '../../src/modules/custom-fields/domain/catalog';
import { formatDecimal, parseDecimal } from '../../src/modules/custom-fields/domain/decimal';
import {
  checkDefinition,
  type DefinitionInput,
} from '../../src/modules/custom-fields/domain/rules';
import {
  DecimalValue,
  parseValue,
  prepareValues,
  toJsonValue,
  type ValueField,
} from '../../src/modules/custom-fields/domain/values';

const field = (type: FieldType, extra: Partial<ValueField> = {}): ValueField => ({
  key: 'f',
  type,
  validation: {},
  options: [],
  required: false,
  status: 'active',
  ...extra,
});

const OPTIONS = [
  { key: 'a', label: 'A', status: 'active' as const },
  { key: 'b', label: 'B', status: 'active' as const },
  { key: 'old', label: 'Old', status: 'inactive' as const },
];

const accepted = (f: ValueField, raw: unknown) => {
  const result = parseValue(f, raw);
  if (!result.ok) throw new Error(`rejected: ${result.code}`);
  return result.value === null ? null : toJsonValue(result.value);
};
const rejected = (f: ValueField, raw: unknown) => {
  const result = parseValue(f, raw);
  return result.ok ? 'accepted' : result.code;
};

describe('decimals', () => {
  it.each([
    ['12.5', 2, '12.50'],
    ['0', 3, '0.000'],
    ['-0.10', 2, '-0.10'],
    ['-0', 2, '0.00'],
    ['123456789012345.123456', 6, '123456789012345.123456'],
    ['7', 0, '7'],
  ])('%s with %i places is %s', (text, scale, expected) => {
    expect(formatDecimal(parseDecimal(text)!.units, scale)).toBe(expected);
  });

  it.each(['', '1.', '.5', '01', '1e3', '1,5', '+1', ' 1', '0x10', '1.1234567', 'NaN'])(
    'rejects %j',
    (text) => expect(parseDecimal(text)).toBeNull(),
  );

  it('compares without floating point errors', () => {
    expect(parseDecimal('0.3')!.units).toBe(
      parseDecimal('0.1')!.units + parseDecimal('0.2')!.units,
    );
  });
});

describe('values by type', () => {
  it('text is trimmed, empty means no value, length rules apply', () => {
    const f = field('text', { validation: { minLength: 2, maxLength: 4 } });
    expect(accepted(f, '  ab ')).toBe('ab');
    expect(accepted(f, '   ')).toBeNull();
    expect(rejected(f, 'a')).toBe('TOO_SHORT');
    expect(rejected(f, 'abcde')).toBe('TOO_LONG');
    expect(rejected(f, 5)).toBe('INVALID_TYPE');
    expect(rejected(field('text'), 'x'.repeat(501))).toBe('TOO_LONG');
    expect(accepted(field('long_text'), 'x'.repeat(5000))).toHaveLength(5000);
    expect(rejected(field('long_text'), 'x'.repeat(5001))).toBe('TOO_LONG');
  });

  it('number is a safe whole number within its bounds', () => {
    const f = field('number', { validation: { min: -5, max: 10 } });
    expect(accepted(f, -5)).toBe(-5);
    expect(accepted(f, 10)).toBe(10);
    expect(rejected(f, 11)).toBe('TOO_LARGE');
    expect(rejected(f, -6)).toBe('TOO_SMALL');
    expect(rejected(f, 1.5)).toBe('INVALID_TYPE');
    expect(rejected(f, '3')).toBe('INVALID_TYPE');
    expect(rejected(field('number'), Number.MAX_SAFE_INTEGER + 1)).toBe('INVALID_TYPE');
    expect(rejected(field('number'), Number.NaN)).toBe('INVALID_TYPE');
  });

  it('decimal is a string, keeps its precision and gets the field scale', () => {
    const f = field('decimal', { validation: { scale: 3, min: '-1.500', max: '99999.999' } });
    expect(accepted(f, '1.5')).toBe('1.500');
    expect(accepted(f, '99999.999')).toBe('99999.999');
    expect(rejected(f, '1.2345')).toBe('TOO_PRECISE');
    expect(rejected(f, '100000')).toBe('TOO_LARGE');
    expect(rejected(f, '-1.501')).toBe('TOO_SMALL');
    expect(rejected(f, 1.5)).toBe('INVALID_TYPE');
    expect(rejected(f, 'abc')).toBe('INVALID_FORMAT');
    expect(accepted(field('decimal'), '0.1')).toBe('0.10');
    expect(rejected(field('decimal'), '1234567890123456')).toBe('TOO_LARGE');
  });

  it('boolean is true or false only', () => {
    expect(accepted(field('boolean'), false)).toBe(false);
    expect(rejected(field('boolean'), 'true')).toBe('INVALID_TYPE');
    expect(rejected(field('boolean'), 0)).toBe('INVALID_TYPE');
  });

  it('date is a real calendar day within its bounds', () => {
    const f = field('date', { validation: { min: '2024-01-01', max: '2024-12-31' } });
    expect(accepted(f, '2024-02-29')).toBe('2024-02-29');
    expect(rejected(f, '2023-02-29')).toBe('INVALID_FORMAT');
    expect(rejected(f, '2024-13-01')).toBe('INVALID_FORMAT');
    expect(rejected(f, '2024-1-1')).toBe('INVALID_FORMAT');
    expect(rejected(f, '2025-01-01')).toBe('TOO_LARGE');
    expect(rejected(f, '2023-12-31')).toBe('TOO_SMALL');
  });

  it('date-time needs a zone and is returned in UTC', () => {
    const f = field('date_time', { validation: { min: '2024-01-01T00:00:00.000Z' } });
    expect(accepted(f, '2024-06-01T10:00:00+05:00')).toBe('2024-06-01T05:00:00.000Z');
    expect(rejected(f, '2024-06-01T10:00:00')).toBe('INVALID_FORMAT');
    expect(rejected(f, '2024-02-30T10:00Z')).toBe('INVALID_FORMAT');
    expect(rejected(f, '2023-12-31T23:59:59Z')).toBe('TOO_SMALL');
  });

  it('select takes an active option only', () => {
    const f = field('select', { options: OPTIONS });
    expect(accepted(f, 'a')).toBe('a');
    expect(rejected(f, 'old')).toBe('INVALID_OPTION');
    expect(rejected(f, 'z')).toBe('INVALID_OPTION');
    expect(rejected(f, ['a'])).toBe('INVALID_TYPE');
  });

  it('multi-select takes distinct active options within its limits', () => {
    const f = field('multi_select', { options: OPTIONS, validation: { minItems: 1, maxItems: 1 } });
    expect(accepted(f, ['b'])).toEqual(['b']);
    expect(accepted(f, [])).toBeNull();
    expect(rejected(f, ['a', 'b'])).toBe('TOO_MANY');
    expect(rejected(f, ['a', 'a'])).toBe('DUPLICATE_OPTION');
    expect(rejected(f, ['old'])).toBe('INVALID_OPTION');
    expect(rejected(f, 'a')).toBe('INVALID_TYPE');
    expect(rejected(f, [1])).toBe('INVALID_TYPE');
  });

  it.each([
    ['email', 'a@b.example', 'a@b', 'INVALID_FORMAT'],
    ['phone', '+92 (300) 123-4567', 'call me', 'INVALID_FORMAT'],
    ['url', 'https://example.test/a?b=1', 'javascript:alert(1)', 'INVALID_FORMAT'],
    ['url', 'http://example.test', 'ftp://example.test', 'INVALID_FORMAT'],
  ] as const)('%s accepts %s and rejects %s', (type, good, bad, code) => {
    expect(accepted(field(type), good)).toBe(good);
    expect(rejected(field(type), bad)).toBe(code);
  });

  it('every type has a parser', () => {
    for (const type of FIELD_TYPES) expect(() => parseValue(field(type), null)).not.toThrow();
  });
});

describe('preparing the values of a record', () => {
  const fields: ValueField[] = [
    { ...field('text'), key: 'name', required: true },
    { ...field('number'), key: 'count' },
    { ...field('text'), key: 'retired', status: 'inactive' },
    { ...field('decimal'), key: 'price' },
  ];
  const issues = (input: unknown, stored: Record<string, never> | null = null) => {
    const result = prepareValues(fields, input, stored);
    return result.ok ? [] : result.issues.map(({ key, code }) => `${key}:${code}`);
  };

  it('creates with the given values and requires the required ones', () => {
    const result = prepareValues(fields, { name: 'x', price: '2' }, null);
    expect(result).toEqual({ ok: true, values: { name: 'x', price: new DecimalValue('2.00') } });
    expect(issues({})).toEqual(['name:REQUIRED']);
    expect(issues(undefined)).toEqual(['name:REQUIRED']);
  });

  it('merges on update: missing keys stay, null clears', () => {
    const stored = { name: 'x', count: 3, retired: 'kept' };
    const result = prepareValues(fields, { count: null, price: '1.5' }, stored);
    expect(result).toEqual({
      ok: true,
      values: { name: 'x', retired: 'kept', price: new DecimalValue('1.50') },
    });
  });

  it('keeps values of inactive fields but refuses to write them', () => {
    const stored = { name: 'x', retired: 'kept' };
    expect(prepareValues(fields, {}, stored)).toEqual({ ok: true, values: stored });
    expect(issues({ retired: 'new' }, stored as never)).toEqual(['retired:INACTIVE_FIELD']);
    expect(issues({ retired: null }, stored as never)).toEqual(['retired:INACTIVE_FIELD']);
  });

  it('requires a field added later when an old record is edited', () => {
    expect(issues({ count: 1 }, {})).toEqual(['name:REQUIRED']);
    expect(issues({ name: null }, { name: 'x' } as never)).toEqual(['name:REQUIRED']);
    expect(issues({ name: '   ' }, { name: 'x' } as never)).toEqual(['name:REQUIRED']);
  });

  it('checks only the keys that are sent', () => {
    const strict = [{ ...field('text', { validation: { maxLength: 2 } }), key: 'code' }];
    const stored = { code: 'longer than allowed now' };
    expect(prepareValues(strict, {}, stored)).toEqual({ ok: true, values: stored });
    expect(prepareValues(strict, { code: 'abc' }, stored).ok).toBe(false);
  });

  it('reports every failing key at once', () => {
    expect(issues({ name: 5, count: 'x', nope: 1 })).toEqual([
      'name:INVALID_TYPE',
      'count:INVALID_TYPE',
      'nope:UNKNOWN_FIELD',
    ]);
  });

  it.each([[[]], ['text'], [5], [new Date()]])('rejects %p as the whole input', (input) => {
    expect(issues(input)).toEqual([':NOT_AN_OBJECT']);
  });

  it('does not let special keys reach the prototype', () => {
    const input = JSON.parse('{"__proto__": {"polluted": true}, "constructor": 1, "name": "x"}');
    expect(issues(input)).toEqual(['__proto__:UNKNOWN_FIELD', 'constructor:UNKNOWN_FIELD']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('definitions', () => {
  const invalid = (type: FieldType, input: Partial<DefinitionInput>, previous = null as never) => {
    try {
      checkDefinition(type, { label: 'Field', ...input }, previous);
      return [];
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('CUSTOM_FIELD_INVALID');
      return ((error as DomainError).details as { path: string }[]).map(({ path }) => path);
    }
  };

  it('normalizes a valid definition', () => {
    const details = checkDefinition('decimal', {
      label: '  Price ',
      validation: { min: '0', max: '10.5', minLength: null },
      defaultValue: '1',
    });
    expect(details).toEqual({
      label: 'Price',
      description: '',
      placeholder: '',
      required: false,
      validation: { scale: 2, min: '0.00', max: '10.50' },
      options: [],
      defaultValue: '1.00',
    });
  });

  it('accepts only the rules of the type', () => {
    expect(invalid('text', { validation: { min: 1 } })).toEqual(['validation.min']);
    expect(invalid('boolean', { validation: { maxLength: 3 } })).toEqual(['validation.maxLength']);
    for (const type of FIELD_TYPES) {
      const rules = Object.fromEntries(TYPE_RULES[type].rules.map((rule) => [rule, undefined]));
      expect(
        invalid(type, { validation: rules, options: TYPE_RULES[type].options ? OPTIONS : [] }),
      ).toEqual([]);
    }
  });

  it('ignores rules that are present but empty, as in a DTO instance', () => {
    // class-transformer defines every declared property, so unused rules arrive as undefined.
    const all = { minLength: undefined, maxItems: null, scale: undefined, min: 30, max: 50 };
    expect(invalid('number', { validation: all })).toEqual([]);
    expect(checkDefinition('number', { label: 'x', validation: all }).validation).toEqual({
      min: 30,
      max: 50,
    });
  });

  it.each([
    ['text', { minLength: 5, maxLength: 4 }, 'validation.minLength'],
    ['text', { maxLength: 501 }, 'validation.maxLength'],
    ['text', { maxLength: 0 }, 'validation.maxLength'],
    ['number', { min: 1.5 }, 'validation.min'],
    ['number', { min: 3, max: 2 }, 'validation.min'],
    ['decimal', { scale: 7 }, 'validation.scale'],
    ['decimal', { scale: 1, min: '0.05' }, 'validation.min'],
    ['decimal', { min: '2', max: '1' }, 'validation.min'],
    ['date', { min: '2024-02-30' }, 'validation.min'],
    ['date', { min: '2024-02-02', max: '2024-02-01' }, 'validation.min'],
    ['date_time', { max: 'yesterday' }, 'validation.max'],
  ] as const)('rejects %s with %j', (type, validation, path) => {
    expect(invalid(type, { validation })).toContain(path);
  });

  it('needs options for select types and refuses them elsewhere', () => {
    expect(invalid('select', {})).toEqual(['options']);
    expect(invalid('select', { options: [{ key: 'a', label: 'A', status: 'inactive' }] })).toEqual([
      'options',
    ]);
    expect(invalid('text', { options: OPTIONS })).toEqual(['options']);
    expect(invalid('select', { options: [OPTIONS[0]!, OPTIONS[0]!] })).toEqual(['options.1.key']);
    expect(invalid('select', { options: [{ key: 'Bad Key', label: 'x' }] })).toEqual([
      'options.0.key',
    ]);
    const many = Array.from({ length: 101 }, (_, i) => ({ key: `o${i}`, label: 'x' }));
    expect(invalid('select', { options: many })).toEqual(['options']);
  });

  it('never removes an option of a saved field', () => {
    const previous = { options: OPTIONS } as never;
    expect(invalid('select', { options: OPTIONS.slice(0, 2) }, previous)).toEqual(['options']);
    const kept = OPTIONS.map((option) => ({ ...option, status: 'inactive' as const }));
    expect(invalid('select', { options: [...kept, { key: 'c', label: 'C' }] }, previous)).toEqual(
      [],
    );
  });

  it('checks multi-select limits against the active options', () => {
    expect(invalid('multi_select', { options: OPTIONS, validation: { minItems: 3 } })).toEqual([
      'validation.minItems',
    ]);
  });

  it('checks the default like a value', () => {
    expect(invalid('select', { options: OPTIONS, defaultValue: 'old' })).toEqual(['defaultValue']);
    expect(invalid('number', { validation: { max: 3 }, defaultValue: 4 })).toEqual([
      'defaultValue',
    ]);
    const details = checkDefinition('multi_select', {
      label: 'x',
      options: OPTIONS,
      defaultValue: ['a'],
    });
    expect(details.defaultValue).toEqual(['a']);
    expect(checkDefinition('boolean', { label: 'x', defaultValue: false }).defaultValue).toBe(
      false,
    );
  });

  it('requires a label and limits the texts', () => {
    expect(invalid('text', { label: '  ' })).toEqual(['label']);
    expect(invalid('text', { description: 'x'.repeat(501) })).toEqual(['description']);
    expect(invalid('text', { placeholder: 'x'.repeat(101) })).toEqual(['placeholder']);
  });
});
