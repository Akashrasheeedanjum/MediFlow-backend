import { Types } from 'mongoose';
import { DomainError } from '../../src/core/contracts/domain-error';
import { TenantStarterData } from '../../src/core/contracts/tenant-starter-data';
import type { TenantActor } from '../../src/core/tenancy/actor';
import { issueTenantScope, type TenantScope } from '../../src/core/tenancy/tenant-scope';
import { phase4 } from '../../src/infrastructure/database/migrations/0010-phase-4';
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
import { GoodsReceiptService } from '../../src/modules/procurement/application/goods-receipt.service';
import { PurchaseOrderService } from '../../src/modules/procurement/application/purchase-order.service';
import { PurchaseReturnService } from '../../src/modules/procurement/application/purchase-return.service';
import { SupplierInvoiceService } from '../../src/modules/procurement/application/supplier-invoice.service';
import { SupplierService } from '../../src/modules/procurement/application/supplier.service';
import {
  invoiceDto,
  orderDto,
  receiptDto,
} from '../../src/modules/procurement/presentation/procurement.controllers';
import { SettingsService } from '../../src/modules/settings/application/settings.service';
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

describe('procurement (phase 4)', () => {
  let db: DatabaseContext;
  beforeAll(async () => {
    db = await createDatabaseContext();
  });
  afterAll(() => db.close());

  const suppliers = () => db.get(SupplierService);
  const orders = () => db.get(PurchaseOrderService);
  const receipts = () => db.get(GoodsReceiptService);
  const invoices = () => db.get(SupplierInvoiceService);
  const returns = () => db.get(PurchaseReturnService);
  const balances = () => db.get(BalanceRepository);
  let n = 0;

  /** A company with one branch, a supplier and two active products: with and without batches. */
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
          barcode: null,
          status: 'active',
        },
        {
          unitId: unit('BOX'),
          factor: 100,
          sellable: true,
          purchasable: true,
          price: 45_000,
          cost: 30_000,
          barcode: null,
          status: 'active',
        },
      ],
      currency: 'PKR',
    });
    const products = db.get(ProductService);
    const batched = await products.create(actor, input(true), 'active');
    const plain = await products.create(actor, input(false), 'active');
    const supplier = await suppliers().create(actor, {
      code: `sup-${++n}`,
      name: 'Acme Pharma',
      contactPerson: 'A. Khan',
      phone: '',
      email: 'orders@acme.test',
      address: '',
      city: 'Lahore',
      taxNumber: '',
      paymentTermsDays: 30,
      notes: '',
      status: 'active',
    });
    return { scope, actor, main, batched, plain, supplier };
  }
  type Company = Awaited<ReturnType<typeof company>>;

  const box = (p: Product) => p.packaging.find((l) => l.factor === 100)!;
  const tab = (p: Product) => p.packaging.find((l) => l.factor === 1)!;

  /** 10 boxes of the batched product at 300.00 with 5 % discount, 3 boxes of the plain one. */
  const order = (c: Company, extra: { clientRequestId?: string; actor?: TenantActor } = {}) =>
    orders().create(extra.actor ?? c.actor, {
      supplierId: c.supplier.id,
      locationId: c.main.id,
      orderDate: '2026-12-01',
      expectedDate: '2026-12-10',
      currency: 'PKR',
      note: '',
      clientRequestId: extra.clientRequestId ?? null,
      lines: [
        {
          productId: c.batched.id,
          packagingId: box(c.batched).id,
          quantity: 10,
          unitCost: 30_000,
          discount: 15_000,
          taxRate: 1_700,
        },
        {
          productId: c.plain.id,
          packagingId: box(c.plain).id,
          quantity: 3,
          unitCost: 20_000,
          discount: 0,
          taxRate: 0,
        },
      ],
    });

  async function submitted(c: Company) {
    const draft = await order(c);
    return orders().submit(c.actor, draft.id);
  }

  const receive = (
    c: Company,
    po: Awaited<ReturnType<typeof submitted>>,
    lines: { line: 0 | 1; quantity: number; batchNumber?: string; packagingId?: string }[],
    clientRequestId: string | null = null,
  ) =>
    receipts().post(c.actor, {
      purchaseOrderId: po.id,
      receivedDate: '2026-12-02',
      supplierReference: 'DN-1',
      note: '',
      clientRequestId,
      lines: lines.map((l) => ({
        purchaseOrderLineId: po.lines[l.line]!.id,
        packagingId: l.packagingId ?? null,
        quantity: l.quantity,
        ...(l.line === 0 && {
          batchNumber: l.batchNumber ?? 'B-1',
          expiryDate: '2029-06-30',
        }),
      })),
    });

  const available = async (c: Company, product: Product, batchId: string | null) =>
    (await balances().find(c.scope, { locationId: c.main.id, productId: product.id, batchId }))
      ?.available ?? 0;

  describe('suppliers', () => {
    it('keeps suppliers inside their company', async () => {
      const a = await company();
      const b = await company();
      expect(a.supplier.code).toMatch(/^SUP-/);
      expect(await codeOf(suppliers().get(b.scope, a.supplier.id))).toBe('NOT_FOUND');
      const listed = await suppliers().page(
        b.scope,
        { page: 1, limit: 50, sortBy: 'name', sortOrder: 'asc' },
        {},
      );
      expect(listed.items.map((s) => s.id)).toEqual([b.supplier.id]);
      // The same code is free in another company, taken in the same one.
      const same = { ...a.supplier, status: 'active' as const };
      expect(await codeOf(suppliers().create(b.actor, same))).toBeNull();
      expect(await codeOf(suppliers().create(a.actor, same))).toBe('SUPPLIER_CODE_TAKEN');
      // Another company's supplier cannot be put on an order.
      expect(
        await codeOf(
          orders().create(b.actor, {
            supplierId: a.supplier.id,
            locationId: b.main.id,
            orderDate: '2026-12-01',
            expectedDate: null,
            currency: 'PKR',
            note: '',
            clientRequestId: null,
            lines: [
              {
                productId: b.plain.id,
                packagingId: box(b.plain).id,
                quantity: 1,
                unitCost: 1,
                discount: 0,
                taxRate: 0,
              },
            ],
          }),
        ),
      ).toBe('NOT_FOUND');
    });

    it('refuses to delete a supplier with orders and to order from an inactive one', async () => {
      const c = await company();
      await order(c);
      expect(await codeOf(suppliers().delete(c.actor, c.supplier.id))).toBe('SUPPLIER_IN_USE');
      await suppliers().setStatus(c.actor, c.supplier.id, 'inactive');
      expect(await codeOf(order(c))).toBe('SUPPLIER_INACTIVE');
      const unused = await suppliers().create(c.actor, {
        ...c.supplier,
        code: 'UNUSED',
        status: 'active',
      });
      expect(await codeOf(suppliers().delete(c.actor, unused.id))).toBeNull();
    });
  });

  describe('purchase orders', () => {
    it('creates a draft with exact amounts, edits it, submits once, moves no stock', async () => {
      const c = await company();
      const draft = await order(c, { clientRequestId: 'po-request-1' });
      expect(draft.status).toBe('draft');
      expect(draft.number).toBe('PO-MAIN-000001');
      const [first] = draft.lines;
      // 10 × 300.00 − 150.00 = 2 850.00; 17 % tax = 484.50.
      expect(first).toMatchObject({
        baseQuantity: 1000,
        gross: 300_000,
        net: 285_000,
        tax: 48_450,
        total: 333_450,
        sku: c.batched.sku,
      });
      expect(draft.totals).toEqual({
        subtotal: 360_000,
        discount: 15_000,
        tax: 48_450,
        total: 393_450,
      });
      // A repeated request returns the first order.
      expect((await order(c, { clientRequestId: 'po-request-1' })).id).toBe(draft.id);

      const edited = await orders().update(c.actor, draft.id, draft.version, {
        supplierId: c.supplier.id,
        locationId: c.main.id,
        orderDate: '2026-12-01',
        expectedDate: null,
        currency: 'PKR',
        note: 'edited',
        lines: [
          {
            productId: c.plain.id,
            packagingId: box(c.plain).id,
            quantity: 2,
            unitCost: 10_000,
            discount: 0,
            taxRate: 0,
          },
        ],
      });
      expect(edited.lines).toHaveLength(1);
      const once = await orders().submit(c.actor, edited.id);
      const twice = await orders().submit(c.actor, edited.id);
      expect(once.status).toBe('submitted');
      expect(twice.version).toBe(once.version);
      expect(
        await codeOf(orders().update(c.actor, once.id, once.version, { ...once, lines: [] })),
      ).toBe('PURCHASE_ORDER_INVALID');
      expect(
        await codeOf(
          orders().update(c.actor, once.id, once.version, {
            ...once,
            lines: [
              {
                productId: c.plain.id,
                packagingId: box(c.plain).id,
                quantity: 1,
                unitCost: 1,
                discount: 0,
                taxRate: 0,
              },
            ],
          }),
        ),
      ).toBe('PURCHASE_ORDER_NOT_DRAFT');
      expect(await available(c, c.plain, null)).toBe(0);
    });

    it('refuses levels that are not bought and costs without permission', async () => {
      const c = await company();
      const details = await detailsOf(
        orders().create(c.actor, {
          supplierId: c.supplier.id,
          locationId: c.main.id,
          orderDate: '2026-12-01',
          expectedDate: '2026-11-30',
          currency: 'PKR',
          note: '',
          clientRequestId: null,
          lines: [
            {
              productId: c.plain.id,
              packagingId: tab(c.plain).id,
              quantity: 1,
              unitCost: 1,
              discount: 0,
              taxRate: 0,
            },
          ],
        }),
      );
      expect(details).toEqual([{ line: -1, code: 'EXPECTED_BEFORE_ORDER' }]);
      const notBought = await detailsOf(
        orders().create(c.actor, {
          supplierId: c.supplier.id,
          locationId: c.main.id,
          orderDate: '2026-12-01',
          expectedDate: null,
          currency: 'PKR',
          note: '',
          clientRequestId: null,
          lines: [
            {
              productId: c.plain.id,
              packagingId: tab(c.plain).id,
              quantity: 1,
              unitCost: 1,
              discount: 5,
              taxRate: 0,
            },
          ],
        }),
      );
      expect(notBought).toEqual([
        { line: 0, code: 'PACKAGING_NOT_PURCHASABLE' },
        { line: 0, code: 'AMOUNT_INVALID' },
      ]);
      const buyer = actorOf(c.scope, [PERMISSION.purchaseOrdersManage, PERMISSION.procurementRead]);
      expect(await codeOf(order(c, { actor: buyer }))).toBe('COSTS_FORBIDDEN');
    });
  });

  describe('goods receiving', () => {
    it('receives in parts through the ledger and closes the order when complete', async () => {
      const c = await company();
      const po = await submitted(c);
      const first = await receive(c, po, [
        { line: 0, quantity: 4 },
        { line: 1, quantity: 50, packagingId: tab(c.plain).id },
      ]);
      expect(first.number).toBe('GRN-MAIN-000001');
      const batchId = first.lines[0]!.batchId!;
      expect(first.lines[0]).toMatchObject({ baseQuantity: 400, batchNumber: 'B-1' });
      // Actual cost without tax: 2 850.00 for 1 000 tablets, so 400 are worth 1 140.00.
      expect(first.lines[0]!.cost).toEqual({ amount: 285_000, perQuantity: 1000 });
      expect(first.lines[0]!.value).toBe(114_000);
      expect(await available(c, c.batched, batchId)).toBe(400);
      expect(await available(c, c.plain, null)).toBe(50);

      const afterFirst = await orders().get(c.actor.tenant, po.id);
      expect(afterFirst.status).toBe('partially_received');
      expect(afterFirst.lines.map((l) => l.received)).toEqual([400, 50]);

      const moves = (await db.get(MovementRepository).listForProduct(c.scope, c.batched.id)).filter(
        (m) => m.document.id === first.id,
      );
      expect(moves).toHaveLength(1);
      expect(moves[0]).toMatchObject({
        kind: 'purchase-receipt',
        document: { type: 'goods-receipt', number: first.number },
        delta: { available: 400 },
      });

      // Over the remaining quantity: refused, nothing changes.
      expect(await detailsOf(receive(c, afterFirst, [{ line: 0, quantity: 7 }]))).toEqual([
        { line: 0, code: 'OVER_RECEIPT' },
      ]);
      // A second batch for the rest, the plain product's rest in its base unit.
      await receive(c, afterFirst, [
        { line: 0, quantity: 6, batchNumber: 'B-2' },
        { line: 1, quantity: 250, packagingId: tab(c.plain).id },
      ]);
      const done = await orders().get(c.actor.tenant, po.id);
      expect(done.status).toBe('received');
      expect(done.closedAt).not.toBeNull();
      expect(await available(c, c.plain, null)).toBe(300);
      expect(await codeOf(receive(c, done, [{ line: 1, quantity: 1 }]))).toBe(
        'PURCHASE_ORDER_NOT_RECEIVABLE',
      );
    });

    it('never receives the same goods twice', async () => {
      const c = await company();
      const po = await submitted(c);
      const one = await receive(c, po, [{ line: 1, quantity: 1 }], 'grn-request-1');
      const again = await receive(c, po, [{ line: 1, quantity: 1 }], 'grn-request-1');
      expect(again.id).toBe(one.id);
      expect(await available(c, c.plain, null)).toBe(100);

      // Two receipts of the whole remainder at once: one wins, the other finds nothing left.
      const fresh = await orders().get(c.actor.tenant, po.id);
      const results = await Promise.allSettled([
        receive(c, fresh, [{ line: 1, quantity: 2 }]),
        receive(c, fresh, [{ line: 1, quantity: 2 }]),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await available(c, c.plain, null)).toBe(300);
      const final = await orders().get(c.actor.tenant, po.id);
      expect(final.lines[1]!.received).toBe(300);
    });

    it('requires batch details where tracked, refuses expired batches and drafts', async () => {
      const c = await company();
      const draft = await order(c);
      expect(await codeOf(receive(c, draft, [{ line: 1, quantity: 1 }]))).toBe(
        'PURCHASE_ORDER_NOT_RECEIVABLE',
      );
      const po = await orders().submit(c.actor, draft.id);
      const issues = await detailsOf(
        receipts().post(c.actor, {
          purchaseOrderId: po.id,
          receivedDate: '2026-12-02',
          supplierReference: '',
          note: '',
          clientRequestId: null,
          lines: [
            { purchaseOrderLineId: po.lines[0]!.id, quantity: 1, expiryDate: '2020-01-31' },
            { purchaseOrderLineId: po.lines[1]!.id, quantity: 1, batchNumber: 'X' },
          ],
        }),
      );
      expect(issues).toEqual([
        { line: 0, code: 'BATCH_NUMBER_REQUIRED' },
        { line: 0, code: 'BATCH_EXPIRED' },
        { line: 1, code: 'BATCH_NOT_TRACKED' },
      ]);
    });

    it('needs the receiving permission at the order’s location', async () => {
      const c = await company();
      const po = await submitted(c);
      const reader = actorOf(c.scope, [PERMISSION.procurementRead]);
      expect(
        await codeOf(
          receipts().post(reader, {
            purchaseOrderId: po.id,
            receivedDate: '2026-12-02',
            supplierReference: '',
            note: '',
            clientRequestId: null,
            lines: [{ purchaseOrderLineId: po.lines[1]!.id, quantity: 1 }],
          }),
        ),
      ).toBe('GOODS_RECEIVING_FORBIDDEN');
      const other = await company();
      expect(await codeOf(orders().get(other.actor.tenant, po.id))).toBe('NOT_FOUND');
    });
  });

  describe('purchase returns', () => {
    it('returns at most what was received and never below the stock there', async () => {
      const c = await company();
      const po = await submitted(c);
      const grn = await receive(c, po, [{ line: 0, quantity: 2 }]);
      const line = grn.lines[0]!;
      const post = (quantity: number, clientRequestId: string | null = null) =>
        returns().post(c.actor, {
          goodsReceiptId: grn.id,
          returnDate: '2026-12-02',
          reason: 'damaged',
          note: '',
          clientRequestId,
          lines: [{ goodsReceiptLineId: line.id, quantity }],
        });
      expect(await detailsOf(post(201))).toEqual([{ line: 0, code: 'OVER_RETURN' }]);

      const returned = await post(50, 'return-request-1');
      expect(returned.number).toBe('PRT-MAIN-000001');
      expect(returned.lines[0]).toMatchObject({
        batchId: line.batchId,
        quantity: 50,
        value: 14_250,
      });
      expect((await post(50, 'return-request-1')).id).toBe(returned.id);
      expect(await available(c, c.batched, line.batchId)).toBe(150);
      const updated = await receipts().get(c.actor.tenant, grn.id);
      expect(updated.lines[0]!.returned).toBe(50);

      // Stock sold or adjusted away meanwhile: the ledger refuses to go below zero.
      await db.get(StockAdjustmentService).post(c.actor, {
        locationId: c.main.id,
        reason: 'damaged',
        note: '',
        clientRequestId: null,
        lines: [
          {
            direction: 'decrease',
            productId: c.batched.id,
            packagingId: tab(c.batched).id,
            quantity: 140,
            batchId: line.batchId,
          },
        ],
      });
      expect(await codeOf(post(20))).toBe('INSUFFICIENT_STOCK');
      expect(await available(c, c.batched, line.batchId)).toBe(10);
      expect((await receipts().get(c.actor.tenant, grn.id)).lines[0]!.returned).toBe(50);
    });
  });

  describe('supplier invoices', () => {
    it('invoices received goods once, with unique numbers per supplier', async () => {
      const c = await company();
      const po = await submitted(c);
      const grn = await receive(c, po, [{ line: 0, quantity: 2 }]);
      const line = grn.lines[0]!;
      const draft = (quantity: number, invoiceNumber = 'INV-1') =>
        invoices().create(c.actor, {
          purchaseOrderId: po.id,
          invoiceNumber,
          invoiceDate: '2026-12-03',
          dueDate: null,
          discount: 0,
          note: '',
          clientRequestId: null,
          lines: [{ goodsReceiptId: grn.id, goodsReceiptLineId: line.id, quantity }],
        });
      expect(await detailsOf(draft(201))).toEqual([{ line: 0, code: 'OVER_INVOICED' }]);
      const invoice = await draft(200);
      expect(invoice).toMatchObject({
        status: 'draft',
        subtotal: 57_000,
        total: 57_000,
        dueDate: '2027-01-02',
      });
      expect(await codeOf(draft(1, ' inv-1 '))).toBe('INVOICE_NUMBER_TAKEN');
      const posted = await invoices().post(c.actor, invoice.id);
      expect(posted.status).toBe('posted');
      expect((await receipts().get(c.actor.tenant, grn.id)).lines[0]!.invoiced).toBe(200);
      expect(await detailsOf(draft(1, 'INV-2'))).toEqual([{ line: 0, code: 'OVER_INVOICED' }]);
      const cancelled = await invoices().cancel(c.actor, invoice.id, 'wrong');
      expect(cancelled.status).toBe('cancelled');
      expect((await receipts().get(c.actor.tenant, grn.id)).lines[0]!.invoiced).toBe(0);
      // A cancelled invoice frees its number.
      expect(await codeOf(draft(1, 'INV-1'))).toBeNull();
    });
  });

  describe('cost permission', () => {
    it('leaves purchase costs out of every response without catalog.costs.read', async () => {
      const c = await company();
      const po = await submitted(c);
      const grn = await receive(c, po, [{ line: 1, quantity: 1 }]);
      const invoice = await invoices().create(c.actor, {
        purchaseOrderId: po.id,
        invoiceNumber: 'INV-9',
        invoiceDate: '2026-12-03',
        dueDate: null,
        discount: 0,
        note: '',
        clientRequestId: null,
        lines: [{ goodsReceiptId: grn.id, goodsReceiptLineId: grn.lines[0]!.id, quantity: 1 }],
      });
      const names = new Map<string, string>();
      const text = JSON.stringify([
        orderDto(po, names, false),
        receiptDto(grn, names, false),
        invoiceDto(invoice, names, false),
      ]);
      for (const key of ['unitCost', 'net', 'totals', 'cost', 'value', 'totalValue', 'amount']) {
        expect(text).not.toContain(`"${key}"`);
      }
      expect(JSON.stringify(orderDto(po, names, true))).toContain('"unitCost"');
      const clerk = actorOf(c.scope, [PERMISSION.supplierInvoicesManage]);
      expect(await codeOf(invoices().post(clerk, invoice.id))).toBe('COSTS_FORBIDDEN');
    });
  });

  it('migration 0010 grants starting roles only and runs twice without change', async () => {
    const roles = db.connection.collection('roles');
    const tenantId = new Types.ObjectId();
    await roles.insertMany([
      { tenantId, key: 'branch-manager', name: 'Branch Manager', permissions: ['inventory.read'] },
      { tenantId, key: 'cashier', name: 'Cashier', permissions: [] },
      { tenantId, key: 'custom', name: 'Custom', permissions: ['inventory.read'] },
      { tenantId: null, key: 'platform-super-admin', name: 'Super', permissions: [] },
    ]);
    await phase4.up(db.connection);
    await phase4.up(db.connection);
    const byKey = async (key: string, tenant: Types.ObjectId | null = tenantId) =>
      ((await roles.findOne({ tenantId: tenant, key }))?.permissions as string[]).sort();
    expect(await byKey('branch-manager')).toEqual([
      'goods-receiving.manage',
      'inventory.read',
      'procurement.read',
      'suppliers.read',
    ]);
    expect(await byKey('cashier')).toEqual([]);
    expect(await byKey('custom')).toEqual(['inventory.read']);
    expect(await byKey('platform-super-admin', null)).toEqual([]);
    const collections = (await db.connection.db!.listCollections().toArray()).map((c) => c.name);
    expect(collections).toEqual(
      expect.arrayContaining([
        'suppliers',
        'purchase_orders',
        'goods_receipts',
        'supplier_invoices',
        'purchase_returns',
      ]),
    );
  });
});
