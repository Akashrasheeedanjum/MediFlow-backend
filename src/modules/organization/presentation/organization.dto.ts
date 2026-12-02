import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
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

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const OBJECT_ID = /^[a-f\d]{24}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class OpeningHoursDto {
  @ApiProperty({ minimum: 0, maximum: 6, description: '0 is Sunday' })
  @IsInt()
  @Min(0)
  @Max(6)
  day: number;

  @ApiProperty({ example: '09:00' })
  @Matches(TIME)
  opens: string;

  @ApiProperty({ example: '21:00', description: 'Before "opens" means after midnight' })
  @Matches(TIME)
  closes: string;
}

export class LocationDetailsDto {
  @ApiProperty({ minLength: 2, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  name: string;

  @ApiPropertyOptional({ maxLength: 40 })
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  phone: string = '';

  @ApiPropertyOptional({ maxLength: 254 })
  @Transform(trim)
  @ValidateIf((dto: LocationDetailsDto) => dto.email !== '')
  @IsEmail()
  @MaxLength(254)
  email: string = '';

  @ApiPropertyOptional({ maxLength: 300 })
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  address: string = '';

  @ApiPropertyOptional({ maxLength: 100 })
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  city: string = '';

  @ApiPropertyOptional({ type: [OpeningHoursDto], maxItems: 21 })
  @IsArray()
  @ArrayMaxSize(21)
  @ValidateNested({ each: true })
  @Type(() => OpeningHoursDto)
  openingHours: OpeningHoursDto[] = [];

  @CustomFieldsInput()
  customFields?: Record<string, unknown>;
}

export class CreateLocationDto extends LocationDetailsDto {
  @ApiProperty({ enum: ['branch', 'warehouse'] })
  @IsIn(['branch', 'warehouse'])
  type: 'branch' | 'warehouse';

  @ApiProperty({ pattern: '^[A-Z0-9][A-Z0-9-]{0,19}$' })
  @Matches(/^[A-Z0-9][A-Z0-9-]{0,19}$/)
  code: string;
}

export class ActiveStatusDto {
  @ApiProperty({ enum: ['active', 'inactive'] })
  @IsIn(['active', 'inactive'])
  status: 'active' | 'inactive';
}

export class NamedPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['createdAt', 'name'], default: 'name' })
  @IsOptional()
  @IsIn(['createdAt', 'name'])
  sortBy: 'createdAt' | 'name' = 'name';

  @ApiPropertyOptional({ enum: ['active', 'inactive'] })
  @IsOptional()
  @IsIn(['active', 'inactive'])
  status?: 'active' | 'inactive';
}

export class LocationPageQueryDto extends NamedPageQueryDto {
  @ApiPropertyOptional({ enum: ['branch', 'warehouse'] })
  @IsOptional()
  @IsIn(['branch', 'warehouse'])
  type?: 'branch' | 'warehouse';
}

export class EmployeePageQueryDto extends NamedPageQueryDto {
  @ApiPropertyOptional({ description: 'Narrows the list to one permitted location' })
  @IsOptional()
  @IsString()
  @Matches(OBJECT_ID)
  locationId?: string;
}

export class LocationDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['branch', 'warehouse'] }) type: 'branch' | 'warehouse';
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty() phone: string;
  @ApiProperty() email: string;
  @ApiProperty() address: string;
  @ApiProperty() city: string;
  @ApiProperty({ type: [OpeningHoursDto] }) openingHours: OpeningHoursDto[];
  @ApiProperty({ enum: ['active', 'inactive'] }) status: 'active' | 'inactive';
  @CustomFieldsOutput() customFields: CustomFieldsJson;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}

export class EmployeeDetailsDto extends ActiveStatusDto {
  @ApiProperty({ minLength: 1, maxLength: 30 })
  @Transform(trim)
  @IsString()
  @Length(1, 30)
  number: string;

  @ApiProperty({ minLength: 1, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  jobTitle: string = '';

  @ApiPropertyOptional({ maxLength: 40 })
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  phone: string = '';

  @ApiPropertyOptional({ maxLength: 254 })
  @Transform(trim)
  @ValidateIf((dto: EmployeeDetailsDto) => dto.email !== '')
  @IsEmail()
  @MaxLength(254)
  email: string = '';

  @ApiProperty({ type: [String], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Matches(OBJECT_ID, { each: true })
  locationIds: string[];

  @CustomFieldsInput()
  customFields?: Record<string, unknown>;
}

export class LinkLoginDto {
  @ApiProperty({ type: String, nullable: true, description: 'null removes the login' })
  @ValidateIf((dto: LinkLoginDto) => dto.membershipId !== null)
  @Matches(OBJECT_ID)
  membershipId: string | null;
}

export class EmployeeDto {
  @ApiProperty() id: string;
  @ApiProperty() number: string;
  @ApiProperty() name: string;
  @ApiProperty() jobTitle: string;
  @ApiProperty() phone: string;
  @ApiProperty() email: string;
  @ApiProperty({ type: [String] }) locationIds: string[];
  @ApiProperty({ enum: ['active', 'inactive'] }) status: 'active' | 'inactive';
  @ApiProperty() hasLogin: boolean;
  @CustomFieldsOutput() customFields: CustomFieldsJson;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}
