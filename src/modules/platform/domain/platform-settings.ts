export interface PlatformSettings {
  /** People may register and create a company on their own. */
  readonly selfRegistration: boolean;
  /** Companies created by their owner wait for the platform. */
  readonly requireApproval: boolean;
}

export const DEFAULT_SETTINGS: PlatformSettings = {
  selfRegistration: false,
  requireApproval: false,
};

export abstract class PlatformSettingsRepository {
  abstract get(): Promise<PlatformSettings>;
  abstract save(settings: PlatformSettings): Promise<void>;
}
