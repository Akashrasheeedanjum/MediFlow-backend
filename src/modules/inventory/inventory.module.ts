import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CatalogModule } from '../catalog/catalog.module';
import { OrganizationModule } from '../organization/organization.module';
import { SettingsModule } from '../settings/settings.module';
import { BatchService } from './application/batch.service';
import { InventoryLedger } from './application/inventory-ledger';
import { OpeningStockService } from './application/opening-stock.service';
import { BatchRepository } from './domain/batch';
import { OpeningStockRepository } from './domain/opening-stock';
import { MovementRepository } from './domain/stock';
import { INVENTORY_MODELS } from './infrastructure/inventory.schemas';
import {
  MongoBatchRepository,
  MongoMovementRepository,
  MongoOpeningStockRepository,
} from './infrastructure/mongo-stock.repositories';
import { BatchesController, OpeningStockController } from './presentation/inventory.controllers';

/** Batches, the stock ledger and stock documents. Balances and guards: StockGuardModule. */
@Module({
  imports: [
    MongooseModule.forFeature(INVENTORY_MODELS),
    CatalogModule,
    OrganizationModule,
    SettingsModule,
  ],
  controllers: [OpeningStockController, BatchesController],
  providers: [
    InventoryLedger,
    BatchService,
    OpeningStockService,
    { provide: BatchRepository, useClass: MongoBatchRepository },
    { provide: MovementRepository, useClass: MongoMovementRepository },
    { provide: OpeningStockRepository, useClass: MongoOpeningStockRepository },
  ],
  exports: [InventoryLedger, BatchService],
})
export class InventoryModule {}
