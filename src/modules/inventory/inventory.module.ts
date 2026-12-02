import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CatalogModule } from '../catalog/catalog.module';
import { IdentityModule } from '../identity/identity.module';
import { OrganizationModule } from '../organization/organization.module';
import { SettingsModule } from '../settings/settings.module';
import { BatchService } from './application/batch.service';
import { InventoryLedger } from './application/inventory-ledger';
import { InventoryQueryService } from './application/inventory-query.service';
import { InventoryReportService } from './application/inventory-report.service';
import { OpeningStockService } from './application/opening-stock.service';
import { StockAdjustmentService } from './application/stock-adjustment.service';
import { StockTransferService } from './application/stock-transfer.service';
import { AdjustmentRepository } from './domain/adjustment';
import { BatchRepository } from './domain/batch';
import { OpeningStockRepository } from './domain/opening-stock';
import { ReorderLevelRepository } from './domain/reorder-level';
import { MovementRepository } from './domain/stock';
import { INVENTORY_MODELS } from './infrastructure/inventory.schemas';
import {
  MongoAdjustmentRepository,
  MongoReorderLevelRepository,
} from './infrastructure/mongo-document.repositories';
import {
  MongoBatchRepository,
  MongoMovementRepository,
  MongoOpeningStockRepository,
} from './infrastructure/mongo-stock.repositories';
import { BatchesController, OpeningStockController } from './presentation/inventory.controllers';
import {
  AdjustmentsController,
  ReportsController,
  StockController,
  TransfersController,
} from './presentation/stock.controllers';

/**
 * Batches, the stock ledger, stock views, adjustments, transfers and reports. Balances, guards
 * and transfers are registered globally by StockGuardModule (rule R3).
 */
@Module({
  imports: [
    MongooseModule.forFeature(INVENTORY_MODELS),
    CatalogModule,
    IdentityModule,
    OrganizationModule,
    SettingsModule,
  ],
  controllers: [
    OpeningStockController,
    BatchesController,
    StockController,
    AdjustmentsController,
    TransfersController,
    ReportsController,
  ],
  providers: [
    InventoryLedger,
    BatchService,
    OpeningStockService,
    InventoryQueryService,
    StockAdjustmentService,
    StockTransferService,
    InventoryReportService,
    { provide: BatchRepository, useClass: MongoBatchRepository },
    { provide: MovementRepository, useClass: MongoMovementRepository },
    { provide: OpeningStockRepository, useClass: MongoOpeningStockRepository },
    { provide: AdjustmentRepository, useClass: MongoAdjustmentRepository },
    { provide: ReorderLevelRepository, useClass: MongoReorderLevelRepository },
  ],
  exports: [InventoryLedger, BatchService],
})
export class InventoryModule {}
