import type { SchemaOptions, Types } from 'mongoose';

export const schemaOptions = (collection: string): SchemaOptions => ({
  collection,
  timestamps: true,
  strict: 'throw',
  versionKey: false,
});

export type Stored<T> = T & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
