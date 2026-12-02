import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AccessControlModule } from '../access-control/access-control.module';
import { CatalogModule } from '../catalog/catalog.module';
import { IdentityModule } from '../identity/identity.module';
import { OrganizationModule } from '../organization/organization.module';
import { PlatformModule } from '../platform/platform.module';
import { AccessCatalogService } from './application/access-catalog.service';
import { GrantLookup } from './application/grant-lookup.service';
import { InvitationAcceptanceService } from './application/invitation-acceptance.service';
import { InvitationService } from './application/invitation.service';
import { MemberService } from './application/member.service';
import { PlatformTenantService } from './application/platform-tenant.service';
import { RoleService } from './application/role.service';
import { TenantAccessService } from './application/tenant-access.service';
import { TenantProvisioningService } from './application/tenant-provisioning.service';
import { InvitationRepository, TenantRepository } from './domain/repositories/tenant.repository';
import {
  MongoInvitationRepository,
  MongoTenantRepository,
} from './infrastructure/persistence/mongo-tenancy.repositories';
import {
  INVITATION_MODEL,
  invitationSchema,
  TENANT_MODEL,
  tenantSchema,
} from './infrastructure/persistence/tenancy.schemas';
import { PlatformController } from './presentation/controllers/v1/platform.controller';
import { TenantController } from './presentation/controllers/v1/tenant.controller';
import { TenantsController } from './presentation/controllers/v1/tenants.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TENANT_MODEL, schema: tenantSchema },
      { name: INVITATION_MODEL, schema: invitationSchema },
    ]),
    AccessControlModule,
    // Only for TenantStarterData: new companies start with the catalog's units.
    CatalogModule,
    IdentityModule,
    OrganizationModule,
    PlatformModule,
  ],
  controllers: [TenantsController, TenantController, PlatformController],
  providers: [
    { provide: TenantRepository, useClass: MongoTenantRepository },
    { provide: InvitationRepository, useClass: MongoInvitationRepository },
    AccessCatalogService,
    GrantLookup,
    InvitationAcceptanceService,
    InvitationService,
    MemberService,
    PlatformTenantService,
    RoleService,
    TenantAccessService,
    TenantProvisioningService,
  ],
  exports: [AccessCatalogService, InvitationAcceptanceService, TenantAccessService],
})
export class TenancyModule {}
