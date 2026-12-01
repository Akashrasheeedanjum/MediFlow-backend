import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../../infrastructure/database/models/schema.util';
import { tenantOwned } from '../../../../infrastructure/database/models/tenant-owned.plugin';

import { assignmentSchema, type AssignmentRecord } from './assignment';

export interface RoleRecord {
  tenantId: Types.ObjectId | null;
  key: string;
  name: string;
  permissions: string[];
}

export interface PermissionRecord {
  key: string;
  scope: 'tenant' | 'platform';
  description: string;
}

export interface MembershipRecord {
  tenantId: Types.ObjectId;
  userId: Types.ObjectId;
  assignments: AssignmentRecord[];
  status: 'active' | 'revoked';
}

export const ROLE_MODEL = 'Role';
export const PERMISSION_MODEL = 'Permission';
export const MEMBERSHIP_MODEL = 'Membership';

export const roleSchema = new Schema(
  {
    key: { type: String, required: true, match: /^[a-z0-9][a-z0-9-]{1,49}$/, immutable: true },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 60 },
    permissions: { type: [String], required: true },
  },
  schemaOptions('roles'),
);
// A null tenantId marks a platform role.
tenantOwned(roleSchema, { allowPlatform: true });
roleSchema.index({ tenantId: 1, key: 1 }, { unique: true });

export const permissionSchema = new Schema(
  {
    key: { type: String, required: true },
    scope: { type: String, enum: ['tenant', 'platform'], required: true },
    description: { type: String, required: true },
  },
  schemaOptions('permissions'),
);
permissionSchema.index({ key: 1 }, { unique: true });

export const membershipSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    assignments: { type: [assignmentSchema], required: true },
    status: { type: String, enum: ['active', 'revoked'], default: 'active', required: true },
  },
  schemaOptions('memberships'),
);
tenantOwned(membershipSchema);
membershipSchema.index({ tenantId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
membershipSchema.index({ tenantId: 1, 'assignments.roleId': 1, status: 1 });
membershipSchema.index({ userId: 1, status: 1 });
