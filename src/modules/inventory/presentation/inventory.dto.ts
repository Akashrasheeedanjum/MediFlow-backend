import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '../../../common/dto/page-query.dto';
import { MAX_DOCUMENT_LINES } from '../domain/stock';

const OBJECT_ID = /^[a-f\d]{24}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (key: string) => (dto: object) =>
  (dto as Record<string, unknown>)[key] !== null &&
  (dto as Record<string, unknown>)[key] !== undefined;

export class OpeningLineInputDto {
  @ApiProperty() @Matches(OBJECT_ID) productId: string;
  @ApiProperty({ description: 'The packaging level the quantity counts' })
  @Matches(OBJECT_ID)
  packagingId: string;

  @ApiProperty({ minimum: 1, maximum: 1_000_000_000, description: 'Whole number of the level' })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000)
  quantity: number;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 40 })
  @IsOptional()
  @ValidateIf(nullable('batchNumber'))
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  batchNumber?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '2027-03-31' })
  @IsOptional()
  @ValidateIf(nullable('expiryDate'))
  @Matches(DATE)
  expiryDate?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(nullable('manufacturingDate'))
  @Matches(DATE)
  manufacturingDate?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Cost of one packaging level in minor units. Needs catalog.costs.read',
  })
  @IsOptional()
  @ValidateIf(nullable('cost'))
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  cost?: number | null;
}

export class OpeningStockInputDto {
  @ApiProperty() @Matches(OBJECT_ID) locationId: string;

  @ApiPropertyOptional({ maxLength: 500, default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note: string = '';

  @ApiPropertyOptional({ type: String, nullable: true, example: 'PKR' })
  @IsOptional()
  @ValidateIf(nullable('currency'))
  @Matches(/^[A-Z]{3}$/)
  currency: string | null = null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Chosen by the client once per document. A repeat returns the first document',
  })
  @IsOptional()
  @ValidateIf(nullable('clientRequestId'))
  @Matches(/^[A-Za-z0-9-]{8,64}$/)
  clientRequestId: string | null = null;

  @ApiProperty({ type: [OpeningLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => OpeningLineInputDto)
  lines: OpeningLineInputDto[];
}

export class OpeningStockPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Narrows the list to one permitted location' })
  @IsOptional()
  @Matches(OBJECT_ID)
  locationId?: string;
}

export class BatchQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) productId?: string;

  @ApiPropertyOptional({ maxLength: 40, description: 'Start of the batch number' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  q?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;
}

export class BatchCostDto {
  @ApiProperty({ description: 'Minor units' }) amount: number;
  @ApiProperty({ description: 'Base units the amount is for' }) perQuantity: number;
}

export class BatchDto {
  @ApiProperty() id: string;
  @ApiProperty() productId: string;
  @ApiProperty() batchNumber: string;
  @ApiProperty({ example: '2027-03-31' }) expiryDate: string;
  @ApiProperty({ type: String, nullable: true }) manufacturingDate: string | null;
  @ApiPropertyOptional({
    type: BatchCostDto,
    nullable: true,
    description: 'Only for callers with catalog.costs.read',
  })
  cost?: BatchCostDto | null;
}

export class OpeningLineDto {
  @ApiProperty() productId: string;
  @ApiProperty() sku: string;
  @ApiProperty() productName: string;
  @ApiProperty() packagingId: string;
  @ApiProperty() unitId: string;
  @ApiProperty() factor: number;
  @ApiProperty() quantity: number;
  @ApiProperty({ description: 'Whole base units' }) baseQuantity: number;
  @ApiProperty({ type: String, nullable: true }) batchId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) expiryDate: string | null;
  @ApiPropertyOptional({
    type: BatchCostDto,
    nullable: true,
    description: 'Only for callers with catalog.costs.read',
  })
  cost?: BatchCostDto | null;
}

export class OpeningStockDto {
  @ApiProperty() id: string;
  @ApiProperty({ example: 'ADJ-MAIN-000001' }) number: string;
  @ApiProperty() locationId: string;
  @ApiProperty() note: string;
  @ApiProperty({ type: [OpeningLineDto] }) lines: OpeningLineDto[];
  @ApiProperty({ type: String, nullable: true }) currency: string | null;
  @ApiProperty() postedBy: string;
  @ApiProperty({ type: String, format: 'date-time' }) postedAt: Date;
  @ApiProperty() costsVisible: boolean;
}
