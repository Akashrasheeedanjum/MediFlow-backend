import type { TenantScope } from '../../../core/tenancy/tenant-scope';

/** Documents that later modules number. A type is added here together with its module. */
export const DOCUMENT_TYPES = [
  'sale',
  'sale-return',
  'order',
  'purchase-order',
  'goods-receipt',
  'purchase-return',
  'stock-transfer',
  'stock-adjustment',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const isDocumentType = (value: string): value is DocumentType =>
  (DOCUMENT_TYPES as readonly string[]).includes(value);

export interface DocumentSeries {
  readonly type: DocumentType;
  /** Upper-case letters and digits, unique among the company's types. */
  readonly prefix: string;
  /** Minimum digits of the running number. */
  readonly padding: number;
  /** Each location counts on its own, and its code is part of the number. */
  readonly perLocation: boolean;
}

export const PREFIX_PATTERN = /^[A-Z0-9]{1,10}$/;
export const MIN_PADDING = 1;
export const MAX_PADDING = 10;

const series = (type: DocumentType, prefix: string, perLocation = true): DocumentSeries => ({
  type,
  prefix,
  padding: 6,
  perLocation,
});

export const DEFAULT_SERIES: Readonly<Record<DocumentType, DocumentSeries>> = {
  sale: series('sale', 'SAL'),
  'sale-return': series('sale-return', 'SRT'),
  order: series('order', 'ORD', false),
  'purchase-order': series('purchase-order', 'PO'),
  'goods-receipt': series('goods-receipt', 'GRN'),
  'purchase-return': series('purchase-return', 'PRT'),
  'stock-transfer': series('stock-transfer', 'TRF'),
  'stock-adjustment': series('stock-adjustment', 'ADJ'),
};

/** For example SAL-LHR1-000042, or ORD-000042. */
export function formatNumber(
  { prefix, padding, perLocation }: DocumentSeries,
  locationCode: string | null,
  value: number,
): string {
  const running = String(value).padStart(padding, '0');
  return perLocation ? `${prefix}-${locationCode}-${running}` : `${prefix}-${running}`;
}

export abstract class DocumentSeriesRepository {
  /** Only the series a company has changed. Missing ones use the defaults. */
  abstract list(scope: TenantScope): Promise<DocumentSeries[]>;
  abstract save(scope: TenantScope, series: DocumentSeries): Promise<void>;
}

export abstract class DocumentCounterRepository {
  /**
   * Adds one and returns the new value. Inside a transaction, an aborted document gives its number
   * back, so numbers have no gaps. Parallel callers on the same counter conflict and are retried.
   */
  abstract increment(
    scope: TenantScope,
    type: DocumentType,
    locationId: string | null,
  ): Promise<number>;
}
