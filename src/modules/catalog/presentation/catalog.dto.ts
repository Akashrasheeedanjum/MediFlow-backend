import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { PageQueryDto } from '../../../common/dto/page-query.dto';
import {
  CustomFieldsInput,
  CustomFieldsOutput,
  type CustomFieldsJson,
} from '../../custom-fields/presentation/custom-field-values.dto';
import { BRAND_NAME_MAX } from '../domain/brand';
import { CATEGORY_DESCRIPTION_MAX, CATEGORY_NAME_MAX } from '../domain/category';
import { UNIT_NAME_MAX } from '../domain/unit';

export const OBJECT_ID = /^[a-f\d]{24}$/;
export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const STATUSES = ['active', 'inactive'] as const;

export class CatalogStatusDto {
  @ApiProperty({ enum: STATUSES })
  @IsIn(STATUSES)
  status: 'active' | 'inactive';
}

export class CatalogStatusQueryDto {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: 'active' | 'inactive';
}

// Units

export class UnitNameDto {
  @ApiProperty({ minLength: 1, maxLength: UNIT_NAME_MAX, example: 'Tablet' })
  @Transform(trim)
  @IsString()
  @Length(1, UNIT_NAME_MAX)
  name: string;
}

export class CreateUnitDto extends UnitNameDto {
  @ApiProperty({ pattern: '^[A-Z][A-Z0-9_]{0,9}$', example: 'TAB' })
  @Matches(/^[A-Z][A-Z0-9_]{0,9}$/)
  code: string;
}

export class UnitDto {
  @ApiProperty() id: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: STATUSES }) status: 'active' | 'inactive';
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}

// Brands

export class BrandNameDto {
  @ApiProperty({ minLength: 1, maxLength: BRAND_NAME_MAX })
  @Transform(trim)
  @IsString()
  @Length(1, BRAND_NAME_MAX)
  name: string;
}

export class BrandPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['createdAt', 'name'], default: 'name' })
  @IsOptional()
  @IsIn(['createdAt', 'name'])
  sortBy: 'createdAt' | 'name' = 'name';

  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: 'active' | 'inactive';

  @ApiPropertyOptional({ maxLength: 100, description: 'Part of the name' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class BrandDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: STATUSES }) status: 'active' | 'inactive';
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}

// Categories

export class CategoryInputDto {
  @ApiProperty({ minLength: 1, maxLength: CATEGORY_NAME_MAX })
  @Transform(trim)
  @IsString()
  @Length(1, CATEGORY_NAME_MAX)
  name: string;

  @ApiPropertyOptional({ maxLength: CATEGORY_DESCRIPTION_MAX, default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(CATEGORY_DESCRIPTION_MAX)
  description: string = '';

  @ApiProperty({ type: String, nullable: true, description: 'null for a top-level category' })
  @ValidateIf((dto: CategoryInputDto) => dto.parentId !== null)
  @Matches(OBJECT_ID)
  parentId: string | null;

  @CustomFieldsInput()
  customFields?: Record<string, unknown>;
}

export class CategoryDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty() description: string;
  @ApiProperty({ type: String, nullable: true }) parentId: string | null;
  @ApiProperty({ type: [String], description: 'From the top down to the parent' })
  ancestorIds: string[];
  @ApiProperty({ minimum: 1, maximum: 3 }) depth: number;
  @ApiProperty({ enum: STATUSES }) status: 'active' | 'inactive';
  @CustomFieldsOutput() customFields: CustomFieldsJson;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}
