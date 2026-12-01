import type { TenantScope } from '../tenancy/tenant-scope';

export interface StoredFile {
  /** Opaque. Always begins with the company's id. */
  readonly key: string;
  readonly size: number;
  readonly contentType: string;
}

/** Modelled on S3-compatible stores. Files of different companies can never share a key. */
export abstract class FileStorage {
  abstract put(scope: TenantScope, content: Buffer, contentType: string): Promise<StoredFile>;
  /** Short-lived address for one file. Refuses keys of other companies. */
  abstract createDownloadUrl(scope: TenantScope, key: string): Promise<string>;
  abstract remove(scope: TenantScope, key: string): Promise<void>;
}
