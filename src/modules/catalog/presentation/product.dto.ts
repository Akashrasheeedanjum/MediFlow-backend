import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '../../../common/dto/page-query.dto';
import {
  CustomFieldsInput,
  CustomFieldsOutput,
  type CustomFieldsJson,
} from '../../custom-fields/presentation/custom-field-values.dto';
import {
  BULK_LIMIT,
  DOSAGE_FORMS,
  MAX_AMOUNT,
  MAX_PACKAGING_LEVELS,
  PRODUCT_TEXT,
  type DosageForm,
  type ProductSort,
  type ProductStatus,
} from '../domain/product';
import { MAX_FACTOR } from '../domain/quantity';
import { OBJECT_ID, trim } from './catalog.dto';

const STATUSES = ['active', 'inactive'] as const;
const PRODUCT_STATUSES = ['draft', 'active', 'inactive'] as const;
const nullableId = (description: string) =>
  ApiProperty({ type: String, nullable: true, pattern: '^[a-f0-9]{24}$', description });

export class PackagingInputDto {
  @ApiPropertyOptional({ description: 'Missing for a new level' })
  @IsOptional()
  @Matches(OBJECT_ID)
  id?: string;

  @ApiProperty()
  @Matches(OBJECT_ID)
  unitId: string;

  @ApiProperty({ minimum: 1, maximum: MAX_FACTOR, description: 'Base units in one level' })
  @IsInt()
  @Min(1)
  @Max(MAX_FACTOR)
  factor: number;

  @ApiProperty() @IsBoolean() sellable: boolean;
  @ApiProperty() @IsBoolean() purchasable: boolean;

  @ApiProperty({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: MAX_AMOUNT,
    description: 'Selling price in minor units of the company currency',
  })
  @ValidateIf((dto: PackagingInputDto) => dto.price !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  price: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: MAX_AMOUNT,
    description:
      'Reference purchase cost in minor units. Needs catalog.costs.read. Missing keeps the stored cost',
  })
  @IsOptional()
  @ValidateIf((dto: PackagingInputDto) => dto.cost !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  cost?: number | null;

  @ApiProperty({ type: String, nullable: true, maxLength: 64 })
  @ValidateIf((dto: PackagingInputDto) => dto.barcode !== null)
  @IsString()
  @MaxLength(64)
  barcode: string | null;

  @ApiProperty({ enum: STATUSES })
  @IsIn(STATUSES)
  status: 'active' | 'inactive';
}

const OptionalText = (max: number) =>
  applyDecorators(
    ApiPropertyOptional({ maxLength: max, default: '' }),
    IsOptional(),
    Transform(trim),
    IsString(),
    MaxLength(max),
  );

export class ProductInputDto {
  @ApiProperty({ minLength: 1, maxLength: PRODUCT_TEXT.name, example: 'Panadol 500 mg' })
  @Transform(trim)
  @IsString()
  @Length(1, PRODUCT_TEXT.name)
  name: string;

  @ApiProperty({ pattern: '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$', example: 'PAN-500' })
  @Transform(trim)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/)
  sku: string;

  @OptionalText(PRODUCT_TEXT.genericName) genericName: string = '';
  @OptionalText(PRODUCT_TEXT.manufacturer) manufacturer: string = '';
  @OptionalText(PRODUCT_TEXT.strength) strength: string = '';
  @OptionalText(PRODUCT_TEXT.description) description: string = '';

  @nullableId('null for none')
  @ValidateIf((dto: ProductInputDto) => dto.brandId !== null)
  @Matches(OBJECT_ID)
  brandId: string | null;

  @nullableId('Required to be active')
  @ValidateIf((dto: ProductInputDto) => dto.categoryId !== null)
  @Matches(OBJECT_ID)
  categoryId: string | null;

  @ApiProperty({ enum: DOSAGE_FORMS, nullable: true })
  @ValidateIf((dto: ProductInputDto) => dto.dosageForm !== null)
  @IsIn(DOSAGE_FORMS)
  dosageForm: DosageForm | null;

  @nullableId('Required with packaging levels')
  @ValidateIf((dto: ProductInputDto) => dto.baseUnitId !== null)
  @Matches(OBJECT_ID)
  baseUnitId: string | null;

  @nullableId('null: the default tax class')
  @ValidateIf((dto: ProductInputDto) => dto.taxClassId !== null)
  @Matches(OBJECT_ID)
  taxClassId: string | null;

  @ApiPropertyOptional({
    description: 'Stock per batch with expiry. Missing: unchanged, or true for a new product',
  })
  @IsOptional()
  @IsBoolean()
  tracksBatches?: boolean;

  @ApiProperty({
    type: [PackagingInputDto],
    maxItems: MAX_PACKAGING_LEVELS,
    description: 'Exactly one level with factor 1, in the base unit, when there are levels',
  })
  @IsArray()
  @ArrayMaxSize(MAX_PACKAGING_LEVELS)
  @ValidateNested({ each: true })
  @Type(() => PackagingInputDto)
  packaging: PackagingInputDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'PKR',
    description:
      'The currency of the entered amounts. Must be the company currency when any is set',
  })
  @ValidateIf((dto: ProductInputDto) => dto.currency !== null)
  @Matches(/^[A-Z]{3}$/)
  currency: string | null;

  @CustomFieldsInput()
  customFields?: Record<string, unknown>;
}

