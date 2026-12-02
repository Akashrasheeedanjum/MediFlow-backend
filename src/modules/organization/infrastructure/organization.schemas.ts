import { Schema, type Types } from 'mongoose';
import { schemaOptions } from '../../../infrastructure/database/models/schema.util';
import { tenantOwned } from '../../../infrastructure/database/models/tenant-owned.plugin';
import {
  customFieldsPath,
  type StoredCustomFields,
} from '../../custom-fields/infrastructure/stored-values';
import type { EmployeeDetails } from '../domain/employee';
import type { LocationDetails, LocationStatus, LocationType } from '../domain/location';

export interface LocationRecord extends LocationDetails {
  tenantId: Types.ObjectId;
  type: LocationType;
  code: string;
  status: LocationStatus;
  customFields?: StoredCustomFields;
}

export interface EmployeeRecord extends Omit<EmployeeDetails, 'locationIds'> {
  tenantId: Types.ObjectId;
  locationIds: Types.ObjectId[];
  membershipId?: Types.ObjectId;
  customFields?: StoredCustomFields;
}

export const LOCATION_MODEL = 'Location';
export const EMPLOYEE_MODEL = 'Employee';

const text = (maxlength: number) => ({ type: String, default: '', trim: true, maxlength });

const hours = new Schema(
  {
    day: { type: Number, required: true, min: 0, max: 6 },
    opens: { type: String, required: true },
    closes: { type: String, required: true },
  },
  { _id: false, strict: 'throw' },
);

export const locationSchema = new Schema(
  {
    type: { type: String, enum: ['branch', 'warehouse'], required: true, immutable: true },
    code: { type: String, required: true, match: /^[A-Z0-9][A-Z0-9-]{0,19}$/, immutable: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    phone: text(40),
    email: text(254),
    address: text(300),
    city: text(100),
    openingHours: { type: [hours], default: [] },
    status: { type: String, enum: ['active', 'inactive'], default: 'active', required: true },
    customFields: customFieldsPath,
  },
  schemaOptions('locations'),
);
tenantOwned(locationSchema);
locationSchema.index({ tenantId: 1, code: 1 }, { unique: true });
locationSchema.index({ tenantId: 1, status: 1, type: 1 });

export const employeeSchema = new Schema(
  {
    number: { type: String, required: true, trim: true, maxlength: 30 },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    jobTitle: text(100),
    phone: text(40),
    email: text(254),
    locationIds: { type: [Schema.Types.ObjectId], required: true },
    status: { type: String, enum: ['active', 'inactive'], default: 'active', required: true },
    membershipId: { type: Schema.Types.ObjectId },
    customFields: customFieldsPath,
  },
  schemaOptions('employees'),
);
tenantOwned(employeeSchema);
employeeSchema.index({ tenantId: 1, number: 1 }, { unique: true });
employeeSchema.index({ tenantId: 1, locationIds: 1, status: 1 });
employeeSchema.index(
  { tenantId: 1, membershipId: 1 },
  { unique: true, partialFilterExpression: { membershipId: { $exists: true } } },
);
