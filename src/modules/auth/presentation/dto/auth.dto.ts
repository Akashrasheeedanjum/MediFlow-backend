import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsMongoId,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const ONE_TIME_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export class RegisterDto {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  password: string;

  @ApiProperty({ minLength: 1, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  displayName: string;
}

export class LoginDto {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ maxLength: 128 })
  @IsString()
  @Length(1, 128)
  password: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  email: string;
}

export class TokenDto {
  @ApiProperty()
  @IsString()
  @Matches(ONE_TIME_TOKEN)
  token: string;
}

export class ResetPasswordDto extends TokenDto {
  @ApiProperty({ minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  newPassword: string;
}

export class AcceptAsNewUserDto extends TokenDto {
  @ApiProperty({ minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  password: string;

  @ApiProperty({ minLength: 1, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  displayName: string;
}

export class InvitationPreviewDto {
  @ApiProperty() companyName: string;
  @ApiProperty() email: string;
  @ApiProperty() accountExists: boolean;
}

export class RegistrationStatusDto {
  @ApiProperty() selfRegistration: boolean;
}

export class SelectTenantDto {
  @ApiProperty({ type: String, nullable: true, description: 'null leaves the organization' })
  @ValidateIf((dto: SelectTenantDto) => dto.tenantId !== null)
  @IsMongoId()
  @Matches(/^[a-f\d]{24}$/)
  tenantId: string | null;
}

export class CsrfTokenDto {
  @ApiProperty() csrfToken: string;
}

export class UserDto {
  @ApiProperty() id: string;
  @ApiProperty() email: string;
  @ApiProperty() displayName: string;
  @ApiProperty() emailVerified: boolean;
}

export class LocationPermissionsDto {
  @ApiProperty() locationId: string;
  @ApiProperty({ type: [String] }) permissions: string[];
}

export class ActiveTenantDto {
  @ApiProperty() tenantId: string;
  @ApiProperty() isOwner: boolean;
  @ApiProperty({ type: [String], description: 'In the whole company' }) permissions: string[];
  @ApiProperty({ type: [LocationPermissionsDto], description: 'Additionally at single locations' })
  locations: LocationPermissionsDto[];
}

export class MeDto {
  @ApiProperty({ type: UserDto }) user: UserDto;
  @ApiProperty({ type: ActiveTenantDto, nullable: true }) tenant: ActiveTenantDto | null;
  @ApiProperty({ type: [String] }) platformPermissions: string[];
}

export class SessionDto {
  @ApiProperty() id: string;
  @ApiProperty() current: boolean;
  @ApiProperty() ip: string;
  @ApiProperty() userAgent: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) lastUsedAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) expiresAt: Date;
}
