import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CurrentTenant,
  CurrentUser,
  ReqMeta,
  RequireLocationPermission,
  RequireTenantPermission,
  type RequestMeta,
} from '../../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../../common/decorators/api-envelope.decorator';
import { IdPipe } from '../../../common/pipes/object-id.pipe';
import type { AuthContext } from '../../../common/types/authenticated-request';
import { toTenantActor } from '../../../common/utils/request-actor';
import { toPage } from '../../../common/utils/to-page';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { toCustomFieldsJson } from '../../custom-fields/presentation/custom-field-values.dto';
import { EmployeeService } from '../application/employee.service';
import type { Employee } from '../domain/employee';
import {
  EmployeeDetailsDto,
  EmployeeDto,
  EmployeePageQueryDto,
  LinkLoginDto,
} from './organization.dto';

const toDto = ({ membershipId, ...employee }: Employee): EmployeeDto => ({
  ...employee,
  locationIds: [...employee.locationIds],
  hasLogin: membershipId !== null,
  customFields: toCustomFieldsJson(employee.customFields),
});

@ApiTags('employees')
@Controller('tenant/employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeeService) {}

  @RequireLocationPermission(PERMISSION.employeesRead)
  @Get()
  @ApiEnvelope(EmployeeDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: EmployeePageQueryDto) {
    const { status, locationId } = query;
    return toPage(await this.employees.page(access, query, { status, locationId }), toDto);
  }

  @RequireLocationPermission(PERMISSION.employeesRead)
  @Get(':id')
  @ApiEnvelope(EmployeeDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return toDto(await this.employees.get(access, id));
  }

  @RequireLocationPermission(PERMISSION.employeesManage)
  @Post()
  @ApiEnvelope(EmployeeDto, 'object', 201)
  async create(
    @Body() body: EmployeeDetailsDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return toDto(await this.employees.create(toTenantActor(auth, meta), body));
  }

  @RequireLocationPermission(PERMISSION.employeesManage)
  @Put(':id')
  @ApiEnvelope(EmployeeDto)
  async update(
    @Param('id', IdPipe) id: string,
    @Body() body: EmployeeDetailsDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return toDto(await this.employees.update(toTenantActor(auth, meta), id, body));
  }

  @RequireTenantPermission(PERMISSION.membersManage)
  @Put(':id/login')
  @ApiEnvelope(EmployeeDto)
  async link(
    @Param('id', IdPipe) id: string,
    @Body() body: LinkLoginDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return toDto(await this.employees.link(toTenantActor(auth, meta), id, body.membershipId));
  }
}
