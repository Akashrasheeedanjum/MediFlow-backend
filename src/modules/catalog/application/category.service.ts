import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../../core/contracts/domain-error';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { auditEntry, type TenantActor } from '../../../core/tenancy/actor';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { AuditLog } from '../../audit/domain/audit-log';
import { CustomFieldValuesService } from '../../custom-fields/application/custom-field-values.service';
import {
  CATEGORY_LIMIT,
  CategoryRepository,
  placeUnder,
  replaceAncestors,
  type Category,
  type CategoryDetails,
  type CategoryPlacement,
} from '../domain/category';
import { inUse, invalid, type ActiveStatus } from '../domain/common';
import { ProductRepository } from '../domain/product';

export type CategoryInput = CategoryDetails & { parentId: string | null; customFields?: unknown };

const parentInactive = () =>
  invalid('CATEGORY_PARENT_INACTIVE', 'The parent category must exist and be active');

/**
 * Categories form a tree of at most three levels. Every write that depends on a parent also writes
 * that parent, and moving a category rewrites its whole subtree. So two concurrent changes that
 * together would break the tree (a cycle, too many levels, a child of a deactivated parent)
 * conflict, and the retried one sees the other's result.
 */
@Injectable()
export class CategoryService {
  constructor(
    private readonly categories: CategoryRepository,
    private readonly products: ProductRepository,
    private readonly customFields: CustomFieldValuesService,
    private readonly transactions: TransactionRunner,
    private readonly audit: AuditLog,
  ) {}

  list(scope: TenantScope, status?: ActiveStatus): Promise<Category[]> {
    return this.categories.list(scope, status);
  }

  async get(scope: TenantScope, id: string): Promise<Category> {
    const category = await this.categories.findById(scope, id);
    if (!category) throw notFound('Category');
    return category;
  }

  /** The category and all below it, for filtering products. */
  async withDescendants(scope: TenantScope, id: string): Promise<string[]> {
    return [id, ...(await this.categories.descendants(scope, id)).map((c) => c.id)];
  }

  create(actor: TenantActor, input: CategoryInput): Promise<Category> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      if ((await this.categories.count(scope)) >= CATEGORY_LIMIT) {
        throw conflict('CATEGORY_LIMIT', `A company can have at most ${CATEGORY_LIMIT} categories`);
      }
      const parent = await this.activeParent(scope, input.parentId);
      const placement = placeUnder(parent, null);
      const values = await this.customFields.prepare(scope, 'category', input.customFields, null);
      const category = await this.categories.create(scope, {
        name: input.name,
        description: input.description,
        ...placement,
        customFields: values,
      });
      return this.record(actor, 'category.created', category);
    });
  }

  update(actor: TenantActor, id: string, input: CategoryInput): Promise<Category> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const stored = await this.get(scope, id);
      const moves = input.parentId !== stored.parentId;
      let placement: CategoryPlacement = stored;
      let below: Category[] = [];
      if (moves) {
        below = await this.categories.descendants(scope, id);
        const parent = await this.activeParent(scope, input.parentId);
        const deepest = Math.max(stored.depth, ...below.map(({ depth }) => depth));
        placement = placeUnder(parent, { node: stored, deepestDescendantDepth: deepest });
      }
      const values = await this.customFields.prepare(
        scope,
        'category',
        input.customFields,
        stored.customFields,
      );
      const category = await this.categories.update(scope, id, {
        name: input.name,
        description: input.description,
        parentId: placement.parentId,
        ancestorIds: placement.ancestorIds,
        depth: placement.depth,
        customFields: values,
      });
      if (!category) throw notFound('Category');
      for (const descendant of below) {
        await this.categories.setAncestors(
          scope,
          descendant.id,
          replaceAncestors(descendant, id, placement),
        );
      }
      return this.record(actor, moves ? 'category.moved' : 'category.updated', category);
    });
  }

  /**
   * Deactivating needs no active subcategory and no active product in the category. Activating
   * needs an active parent.
   */
  setStatus(actor: TenantActor, id: string, status: ActiveStatus): Promise<Category> {
    return this.transactions.run(async () => {
      const scope = actor.tenant.scope;
      const stored = await this.get(scope, id);
      if (status === 'inactive') {
        if ((await this.categories.countActiveChildren(scope, id)) > 0) {
          throw inUse('CATEGORY_HAS_CHILDREN', 'Deactivate its active subcategories first');
        }
        if ((await this.products.countActive(scope, { categoryId: id })) > 0) {
          throw inUse('CATEGORY_IN_USE', 'Active products are in this category');
        }
      } else {
        await this.activeParent(scope, stored.parentId);
      }
      const category = await this.categories.setStatus(scope, id, status);
      if (!category) throw notFound('Category');
      return this.record(actor, `category.${status}`, category);
    });
  }

  /** Loads the parent and writes it, which fails unless it is active. Null for the root. */
  private async activeParent(scope: TenantScope, parentId: string | null) {
    if (parentId === null) return null;
    const parent = await this.categories.findById(scope, parentId);
    if (!parent || parent.status !== 'active') throw parentInactive();
    if ((await this.categories.touchActive(scope, [parentId])) !== 1) throw parentInactive();
    return parent;
  }

  private async record(actor: TenantActor, action: string, category: Category) {
    const metadata = { depth: category.depth, parentId: category.parentId ?? '' };
    const entry = auditEntry(actor, action, 'category', category.id, metadata);
    await this.audit.recordTenant(actor.tenant.scope, entry);
    return category;
  }
}
