import {
  currencyDigits,
  isCurrency,
  isTimeZone,
} from '../../src/modules/settings/domain/company-settings';
import {
  DEFAULT_SERIES,
  DOCUMENT_TYPES,
  formatNumber,
} from '../../src/modules/settings/domain/document-number';
import { divideRounded, documentTax, taxOf } from '../../src/modules/settings/domain/tax';

describe('currency and time zone', () => {
  it.each([
    ['PKR', 2],
    ['USD', 2],
    ['JPY', 0],
    ['KWD', 3],
    ['CLF', 4],
  ])('%s has %i decimal places, as in ISO 4217', (code, digits) => {
    expect(currencyDigits(code)).toBe(digits);
  });

  it('knows real codes only', () => {
    expect(isCurrency('PKR')).toBe(true);
    expect(isCurrency('XXY')).toBe(false);
    expect(isCurrency('pkr')).toBe(false);
    expect(isTimeZone('Asia/Karachi')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Base')).toBe(false);
  });
});

describe('tax', () => {
  it('rounds half away from zero', () => {
    expect([divideRounded(5, 10), divideRounded(4, 10), divideRounded(-5, 10)]).toEqual([1, 0, -1]);
  });

  it('adds tax on top of a net price', () => {
    expect(taxOf(10_000, 1_700, false)).toEqual({ net: 10_000, tax: 1_700, gross: 11_700 });
    expect(taxOf(999, 1_700, false)).toEqual({ net: 999, tax: 170, gross: 1_169 });
  });

  it('takes tax out of a gross price, and the parts always add up', () => {
    expect(taxOf(11_700, 1_700, true)).toEqual({ net: 10_000, tax: 1_700, gross: 11_700 });
    for (const amount of [1, 7, 99, 1_001, 123_457]) {
      const { net, tax, gross } = taxOf(amount, 1_250, true);
      expect(net + tax).toBe(gross);
    }
  });

  it('handles a zero rate and refunds', () => {
    expect(taxOf(500, 0, false)).toEqual({ net: 500, tax: 0, gross: 500 });
    expect(taxOf(-999, 1_700, false)).toEqual({ net: -999, tax: -170, gross: -1_169 });
  });

  it.each([
    ['a fraction', () => taxOf(10.5, 100, false)],
    ['a negative rate', () => taxOf(100, -1, false)],
    ['a rate above 100 %', () => taxOf(100, 10_001, false)],
  ])('rejects %s', (_name, run) => {
    expect(run).toThrow();
  });

  it('rounds per line or once per rate for the document', () => {
    const lines = [1, 2, 3].map(() => ({ amount: 3, rate: 1_700 }));
    // Each line: 0.51 rounds to 1. Together: 1.53 rounds to 2.
    expect(documentTax(lines, false, 'line').tax).toBe(3);
    expect(documentTax(lines, false, 'document').tax).toBe(2);
    const mixed = [...lines, { amount: 100, rate: 0 }];
    expect(documentTax(mixed, false, 'document')).toEqual({ net: 109, tax: 2, gross: 111 });
    expect(documentTax([], true, 'line')).toEqual({ net: 0, tax: 0, gross: 0 });
  });
});

describe('document numbers', () => {
  it('formats with and without a location', () => {
    expect(formatNumber(DEFAULT_SERIES.sale, 'LHR1', 42)).toBe('SAL-LHR1-000042');
    expect(formatNumber(DEFAULT_SERIES.order, null, 42)).toBe('ORD-000042');
    const short = { ...DEFAULT_SERIES.sale, padding: 2 };
    expect(formatNumber(short, 'A', 1234)).toBe('SAL-A-1234');
  });

  it('has a default for every type, with prefixes that differ', () => {
    const prefixes = DOCUMENT_TYPES.map((type) => DEFAULT_SERIES[type].prefix);
    expect(new Set(prefixes).size).toBe(DOCUMENT_TYPES.length);
    expect(DOCUMENT_TYPES.every((type) => DEFAULT_SERIES[type].type === type)).toBe(true);
  });
});
