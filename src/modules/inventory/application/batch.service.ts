import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../core/contracts/domain-error';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import { BatchRepository, batchKeyOf, type Batch, type BatchInput } from '../domain/batch';

@Injectable()
export class BatchService {
  constructor(private readonly batches: BatchRepository) {}

  list(
    scope: TenantScope,
    filter: { productId?: string; q?: string },
    limit = 50,
  ): Promise<Batch[]> {
    return this.batches.list(scope, filter, limit);
  }

  /** Batches by id; unknown ids and other companies' batches are left out. */
  findByIds(scope: TenantScope, ids: readonly string[]): Promise<Batch[]> {
    return ids.length === 0 ? Promise.resolve([]) : this.batches.findByIds(scope, ids);
  }

  /**
   * The batch with this number for the product, created on first use (rule R1: one batch per
   * product and number in a company). An existing batch keeps its dates and cost; a different
   * expiry or manufacturing date is refused, because it would be another batch.
   */
  async ensure(scope: TenantScope, line: number, input: BatchInput): Promise<Batch> {
    const stored = await this.batches.findByKey(
      scope,
      input.productId,
      batchKeyOf(input.batchNumber),
    );
    if (!stored) return this.batches.create(scope, input);
    const mismatch = (code: string) =>
      new DomainError('conflict', code, 'This batch number exists with other dates', [
        { line, code },
      ]);
    if (stored.expiryDate !== input.expiryDate) throw mismatch('BATCH_EXPIRY_MISMATCH');
    if (
      input.manufacturingDate &&
      stored.manufacturingDate &&
      stored.manufacturingDate !== input.manufacturingDate
    ) {
      throw mismatch('BATCH_MANUFACTURING_MISMATCH');
    }
    return stored;
  }
}
