import { DomainError } from '../../src/core/contracts/domain-error';
import {
  MAX_CATEGORY_DEPTH,
  placeUnder,
  replaceAncestors,
} from '../../src/modules/catalog/domain/category';
import { cleanName, literalPattern, nameKey } from '../../src/modules/catalog/domain/common';
import {
  activationIssues,
  changedFields,
  hasAmounts,
  mergePackaging,
  normalizeBarcode,
  normalizeSku,
  STATUS_CHANGES,
  unitsOf,
  type PackagingInput,
  type PackagingLevel,
  type ProductDetails,
} from '../../src/modules/catalog/domain/product';
import { splitBaseUnits, toBaseUnits } from '../../src/modules/catalog/domain/quantity';
import { normalizeExpiryWindows } from '../../src/modules/settings/domain/company-settings';

const codeOf = (work: () => unknown): string | undefined => {
  try {
    work();
  } catch (error) {
    return error instanceof DomainError ? error.code : 'OTHER';
  }
  return undefined;
};
const detailsOf = (work: () => unknown): unknown => {
  try {
    work();
  } catch (error) {
    return (error as DomainError).details;
  }
  return undefined;
};

const TAB = 'a'.repeat(24);
const STRIP = 'b'.repeat(24);
const BOX = 'c'.repeat(24);

let next = 0;
const newId = () => String(++next).padStart(24, '0');

const level = (
  unitId: string,
  factor: number,
  extra: Partial<PackagingInput> = {},
): PackagingInput => ({
  unitId,
  factor,
  sellable: true,
  purchasable: false,
  price: 100 * factor,
  barcode: null,
  status: 'active',
  ...extra,
});

const context = (extra: Partial<Parameters<typeof mergePackaging>[1]> = {}) => ({
  stored: [] as PackagingLevel[],
  storedBaseUnitId: null,
  baseUnitId: TAB,
  mayEditCosts: true,
  newId,
  ...extra,
});

describe('quantities in base units', () => {
  it('converts packs exactly: 3 boxes of 100 are 300 tablets', () => {
    expect(toBaseUnits(3, 100)).toBe(300);
    expect(toBaseUnits(0, 10)).toBe(0);
    expect(splitBaseUnits(125, 100)).toEqual({ whole: 1, rest: 25 });
    expect(splitBaseUnits(20, 10)).toEqual({ whole: 2, rest: 0 });
  });

  it.each([
    [1.5, 10],
    [-1, 10],
    [1, 0],
    [1, 2.5],
    [1, 100_001],
    [Number.MAX_SAFE_INTEGER, 2],
  ])('refuses quantity %p with factor %p', (quantity, factor) => {
    expect(() => toBaseUnits(quantity, factor)).toThrow(RangeError);
  });

  it('refuses fractions of a base unit', () => {
    expect(() => splitBaseUnits(1.5, 10)).toThrow(RangeError);
  });
});

describe('names, SKUs and barcodes', () => {
  it('compares names without case or extra spaces', () => {
    expect(nameKey('  Pain   Relief ')).toBe('pain relief');
    expect(cleanName('  Pain   Relief ')).toBe('Pain Relief');
  });

  it('turns search text into a literal pattern', () => {
    expect(new RegExp(literalPattern('a.b*(c)')).test('xa.b*(c)y')).toBe(true);
    expect(new RegExp(literalPattern('a.b')).test('axb')).toBe(false);
  });

  it('normalizes SKUs and compares them in capitals', () => {
    expect(normalizeSku('  pan-500 ')).toEqual({ sku: 'pan-500', skuKey: 'PAN-500' });
    for (const bad of ['', '-x', 'a b', 'x'.repeat(41), 'ä1']) {
      expect(codeOf(() => normalizeSku(bad))).toBe('SKU_INVALID');
    }
  });

  it('normalizes barcodes, and treats empty as none', () => {
    expect(normalizeBarcode(' abc-1 ')).toBe('ABC-1');
    expect(normalizeBarcode('  ')).toBeNull();
    expect(normalizeBarcode(null)).toBeNull();
  });
});

