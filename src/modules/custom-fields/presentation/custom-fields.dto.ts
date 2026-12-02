import { ApiProperty, ApiPropertyOptional, type ApiPropertyOptions } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateBy,
  ValidateNested,
} from 'class-validator';
import {
  CUSTOM_FIELD_ENTITIES,
  FIELD_KEY,
  FIELD_TYPES,
  LIMITS,
  OPTION_KEY,
  type CustomFieldEntity,
  type FieldType,
  type RuleName,
} from '../domain/catalog';
import type { FieldStatus, JsonValue } from '../domain/definition';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const OBJECT_ID = /^[a-f\d]{24}$/;
const STATUSES = ['active', 'inactive'] as const;

const IsNumberOrString = () =>
  ValidateBy({
    name: 'isNumberOrString',
    validator: {
      validate: (value: unknown) =>
        value === null ||
        (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.length <= 40),
      defaultMessage: () => '$property must be a number or a string',
    },
  });

const BOUND_SCHEMA: ApiPropertyOptions = {
  oneOf: [{ type: 'number' }, { type: 'string' }],
  nullable: true,
  description: 'Whole number, decimal string, YYYY-MM-DD or ISO date-time, by type',
};

export class FieldOptionDto {
  @ApiProperty({ pattern: OPTION_KEY.source, description: 'Cannot change once saved' })
  @Matches(OPTION_KEY)
  key: string;

  @ApiProperty({ minLength: 1, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  label: string;

  @ApiPropertyOptional({ enum: STATUSES, default: 'active' })
  @IsOptional()
  @IsIn(STATUSES)
  status?: FieldStatus;
}

/** The rules a type accepts are listed by `GET /tenant/custom-fields/options`. */
export class FieldValidationDto {
  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  minLength?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  maxLength?: number | null;

  @ApiPropertyOptional(BOUND_SCHEMA)
  @IsOptional()
  @IsNumberOrString()
  min?: number | string | null;

  @ApiPropertyOptional(BOUND_SCHEMA)
  @IsOptional()
  @IsNumberOrString()
  max?: number | string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Decimal places' })
  @IsOptional()
  @IsInt()
  scale?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  minItems?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  maxItems?: number | null;
}

export class CustomFieldDetailsDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  label: string;

  @ApiPropertyOptional({ maxLength: 500, description: 'Help text' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  placeholder?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @ApiPropertyOptional({ type: FieldValidationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => FieldValidationDto)
  validation?: FieldValidationDto;

  @ApiPropertyOptional({ type: [FieldOptionDto], maxItems: LIMITS.optionsPerField })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LIMITS.optionsPerField)
  @ValidateNested({ each: true })
  @Type(() => FieldOptionDto)
  options?: FieldOptionDto[];

  @ApiPropertyOptional({
    oneOf: [
      { type: 'string' },
      { type: 'number' },
      { type: 'boolean' },
      { type: 'array', items: { type: 'string' } },
    ],
    nullable: true,
    description: 'Checked like a value of the field. Forms use it when a record is created',
  })
  @Allow()
  defaultValue?: unknown;
}

export class CreateCustomFieldDto extends CustomFieldDetailsDto {
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES })
  @IsIn(CUSTOM_FIELD_ENTITIES)
  entity: CustomFieldEntity;

  @ApiProperty({ pattern: FIELD_KEY.source, description: 'Cannot change once created' })
  @Matches(FIELD_KEY)
  key: string;

  @ApiProperty({ enum: FIELD_TYPES, description: 'Cannot change once created' })
  @IsIn(FIELD_TYPES)
  type: FieldType;
}

export class CustomFieldStatusDto {
  @ApiProperty({ enum: STATUSES })
  @IsIn(STATUSES)
  status: FieldStatus;
}

export class CustomFieldOrderDto {
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES })
  @IsIn(CUSTOM_FIELD_ENTITIES)
  entity: CustomFieldEntity;

  @ApiProperty({
    type: [String],
    maxItems: LIMITS.fieldsPerEntity,
    description: 'Every field of the entity, active or not, in the new order',
  })
  @IsArray()
  @ArrayMaxSize(LIMITS.fieldsPerEntity)
  @Matches(OBJECT_ID, { each: true })
  ids: string[];
}

export class CustomFieldListQueryDto {
  @ApiPropertyOptional({ enum: CUSTOM_FIELD_ENTITIES })
  @IsOptional()
  @IsIn(CUSTOM_FIELD_ENTITIES)
  entity?: CustomFieldEntity;

  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: FieldStatus;
}

export class FieldOptionOutputDto {
  @ApiProperty() key: string;
  @ApiProperty() label: string;
  @ApiProperty({ enum: STATUSES }) status: FieldStatus;
}

export class FieldValidationOutputDto {
  @ApiPropertyOptional() minLength?: number;
  @ApiPropertyOptional() maxLength?: number;
  @ApiPropertyOptional({ oneOf: [{ type: 'number' }, { type: 'string' }] }) min?: number | string;
  @ApiPropertyOptional({ oneOf: [{ type: 'number' }, { type: 'string' }] }) max?: number | string;
  @ApiPropertyOptional() scale?: number;
  @ApiPropertyOptional() minItems?: number;
  @ApiPropertyOptional() maxItems?: number;
}

export class CustomFieldDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES }) entity: CustomFieldEntity;
  @ApiProperty() key: string;
  @ApiProperty({ enum: FIELD_TYPES }) type: FieldType;
  @ApiProperty() label: string;
  @ApiProperty() description: string;
  @ApiProperty() placeholder: string;
  @ApiProperty() required: boolean;
  @ApiProperty() order: number;
  @ApiProperty({ enum: STATUSES }) status: FieldStatus;
  @ApiProperty({ type: FieldValidationOutputDto }) validation: FieldValidationOutputDto;
  @ApiProperty({ type: [FieldOptionOutputDto] }) options: FieldOptionOutputDto[];
  @ApiProperty({
    oneOf: [
      { type: 'string' },
      { type: 'number' },
      { type: 'boolean' },
      { type: 'array', items: { type: 'string' } },
    ],
    nullable: true,
  })
  defaultValue: JsonValue | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
}

export class EntityOptionDto {
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES }) key: CustomFieldEntity;
  @ApiProperty({ description: 'Fields can be created and values stored' }) available: boolean;
}

const RULE_NAMES: RuleName[] = [
  'minLength',
  'maxLength',
  'min',
  'max',
  'scale',
  'minItems',
  'maxItems',
];

export class TypeOptionDto {
  @ApiProperty({ enum: FIELD_TYPES }) key: FieldType;
  @ApiProperty({ enum: RULE_NAMES, isArray: true }) rules: RuleName[];
  @ApiProperty({ description: 'The type has a list of options' }) options: boolean;
}

export class CustomFieldLimitsDto {
  @ApiProperty() fieldsPerEntity: number;
  @ApiProperty() optionsPerField: number;
}

export class CustomFieldOptionsDto {
  @ApiProperty({ type: [EntityOptionDto] }) entities: EntityOptionDto[];
  @ApiProperty({ type: [TypeOptionDto] }) types: TypeOptionDto[];
  @ApiProperty({ type: CustomFieldLimitsDto }) limits: CustomFieldLimitsDto;
}
