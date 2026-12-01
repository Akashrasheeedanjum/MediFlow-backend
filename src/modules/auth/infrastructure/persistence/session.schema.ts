import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../../infrastructure/database/models/schema.util';

export interface SessionRecord {
  userId: Types.ObjectId;
  tokenHash: string;
  activeTenantId: Types.ObjectId | null;
  expiresAt: Date;
  lastUsedAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
  ip: string;
  userAgent: string;
}

export const SESSION_MODEL = 'RefreshSession';

export const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    tokenHash: { type: String, required: true, select: false },
    activeTenantId: { type: Schema.Types.ObjectId, default: null },
    expiresAt: { type: Date, required: true, immutable: true },
    lastUsedAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: null },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '', maxlength: 256 },
  },
  schemaOptions('refresh_sessions'),
);
sessionSchema.index({ userId: 1, revokedAt: 1, expiresAt: 1 });
// MongoDB removes sessions after they expire.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
