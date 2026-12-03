import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CatalogModule } from '../catalog/catalog.module';
import { IdentityModule } from '../identity/identity.module';
import { InventoryModule } from '../inventory/inventory.module';
import { OrganizationModule } from '../organization/organization.module';
import { SettingsModule } from '../settings/settings.module';
import { CustomerService } from './application/customer.service';
import { PosService } from './application/pos.service';
import { SaleReturnService } from './application/sale-return.service';
import { SaleService } from './application/sale.service';
import { CustomerRepository, SaleRepository, SaleReturnRepository } from './domain/sales';
import {
  MongoCustomerRepository,
  MongoSaleRepository,
  MongoSaleReturnRepository,
} from './infrastructure/mongo-sales.repositories';
import { SALES_MODELS } from './infrastructure/sales.schemas';
import {
  CustomersController,
  PosController,
  SaleReturnsController,
  SalesController,
} from './presentation/sales.controllers';

/**
 * Phase 5: customers, the point of sale, sales with manual payments, sales returns and
 * cancellation. Stock changes only through the inventory's ledger.
 */
@Module({
  imports: [
    MongooseModule.forFeature(SALES_MODELS),
    CatalogModule,
    IdentityModule,
    InventoryModule,
    OrganizationModule,
    SettingsModule,
  ],
  controllers: [CustomersController, PosController, SalesController, SaleReturnsController],
  providers: [
    CustomerService,
    PosService,
    SaleService,
    SaleReturnService,
    { provide: CustomerRepository, useClass: MongoCustomerRepository },
    { provide: SaleRepository, useClass: MongoSaleRepository },
    { provide: SaleReturnRepository, useClass: MongoSaleReturnRepository },
  ],
})
export class SalesModule {}
