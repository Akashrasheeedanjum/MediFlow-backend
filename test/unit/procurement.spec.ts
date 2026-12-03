import type { PurchaseOrder } from '../../src/modules/procurement/domain/procurement';
import {
  checkReceiptLines,
  cleanSupplier,
  lineAmounts,
  normalizeSupplierCode,
  sumTotals,
  valueOf,
} from '../../src/modules/procurement/domain/rules';

describe('procurement rules', () => {
  it('computes line amounts exactly, tax rounded half away from zero', () => {
    expect(lineAmounts(3, 333, 0, 1_750)).toEqual({
      gross: 999,
      discount: 0,
      net: 999,
      tax: 175, // 174.825
      total: 1_174,
    });
    expect(lineAmounts(1, 100, 101, 0)).toBeNull();
    expect(lineAmounts(1, 100, 0, 10_001)).toBeNull();
    expect(lineAmounts(2, 1e12, 0, 0)).toBeNull();
    expect(sumTotals([lineAmounts(1, 10, 1, 0)!, lineAmounts(2, 5, 0, 1_000)!])).toEqual({
      subtotal: 20,
      discount: 1,
      tax: 1,
      total: 20,
    });
  });

  it('values base quantities at an exact batch cost', () => {
    expect(valueOf({ amount: 285_000, perQuantity: 1000 }, 3)).toBe(855);
    expect(valueOf({ amount: 100, perQuantity: 3 }, 1)).toBe(33);
    expect(valueOf({ amount: 100, perQuantity: 3 }, 2)).toBe(67);
  });

  it('normalizes supplier codes and checks details', () => {
    expect(normalizeSupplierCode(' sup-01 ')).toBe('SUP-01');
    expect(normalizeSupplierCode('bad code')).toBeNull();
    const base = {
      name: ' Acme ',
      contactPerson: '',
      phone: '',
      email: 'x',
      address: '',
      city: '',
      taxNumber: '',
      paymentTermsDays: 400,
      notes: '',
    };
    expect(cleanSupplier(base)).toEqual({
      ok: false,
      fields: [
        { field: 'email', code: 'INVALID' },
        { field: 'paymentTermsDays', code: 'INVALID' },
      ],
    });
  });

  it('never receives more than remains, summed over lines of one order line', () => {
    const order = {
      lines: [
        {
          id: 'l1',
          productId: 'p1',
          tracksBatches: false,
          packagingId: 'box',
          unitId: 'u-box',
          factor: 10,
          basePackagingId: 'tab',
          baseUnitId: 'u-tab',
          baseQuantity: 50,
          received: 20,
        },
      ],
    } as unknown as PurchaseOrder;
    const tracks = new Map([['p1', false]]);
    const ok = checkReceiptLines(
      order,
      [
        { purchaseOrderLineId: 'l1', quantity: 2 },
        { purchaseOrderLineId: 'l1', packagingId: 'tab', quantity: 10 },
      ],
      tracks,
      '2026-12-03',
    );
    expect(ok.issues).toEqual([]);
    expect(ok.resolved.map((r) => r.baseQuantity)).toEqual([20, 10]);
    const over = checkReceiptLines(
      order,
      [
        { purchaseOrderLineId: 'l1', quantity: 4 },
        { purchaseOrderLineId: 'l1', packagingId: 'other', quantity: 1 },
      ],
      tracks,
      '2026-12-03',
    );
    expect(over.issues).toEqual([
      { line: 0, code: 'OVER_RECEIPT' },
      { line: 1, code: 'PACKAGING_NOT_ON_ORDER' },
    ]);
  });
});
