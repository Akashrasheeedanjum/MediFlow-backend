import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PlatformSettingsService } from './application/platform-settings.service';
import { PlatformSettingsRepository } from './domain/platform-settings';
import {
  MongoPlatformSettingsRepository,
  PLATFORM_SETTINGS_MODEL,
  platformSettingsSchema,
} from './infrastructure/mongo-platform-settings.repository';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: PLATFORM_SETTINGS_MODEL, schema: platformSettingsSchema }]),
  ],
  providers: [
    PlatformSettingsService,
    { provide: PlatformSettingsRepository, useClass: MongoPlatformSettingsRepository },
  ],
  exports: [PlatformSettingsService],
})
export class PlatformModule {}
