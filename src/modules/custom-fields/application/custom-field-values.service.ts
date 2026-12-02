import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../core/contracts/domain-error';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { isAvailable, type CustomFieldEntity } from '../domain/catalog';
import { CustomFieldRepository, type CustomFieldDefinition } from '../domain/definition';
import { prepareValues, type CustomFieldValues, type Prepared } from '../domain/values';

/**
 * The one entry point for modules whose records carry custom fields. Call it inside the
 * transaction that saves the record, after reading the stored record in that transaction.
 */
@Injectable()
export class CustomFieldValuesService {
  constructor(private readonly fields: CustomFieldRepository) {}

  /** The definitions of an entity, for imports that map columns to fields. */
  definitions(scope: TenantScope, entity: CustomFieldEntity): Promise<CustomFieldDefinition[]> {
    if (!isAvailable(entity)) throw new Error(`Custom fields of ${entity} are not available`);
    return this.fields.list(scope, { entity });
  }

  /** The same check as `prepare` for a new record, against definitions already loaded. */
  check(fields: readonly CustomFieldDefinition[], input: unknown): Prepared {
    return prepareValues(fields, input, null);
  }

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
