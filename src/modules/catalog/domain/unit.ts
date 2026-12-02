import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import type { ActiveStatus } from './common';

/**
 * A unit in which a product is counted or packed: tablet, strip, box, bottle. Dosage forms
 * (syrup, cream, injection) are a product attribute, not units.
 */
export interface Unit {
  readonly id: string;
  /** Upper-case letters, digits and _. Unique per company. Never changes. */
  readonly code: string;
  readonly name: string;
  readonly status: ActiveStatus;
  readonly createdAt: Date;
}

export const UNIT_CODE = /^[A-Z][A-Z0-9_]{0,9}$/;
export const UNIT_NAME_MAX = 50;
/** Units per company, active or not. */
export const UNIT_LIMIT = 200;

/** Copied into every new company. Afterwards the company's copy is its own. */
export const STARTER_UNITS: readonly { code: string; name: string }[] = [
  { code: 'TAB', name: 'Tablet' },
  { code: 'CAP', name: 'Capsule' },
  { code: 'STRIP', name: 'Strip' },
  { code: 'BOX', name: 'Box' },
  { code: 'BTL', name: 'Bottle' },
  { code: 'VIAL', name: 'Vial' },
  { code: 'AMP', name: 'Ampoule' },
  { code: 'PC', name: 'Piece' },
  { code: 'PACK', name: 'Pack' },
  { code: 'TUBE', name: 'Tube' },
  { code: 'SACHET', name: 'Sachet' },
];

export abstract class UnitRepository {
  abstract list(scope: TenantScope, status?: ActiveStatus): Promise<Unit[]>;
  abstract findById(scope: TenantScope, id: string): Promise<Unit | null>;
  abstract count(scope: TenantScope): Promise<number>;
  /** Throws UNIT_CODE_TAKEN when the code exists in this company. */
  abstract create(scope: TenantScope, input: { code: string; name: string }): Promise<Unit>;
  /** Creates the missing starter units; existing codes are left as they are. */
  abstract createStarter(scope: TenantScope): Promise<void>;
  abstract rename(scope: TenantScope, id: string, name: string): Promise<Unit | null>;
  abstract setStatus(scope: TenantScope, id: string, status: ActiveStatus): Promise<Unit | null>;
  /**
   * Writes each listed unit that is active and returns how many matched. A product that becomes
   * active writes its units, so that it conflicts with a concurrent deactivation of one of them.
   */
  abstract touchActive(scope: TenantScope, ids: readonly string[]): Promise<number>;
}
