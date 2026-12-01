import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import {
  appendOnly,
  tenantOwned,
} from '../../../infrastructure/database/models/tenant-owned.plugin';

export interface AuditLogRecord {
  tenantId: Types.ObjectId | null;
  action: string;
  actorId: Types.ObjectId | null;
  targetType: string;
  targetId: string | null;
  requestId: string;
  ip: string;
  metadata?: Record<string, string | number | boolean | readonly string[]>;
}

export const AUDIT_MODEL = 'AuditLog';

export const auditLogSchema = new Schema(
  {
    action: { type: String, required: true },
    actorId: { type: Schema.Types.ObjectId, default: null },
    targetType: { type: String, required: true },
    targetId: { type: String, default: null },
    requestId: { type: String, default: '' },
    ip: { type: String, default: '' },
    metadata: { type: Schema.Types.Mixed },
  },
  { ...schemaOptions('audit_logs'), timestamps: { createdAt: true, updatedAt: false } },
);
// A null tenantId marks a platform record.
tenantOwned(auditLogSchema, { allowPlatform: true });
appendOnly(auditLogSchema);
auditLogSchema.index({ tenantId: 1, createdAt: -1 });
auditLogSchema.index({ tenantId: 1, action: 1, createdAt: -1 });
