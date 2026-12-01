import { Global, Module } from '@nestjs/common';
import { DomainError } from '../../core/contracts/domain-error';
import { FileStorage } from '../../core/contracts/file-storage';

const unavailable = () =>
  Promise.reject(
    new DomainError('unavailable', 'STORAGE_NOT_CONFIGURED', 'File storage is not available'),
  );

/** Stands in until a provider is chosen. Fails instead of pretending to store anything. */
class UnconfiguredFileStorage extends FileStorage {
  put = unavailable;
  createDownloadUrl = unavailable;
  remove = unavailable;
}

@Global()
@Module({
  providers: [{ provide: FileStorage, useClass: UnconfiguredFileStorage }],
  exports: [FileStorage],
})
export class StorageModule {}
