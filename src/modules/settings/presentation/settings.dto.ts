import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsInt,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  DOCUMENT_TYPES,
  MAX_PADDING,
  MIN_PADDING,
  type DocumentType,
} from '../domain/document-number';
import { MAX_RATE } from '../domain/tax';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CompanySettingsInputDto {
  @ApiProperty({ type: String, nullable: true, example: 'PKR', description: 'ISO 4217' })
  @ValidateIf((dto: CompanySettingsInputDto) => dto.currency !== null)
  @Matches(/^[A-Z]{3}$/)
  currency: string | null;

  @ApiProperty({ example: 'Asia/Karachi', description: 'IANA time zone' })
  @IsString()
  @MaxLength(64)
  timeZone: string;

  @ApiProperty({ description: 'Entered prices contain tax' })
  @IsBoolean()
  pricesIncludeTax: boolean;

  @ApiProperty({ enum: ['line', 'document'] })
  @IsIn(['line', 'document'])
  taxRounding: 'line' | 'document';

  @ApiPropertyOptional({
    type: [Number],
    example: [90, 60, 30],
    description: 'Days before expiry that count as expiring. Without it, the stored ones stay',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(730, { each: true })
  expiryWindows?: number[];
}

export class CompanySettingsDto {
  @ApiProperty({ type: String, nullable: true, example: 'PKR' }) currency: string | null;
  @ApiProperty() timeZone: string;
  @ApiProperty() pricesIncludeTax: boolean;
  @ApiProperty({ enum: ['line', 'document'] }) taxRounding: 'line' | 'document';
  @ApiProperty({ type: [Number], description: 'Largest first' }) expiryWindows: number[];

  @ApiProperty({ description: 'Prices or costs exist, so the currency cannot change' })
  currencyLocked: boolean;

  @ApiProperty({ type: Number, nullable: true, description: 'Decimal places of the currency' })
  currencyDigits: number | null;
}

export class CurrencyOptionDto {
  @ApiProperty() code: string;
  @ApiProperty() digits: number;
}

export class SettingsOptionsDto {
  @ApiProperty({ type: [CurrencyOptionDto] }) currencies: CurrencyOptionDto[];
  @ApiProperty({ type: [String] }) timeZones: string[];
}

export class TaxClassDetailsDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name: string;

  @ApiProperty({ minimum: 0, maximum: MAX_RATE, description: 'Basis points: 1700 is 17 %' })
  @IsInt()
  @Min(0)
  @Max(MAX_RATE)
  rate: number;
}

export class CreateTaxClassDto extends TaxClassDetailsDto {
  @ApiProperty({ pattern: '^[A-Z0-9][A-Z0-9-]{0,19}$' })
  @Matches(/^[A-Z0-9][A-Z0-9-]{0,19}$/)
  code: string;
}

export class TaxClassDto {
  @ApiProperty() id: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty({ description: 'Basis points' }) rate: number;
  @ApiProperty({ enum: ['active', 'inactive'] }) status: 'active' | 'inactive';
  @ApiProperty() isDefault: boolean;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}

export class DocumentSeriesInputDto {
  @ApiProperty({ pattern: '^[A-Z0-9]{1,10}$' })
  @Matches(/^[A-Z0-9]{1,10}$/)
  prefix: string;

  @ApiProperty({ minimum: MIN_PADDING, maximum: MAX_PADDING })
  @IsInt()
  @Min(MIN_PADDING)
  @Max(MAX_PADDING)
  padding: number;

  @ApiProperty({ description: 'Each location counts on its own and its code is in the number' })
  @IsBoolean()
  perLocation: boolean;
}

export class DocumentSeriesDto extends DocumentSeriesInputDto {
  @ApiProperty({ enum: DOCUMENT_TYPES }) type: DocumentType;
  @ApiProperty({ example: 'SAL-MAIN-000001' }) example: string;
}

export class DocumentTypeParamDto {
  @ApiProperty({ enum: DOCUMENT_TYPES })
  @IsIn(DOCUMENT_TYPES)
  type: DocumentType;
}

export class TaxClassStatusDto {
  @ApiProperty({ enum: ['active', 'inactive'] })
  @IsIn(['active', 'inactive'])
  status: 'active' | 'inactive';
}
