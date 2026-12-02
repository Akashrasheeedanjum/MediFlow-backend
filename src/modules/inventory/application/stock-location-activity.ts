import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../core/contracts/domain-error';
import { LocationActivity } from '../../../core/contracts/location-activity';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { BalanceRepository, LocationGuardRepository } from '../domain/stock';

/**
 * Rule R3 for deactivation. The guard is written first, so a stock operation at this location
 * that runs at the same moment conflicts: either it sees the location inactive after a retry, or
 * this check sees its stock. Open transfers are counted here from phase 3f on.
 */
@Injectable()
export class StockLocationActivity extends LocationActivity {
  constructor(
    private readonly guards: LocationGuardRepository,
    private readonly balances: BalanceRepository,
  ) {
    super();
  }

  async assertCanDeactivate(scope: TenantScope, locationId: string): Promise<void> {
    await this.guards.touch(scope, locationId);
    if ((await this.balances.countHeldAt(scope, locationId)) > 0) {
      throw new DomainError(
        'conflict',
        'LOCATION_HAS_STOCK',
        'The location holds stock. Move or write it off first',
      );
    }
  }
}
