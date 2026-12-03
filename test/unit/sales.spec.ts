import { allocate, priceSale, returnValueOf } from '../../src/modules/sales/domain/pricing';
import { balanceOf, paymentStatusOf } from '../../src/modules/sales/domain/sales';

describe('sales pricing (phase 5)', () => {
  it('splits an amount exactly by largest remainder', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
    expect(allocate(7, [0, 0])).toEqual([0, 0]);
    expect(allocate(1_000_000_000_000, [999_999_999_999, 1]).reduce((a, b) => a + b)).toBe(
      1_000_000_000_000,
    );
  });

  it('adds tax on top per line after line and sale discounts', () => {
    const priced = priceSale(
      [
        { gross: 10_000, lineDiscount: 1_000, taxRate: 1_700 },
        { gross: 5_000, lineDiscount: 0, taxRate: 0 },
      ],
      1_400,
      false,
      'line',
    );
    expect(priced.ok).toBe(true);
    if (!priced.ok) return;
    // Bases 9000 and 5000 share the 1400 sale discount as 900 and 500.
    expect(priced.lines.map((l) => l.saleDiscount)).toEqual([900, 500]);
    expect(priced.lines.map((l) => l.tax)).toEqual([1_377, 0]);
    expect(priced.lines.map((l) => l.total)).toEqual([9_477, 4_500]);
    expect(priced.totals).toEqual({ subtotal: 15_000, discount: 2_400, tax: 1_377, total: 13_977 });
  });

  it('takes tax out of prices that include it, and rounds per document when asked', () => {
    const inclusive = priceSale(
      [{ gross: 11_700, lineDiscount: 0, taxRate: 1_700 }],
      0,
      true,
      'line',
    );
    expect(inclusive.ok && inclusive.totals).toEqual({
      subtotal: 11_700,
      discount: 0,
      tax: 1_700,
      total: 11_700,
    });
    const lines = [1, 2, 3].map(() => ({ gross: 3, lineDiscount: 0, taxRate: 1_700 }));
    const perLine = priceSale(lines, 0, false, 'line');
    const perDocument = priceSale(lines, 0, false, 'document');
    // 0.51 per line rounds to 1 each; 1.53 for the document rounds to 2.
    expect(perLine.ok && perLine.totals.tax).toBe(3);
    expect(perDocument.ok && perDocument.totals.tax).toBe(2);
    expect(perDocument.ok && perDocument.lines.reduce((s, l) => s + l.tax, 0)).toBe(2);
  });

  it('refuses discounts above the eligible amount and invalid rates', () => {
    const line = { gross: 1_000, lineDiscount: 0, taxRate: 0 };
    expect(priceSale([{ ...line, lineDiscount: 1_001 }], 0, false, 'line')).toEqual({
      ok: false,
      issues: [{ line: 0, code: 'DISCOUNT_TOO_HIGH' }],
    });
    expect(priceSale([line], 1_001, false, 'line')).toEqual({
      ok: false,
      issues: [{ line: -1, code: 'SALE_DISCOUNT_TOO_HIGH' }],
    });
    expect(priceSale([{ ...line, taxRate: 10_001 }], 0, false, 'line').ok).toBe(false);
    // A full discount is allowed and never makes a negative total.
    const free = priceSale([line], 1_000, false, 'line');
    expect(free.ok && free.totals.total).toBe(0);
  });

  it('credits returns proportionally and the exact rest on the last units', () => {
    const line = { total: 1_000, baseQuantity: 3, returned: 0, returnedValue: 0 };
    expect(returnValueOf(line, 1)).toBe(333);
    expect(returnValueOf({ ...line, returned: 1, returnedValue: 333 }, 1)).toBe(333);
    expect(returnValueOf({ ...line, returned: 2, returnedValue: 666 }, 1)).toBe(334);
    expect(returnValueOf(line, 3)).toBe(1_000);
  });

  it('derives what is owed and the payment status', () => {
    const sale = { status: 'completed' as const, total: 1_000, returnedAmount: 0, paidAmount: 0 };
    expect(paymentStatusOf(sale)).toBe('unpaid');
    expect(paymentStatusOf({ ...sale, paidAmount: 400 })).toBe('partially_paid');
    expect(balanceOf({ ...sale, paidAmount: 400 })).toBe(600);
    expect(paymentStatusOf({ ...sale, paidAmount: 1_000 })).toBe('paid');
    expect(paymentStatusOf({ ...sale, paidAmount: 400, returnedAmount: 600 })).toBe('paid');
    expect(balanceOf({ ...sale, status: 'cancelled' })).toBe(0);
  });
});
