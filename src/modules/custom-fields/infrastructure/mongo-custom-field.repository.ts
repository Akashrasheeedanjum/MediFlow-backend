import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { conflict } from '../../../core/contracts/domain-error';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { Stored } from '../../../infrastructure/database/models/schema.util';
import { isDuplicateKey, oid } from '../../../infrastructure/database/repositories/mongo.util';
import { TenantScopedRepository } from '../../../infrastructure/database/repositories/tenant-scoped.repository';
import type { CustomFieldEntity } from '../domain/catalog';
import type {
  CustomFieldDefinition,
  CustomFieldDetails,
  CustomFieldFilter,
  CustomFieldIdentity,
  CustomFieldRepository,
  FieldStatus,
  FieldValidation,
} from '../domain/definition';
import {
  CUSTOM_FIELD_COUNTER_MODEL,
  CUSTOM_FIELD_MODEL,
  type CustomFieldCounterRecord,
  type CustomFieldRecord,
} from './custom-fields.schemas';

const RULES = ['minLength', 'maxLength', 'min', 'max', 'scale', 'minItems', 'maxItems'] as const;

/** Drops the empty entries that the database keeps for missing rules. */
const validationOf = (stored: FieldValidation | undefined): FieldValidation =>
  Object.fromEntries(
    RULES.filter((rule) => stored?.[rule] !== undefined && stored[rule] !== null).map((rule) => [
      rule,
      stored![rule],
    ]),
  );

const toDefinition = (row: Stored<CustomFieldRecord>): CustomFieldDefinition => ({
  id: row._id.toHexString(),
  entity: row.entity,
  key: row.key,
  type: row.type,
  label: row.label,
  description: row.description,
  placeholder: row.placeholder,
  required: row.required,
  order: row.order,
  status: row.status,
  validation: validationOf(row.validation),
  options: row.options.map(({ key, label, status }) => ({ key, label, status })),
  defaultValue: row.defaultValue ?? null,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});
const orNull = (row: Stored<CustomFieldRecord> | null) => (row ? toDefinition(row) : null);

const byPosition = (a: CustomFieldDefinition, b: CustomFieldDefinition) =>
  a.entity.localeCompare(b.entity) || a.order - b.order || a.key.localeCompare(b.key);

const detailsOf = (details: CustomFieldDetails) => ({
  label: details.label,
  description: details.description,
  placeholder: details.placeholder,
  required: details.required,
  validation: { ...details.validation },
  options: details.options.map(({ key, label, status }) => ({ key, label, status })),
  defaultValue: details.defaultValue === null ? null : details.defaultValue,
});

@Injectable()
export class MongoCustomFieldRepository
  extends TenantScopedRepository<CustomFieldRecord>
  implements CustomFieldRepository
{
  private readonly counters: CounterRepository;

  constructor(
    @InjectModel(CUSTOM_FIELD_MODEL) model: Model<CustomFieldRecord>,
    @InjectModel(CUSTOM_FIELD_COUNTER_MODEL) counters: Model<CustomFieldCounterRecord>,
  ) {
    super(model);
    this.counters = new CounterRepository(counters);
  }

  async list(scope: TenantScope, { entity, status }: CustomFieldFilter) {
    const rows = await this.findIn(scope, { ...(entity && { entity }), ...(status && { status }) });
    return rows.map(toDefinition).sort(byPosition);
  }

  async findById(scope: TenantScope, id: string) {
    return orNull(await this.findOneIn(scope, { _id: oid(id) }));
  }

  async create(
    scope: TenantScope,
    input: CustomFieldIdentity & CustomFieldDetails & { order: number },
  ) {
    const { entity, key, type, order } = input;
    try {
      return toDefinition(
        await this.insertIn(scope, { entity, key, type, order, ...detailsOf(input) }),
      );
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw conflict('CUSTOM_FIELD_KEY_TAKEN', 'This key is in use for this entity');
      }
      throw error;
    }
  }

  async update(scope: TenantScope, id: string, details: CustomFieldDetails) {
    return orNull(await this.updateOneIn(scope, { _id: oid(id) }, detailsOf(details)));
  }

  async setStatus(scope: TenantScope, id: string, status: FieldStatus) {
    return orNull(await this.updateOneIn(scope, { _id: oid(id) }, { status }));
  }

  async setOrder(scope: TenantScope, id: string, order: number) {
    await this.updateOneIn(scope, { _id: oid(id) }, { order });
  }

  claimPosition(scope: TenantScope, entity: CustomFieldEntity) {
    return this.counters.increment(scope, entity);
  }
}

class CounterRepository extends TenantScopedRepository<CustomFieldCounterRecord> {
  constructor(model: Model<CustomFieldCounterRecord>) {
    super(model);
  }

  async increment(scope: TenantScope, entity: CustomFieldEntity): Promise<number> {
    return (await this.incrementIn(scope, { entity }, { value: 1 })).value;
  }
}
