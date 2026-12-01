import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Schema, type Model } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import {
  DEFAULT_SETTINGS,
  PlatformSettingsRepository,
  type PlatformSettings,
} from '../domain/platform-settings';

interface SettingsRecord extends PlatformSettings {
  key: string;
}

export const PLATFORM_SETTINGS_MODEL = 'PlatformSettings';
const KEY = 'platform';

export const platformSettingsSchema = new Schema(
  {
    key: { type: String, required: true },
    selfRegistration: { type: Boolean, default: DEFAULT_SETTINGS.selfRegistration },
    requireApproval: { type: Boolean, default: DEFAULT_SETTINGS.requireApproval },
  },
  schemaOptions('platform_settings'),
);
platformSettingsSchema.index({ key: 1 }, { unique: true });

@Injectable()
export class MongoPlatformSettingsRepository extends PlatformSettingsRepository {
  constructor(
    @InjectModel(PLATFORM_SETTINGS_MODEL) private readonly settings: Model<SettingsRecord>,
  ) {
    super();
  }

  /** Read on each use: switching something off must take effect at once. */
  async get(): Promise<PlatformSettings> {
    const row = await this.settings.findOne({ key: KEY }).lean();
    return {
      selfRegistration: row?.selfRegistration ?? DEFAULT_SETTINGS.selfRegistration,
      requireApproval: row?.requireApproval ?? DEFAULT_SETTINGS.requireApproval,
    };
  }

  async save({ selfRegistration, requireApproval }: PlatformSettings): Promise<void> {
    const change = { $set: { selfRegistration, requireApproval } };
    await this.settings.updateOne({ key: KEY }, change, { upsert: true });
  }
}
