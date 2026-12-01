import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MembershipDirectory,
  TenantMembershipRepository,
} from './domain/repositories/membership.repository';
import {
  PermissionRepository,
  PlatformRoleRepository,
  TenantRoleRepository,
} from './domain/repositories/role.repository';
import {
  MEMBERSHIP_MODEL,
  membershipSchema,
  PERMISSION_MODEL,
  permissionSchema,
  ROLE_MODEL,
  roleSchema,
} from './infrastructure/persistence/access-control.schemas';
import {
  MongoMembershipDirectory,
  MongoTenantMembershipRepository,
} from './infrastructure/persistence/mongo-membership.repository';
import {
  MongoPermissionRepository,
  MongoPlatformRoleRepository,
  MongoTenantRoleRepository,
} from './infrastructure/persistence/mongo-role.repository';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ROLE_MODEL, schema: roleSchema },
      { name: PERMISSION_MODEL, schema: permissionSchema },
      { name: MEMBERSHIP_MODEL, schema: membershipSchema },
    ]),
  ],
  providers: [
    { provide: TenantRoleRepository, useClass: MongoTenantRoleRepository },
    { provide: PlatformRoleRepository, useClass: MongoPlatformRoleRepository },
    { provide: PermissionRepository, useClass: MongoPermissionRepository },
    { provide: TenantMembershipRepository, useClass: MongoTenantMembershipRepository },
    { provide: MembershipDirectory, useClass: MongoMembershipDirectory },
  ],
  exports: [
    TenantRoleRepository,
    PlatformRoleRepository,
    PermissionRepository,
    TenantMembershipRepository,
    MembershipDirectory,
  ],
})
export class AccessControlModule {}
