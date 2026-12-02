import type { Product } from '../../src/modules/catalog/domain/product';
import { checkLines } from '../../src/modules/inventory/application/opening-stock.service';
import { BATCH_NUMBER, batchKeyOf, isCalendarDate } from '../../src/modules/inventory/domain/batch';
import { bucketsOf, byBalanceKey } from '../../src/modules/inventory/domain/stock';

describe('batches', () => {
  it('compare numbers in capitals with single spaces (rule R1)', () => {
    expect(batchKeyOf('  ab 12   x ')).toBe('AB 12 X');
    expect(batchKeyOf('ab12')).toBe(batchKeyOf('AB12'));
    expect(BATCH_NUMBER.test('L-2401/7')).toBe(true);
    expect(BATCH_NUMBER.test('-L1')).toBe(false);
    expect(BATCH_NUMBER.test('x'.repeat(41))).toBe(false);
  });

  it.each([
    ['2027-03-31', true],
    ['2028-02-29', true],
    ['2027-02-29', false],
    ['2027-04-31', false],
    ['2027-13-01', false],
    ['27-03-31', false],
    ['1899-12-31', false],
  ])('%s is a calendar date: %s', (text, valid) => {
    expect(isCalendarDate(text)).toBe(valid);
  });
});

describe('stock buckets', () => {
  it('fills missing buckets with 0 and refuses fractions', () => {
    expect(bucketsOf({ available: 5 })).toEqual({
      available: 5,
      reserved: 0,
      damaged: 0,
      inTransit: 0,
    });
    expect(() => bucketsOf({ available: 1.5 })).toThrow(RangeError);
  });

  it('orders balances the same way in every transaction', () => {
    const keys = [
      { locationId: 'b', productId: 'a', batchId: null },
      { locationId: 'a', productId: 'b', batchId: 'y' },
      { locationId: 'a', productId: 'b', batchId: 'x' },
      { locationId: 'a', productId: 'a', batchId: null },
    ];
    expect([...keys].sort(byBalanceKey)).toEqual([keys[3], keys[2], keys[1], keys[0]]);
  });
});

describe('opening stock lines', () => {
  const product = (change: Partial<Product> = {}) =>
    ({
      id: 'p1',
      status: 'active',
      tracksBatches: true,
      packaging: [
        { id: 'base', factor: 1, status: 'active' },
        { id: 'box', factor: 100, status: 'active' },
        { id: 'old', factor: 10, status: 'inactive' },
      ],
      ...change,
    }) as unknown as Product;
  const good = {
    productId: 'p1',
    packagingId: 'box',
    quantity: 3,
    batchNumber: 'L1',
    expiryDate: '2027-03-31',
  };
  const codes = (line: object, p: Product | null = product()) =>
    checkLines([{ ...good, ...line }], new Map([['p1', p]])).map((i) => i.code);

  it('accepts a complete line', () => {
    expect(codes({})).toEqual([]);
  });

  it.each([
    ['a missing product', {}, null, 'PRODUCT_NOT_FOUND'],
    ['a draft product', {}, product({ status: 'draft' }), 'PRODUCT_NOT_ACTIVE'],
    ['an unknown level', { packagingId: 'nope' }, undefined, 'PACKAGING_NOT_FOUND'],
    ['an inactive level', { packagingId: 'old' }, undefined, 'PACKAGING_INACTIVE'],
    ['a fraction', { quantity: 1.5 }, undefined, 'QUANTITY_INVALID'],
    ['zero', { quantity: 0 }, undefined, 'QUANTITY_INVALID'],
    ['an overflow', { quantity: Number.MAX_SAFE_INTEGER }, undefined, 'QUANTITY_INVALID'],
    ['no batch number', { batchNumber: null }, undefined, 'BATCH_NUMBER_REQUIRED'],
    ['no expiry', { expiryDate: null }, undefined, 'EXPIRY_REQUIRED'],
    ['an impossible expiry', { expiryDate: '2027-02-30' }, undefined, 'EXPIRY_REQUIRED'],
    [
      'made after expiry',
      { manufacturingDate: '2028-01-01' },
      undefined,
      'MANUFACTURING_AFTER_EXPIRY',
    ],
    ['a negative cost', { cost: -1 }, undefined, 'COST_INVALID'],
    ['a batch on an untracked product', {}, product({ tracksBatches: false }), 'BATCH_NOT_TRACKED'],
  ])('refuses %s', (_name, line, p, code) => {
    expect(codes(line, p === undefined ? product() : p)).toContain(code);
  });

  it('needs no batch for an untracked product', () => {
    const p = product({ tracksBatches: false });
    expect(codes({ batchNumber: null, expiryDate: null }, p)).toEqual([]);
  });
});
