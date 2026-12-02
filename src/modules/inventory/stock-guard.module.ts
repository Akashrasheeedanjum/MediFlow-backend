import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { LocationActivity } from '../../core/contracts/location-activity';
import { StockLocationActivity } from './application/stock-location-activity';
import { BalanceRepository, LocationGuardRepository } from './domain/stock';
import { TransferRepository } from './domain/transfer';
import { GUARD_MODELS } from './infrastructure/inventory.schemas';
import { MongoTransferRepository } from './infrastructure/mongo-document.repositories';
import {
  MongoBalanceRepository,
  MongoLocationGuardRepository,
} from './infrastructure/mongo-stock.repositories';

/**
 * Balances, location guards and transfers, global so that the organization module can ask before
 * a location is deactivated (rule R3) without importing the inventory, which depends on it.
 */
@Global()
@Module({
  imports: [MongooseModule.forFeature(GUARD_MODELS)],
  providers: [
    { provide: BalanceRepository, useClass: MongoBalanceRepository },
    { provide: LocationGuardRepository, useClass: MongoLocationGuardRepository },
    { provide: TransferRepository, useClass: MongoTransferRepository },
    { provide: LocationActivity, useClass: StockLocationActivity },
  ],
  exports: [BalanceRepository, LocationGuardRepository, TransferRepository, LocationActivity],
})
export class StockGuardModule {}
