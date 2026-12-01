import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../../infrastructure/database/models/schema.util';
import { tenantOwned } from '../../../../infrastructure/database/models/tenant-owned.plugin';

export interface TenantRecord {
  name: string;
  slug: string;
  status: 'active' | 'suspended';
  ownershipVersion: number;
}

export interface InvitationRecord {
  tenantId: Types.ObjectId;
  email: string;
  roleIds: Types.ObjectId[];
  tokenHash: string;
  status: 'pending' | 'accepted' | 'revoked';
  expiresAt: Date;
  invitedBy: Types.ObjectId;
}

export const TENANT_MODEL = 'Tenant';
export const INVITATION_MODEL = 'Invitation';

export const tenantSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    slug: { type: String, required: true, match: /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/ },
    status: { type: String, enum: ['active', 'suspended'], default: 'active', required: true },
    ownershipVersion: { type: Number, default: 0 },
  },
  schemaOptions('tenants'),
);
tenantSchema.index({ slug: 1 }, { unique: true });
tenantSchema.index({ status: 1, createdAt: -1 });

export const invitationSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    roleIds: { type: [Schema.Types.ObjectId], required: true },
    tokenHash: { type: String, required: true, select: false },
    status: { type: String, enum: ['pending', 'accepted', 'revoked'], default: 'pending' },
    expiresAt: { type: Date, required: true },
    invitedBy: { type: Schema.Types.ObjectId, required: true },
  },
  schemaOptions('invitations'),
);
tenantOwned(invitationSchema);
invitationSchema.index({ tokenHash: 1 }, { unique: true });
invitationSchema.index(
  { tenantId: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
invitationSchema.index({ tenantId: 1, createdAt: -1 });
