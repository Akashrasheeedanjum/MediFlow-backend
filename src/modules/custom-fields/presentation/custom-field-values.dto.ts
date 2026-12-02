import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional } from 'class-validator';
import type { JsonValue } from '../domain/definition';
import { toJsonValue, type CustomFieldValues } from '../domain/values';

const VALUE_SCHEMA = {
  oneOf: [
    { type: 'string', description: 'Text, decimal ("12.50"), date, date-time or option key' },
    { type: 'number', description: 'Whole number' },
    { type: 'boolean' },
    { type: 'array', items: { type: 'string' }, description: 'Option keys' },
  ],
};

/** For the create and update bodies of records that carry custom fields. */
export const CustomFieldsInput = () =>
  applyDecorators(
    ApiPropertyOptional({
      type: 'object',
      additionalProperties: { ...VALUE_SCHEMA, nullable: true },
      description:
        'Values by field key. A key that is sent sets the value, null clears it, a missing key ' +
        'stays as it is. Decimals are strings.',
    }),
    IsOptional(),
    IsObject(),
  );

export const CustomFieldsOutput = () =>
  ApiProperty({
    type: 'object',
    additionalProperties: VALUE_SCHEMA,
    description: 'Values by field key, including those of inactive fields',
  });

export type CustomFieldsJson = Record<string, JsonValue>;

export const toCustomFieldsJson = (values: CustomFieldValues): CustomFieldsJson =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, toJsonValue(value)]));
