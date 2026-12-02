import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../core/contracts/domain-error';
import type { TenantActor } from '../../../core/tenancy/actor';
import { ProductService } from '../../catalog/application/product.service';
import { LocationRepository } from '../../organization/domain/location';
import {
  BalanceRepository,
  bucketsOf,
  byBalanceKey,
  LocationGuardRepository,
  MovementRepository,
  type DocumentReference,
  type LedgerLine,
  type Movement,
  type MovementKind,
} from '../domain/stock';

export const locationInactive = () =>
  new DomainError('conflict', 'LOCATION_INACTIVE', 'Stock cannot move at an inactive location');

/**
 * The only writer of stock balances and movements. Call it inside the transaction that saves the
 * document causing the change. For each call it:
 *
 * 1. writes the guard of every location involved, then checks the locations are active (R3);
 * 2. records the use of each product's packaging levels and that the product has stock (R2, R5);
 * 3. changes every balance in a fixed order; a decrease only where enough is there;
 * 4. appends one movement per line with the balance after it.
 *
 * Every step writes a record that a conflicting operation also writes, so the transaction either
 * sees the other one's result after a retry, or the other one sees its result.
 */
@Injectable()
export class InventoryLedger {
  constructor(
    private readonly balances: BalanceRepository,
    private readonly movements: MovementRepository,
    private readonly guards: LocationGuardRepository,
    private readonly locations: LocationRepository,
    private readonly products: ProductService,
  ) {}

  async apply(
    actor: TenantActor,
    kind: MovementKind,
    document: DocumentReference,
    lines: readonly LedgerLine[],
  ): Promise<Movement[]> {
    const scope = actor.tenant.scope;
    const locationIds = [...new Set(lines.map((line) => line.locationId))].sort();
    for (const id of locationIds) await this.guards.touch(scope, id);
    const active = new Set(await this.locations.findActiveIds(scope));
    if (!locationIds.every((id) => active.has(id))) throw locationInactive();

    const byProduct = new Map<string, Set<string>>();
    for (const line of lines) {
      const used = byProduct.get(line.productId) ?? new Set<string>();
      used.add(line.entered.packagingId);
      byProduct.set(line.productId, used);
    }
    for (const [productId, packagingIds] of [...byProduct].sort(([a], [b]) => a.localeCompare(b))) {
      await this.products.recordStockUse(actor, productId, [...packagingIds]);
    }

    const recorded: Movement[] = [];
    const ordered = lines
      .map((line, index) => ({ line, index }))
      .sort((a, b) => byBalanceKey(a.line, b.line));
    const short: number[] = [];
    for (const { line, index } of ordered) {
      const delta = bucketsOf(line.delta);
      const after = await this.balances.change(scope, line, line.expiryDate, delta);
      if (!after) {
        short.push(index);
        continue;
      }
      recorded.push(
        await this.movements.append(scope, {
          kind,
          locationId: line.locationId,
          productId: line.productId,
          batchId: line.batchId,
          delta,
          after,
          entered: line.entered,
          cost: line.cost,
          document,
          actorId: actor.userId,
        }),
      );
    }
    if (short.length > 0) {
      // The transaction is aborted by the caller's error, so nothing of this call stays.
      throw new DomainError('conflict', 'INSUFFICIENT_STOCK', 'Not enough stock', {
        lines: short.sort((a, b) => a - b),
      });
    }
    return recorded;
  }
}
