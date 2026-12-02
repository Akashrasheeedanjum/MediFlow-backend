import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../core/contracts/domain-error';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { isAvailable, type CustomFieldEntity } from '../domain/catalog';
import { CustomFieldRepository } from '../domain/definition';
import { prepareValues, type CustomFieldValues } from '../domain/values';

/**
 * The one entry point for modules whose records carry custom fields. Call it inside the
 * transaction that saves the record, after reading the stored record in that transaction.
 */
@Injectable()
export class CustomFieldValuesService {
  constructor(private readonly fields: CustomFieldRepository) {}

  /**
   * The values to store. `stored` is null on create. Use it for creates and for edits through
   * the record's form, never for operations that only change a status.
   * Throws CUSTOM_FIELD_VALUES_INVALID with one entry per failing key.
   */
  async prepare(
    scope: TenantScope,
    entity: CustomFieldEntity,
    input: unknown,
    stored: CustomFieldValues | null,
  ): Promise<CustomFieldValues> {
    if (!isAvailable(entity)) throw new Error(`Custom fields of ${entity} are not available`);
    const fields = await this.fields.list(scope, { entity });
    const result = prepareValues(fields, input, stored);
    if (!result.ok) {
      throw new DomainError(
        'validation',
        'CUSTOM_FIELD_VALUES_INVALID',
        'Some custom fields are invalid',
        result.issues,
      );
    }
    return result.values;
  }
}