describe('packaging levels', () => {
  it('accepts a base level and larger levels, and gives new levels ids', () => {
    const levels = mergePackaging(
      [level(TAB, 1), level(STRIP, 10, { barcode: '123' }), level(BOX, 100)],
      context(),
    );
    expect(levels.map((l) => [l.unitId, l.factor, l.barcode, l.locked])).toEqual([
      [TAB, 1, null, false],
      [STRIP, 10, '123', false],
      [BOX, 100, null, false],
    ]);
    expect(new Set(levels.map((l) => l.id)).size).toBe(3);
  });

  it('allows no levels for a draft', () => {
    expect(mergePackaging([], context({ baseUnitId: null }))).toEqual([]);
  });

  it.each([
    ['no factor-1 level', [level(STRIP, 10)], 'ONE_BASE_LEVEL'],
    ['two factor-1 levels', [level(TAB, 1), level(STRIP, 1)], 'ONE_BASE_LEVEL'],
    ['a base level in another unit', [level(STRIP, 1)], 'BASE_LEVEL_MISMATCH'],
    ['an inactive base level', [level(TAB, 1, { status: 'inactive' })], 'BASE_LEVEL_MISMATCH'],
    ['a unit twice', [level(TAB, 1), level(TAB, 10)], 'DUPLICATE'],
    [
      'a barcode twice',
      [level(TAB, 1, { barcode: 'X1' }), level(STRIP, 10, { barcode: 'x1' })],
      'DUPLICATE',
    ],
    ['a fractional factor', [level(TAB, 1), level(STRIP, 2.5)], 'INVALID'],
    ['a negative price', [level(TAB, 1, { price: -1 })], 'INVALID'],
    ['a fractional price', [level(TAB, 1, { price: 1.5 })], 'INVALID'],
    ['a bad barcode', [level(TAB, 1, { barcode: 'a b' })], 'INVALID'],
  ])('refuses %s', (_name, input, code) => {
    const details = detailsOf(() => mergePackaging(input, context())) as { code: string }[];
    expect(details.map((d) => d.code)).toContain(code);
  });

  it('needs a base unit when there are levels', () => {
    const details = detailsOf(() =>
      mergePackaging([level(TAB, 1)], context({ baseUnitId: null })),
    ) as { field: string }[];
    expect(details.map((d) => d.field)).toContain('baseUnitId');
  });

  it('refuses more than ten levels', () => {
    const many = Array.from({ length: 11 }, (_, i) => level(String(i).padStart(24, 'd'), i + 1));
    expect(codeOf(() => mergePackaging(many, context()))).toBe('PACKAGING_INVALID');
  });

  it('drops the price of a level that is not sold and the cost of one not bought', () => {
    const [base] = mergePackaging(
      [level(TAB, 1, { sellable: false, purchasable: false, price: 5, cost: 3 })],
      context(),
    );
    expect([base!.price, base!.cost]).toEqual([null, null]);
  });

  describe('levels used by documents', () => {
    const stored: PackagingLevel[] = [
      { ...level(TAB, 1), id: '1'.repeat(24), cost: null, barcode: null, locked: true },
      { ...level(STRIP, 10), id: '2'.repeat(24), cost: 40, barcode: null, locked: false },
    ] as PackagingLevel[];
    const locked = context({ stored, storedBaseUnitId: TAB });
    const again = (changes: Partial<PackagingInput>[] = [{}, {}]) =>
      stored.map((s, i) => ({ ...level(s.unitId, s.factor), id: s.id, ...changes[i] }));

    it('keep their unit and factor', () => {
      expect(codeOf(() => mergePackaging(again([{ factor: 2 }, {}]), locked))).toBe(
        'PACKAGING_LOCKED',
      );
      expect(codeOf(() => mergePackaging(again([{ unitId: BOX }, {}]), locked))).toBe(
        'PACKAGING_LOCKED',
      );
    });

    it('cannot be removed, but can be deactivated if not the base', () => {
      expect(codeOf(() => mergePackaging(again().slice(1), locked))).toBe('PACKAGING_LOCKED');
      const changed = mergePackaging(again([{}, { status: 'inactive' }]), locked);
      expect(changed[1]!.status).toBe('inactive');
    });

    it('keep the base unit of the product', () => {
      expect(codeOf(() => mergePackaging(again(), { ...locked, baseUnitId: BOX }))).toBe(
        'PACKAGING_LOCKED',
      );
    });

    it('allow unused levels to be removed or added', () => {
      const result = mergePackaging([again()[0]!, level(BOX, 100)], locked);
      expect(result.map((l) => l.unitId)).toEqual([TAB, BOX]);
      expect(result[0]!.locked).toBe(true);
    });

    it('refuse ids that do not belong to the product', () => {
      const input = [again()[0]!, { ...level(STRIP, 10), id: '9'.repeat(24) }];
      expect(codeOf(() => mergePackaging(input, locked))).toBe('PACKAGING_INVALID');
    });
  });

  describe('costs', () => {
    const stored = [
      { ...level(TAB, 1, { purchasable: true }), id: '1'.repeat(24), cost: 70, locked: false },
    ] as PackagingLevel[];
    const base = { ...level(TAB, 1, { purchasable: true }), id: '1'.repeat(24) };

    it('cannot be sent without the cost permission', () => {
      const ctx = context({ stored, storedBaseUnitId: TAB, mayEditCosts: false });
      expect(codeOf(() => mergePackaging([{ ...base, cost: 1 }], ctx))).toBe('COSTS_FORBIDDEN');
      expect(codeOf(() => mergePackaging([{ ...base, cost: null }], ctx))).toBe('COSTS_FORBIDDEN');
    });

    it('are kept when an editor without the permission saves', () => {
      const ctx = context({ stored, storedBaseUnitId: TAB, mayEditCosts: false });
      expect(mergePackaging([base], ctx)[0]!.cost).toBe(70);
    });

    it('are kept when not sent, and changed when sent', () => {
      const ctx = context({ stored, storedBaseUnitId: TAB });
      expect(mergePackaging([base], ctx)[0]!.cost).toBe(70);
      expect(mergePackaging([{ ...base, cost: 80 }], ctx)[0]!.cost).toBe(80);
      expect(mergePackaging([{ ...base, cost: null }], ctx)[0]!.cost).toBeNull();
    });
  });
});

