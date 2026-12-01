import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '../../../../common/dto/page-query.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const OBJECT_ID = /^[a-f\d]{24}$/;

export class CreateTenantDto {
  @ApiProperty({ minLength: 2, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  name: string;

  @ApiProperty({ minLength: 3, maxLength: 50, pattern: '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$' })
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/)
  slug: string;
}

export class RoleAssignmentDto {
  @ApiProperty()
  @Matches(OBJECT_ID)
  roleId: string;

  @ApiProperty({ type: String, nullable: true, description: 'null means the whole company' })
  @ValidateIf((dto: RoleAssignmentDto) => dto.locationId !== null)
  @Matches(OBJECT_ID)
  locationId: string | null;
}

export class AssignmentsDto {
  @ApiProperty({ type: [RoleAssignmentDto], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => RoleAssignmentDto)
  assignments: RoleAssignmentDto[];
}

export class CreateInvitationDto extends AssignmentsDto {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  email: string;
}

export class AcceptInvitationDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token: string;
}

export class UpdateRoleDto {
  @ApiProperty({ minLength: 1, maxLength: 60 })
  @Transform(trim)
  @IsString()
  @Length(1, 60)
  name: string;

  @ApiProperty({ type: [String], maxItems: 200 })
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  permissions: string[];
}

export class CreateRoleDto extends UpdateRoleDto {
  @ApiProperty({ pattern: '^[a-z0-9][a-z0-9-]{1,49}$' })
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{1,49}$/)
  key: string;
}

export class TenantStatusDto {
  @ApiProperty({ enum: ['active', 'suspended'] })
  @IsIn(['active', 'suspended'])
  status: 'active' | 'suspended';
}

export class CreatedAtPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['createdAt'], default: 'createdAt' })
  @IsOptional()
  @IsIn(['createdAt'])
  sortBy: 'createdAt' = 'createdAt' as const;
}

export class MemberPageQueryDto extends CreatedAtPageQueryDto {
  @ApiPropertyOptional({ enum: ['active', 'revoked'] })
  @IsOptional()
  @IsIn(['active', 'revoked'])
  status?: 'active' | 'revoked';
}

export class AuditPageQueryDto extends CreatedAtPageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[a-z.-]{1,64}$/)
  action?: string;
}

export class TenantPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['createdAt', 'name'], default: 'createdAt' })
  @IsOptional()
  @IsIn(['createdAt', 'name'])
  sortBy: 'createdAt' | 'name' = 'createdAt';

  @ApiPropertyOptional({ enum: ['pending', 'active', 'suspended'] })
  @IsOptional()
  @IsIn(['pending', 'active', 'suspended'])
  status?: 'pending' | 'active' | 'suspended';
}

export class TenantDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty() slug: string;
  @ApiProperty({ enum: ['pending', 'active', 'suspended'] })
  status: 'pending' | 'active' | 'suspended';
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}

export class PlatformTenantDto extends TenantDto {
  @ApiProperty() adminEmail: string;
  @ApiProperty() adminJoined: boolean;
}

export class AdminEmailDto {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  adminEmail: string;
}

export class CreatePlatformTenantDto extends CreateTenantDto {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  adminEmail: string;
}

export class PlatformSettingsDto {
  @ApiProperty() @IsBoolean() selfRegistration: boolean;
  @ApiProperty() @IsBoolean() requireApproval: boolean;
}

export class MemberUserDto {
  @ApiProperty() email: string;
  @ApiProperty() displayName: string;
}

export class MemberDto {
  @ApiProperty() id: string;
  @ApiProperty() userId: string;
  @ApiProperty({ type: [RoleAssignmentDto] }) assignments: RoleAssignmentDto[];
  @ApiProperty({ enum: ['active', 'revoked'] }) status: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: MemberUserDto, nullable: true }) user: MemberUserDto | null;
}

export class InvitationDto {
  @ApiProperty() id: string;
  @ApiProperty() email: string;
  @ApiProperty({ type: [RoleAssignmentDto] }) assignments: RoleAssignmentDto[];
  @ApiProperty({ enum: ['pending', 'accepted', 'revoked'] }) status: string;
  @ApiProperty({ type: String, format: 'date-time' }) expiresAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}

export class RoleDto {
  @ApiProperty() id: string;
  @ApiProperty() key: string;
  @ApiProperty() name: string;
  @ApiProperty({ type: [String] }) permissions: string[];
}

export class PermissionDto {
  @ApiProperty() key: string;
  @ApiProperty() description: string;
}

export class AuditRecordDto {
  @ApiProperty() id: string;
  @ApiProperty() action: string;
  @ApiProperty({ type: String, nullable: true }) actorId: string | null;
  @ApiProperty() targetType: string;
  @ApiProperty({ type: String, nullable: true }) targetId: string | null;
  @ApiProperty() requestId: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  metadata?: Record<string, unknown>;
}
