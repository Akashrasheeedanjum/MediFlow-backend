import { Injectable } from '@nestjs/common';
import { conflict, DomainError, notFound } from '../../../core/contracts/domain-error';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { AuditLog } from '../../audit/domain/audit-log';
import {
  AVAILABLE_ENTITIES,
  CUSTOM_FIELD_ENTITIES,
  FIELD_TYPES,
  isAvailable,
  LIMITS,
  TYPE_RULES,
  type CustomFieldEntity,
  type FieldType,
  type RuleName,
} from '../domain/catalog';
import {
  CustomFieldRepository,
  type CustomFieldDefinition,
  type CustomFieldFilter,
  type FieldStatus,
} from '../domain/definition';
import { checkDefinition, type DefinitionInput } from '../domain/rules';

export interface CustomFieldOptions {
  entities: { key: CustomFieldEntity; available: boolean }[];
  types: { key: FieldType; rules: RuleName[]; options: boolean }[];
  limits: { fieldsPerEntity: number; optionsPerField: number };
}

const invalid = (code: string, message: string) => new DomainError('validation', code, message);

@Injectable()
export class CustomFieldService {
  constructor(
    private readonly fields: CustomFieldRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  options(): CustomFieldOptions {
    return {
      // Available ones first, in the order they became available, so the page keeps its default.
      entities: [
        ...AVAILABLE_ENTITIES,
        ...CUSTOM_FIELD_ENTITIES.filter((key) => !isAvailable(key)),
      ].map((key) => ({ key, available: isAvailable(key) })),
      types: FIELD_TYPES.map((key) => ({
        key,
        ...TYPE_RULES[key],
        rules: [...TYPE_RULES[key].rules],
      })),
      limits: { fieldsPerEntity: LIMITS.fieldsPerEntity, optionsPerField: LIMITS.optionsPerField },
    };
  }

  list(scope: TenantScope, filter: CustomFieldFilter): Promise<CustomFieldDefinition[]> {
    return this.fields.list(scope, filter);
  }

  async get(scope: TenantScope, id: string): Promise<CustomFieldDefinition> {
    const field = await this.fields.findById(scope, id);
    if (!field) throw notFound('Custom field');
    return field;
  }

  async create(
    actor: TenantActor,
    input: DefinitionInput & { entity: CustomFieldEntity; key: string; type: FieldType },
  ): Promise<CustomFieldDefinition> {
    const { entity, key, type } = input;
    if (!AVAILABLE_ENTITIES.includes(entity)) {
      throw invalid('CUSTOM_FIELD_ENTITY_UNAVAILABLE', 'This entity cannot have custom fields yet');
    }
    const details = checkDefinition(type, input);
    return await this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const order = await this.fields.claimPosition(scope, entity);
      if (order > LIMITS.fieldsPerEntity) {
        throw conflict(
          'CUSTOM_FIELD_LIMIT',
          `An entity can have at most ${LIMITS.fieldsPerEntity} custom fields`,
        );
      }
      const created = await this.fields.create(scope, { entity, key, type, order, ...details });
      return this.record(actor, 'custom-field.created', created);
    });
  }

  /** Key, entity and type stay. Options can be added or deactivated, never removed. */
  update(actor: TenantActor, id: string, input: DefinitionInput): Promise<CustomFieldDefinition> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const current = await this.get(scope, id);
      const details = checkDefinition(current.type, input, current);
      const updated = await this.fields.update(scope, id, details);
      if (!updated) throw notFound('Custom field');
      return this.record(actor, 'custom-field.updated', updated);
    });
  }

  /** Deactivating keeps the key reserved and the stored values readable. */
  setStatus(actor: TenantActor, id: string, status: FieldStatus): Promise<CustomFieldDefinition> {
    return this.transactions.run(async () => {
      const updated = await this.fields.setStatus(actor.tenant.scope, id, status);
      if (!updated) throw notFound('Custom field');
      return this.record(actor, `custom-field.${status}`, updated);
    });
  }

  /** `ids` must name every field of the entity exactly once, active or not. */
  reorder(
    actor: TenantActor,
    entity: CustomFieldEntity,
    ids: readonly string[],
  ): Promise<CustomFieldDefinition[]> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const current = await this.fields.list(scope, { entity });
      const known = new Set(current.map((field) => field.id));
      if (
        ids.length !== current.length ||
        new Set(ids).size !== ids.length ||
        !ids.every((id) => known.has(id))
      ) {
        throw invalid(
          'CUSTOM_FIELD_ORDER_INVALID',
          'The order must list every field of the entity exactly once',
        );
      }
      const positions = new Map(current.map((field) => [field.id, field.order]));
      for (const [index, id] of ids.entries()) {
        if (positions.get(id) !== index + 1) await this.fields.setOrder(scope, id, index + 1);
      }
      const entry = auditEntry(actor, 'custom-field.reordered', 'custom-field', null, { entity });
      await this.audit.recordTenant(scope, entry);
      return this.fields.list(scope, { entity });
    });
  }

  private async record(
    actor: TenantActor,
    action: string,
    field: CustomFieldDefinition,
  ): Promise<CustomFieldDefinition> {
    const { id, entity, key, type } = field;
    const entry = auditEntry(actor, action, 'custom-field', id, { entity, key, type });
    await this.audit.recordTenant(actor.tenant.scope, entry);
    return field;
  }
}
