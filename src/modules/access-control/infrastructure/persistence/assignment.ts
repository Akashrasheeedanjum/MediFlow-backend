import { Schema, Types } from 'mongoose';
import { oid } from '../../../../infrastructure/database/repositories/mongo.util';
import type { RoleAssignment } from '../../domain/entities/membership';

export interface AssignmentRecord {
  roleId: Types.ObjectId;
  locationId: Types.ObjectId | null;
}

export const assignmentSchema = new Schema(
  {
    roleId: { type: Schema.Types.ObjectId, required: true },
    locationId: { type: Schema.Types.ObjectId, default: null },
  },
  { _id: false, strict: 'throw' },
);

export const toAssignments = (rows: readonly AssignmentRecord[]): RoleAssignment[] =>
  rows.map(({ roleId, locationId }) => ({
    roleId: roleId.toHexString(),
    locationId: locationId?.toHexString() ?? null,
  }));

export const fromAssignments = (assignments: readonly RoleAssignment[]): AssignmentRecord[] =>
  assignments.map(({ roleId, locationId }) => ({
    roleId: oid(roleId),
    locationId: locationId ? oid(locationId) : null,
  }));
