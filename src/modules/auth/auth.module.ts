import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { AccessControlModule } from '../access-control/access-control.module';
import { IdentityModule } from '../identity/identity.module';
import { PlatformModule } from '../platform/platform.module';
import { TenancyModule } from '../tenancy/tenancy.module';
import { AccountService } from './application/account.service';
import { AuthenticationService } from './application/authentication.service';
import { PasswordHasher } from './application/contracts/password-hasher';
import { TokenService } from './application/contracts/token-service';
import { SessionService } from './application/session.service';
import { SessionRepository } from './domain/session';
import { Argon2PasswordHasher } from './infrastructure/argon2-password-hasher';
import { JwtTokenService } from './infrastructure/jwt-token.service';
import { MongoSessionRepository } from './infrastructure/persistence/mongo-session.repository';
import { SESSION_MODEL, sessionSchema } from './infrastructure/persistence/session.schema';
import { AuthController } from './presentation/controllers/v1/auth.controller';
import { AuthCookies } from './presentation/cookies';
import { CsrfService } from './presentation/csrf.service';
import { AccessGuard } from './presentation/guards/access.guard';
import { CsrfGuard } from './presentation/guards/csrf.guard';

@Module({
  imports: [
    JwtModule.register({}),
    MongooseModule.forFeature([{ name: SESSION_MODEL, schema: sessionSchema }]),
    IdentityModule,
    AccessControlModule,
    TenancyModule,
    PlatformModule,
  ],
  controllers: [AuthController],
  providers: [
    AccountService,
    AuthenticationService,
    SessionService,
    AuthCookies,
    CsrfService,
    { provide: PasswordHasher, useClass: Argon2PasswordHasher },
    { provide: TokenService, useClass: JwtTokenService },
    { provide: SessionRepository, useClass: MongoSessionRepository },
    // Order matters: CSRF is checked before any session is looked up.
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
})
export class AuthModule {}
