import { Types } from 'mongoose';
import { DomainError } from '../../src/core/contracts/domain-error';
import { TenantStarterData } from '../../src/core/contracts/tenant-starter-data';
import type { TenantActor } from '../../src/core/tenancy/actor';
import { issueTenantScope, type TenantScope } from '../../src/core/tenancy/tenant-scope';
import { phase5 } from '../../src/infrastructure/database/migrations/0011-phase-5';
import {
  PERMISSION,
  TENANT_PERMISSIONS,
} from '../../src/modules/access-control/domain/constants/permission-catalog';
import { CategoryService } from '../../src/modules/catalog/application/category.service';
import {
  ProductService,
  type ProductInput,
} from '../../src/modules/catalog/application/product.service';
import { UnitService } from '../../src/modules/catalog/application/unit.service';
import type { Product } from '../../src/modules/catalog/domain/product';
import { StockAdjustmentService } from '../../src/modules/inventory/application/stock-adjustment.service';
import { BalanceRepository, MovementRepository } from '../../src/modules/inventory/domain/stock';
import { LocationService } from '../../src/modules/organization/application/location.service';
import { CustomerService } from '../../src/modules/sales/application/customer.service';
import { PosService } from '../../src/modules/sales/application/pos.service';
import {
  SaleReturnService,
  checkReturnLines,
} from '../../src/modules/sales/application/sale-return.service';
import { SaleService, type SaleInput } from '../../src/modules/sales/application/sale.service';
import { saleDto } from '../../src/modules/sales/presentation/sales.controllers';
import { SettingsService } from '../../src/modules/settings/application/settings.service';
import { TaxClassService } from '../../src/modules/settings/application/tax-class.service';
import { createDatabaseContext, type DatabaseContext } from '../utils/database-context';

const id = () => new Types.ObjectId().toHexString();

function actorOf(
  scope: TenantScope,
  permissions: readonly string[] = TENANT_PERMISSIONS,
  locations = new Map<string, ReadonlySet<string>>(),
): TenantActor {
  return {
    userId: id(),
    email: 'owner@example.test',
    emailVerified: true,
    isPlatformUser: false,
    requestId: 'test',
    ip: '127.0.0.1',
    tenant: {
      scope,
      membershipId: id(),
      isOwner: permissions === TENANT_PERMISSIONS,
      permissions: new Set(permissions),
      locations,
    },
  };
}

const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof DomainError ? error.code : String(error);
  }
};
const detailsOf = async (work: Promise<unknown>) => {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof DomainError ? error.details : String(error);
  }
};

