import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CurrencyLockService } from './application/currency-lock.service';
import { DocumentNumberService } from './application/document-number.service';
import { SettingsService } from './application/settings.service';
import { TaxClassService } from './application/tax-class.service';
import { CompanySettingsRepository } from './domain/company-settings';
import { DocumentCounterRepository, DocumentSeriesRepository } from './domain/document-number';
import { TaxClassRepository } from './domain/tax';
import {
  MongoCompanySettingsRepository,
  MongoDocumentCounterRepository,
  MongoDocumentSeriesRepository,
  MongoTaxClassRepository,
} from './infrastructure/mongo-settings.repositories';
import {
  COMPANY_SETTINGS_MODEL,
  companySettingsSchema,
  DOCUMENT_COUNTER_MODEL,
  DOCUMENT_SERIES_MODEL,
  documentCounterSchema,
  documentSeriesSchema,
  TAX_CLASS_MODEL,
  taxClassSchema,
} from './infrastructure/settings.schemas';
import { SettingsController } from './presentation/settings.controller';
import { TaxClassesController } from './presentation/tax-classes.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: COMPANY_SETTINGS_MODEL, schema: companySettingsSchema },
      { name: TAX_CLASS_MODEL, schema: taxClassSchema },
      { name: DOCUMENT_SERIES_MODEL, schema: documentSeriesSchema },
      { name: DOCUMENT_COUNTER_MODEL, schema: documentCounterSchema },
    ]),
  ],
  controllers: [SettingsController, TaxClassesController],
  providers: [
    SettingsService,
    TaxClassService,
    DocumentNumberService,
    CurrencyLockService,
    { provide: CompanySettingsRepository, useClass: MongoCompanySettingsRepository },
    { provide: TaxClassRepository, useClass: MongoTaxClassRepository },
    { provide: DocumentSeriesRepository, useClass: MongoDocumentSeriesRepository },
    { provide: DocumentCounterRepository, useClass: MongoDocumentCounterRepository },
  ],
  exports: [SettingsService, TaxClassService, DocumentNumberService, CurrencyLockService],
})
export class SettingsModule {}
