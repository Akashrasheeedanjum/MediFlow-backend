import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { LocationActivity } from '../../core/contracts/location-activity';
import { StockLocationActivity } from './application/stock-location-activity';
import { BalanceRepository, LocationGuardRepository } from './domain/stock';
import { GUARD_MODELS } from './infrastructure/inventory.schemas';
import {
  MongoBalanceRepository,
  MongoLocationGuardRepository,
} from './infrastructure/mongo-stock.repositories';

/**
 * Balances and location guards, global so that the organization module can ask before a location
 * is deactivated (rule R3) without importing the inventory, which depends on it.
 */
@Global()
@Module({
  imports: [MongooseModule.forFeature(GUARD_MODELS)],
  providers: [
    { provide: BalanceRepository, useClass: MongoBalanceRepository },
    { provide: LocationGuardRepository, useClass: MongoLocationGuardRepository },
    { provide: LocationActivity, useClass: StockLocationActivity },
  ],
  exports: [BalanceRepository, LocationGuardRepository, LocationActivity],
})
export class StockGuardModule {}
