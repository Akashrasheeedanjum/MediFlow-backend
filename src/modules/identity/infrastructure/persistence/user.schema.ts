import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../../infrastructure/database/models/schema.util';

interface OneTimeToken {
  tokenHash: string;
  expiresAt: Date;
}

export interface UserRecord {
  email: string;
  displayName: string;
  passwordHash: string;
  status: 'active' | 'disabled';
  emailVerifiedAt: Date | null;
  platformRoleIds: Types.ObjectId[];
  emailVerification?: OneTimeToken;
  passwordReset?: OneTimeToken;
}

export const USER_MODEL = 'User';

const token = new Schema(
  { tokenHash: { type: String, required: true }, expiresAt: { type: Date, required: true } },
  { _id: false, strict: 'throw' },
);

export const userSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    displayName: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    passwordHash: { type: String, required: true, select: false },
    status: { type: String, enum: ['active', 'disabled'], default: 'active', required: true },
    emailVerifiedAt: { type: Date, default: null },
    platformRoleIds: { type: [Schema.Types.ObjectId], default: [] },
    emailVerification: { type: token, select: false },
    passwordReset: { type: token, select: false },
  },
  schemaOptions('users'),
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ 'passwordReset.tokenHash': 1 }, { unique: true, sparse: true });