describe('product lifecycle', () => {
  const complete: ProductDetails = {
    name: 'Panadol',
    sku: 'PAN',
    genericName: 'Paracetamol',
    brandId: null,
    categoryId: 'e'.repeat(24),
    manufacturer: '',
    dosageForm: 'tablet',
    strength: '500 mg',
    description: '',
    baseUnitId: TAB,
    taxClassId: null,
    tracksBatches: true,
    packaging: mergePackaging([level(TAB, 1), level(BOX, 100)], context()),
  };

  it('can activate a complete product', () => {
    expect(activationIssues(complete)).toEqual([]);
  });

  it('lists what is missing', () => {
    const issues = activationIssues({
      ...complete,
      categoryId: null,
      packaging: complete.packaging.map((l) => ({ ...l, price: null })),
    });
    expect(issues).toEqual([
      { field: 'categoryId', code: 'REQUIRED' },
      { field: 'packaging[0].price', code: 'REQUIRED' },
      { field: 'packaging[1].price', code: 'REQUIRED' },
    ]);
    expect(activationIssues({ ...complete, baseUnitId: null, packaging: [] })).toEqual([
      { field: 'baseUnitId', code: 'REQUIRED' },
      { field: 'packaging', code: 'BASE_LEVEL_REQUIRED' },
      { field: 'packaging', code: 'SELLABLE_REQUIRED' },
    ]);
  });

  it('never goes back to draft', () => {
    expect(STATUS_CHANGES.active).not.toContain('draft');
    expect(STATUS_CHANGES.inactive).not.toContain('draft');
    expect(STATUS_CHANGES.draft).toEqual(['active', 'inactive']);
  });

  it('knows which units and amounts it depends on', () => {
    expect(unitsOf(complete).sort()).toEqual([BOX, TAB].sort());
    expect(hasAmounts(complete.packaging)).toBe(true);
    expect(hasAmounts([])).toBe(false);
  });

  it('names changed fields without their values', () => {
    expect(changedFields(complete, { ...complete, name: 'New', strength: '1 g' })).toEqual([
      'name',
      'strength',
    ]);
  });
});

describe('category tree', () => {
  const root = { id: 'r'.repeat(24), ancestorIds: [], depth: 1 };
  const child = { id: 'c'.repeat(24), ancestorIds: [root.id], depth: 2 };
  const leaf = { id: 'l'.repeat(24), ancestorIds: [root.id, child.id], depth: 3 };

  it('places new categories down to three levels', () => {
    expect(placeUnder(null, null)).toEqual({ parentId: null, ancestorIds: [], depth: 1 });
    expect(placeUnder(child, null)).toEqual({
      parentId: child.id,
      ancestorIds: [root.id, child.id],
      depth: 3,
    });
    expect(MAX_CATEGORY_DEPTH).toBe(3);
    expect(codeOf(() => placeUnder(leaf, null))).toBe('CATEGORY_DEPTH');
  });

  it('refuses cycles', () => {
    expect(codeOf(() => placeUnder(root, { node: root, deepestDescendantDepth: 1 }))).toBe(
      'CATEGORY_CYCLE',
    );
    expect(codeOf(() => placeUnder(leaf, { node: child, deepestDescendantDepth: 3 }))).toBe(
      'CATEGORY_CYCLE',
    );
  });

  it('counts the subtree when moving', () => {
    const other = { id: 'o'.repeat(24), ancestorIds: [], depth: 1 };
    // child has a subcategory: below another root it fits, below a level-2 category it does not.
    expect(placeUnder(other, { node: child, deepestDescendantDepth: 3 }).depth).toBe(2);
    const deep = { id: 'p'.repeat(24), ancestorIds: [other.id], depth: 2 };
    expect(codeOf(() => placeUnder(deep, { node: child, deepestDescendantDepth: 3 }))).toBe(
      'CATEGORY_DEPTH',
    );
    expect(placeUnder(deep, { node: leaf, deepestDescendantDepth: 3 }).depth).toBe(3);
  });

  it('rewrites the ancestors of descendants after a move', () => {
    const other = { id: 'o'.repeat(24), ancestorIds: [], depth: 1 };
    const placement = placeUnder(other, { node: child, deepestDescendantDepth: 3 });
    expect(replaceAncestors(leaf, child.id, placement)).toEqual({
      ancestorIds: [other.id, child.id],
      depth: 3,
    });
    const top = placeUnder(null, { node: child, deepestDescendantDepth: 3 });
    expect(replaceAncestors(leaf, child.id, top)).toEqual({ ancestorIds: [child.id], depth: 2 });
  });
});

describe('expiry windows', () => {
  it('sorts from the largest and refuses bad lists', () => {
    expect(normalizeExpiryWindows([30, 90, 60])).toEqual([90, 60, 30]);
    for (const bad of [[], [0], [731], [30, 30], [1.5], [1, 2, 3, 4, 5, 6]]) {
      expect(normalizeExpiryWindows(bad)).toBeNull();
    }
  });
});
