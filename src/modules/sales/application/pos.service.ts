import { Injectable } from '@nestjs/common';
import { notFound } from '../../../core/contracts/domain-error';
import {
  locationScopeFor,
  narrowTo,
  type LocationScope,
} from '../../../core/tenancy/location-scope';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { ProductService } from '../../catalog/application/product.service';
import type { Product } from '../../catalog/domain/product';
import { BatchService } from '../../inventory/application/batch.service';
import { BalanceRepository, type Balance } from '../../inventory/domain/stock';
import { todayIn } from '../../inventory/domain/stock-status';
import { LocationRepository } from '../../organization/domain/location';
import { SettingsService } from '../../settings/application/settings.service';
import { TaxClassService } from '../../settings/application/tax-class.service';
import { taxOfProduct } from './sale.service';

export interface PosLevel {
  readonly id: string;
  readonly unitId: string;
  readonly factor: number;
  readonly price: number;
  readonly barcode: string | null;
}

export interface PosProduct {
  readonly id: string;
  readonly name: string;
  readonly sku: string;
  readonly genericName: string;
  readonly strength: string;
  readonly tracksBatches: boolean;
  readonly baseUnitId: string | null;
  readonly taxRate: number;
  /** Sellable levels with a price, smallest first. */
  readonly levels: readonly PosLevel[];
  /** Base units that can be sold at the location now: expired batches are left out. */
  readonly available: number;
}

export interface PosBatch {
  readonly batchId: string;
  readonly batchNumber: string;
  readonly expiryDate: string;
  readonly available: number;
  readonly expired: boolean;
}

const MAX_BALANCES = 500;

/**
 * Read side of the point of sale: active products with a price and their sellable stock at one
 * location the actor may use the POS at. Selling still checks everything again.
 */
@Injectable()
export class PosService {
  constructor(
    private readonly products: ProductService,
    private readonly balances: BalanceRepository,
    private readonly batches: BatchService,
    private readonly locations: LocationRepository,
    private readonly settings: SettingsService,
    private readonly taxClasses: TaxClassService,
  ) {}

  async search(
    access: TenantAccess,
    locationId: string,
    q: string,
    limit = 20,
  ): Promise<PosProduct[]> {
    const scope = await this.at(access, locationId);
    const found = await this.products.page(
      access.scope,
      { page: 1, limit, sortBy: 'name', sortOrder: 'asc' },
      { q: q.trim() || undefined, status: 'active' },
    );
    return this.describe(access, scope, locationId, found.items);
  }

  /** A scanned barcode or an exact SKU. The barcode's level comes back as `packagingId`. */
  async lookup(
    access: TenantAccess,
    locationId: string,
    code: string,
  ): Promise<{ product: PosProduct; packagingId: string | null }> {
    const scope = await this.at(access, locationId);
    const found = await this.products.lookup(access.scope, code);
    if (found.product.status !== 'active') throw notFound('Product');
    const [product] = await this.describe(access, scope, locationId, [found.product]);
    if (!product) throw notFound('Product');
    return { product, packagingId: found.packagingId };
  }

  /** Batches of the product with stock at the location, first expiry first (FEFO). */
  async batchesOf(
    access: TenantAccess,
    locationId: string,
    productId: string,
  ): Promise<PosBatch[]> {
    const scope = await this.at(access, locationId);
    const today = todayIn((await this.settings.get(access.scope)).timeZone);
    const held = (await this.held(scope, locationId, [productId])).filter((b) => b.batchId);
    const batches = new Map(
      (
        await this.batches.findByIds(
          access.scope,
          held.map((b) => b.batchId!),
        )
      ).map((b) => [b.id, b]),
    );
    return held
      .flatMap((b): PosBatch[] => {
        const batch = batches.get(b.batchId!);
        if (!batch) return [];
        return [
          {
            batchId: batch.id,
            batchNumber: batch.batchNumber,
            expiryDate: batch.expiryDate,
            available: b.available,
            expired: batch.expiryDate < today,
          },
        ];
      })
      .sort(
        (a, b) =>
          Number(a.expired) - Number(b.expired) ||
          a.expiryDate.localeCompare(b.expiryDate) ||
          a.batchNumber.localeCompare(b.batchNumber),
      );
  }

  private async at(access: TenantAccess, locationId: string): Promise<LocationScope> {
    const scope = narrowTo(locationScopeFor(access, PERMISSION.posAccess), locationId);
    const location = await this.locations.findById(scope, locationId);
    if (!location || location.status !== 'active') throw notFound('Location');
    return scope;
  }

  private async held(scope: LocationScope, locationId: string, productIds: string[]) {
    if (productIds.length === 0) return [];
    const page = await this.balances.page(
      scope,
      { locationId, productIds, holding: 'available' },
      { page: 1, limit: MAX_BALANCES, sortBy: 'expiryDate', sortOrder: 'asc' },
    );
    return page.items;
  }

  private async describe(
    access: TenantAccess,
    scope: LocationScope,
    locationId: string,
    products: readonly Product[],
  ): Promise<PosProduct[]> {
    const today = todayIn((await this.settings.get(access.scope)).timeZone);
    const classes = await this.taxClasses.list(access.scope);
    const held = await this.held(
      scope,
      locationId,
      products.map((p) => p.id),
    );
    const sellable = (b: Balance) =>
      b.expiryDate !== null && b.expiryDate < today ? 0 : b.available;
    return products.flatMap((p): PosProduct[] => {
      const levels = p.packaging
        .filter((l) => l.status === 'active' && l.sellable && l.price !== null)
        .map((l) => ({
          id: l.id,
          unitId: l.unitId,
          factor: l.factor,
          price: l.price!,
          barcode: l.barcode,
        }))
        .sort((a, b) => a.factor - b.factor);
      if (levels.length === 0) return [];
      return [
        {
          id: p.id,
          name: p.name,
          sku: p.sku,
          genericName: p.genericName,
          strength: p.strength,
          tracksBatches: p.tracksBatches,
          baseUnitId: p.baseUnitId,
          taxRate: taxOfProduct(p, classes).rate,
          levels,
          available: held.filter((b) => b.productId === p.id).reduce((s, b) => s + sellable(b), 0),
        },
      ];
    });
  }
}