describe('sales (phase 5)', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  const sales = () => db.get(SaleService);
  const returns = () => db.get(SaleReturnService);
  const customers = () => db.get(CustomerService);
  const balances = () => db.get(BalanceRepository);
  let n = 0;

  /**
   * A company with one branch, a 17 % default tax class, a batch product (two batches, one
   * expired) and a plain product, both 5.00 per tablet and 45.00 per box of 10.
   */
  async function company() {
    const scope = issueTenantScope(id());
    const actor = actorOf(scope);
    await db.get(TenantStarterData).create(scope);
    await db.get(SettingsService).update(actor, {
      currency: 'PKR',
      timeZone: 'UTC',
      pricesIncludeTax: false,
      taxRounding: 'line',
    });
    const gst = await db
      .get(TaxClassService)
      .create(actor, { code: 'GST', name: 'GST', rate: 1_700 });
    await db.get(TaxClassService).makeDefault(actor, gst.id);
    const units = await db.get(UnitService).list(scope);
    const unit = (code: string) => units.find((u) => u.code === code)!.id;
    const category = await db
      .get(CategoryService)
      .create(actor, { name: `C${++n}`, description: '', parentId: null });
    const main = await db.get(LocationService).create(actor, {
      type: 'branch',
      code: 'MAIN',
      name: 'Main',
      phone: '',
      email: '',
      address: '',
      city: '',
      openingHours: [],
    });
    const input = (tracksBatches: boolean): ProductInput => ({
      name: `Paracetamol ${++n}`,
      sku: `P-${++n}`,
      genericName: 'Paracetamol',
      brandId: null,
      categoryId: category.id,
      manufacturer: '',
      dosageForm: 'tablet',
      strength: '500 mg',
      description: '',
      baseUnitId: unit('TAB'),
      taxClassId: null,
      tracksBatches,
      packaging: [
        {
          unitId: unit('TAB'),
          factor: 1,
          sellable: true,
          purchasable: false,
          price: 500,
          barcode: `BC${++n}`,
          status: 'active',
        },
        {
          unitId: unit('BOX'),
          factor: 10,
          sellable: true,
          purchasable: true,
          price: 4_500,
          cost: 3_000,
          barcode: null,
          status: 'active',
        },
      ],
      currency: 'PKR',
    });
    const products = db.get(ProductService);
    const batched = await products.create(actor, input(true), 'active');
    const plain = await products.create(actor, input(false), 'active');
    await db.get(StockAdjustmentService).post(actor, {
      locationId: main.id,
      reason: 'found',
      note: '',
      clientRequestId: null,
      lines: [
        {
          direction: 'increase',
          productId: batched.id,
          packagingId: tab(batched).id,
          quantity: 50,
          batchNumber: 'B-GOOD',
          expiryDate: '2099-12-31',
        },
        {
          direction: 'increase',
          productId: batched.id,
          packagingId: tab(batched).id,
          quantity: 20,
          batchNumber: 'B-OLD',
          expiryDate: '2020-01-31',
        },
        { direction: 'increase', productId: plain.id, packagingId: tab(plain).id, quantity: 30 },
      ],
    });
    const fefo = await db.get(PosService).batchesOf(actor.tenant, main.id, batched.id);
    const good = fefo.find((b) => b.batchNumber === 'B-GOOD')!;
    const old = fefo.find((b) => b.batchNumber === 'B-OLD')!;
    return { scope, actor, main, batched, plain, good, old, fefo };
  }
  type Company = Awaited<ReturnType<typeof company>>;

  const box = (p: Product) => p.packaging.find((l) => l.factor === 10)!;
  const tab = (p: Product) => p.packaging.find((l) => l.factor === 1)!;
  const available = async (c: Company, p: Product, batchId: string | null) =>
    (await balances().find(c.scope, { locationId: c.main.id, productId: p.id, batchId }))
      ?.available ?? 0;
  const damaged = async (c: Company, p: Product, batchId: string | null) =>
    (await balances().find(c.scope, { locationId: c.main.id, productId: p.id, batchId }))
      ?.damaged ?? 0;

  /** One box of the batch product from the good batch and 4 plain tablets. */
  const checkout = (c: Company, extra: Partial<SaleInput> = {}): SaleInput => ({
    locationId: c.main.id,
    customerId: null,
    saleDiscount: 0,
    payments: [],
    note: '',
    clientRequestId: null,
    lines: [
      {
        productId: c.batched.id,
        packagingId: box(c.batched).id,
        quantity: 1,
        batchId: c.good.batchId,
      },
      { productId: c.plain.id, packagingId: tab(c.plain).id, quantity: 4 },
    ],
    ...extra,
  });

  describe('customers', () => {
    it('keeps customers inside their company and codes unique per company', async () => {
      const a = await company();
      const b = await company();
      const input = {
        code: 'c-001',
        name: ' Ali  Raza ',
        phone: '0300',
        email: 'ALI@example.test',
        address: '',
        city: 'Lahore',
        taxNumber: '',
        notes: '',
        status: 'active' as const,
      };
      const ali = await customers().create(a.actor, input);
      expect(ali).toMatchObject({ code: 'C-001', name: 'Ali Raza', email: 'ali@example.test' });
      expect(await codeOf(customers().create(a.actor, input))).toBe('CUSTOMER_CODE_TAKEN');
      // The same code in another company is a different customer.
      await customers().create(b.actor, input);
      expect(await codeOf(customers().get(b.scope, ali.id))).toBe('NOT_FOUND');
      const page = await customers().page(
        b.scope,
        { page: 1, limit: 20, sortBy: 'name', sortOrder: 'asc' },
        { q: 'ali' },
      );
      expect(page.items.map((x) => x.id)).not.toContain(ali.id);
      expect(page.total).toBe(1);
      // A customer of another company cannot be put on a sale.
      expect(await codeOf(sales().post(b.actor, checkout(b, { customerId: ali.id })))).toBe(
        'NOT_FOUND',
      );
      // Inactive customers cannot buy; sales keep the copy made at the time.
      const sale = await sales().post(a.actor, checkout(a, { customerId: ali.id }));
      expect(sale.customer).toMatchObject({ code: 'C-001', name: 'Ali Raza' });
      await customers().setStatus(a.actor, ali.id, 'inactive');
      expect(await codeOf(sales().post(a.actor, checkout(a, { customerId: ali.id })))).toBe(
        'CUSTOMER_INACTIVE',
      );
      expect((await sales().get(a.actor.tenant, sale.id)).customer?.name).toBe('Ali Raza');
    });
  });

  describe('checkout', () => {
    it('prices on the server, deducts stock through the ledger and numbers the sale', async () => {
      const c = await company();
      expect(c.fefo.map((b) => [b.batchNumber, b.expired])).toEqual([
        ['B-GOOD', false],
        ['B-OLD', true],
      ]);
      const sale = await sales().post(c.actor, checkout(c));
      expect(sale.number).toBe('SAL-MAIN-000001');
      // 45.00 + 4 × 5.00 = 65.00, 17 % on top = 11.05.
      expect(sale).toMatchObject({ subtotal: 6_500, discount: 0, tax: 1_105, total: 7_605 });
      expect(sale.lines[0]).toMatchObject({
        baseQuantity: 10,
        unitPrice: 4_500,
        taxRate: 1_700,
        batchNumber: 'B-GOOD',
        expiryDate: '2099-12-31',
      });
      expect(sale.paymentStatus).toBe('unpaid');
      expect(await available(c, c.batched, c.good.batchId)).toBe(40);
      expect(await available(c, c.plain, null)).toBe(26);
      const movements = await db
        .get(MovementRepository)
        .listForDocument(c.scope, { type: 'sale', id: sale.id, number: sale.number });
      expect(movements.map((m) => [m.kind, m.delta.available]).sort()).toEqual([
        ['sale', -10],
        ['sale', -4],
      ]);
      const preview = await sales().preview(c.actor, checkout(c));
      expect(preview.total).toBe(7_605);
    });

    it('refuses unavailable stock, expired and foreign batches, without saving anything', async () => {
      const c = await company();
      const other = await company();
      const tooMuch = checkout(c, {
        lines: [{ productId: c.plain.id, packagingId: box(c.plain).id, quantity: 4 }],
      });
      expect(await detailsOf(sales().post(c.actor, tooMuch))).toEqual([
        { line: 0, code: 'INSUFFICIENT_STOCK' },
      ]);
      const batchLine = (batchId: string | null) =>
        checkout(c, {
          lines: [
            { productId: c.batched.id, packagingId: tab(c.batched).id, quantity: 1, batchId },
          ],
        });
      expect(await detailsOf(sales().post(c.actor, batchLine(null)))).toEqual([
        { line: 0, code: 'BATCH_REQUIRED' },
      ]);
      expect(await detailsOf(sales().post(c.actor, batchLine(c.old.batchId)))).toEqual([
        { line: 0, code: 'BATCH_EXPIRED' },
      ]);
      expect(await detailsOf(sales().post(c.actor, batchLine(other.good.batchId)))).toEqual([
        { line: 0, code: 'BATCH_NOT_FOUND' },
      ]);
      const plainWithBatch = checkout(c, {
        lines: [
          {
            productId: c.plain.id,
            packagingId: tab(c.plain).id,
            quantity: 1,
            batchId: c.good.batchId,
          },
        ],
      });
      expect(await detailsOf(sales().post(c.actor, plainWithBatch))).toEqual([
        { line: 0, code: 'BATCH_NOT_TRACKED' },
      ]);
      // A batch holds less than wanted.
      const overBatch = checkout(c, {
        lines: [
          {
            productId: c.batched.id,
            packagingId: box(c.batched).id,
            quantity: 6,
            batchId: c.good.batchId,
          },
        ],
      });
      expect(await codeOf(sales().post(c.actor, overBatch))).toBe('SALE_INVALID');
      expect(await available(c, c.batched, c.good.batchId)).toBe(50);
      expect(await available(c, c.plain, null)).toBe(30);
      const page = await sales().page(
        c.actor.tenant,
        { page: 1, limit: 20, sortBy: 'postedAt', sortOrder: 'desc' },
        {},
      );
      expect(page.total).toBe(0);
    });

    it('checks discounts against permission and the eligible amount', async () => {
      const c = await company();
      expect(await codeOf(sales().post(c.actor, checkout(c, { saleDiscount: 7_000 })))).toBe(
        'SALE_INVALID',
      );
      const counter = new Set([
        PERMISSION.salesRead,
        PERMISSION.salesCreate,
        PERMISSION.posAccess,
        PERMISSION.salesPaymentsManage,
      ]);
      const cashier = actorOf(c.scope, [], new Map([[c.main.id, counter]]));
      expect(await codeOf(sales().post(cashier, checkout(c, { saleDiscount: 500 })))).toBe(
        'DISCOUNT_FORBIDDEN',
      );
      const discounted = await sales().post(c.actor, checkout(c, { saleDiscount: 500 }));
      // 65.00 − 5.00 = 60.00, tax 17 % = 10.20.
      expect(discounted).toMatchObject({ discount: 500, tax: 1_020, total: 7_020 });
      // A cashier may sell without a discount, but not at another location.
      expect((await sales().post(cashier, checkout(c))).total).toBe(7_605);
      const elsewhere = actorOf(c.scope, [], new Map([[id(), counter]]));
      expect(await codeOf(sales().post(elsewhere, checkout(c)))).toBe('NOT_FOUND');
    });

    it('returns the first sale for a repeated checkout', async () => {
      const c = await company();
      const input = checkout(c, { clientRequestId: 'checkout-request-1' });
      const [first, second] = await Promise.all([
        sales().post(c.actor, input),
        sales().post(c.actor, input),
      ]);
      expect(second.id).toBe(first.id);
      expect((await sales().post(c.actor, input)).id).toBe(first.id);
      expect(await available(c, c.batched, c.good.batchId)).toBe(40);
    });
  });

  describe('payments', () => {
    it('records partial and full payments and never more than is owed', async () => {
      const c = await company();
      expect(
        await codeOf(
          sales().post(c.actor, checkout(c, { payments: [{ method: 'cash', amount: 7_606 }] })),
        ),
      ).toBe('PAYMENT_EXCEEDS_BALANCE');
      const sale = await sales().post(
        c.actor,
        checkout(c, {
          payments: [
            { method: 'cash', amount: 3_000 },
            { method: 'card', amount: 1_000, reference: 'slip 9' },
          ],
        }),
      );
      expect(sale).toMatchObject({ paidAmount: 4_000, paymentStatus: 'partially_paid' });
      expect(
        await codeOf(
          sales().addPayment(c.actor, sale.id, sale.version, { method: 'cash', amount: 3_606 }),
        ),
      ).toBe('PAYMENT_EXCEEDS_BALANCE');
      const paid = await sales().addPayment(c.actor, sale.id, sale.version, {
        method: 'bank_transfer',
        amount: 3_605,
      });
      expect(paid).toMatchObject({ paidAmount: 7_605, paymentStatus: 'paid' });
      expect(paid.payments.map((p) => p.method)).toEqual(['cash', 'card', 'bank_transfer']);
      // The same click twice: the stale version is refused.
      expect(
        await codeOf(
          sales().addPayment(c.actor, sale.id, sale.version, { method: 'cash', amount: 1 }),
        ),
      ).toBe('VERSION_CONFLICT');
      const summary = await sales().summary(c.actor.tenant, {});
      expect(summary).toMatchObject({ sales: 1, total: 7_605, paid: 7_605, outstanding: 0 });
      expect(summary.payments.find((p) => p.method === 'cash')?.payments).toBe(3_000);
    });
  });

  describe('returns', () => {
    it('limits quantities, restores the same batch and refunds only what was paid', async () => {
      const c = await company();
      const sale = await sales().post(
        c.actor,
        checkout(c, { payments: [{ method: 'cash', amount: 7_605 }] }),
      );
      const [boxLine, tabLine] = sale.lines;
      const post = (
        lines: { saleLineId: string; quantity: number; condition: 'resellable' | 'damaged' }[],
        refund = 0,
        clientRequestId: string | null = null,
      ) =>
        returns().post(c.actor, {
          saleId: sale.id,
          returnDate: null,
          reason: 'customer_request',
          note: '',
          lines,
          refund: refund > 0 ? { method: 'cash', amount: refund } : null,
          clientRequestId,
        });
      expect(
        await detailsOf(post([{ saleLineId: tabLine!.id, quantity: 5, condition: 'resellable' }])),
      ).toEqual([{ line: 0, code: 'OVER_RETURN' }]);
      // 3 tablets of the box back to stock, 2 damaged. Box line total 52.65 over 10 tablets.
      const first = await post(
        [
          { saleLineId: boxLine!.id, quantity: 3, condition: 'resellable' },
          { saleLineId: boxLine!.id, quantity: 2, condition: 'damaged' },
        ],
        2_633,
        'return-request-1',
      );
      expect(first.number).toBe('SRT-MAIN-000001');
      expect(first.lines.map((l) => l.value)).toEqual([1_580, 1_053]);
      expect(first.totalValue).toBe(2_633);
      expect(await available(c, c.batched, c.good.batchId)).toBe(43);
      expect(await damaged(c, c.batched, c.good.batchId)).toBe(2);
      // Repeated request: the same return, counted once.
      expect(
        (
          await post(
            [{ saleLineId: boxLine!.id, quantity: 3, condition: 'resellable' }],
            0,
            'return-request-1',
          )
        ).id,
      ).toBe(first.id);
      expect(
        await detailsOf(post([{ saleLineId: boxLine!.id, quantity: 6, condition: 'resellable' }])),
      ).toEqual([{ line: 0, code: 'OVER_RETURN' }]);
      // Refund above the returned value is refused.
      expect(
        await detailsOf(
          post([{ saleLineId: tabLine!.id, quantity: 4, condition: 'resellable' }], 2_341),
        ),
      ).toEqual([{ line: -1, code: 'REFUND_TOO_HIGH' }]);
      const rest = await post(
        [
          { saleLineId: boxLine!.id, quantity: 5, condition: 'resellable' },
          { saleLineId: tabLine!.id, quantity: 4, condition: 'resellable' },
        ],
        4_972,
      );
      expect(rest.totalValue).toBe(7_605 - 2_633);
      const after = await sales().get(c.actor.tenant, sale.id);
      expect(after).toMatchObject({ returnedAmount: 7_605, paidAmount: 0, paymentStatus: 'paid' });
      expect(after.lines.every((l) => l.returned === l.baseQuantity)).toBe(true);
      expect(await available(c, c.plain, null)).toBe(30);
      // Fully returned: a cancellation is no longer possible.
      expect(
        await codeOf(
          sales().cancel(c.actor, sale.id, {
            expectedVersion: after.version,
            reason: 'x',
            refundMethod: 'cash',
          }),
        ),
      ).toBe('SALE_HAS_RETURNS');
    });

    it('needs the return permission at the sale location and refuses resellable expired goods', async () => {
      const c = await company();
      const sale = await sales().post(c.actor, checkout(c));
      const reader = actorOf(c.scope, [PERMISSION.salesRead]);
      expect(
        await codeOf(
          returns().post(reader, {
            saleId: sale.id,
            returnDate: null,
            reason: 'damaged',
            note: '',
            lines: [{ saleLineId: sale.lines[1]!.id, quantity: 1, condition: 'damaged' }],
            refund: null,
            clientRequestId: null,
          }),
        ),
      ).toBe('SALE_RETURN_FORBIDDEN');
      const expired = { ...sale, lines: [{ ...sale.lines[0]!, expiryDate: '2020-01-01' }] };
      expect(
        checkReturnLines(
          expired,
          [{ saleLineId: sale.lines[0]!.id, quantity: 1, condition: 'resellable' }],
          '2026-12-03',
        ),
      ).toEqual([{ line: 0, code: 'EXPIRED_MUST_BE_DAMAGED' }]);
    });
  });

  describe('cancellation, costs and permissions', () => {
    it('cancels through the ledger, keeps the sale and records the refund', async () => {
      const c = await company();
      const sale = await sales().post(
        c.actor,
        checkout(c, { payments: [{ method: 'cash', amount: 1_000 }] }),
      );
      expect(
        await codeOf(
          sales().cancel(c.actor, sale.id, {
            expectedVersion: sale.version,
            reason: ' ',
            refundMethod: 'cash',
          }),
        ),
      ).toBe('CANCEL_INVALID');
      expect(
        await codeOf(
          sales().cancel(c.actor, sale.id, {
            expectedVersion: sale.version,
            reason: 'Wrong items',
            refundMethod: null,
          }),
        ),
      ).toBe('CANCEL_INVALID');
      const cancelled = await sales().cancel(c.actor, sale.id, {
        expectedVersion: sale.version,
        reason: 'Wrong items',
        refundMethod: 'cash',
      });
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        paidAmount: 0,
        cancelReason: 'Wrong items',
      });
      expect(cancelled.payments.at(-1)).toMatchObject({ kind: 'refund', amount: 1_000 });
      expect(await available(c, c.batched, c.good.batchId)).toBe(50);
      expect(await available(c, c.plain, null)).toBe(30);
      expect(
        await codeOf(
          sales().addPayment(c.actor, sale.id, cancelled.version, { method: 'cash', amount: 1 }),
        ),
      ).toBe('SALE_CANCELLED');
    });

    it('hides batch costs without the costs permission and keeps readers to their locations', async () => {
      const c = await company();
      const sale = await sales().post(c.actor, checkout(c));
      const names = new Map<string, string>();
      expect(saleDto(sale, names, false).lines.every((l) => !('cost' in l))).toBe(true);
      expect('cost' in saleDto(sale, names, true).lines[0]!).toBe(true);
      const elsewhere = actorOf(c.scope, [], new Map([[id(), new Set([PERMISSION.salesRead])]]));
      expect(await codeOf(sales().get(elsewhere.tenant, sale.id))).toBe('NOT_FOUND');
      const foreign = await company();
      expect(await codeOf(sales().get(foreign.actor.tenant, sale.id))).toBe('NOT_FOUND');
      // Cancelling needs sales.cancel at the location.
      const reader = actorOf(c.scope, [PERMISSION.salesRead]);
      expect(
        await codeOf(
          sales().cancel(reader, sale.id, { expectedVersion: 1, reason: 'x', refundMethod: null }),
        ),
      ).toBe('SALE_CANCEL_FORBIDDEN');
    });

    it('grants the starting roles their sales permissions once', async () => {
      const roles = db.connection.collection('roles');
      const tenantId = new Types.ObjectId();
      await roles.insertMany(
        ['cashier', 'accountant', 'procurement-manager'].map((key) => ({
          tenantId,
          key,
          name: key,
          permissions: [],
        })),
      );
      await phase5.up(db.connection);
      await phase5.up(db.connection);
      const of = async (key: string) =>
        ((await roles.findOne({ tenantId, key }))?.permissions as string[]).sort();
      expect(await of('cashier')).toEqual([
        'customers.manage',
        'customers.read',
        'pos.access',
        'sales.create',
        'sales.payments.manage',
        'sales.read',
      ]);
      expect(await of('accountant')).toEqual(['customers.read', 'sales.read']);
      expect(await of('procurement-manager')).toEqual([]);
    });
  });
});
