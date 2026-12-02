import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CustomFieldValuesService } from './application/custom-field-values.service';
import { CustomFieldService } from './application/custom-field.service';
import { CustomFieldRepository } from './domain/definition';
import {
  CUSTOM_FIELD_COUNTER_MODEL,
  CUSTOM_FIELD_MODEL,
  customFieldCounterSchema,
  customFieldSchema,
} from './infrastructure/custom-fields.schemas';
import { MongoCustomFieldRepository } from './infrastructure/mongo-custom-field.repository';
import { CustomFieldsController } from './presentation/custom-fields.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: CUSTOM_FIELD_MODEL, schema: customFieldSchema },
      { name: CUSTOM_FIELD_COUNTER_MODEL, schema: customFieldCounterSchema },
    ]),
  ],
  controllers: [CustomFieldsController],
  providers: [
    CustomFieldService,
    CustomFieldValuesService,
    { provide: CustomFieldRepository, useClass: MongoCustomFieldRepository },
  ],
  exports: [CustomFieldValuesService],
})
export class CustomFieldsModule {}
