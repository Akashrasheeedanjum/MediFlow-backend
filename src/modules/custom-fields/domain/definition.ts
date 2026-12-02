import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { CustomFieldEntity, FieldType } from './catalog';

export type FieldStatus = 'active' | 'inactive';

export interface FieldOption {
  /** Stored in records. Cannot change once saved. */
  readonly key: string;
  readonly label: string;
  /** An inactive option keeps its label for old values but cannot be chosen any more. */
  readonly status: FieldStatus;
}

/**
 * Rules depend on the type, see TYPE_RULES. `min` and `max` are integers for numbers, decimal
 * strings for decimals, `YYYY-MM-DD` for dates and ISO 8601 for date-times.
 */
export interface FieldValidation {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly min?: number | string;
  readonly max?: number | string;
  readonly scale?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
}

/** How values look in the API: decimals as strings, date-times as ISO strings. */
export type JsonValue = string | number | boolean | readonly string[];

/** What can be changed after creation. Key, entity and type cannot. */
export interface CustomFieldDetails {
  readonly label: string;
  readonly description: string;
  readonly placeholder: string;
  readonly required: boolean;
  readonly validation: FieldValidation;
  readonly options: readonly FieldOption[];
  /** For forms that create a record. The server never fills it in by itself. */
  readonly defaultValue: JsonValue | null;
}

export interface CustomFieldIdentity {
  readonly entity: CustomFieldEntity;
  readonly key: string;
  readonly type: FieldType;
}

export interface CustomFieldDefinition extends CustomFieldDetails, CustomFieldIdentity {
  readonly id: string;
  readonly order: number;
  readonly status: FieldStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CustomFieldFilter {
  entity?: CustomFieldEntity;
  status?: FieldStatus;
}

export abstract class CustomFieldRepository {
  /** Sorted by entity, order and key. */
  abstract list(scope: TenantScope, filter: CustomFieldFilter): Promise<CustomFieldDefinition[]>;
  abstract findById(scope: TenantScope, id: string): Promise<CustomFieldDefinition | null>;
  /** Throws a conflict when the key is taken for this entity in this company. */
  abstract create(
    scope: TenantScope,
    input: CustomFieldIdentity & CustomFieldDetails & { order: number },
  ): Promise<CustomFieldDefinition>;
  abstract update(
    scope: TenantScope,
    id: string,
    details: CustomFieldDetails,
  ): Promise<CustomFieldDefinition | null>;
  abstract setStatus(
    scope: TenantScope,
    id: string,
    status: FieldStatus,
  ): Promise<CustomFieldDefinition | null>;
  abstract setOrder(scope: TenantScope, id: string, order: number): Promise<void>;
  /**
   * Counts one more definition of the entity and returns the new count. Inside a transaction,
   * parallel creations conflict on this counter, so the limit holds.
   */
  abstract claimPosition(scope: TenantScope, entity: CustomFieldEntity): Promise<number>;
}
