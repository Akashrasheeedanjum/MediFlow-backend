import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CatalogModule } from '../catalog/catalog.module';
import { IdentityModule } from '../identity/identity.module';
import { InventoryModule } from '../inventory/inventory.module';
import { OrganizationModule } from '../organization/organization.module';
import { SettingsModule } from '../settings/settings.module';
import { GoodsReceiptService } from './application/goods-receipt.service';
import { PurchaseOrderService } from './application/purchase-order.service';
import { PurchaseReturnService } from './application/purchase-return.service';
import { SupplierInvoiceService } from './application/supplier-invoice.service';
import { SupplierService } from './application/supplier.service';
import {
  GoodsReceiptRepository,
  PurchaseOrderRepository,
  PurchaseReturnRepository,
  SupplierInvoiceRepository,
  SupplierRepository,
} from './domain/procurement';
import {
  MongoGoodsReceiptRepository,
  MongoPurchaseOrderRepository,
  MongoPurchaseReturnRepository,
  MongoSupplierInvoiceRepository,
  MongoSupplierRepository,
} from './infrastructure/mongo-procurement.repositories';
import { PROCUREMENT_MODELS } from './infrastructure/procurement.schemas';
import {
  GoodsReceiptsController,
  PurchaseOrdersController,
  PurchaseReturnsController,
  SupplierInvoicesController,
  SuppliersController,
} from './presentation/procurement.controllers';

/**
 * Phase 4: suppliers, purchase orders, goods receiving, supplier invoices and purchase returns.
 * Stock changes only through the inventory's ledger.
 */
@Module({
  imports: [
    MongooseModule.forFeature(PROCUREMENT_MODELS),
    CatalogModule,
    IdentityModule,
    InventoryModule,
    OrganizationModule,
    SettingsModule,
  ],
  controllers: [
    SuppliersController,
    PurchaseOrdersController,
    GoodsReceiptsController,
    SupplierInvoicesController,
    PurchaseReturnsController,
  ],
  providers: [
    SupplierService,
    PurchaseOrderService,
    GoodsReceiptService,
    SupplierInvoiceService,
    PurchaseReturnService,
    { provide: SupplierRepository, useClass: MongoSupplierRepository },
    { provide: PurchaseOrderRepository, useClass: MongoPurchaseOrderRepository },
    { provide: GoodsReceiptRepository, useClass: MongoGoodsReceiptRepository },
    { provide: SupplierInvoiceRepository, useClass: MongoSupplierInvoiceRepository },
    { provide: PurchaseReturnRepository, useClass: MongoPurchaseReturnRepository },
  ],
})
export class ProcurementModule {}
