import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AccessControlModule } from '../access-control/access-control.module';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { EmployeeService } from './application/employee.service';
import { LocationService } from './application/location.service';
import { EmployeeRepository } from './domain/employee';
import { LocationRepository } from './domain/location';
import { MongoEmployeeRepository } from './infrastructure/mongo-employee.repository';
import { MongoLocationRepository } from './infrastructure/mongo-location.repository';
import {
  EMPLOYEE_MODEL,
  employeeSchema,
  LOCATION_MODEL,
  locationSchema,
} from './infrastructure/organization.schemas';
import { EmployeesController } from './presentation/employees.controller';
import { LocationsController } from './presentation/locations.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: LOCATION_MODEL, schema: locationSchema },
      { name: EMPLOYEE_MODEL, schema: employeeSchema },
    ]),
    AccessControlModule,
    CustomFieldsModule,
  ],
  controllers: [LocationsController, EmployeesController],
  providers: [
    LocationService,
    EmployeeService,
    { provide: LocationRepository, useClass: MongoLocationRepository },
    { provide: EmployeeRepository, useClass: MongoEmployeeRepository },
  ],
  exports: [LocationRepository, EmployeeRepository],
})
export class OrganizationModule {}