export class CreateProductDto extends ProductInputDto {
  @ApiPropertyOptional({ enum: ['draft', 'active'], default: 'draft' })
  @IsOptional()
  @IsIn(['draft', 'active'])
  status: 'draft' | 'active' = 'draft';
}

export class UpdateProductDto extends ProductInputDto {
  @ApiProperty({ minimum: 1, description: 'The version the edit started from' })
  @IsInt()
  @Min(1)
  expectedVersion: number;
}

export class ProductStatusInputDto {
  @ApiProperty({ enum: PRODUCT_STATUSES })
  @IsIn(PRODUCT_STATUSES)
  status: ProductStatus;

  @ApiPropertyOptional({ minimum: 1, description: 'Refused when the product changed since' })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class BulkProductStatusDto {
  @ApiProperty({ type: [String], minItems: 1, maxItems: BULK_LIMIT })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BULK_LIMIT)
  @Matches(OBJECT_ID, { each: true })
  ids: string[];

  @ApiProperty({ enum: STATUSES })
  @IsIn(STATUSES)
  status: 'active' | 'inactive';
}

export class ProductPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['name', 'sku', 'createdAt', 'updatedAt'], default: 'name' })
  @IsOptional()
  @IsIn(['name', 'sku', 'createdAt', 'updatedAt'])
  sortBy: ProductSort = 'name';

  @ApiPropertyOptional({ maxLength: 100, description: 'Part of the name, generic name or SKU' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: PRODUCT_STATUSES })
  @IsOptional()
  @IsIn(PRODUCT_STATUSES)
  status?: ProductStatus;

  @ApiPropertyOptional({ description: 'Includes its subcategories' })
  @IsOptional()
  @Matches(OBJECT_ID)
  categoryId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(OBJECT_ID)
  brandId?: string;

  @ApiPropertyOptional({ enum: DOSAGE_FORMS })
  @IsOptional()
  @IsIn(DOSAGE_FORMS)
  dosageForm?: DosageForm;

  @ApiPropertyOptional({ maxLength: 150, description: 'Exactly this generic name: the variants' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  genericName?: string;
}

export class ProductLookupQueryDto {
  @ApiProperty({ minLength: 1, maxLength: 64, description: 'A barcode or an SKU' })
  @Transform(trim)
  @IsString()
  @Length(1, 64)
  code: string;
}

export class PackagingLevelDto {
  @ApiProperty() id: string;
  @ApiProperty() unitId: string;
  @ApiProperty() factor: number;
  @ApiProperty() sellable: boolean;
  @ApiProperty() purchasable: boolean;
  @ApiProperty({ type: Number, nullable: true }) price: number | null;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Only for callers with catalog.costs.read',
  })
  cost?: number | null;
  @ApiProperty({ type: String, nullable: true }) barcode: string | null;
  @ApiProperty({ enum: STATUSES }) status: 'active' | 'inactive';
  @ApiProperty({ description: 'Used by documents: unit and factor cannot change' })
  locked: boolean;
}

export class ProductDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty() genericName: string;
  @ApiProperty({ type: String, nullable: true }) brandId: string | null;
  @ApiProperty({ type: String, nullable: true }) categoryId: string | null;
  @ApiProperty() manufacturer: string;
  @ApiProperty({ enum: DOSAGE_FORMS, nullable: true }) dosageForm: DosageForm | null;
  @ApiProperty() strength: string;
  @ApiProperty() description: string;
  @ApiProperty({ type: String, nullable: true }) baseUnitId: string | null;
  @ApiProperty({ type: String, nullable: true }) taxClassId: string | null;
  @ApiProperty() tracksBatches: boolean;
  @ApiProperty({ description: 'Stock exists: batch tracking and used levels are fixed' })
  stockStarted: boolean;
  @ApiProperty({ type: [PackagingLevelDto] }) packaging: PackagingLevelDto[];
  @ApiProperty({ type: String, nullable: true }) currency: string | null;
  @ApiProperty({ enum: PRODUCT_STATUSES }) status: ProductStatus;
  @ApiProperty() version: number;
  @ApiProperty({ description: 'Whether cost fields are included for this caller' })
  costsVisible: boolean;
  @CustomFieldsOutput() customFields: CustomFieldsJson;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
}

export class ProductLookupDto {
  @ApiProperty({ type: ProductDto }) product: ProductDto;
  @ApiProperty({ type: String, nullable: true }) packagingId: string | null;
  @ApiProperty({ enum: ['barcode', 'sku'] }) matchedBy: 'barcode' | 'sku';
}

export class ProductOptionsDto {
  @ApiProperty({ enum: DOSAGE_FORMS, isArray: true }) dosageForms: DosageForm[];
  @ApiProperty() maxPackagingLevels: number;
  @ApiProperty() maxFactor: number;
  @ApiProperty() bulkLimit: number;
}
