import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TenantStarterData } from '../../core/contracts/tenant-starter-data';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { SettingsModule } from '../settings/settings.module';
import { BrandService } from './application/brand.service';
import { CategoryService } from './application/category.service';
import { ProductImportService } from './application/product-import.service';
import { ProductService } from './application/product.service';
import { StarterUnits, UnitService } from './application/unit.service';
import { BrandRepository } from './domain/brand';
import { CategoryRepository } from './domain/category';
import { ProductCodeRepository, ProductRepository } from './domain/product';
import { UnitRepository } from './domain/unit';
import { CATALOG_MODELS } from './infrastructure/catalog.schemas';
import {
  MongoBrandRepository,
  MongoCategoryRepository,
  MongoUnitRepository,
} from './infrastructure/mongo-catalog.repositories';
import {
  MongoProductCodeRepository,
  MongoProductRepository,
} from './infrastructure/mongo-product.repositories';
import {
  BrandsController,
  CategoriesController,
  UnitsController,
} from './presentation/catalog.controllers';
import { ProductImportRepository, ProductImportRowRepository } from './domain/product-import';
import {
  MongoProductImportRepository,
  MongoProductImportRowRepository,
} from './infrastructure/mongo-product-import.repositories';
import { PRODUCT_IMPORT_MODELS } from './infrastructure/product-import.schemas';
import { ProductImportController } from './presentation/product-import.controller';
import { ProductsController } from './presentation/products.controller';

/** Units, categories, brands and products. Company-wide data: no branch owns a product. */
@Module({
  imports: [
    MongooseModule.forFeature([...CATALOG_MODELS, ...PRODUCT_IMPORT_MODELS]),
    CustomFieldsModule,
    SettingsModule,
  ],
  controllers: [
    UnitsController,
    BrandsController,
    CategoriesController,
    ProductImportController,
    ProductsController,
  ],
  providers: [
    UnitService,
    BrandService,
    CategoryService,
    ProductService,
    ProductImportService,
    { provide: ProductImportRepository, useClass: MongoProductImportRepository },
    { provide: ProductImportRowRepository, useClass: MongoProductImportRowRepository },
    { provide: UnitRepository, useClass: MongoUnitRepository },
    { provide: BrandRepository, useClass: MongoBrandRepository },
    { provide: CategoryRepository, useClass: MongoCategoryRepository },
    { provide: ProductRepository, useClass: MongoProductRepository },
    { provide: ProductCodeRepository, useClass: MongoProductCodeRepository },
    { provide: TenantStarterData, useClass: StarterUnits },
  ],
  exports: [ProductService, CategoryService, UnitService, TenantStarterData],
})
export class CatalogModule {}
