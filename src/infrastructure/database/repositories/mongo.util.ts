import { Types } from 'mongoose';
import type { PageQuery } from '../../../core/contracts/pagination';

export const oid = (id: string) => new Types.ObjectId(id);

export const isDuplicateKey = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/** _id breaks ties so that pages never overlap. */
export const sortOf = (query: PageQuery): Record<string, 1 | -1> => {
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  return { [query.sortBy]: direction, _id: direction };
};

/**
 * Two transactions that both insert the first record with one unique key: the second one fails
 * with a duplicate key. Marked as transient, the transaction runs again and then finds the record
 * the other one committed. Only for records that the retried work reads before inserting.
 */
export function retryOnDuplicate(error: unknown): never {
  const label = (error as { addErrorLabel?: (label: string) => void }).addErrorLabel;
  if (isDuplicateKey(error) && typeof label === 'function') {
    label.call(error, 'TransientTransactionError');
  }
  throw error;
}
