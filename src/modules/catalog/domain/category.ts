import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { CustomFieldValues } from '../../custom-fields/domain/values';
import { invalid, type ActiveStatus } from './common';

/** Root categories have depth 1. */
export const MAX_CATEGORY_DEPTH = 3;
export const CATEGORY_NAME_MAX = 100;
export const CATEGORY_DESCRIPTION_MAX = 500;
/** Categories per company, active or not. */
export const CATEGORY_LIMIT = 1000;

export interface CategoryPlacement {
  readonly parentId: string | null;
  /** From the root down to the parent. Empty for a root. */
  readonly ancestorIds: readonly string[];
  readonly depth: number;
}

export interface CategoryDetails {
  /** Unique among the categories with the same parent, ignoring case. */
  readonly name: string;
  readonly description: string;
}

export interface Category extends CategoryDetails, CategoryPlacement {
  readonly id: string;
  readonly status: ActiveStatus;
  readonly customFields: CustomFieldValues;
  readonly createdAt: Date;
}

type Node = Pick<Category, 'id' | 'ancestorIds' | 'depth'>;

/**
 * Where a category goes under `parent` (null: root). `moving` is the category itself when it
 * moves, with the depth of its deepest descendant; null for a new category.
 */
export function placeUnder(
  parent: Node | null,
  moving: { node: Node; deepestDescendantDepth: number } | null,
): CategoryPlacement {
  if (
    moving &&
    parent &&
    (parent.id === moving.node.id || parent.ancestorIds.includes(moving.node.id))
  ) {
    throw invalid('CATEGORY_CYCLE', 'A category cannot be placed below itself');
  }
  const depth = parent ? parent.depth + 1 : 1;
  const height = moving
    ? Math.max(moving.deepestDescendantDepth, moving.node.depth) - moving.node.depth
    : 0;
  if (depth + height > MAX_CATEGORY_DEPTH) {
    throw invalid(
      'CATEGORY_DEPTH',
      `Categories can be at most ${MAX_CATEGORY_DEPTH} levels deep, including their subcategories`,
    );
  }
  return {
    parentId: parent?.id ?? null,
    ancestorIds: parent ? [...parent.ancestorIds, parent.id] : [],
    depth,
  };
}

/** The new ancestors of a descendant after `moved` was placed at `placement`. */
export function replaceAncestors(
  descendant: Node,
  movedId: string,
  placement: CategoryPlacement,
): Pick<CategoryPlacement, 'ancestorIds' | 'depth'> {
  const index = descendant.ancestorIds.indexOf(movedId);
  if (index < 0) throw new Error('Not a descendant of the moved category');
  const ancestorIds = [
    ...placement.ancestorIds,
    movedId,
    ...descendant.ancestorIds.slice(index + 1),
  ];
  return { ancestorIds, depth: ancestorIds.length + 1 };
}

export interface CategoryWrite extends CategoryDetails, CategoryPlacement {
  readonly customFields: CustomFieldValues;
}

export abstract class CategoryRepository {
  abstract list(scope: TenantScope, status?: ActiveStatus): Promise<Category[]>;
  abstract findById(scope: TenantScope, id: string): Promise<Category | null>;
  abstract count(scope: TenantScope): Promise<number>;
  /** All categories below `id`, at any depth. */
  abstract descendants(scope: TenantScope, id: string): Promise<Category[]>;
  abstract countActiveChildren(scope: TenantScope, id: string): Promise<number>;
  /** Throws CATEGORY_NAME_TAKEN for a name used under the same parent. */
  abstract create(scope: TenantScope, input: CategoryWrite): Promise<Category>;
  /** Throws CATEGORY_NAME_TAKEN. */
  abstract update(scope: TenantScope, id: string, input: CategoryWrite): Promise<Category | null>;
  abstract setAncestors(
    scope: TenantScope,
    id: string,
    placement: Pick<CategoryPlacement, 'ancestorIds' | 'depth'>,
  ): Promise<void>;
  abstract setStatus(
    scope: TenantScope,
    id: string,
    status: ActiveStatus,
  ): Promise<Category | null>;
  /** See UnitRepository.touchActive. Also written when a child is added below a category. */
  abstract touchActive(scope: TenantScope, ids: readonly string[]): Promise<number>;
}
