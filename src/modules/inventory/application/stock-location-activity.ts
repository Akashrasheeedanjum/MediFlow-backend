import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../core/contracts/domain-error';
import { LocationActivity } from '../../../core/contracts/location-activity';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { BalanceRepository, LocationGuardRepository } from '../domain/stock';
import { TransferRepository } from '../domain/transfer';

/**
 * Rule R3 for deactivation. The guard is written first, so a stock or transfer operation at this
 * location that runs at the same moment conflicts: either it sees the location inactive after a
 * retry, or this check sees its stock or its transfer. Every transfer operation writes the guards
 * of both its locations (3f).
 */
@Injectable()
export class StockLocationActivity extends LocationActivity {
  constructor(
    private readonly guards: LocationGuardRepository,
    private readonly balances: BalanceRepository,
    private readonly transfers: TransferRepository,
  ) {
    super();
  }

  async assertCanDeactivate(scope: TenantScope, locationId: string): Promise<void> {
    await this.guards.touch(scope, locationId);
    // Stock in transit towards the location counts as held there.
    if ((await this.balances.countHeldAt(scope, locationId)) > 0) {
      throw new DomainError(
        'conflict',
        'LOCATION_HAS_STOCK',
        'The location holds stock. Move or write it off first',
      );
    }
    if ((await this.transfers.countOpenAt(scope, locationId)) > 0) {
      throw new DomainError(
        'conflict',
        'LOCATION_HAS_OPEN_TRANSFERS',
        'The location has open transfers. Receive or cancel them first',
      );
    }
  }
}
