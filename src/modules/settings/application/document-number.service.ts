import { Injectable } from '@nestjs/common';
import type { TenantScope } from '../../../core/tenancy/tenant-scope';
import {
  DEFAULT_SERIES,
  DocumentCounterRepository,
  DocumentSeriesRepository,
  formatNumber,
  type DocumentType,
} from '../domain/document-number';

export interface NumberedLocation {
  readonly id: string;
  readonly code: string;
}

/**
 * Issues document numbers for later modules. Call it inside the transaction that saves the
 * document: if that transaction aborts, the number is given back and no gap appears.
 */
@Injectable()
export class DocumentNumberService {
  constructor(
    private readonly series: DocumentSeriesRepository,
    private readonly counters: DocumentCounterRepository,
  ) {}

  /** `location` is the location the caller has already loaded with a verified scope. */
  async next(
    scope: TenantScope,
    type: DocumentType,
    location: NumberedLocation | null,
  ): Promise<string> {
    const stored = (await this.series.list(scope)).find((s) => s.type === type);
    const format = stored ?? DEFAULT_SERIES[type];
    if (format.perLocation && !location) {
      throw new Error(`Numbers of ${type} are counted per location, so a location is needed`);
    }
    const counter = format.perLocation ? location!.id : null;
    const value = await this.counters.increment(scope, type, counter);
    return formatNumber(format, format.perLocation ? location!.code : null, value);
  }
}
