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
