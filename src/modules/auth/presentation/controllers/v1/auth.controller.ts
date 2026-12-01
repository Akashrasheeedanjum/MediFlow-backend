import { Body, Controller, Delete, Get, Header, Param, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  Authenticated,
  AuthRateLimited,
  CurrentUser,
  Public,
  ReqMeta,
  type RequestMeta,
} from '../../../../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../../../../common/decorators/api-envelope.decorator';
import { StatusDto } from '../../../../../common/dto/envelope.dto';
import { IdPipe } from '../../../../../common/pipes/object-id.pipe';
import type { AppRequest, AuthContext } from '../../../../../common/types/authenticated-request';
import { unauthenticated } from '../../../../../core/contracts/domain-error';
import { UserRepository } from '../../../../identity/domain/repositories/user.repository';
import { PlatformSettingsService } from '../../../../platform/application/platform-settings.service';
import { AccountService } from '../../../application/account.service';
import { SessionService } from '../../../application/session.service';
import { AuthCookies } from '../../cookies';
import { CsrfService } from '../../csrf.service';
import {
  AcceptAsNewUserDto,
  CsrfTokenDto,
  ForgotPasswordDto,
  InvitationPreviewDto,
  LoginDto,
  MeDto,
  RegisterDto,
  RegistrationStatusDto,
  ResetPasswordDto,
  SelectTenantDto,
  SessionDto,
  TokenDto,
  UserDto,
} from '../../dto/auth.dto';

const OK: StatusDto = { status: 'ok' };
const ACCEPTED: StatusDto = { status: 'accepted' };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly accounts: AccountService,
    private readonly sessions: SessionService,
    private readonly users: UserRepository,
    private readonly cookies: AuthCookies,
    private readonly csrf: CsrfService,
    private readonly settings: PlatformSettingsService,
  ) {}

  @Public()
  @Get('csrf')
  @Header('Cache-Control', 'no-store')
  @ApiEnvelope(CsrfTokenDto)
  csrfToken(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response): CsrfTokenDto {
    // Reusing the nonce keeps other open tabs working.
    const nonce = this.cookies.read(req, 'csrf') ?? this.csrf.createNonce();
    this.cookies.setCsrf(res, nonce);
    return { csrfToken: this.csrf.tokenFor(nonce) };
  }

  @Public()
  @AuthRateLimited()
  @Post('register')
  @ApiEnvelope(StatusDto, 'object', 202)
  async register(@Body() body: RegisterDto, @ReqMeta() meta: RequestMeta): Promise<StatusDto> {
    await this.accounts.register(body, meta);
    return ACCEPTED;
  }

  @Public()
  @AuthRateLimited()
  @Post('login')
  @ApiEnvelope(UserDto)
  async login(
    @Body() body: LoginDto,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UserDto> {
    const { user, tokens } = await this.accounts.login(body, meta);
    this.cookies.setTokens(res, tokens);
    this.cookies.setCsrf(res, this.csrf.createNonce());
    const { id, email, displayName, emailVerified } = user;
    return { id, email, displayName, emailVerified };
  }

  @Public()
  @Get('registration')
  @ApiEnvelope(RegistrationStatusDto)
  async registration(): Promise<RegistrationStatusDto> {
    const { selfRegistration } = await this.settings.get();
    return { selfRegistration };
  }

  /** POST, so that the secret token does not end up in addresses and logs. */
  @Public()
  @AuthRateLimited()
  @Post('invitations/preview')
  @ApiEnvelope(InvitationPreviewDto)
  previewInvitation(@Body() body: TokenDto): Promise<InvitationPreviewDto> {
    return this.accounts.previewInvitation(body.token);
  }

  @Public()
  @AuthRateLimited()
  @Post('invitations/accept')
  @ApiEnvelope(UserDto, 'object', 201)
  async acceptInvitation(
    @Body() body: AcceptAsNewUserDto,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UserDto> {
    const { user, tokens } = await this.accounts.acceptInvitationAsNewUser(body, meta);
    this.cookies.setTokens(res, tokens);
    this.cookies.setCsrf(res, this.csrf.createNonce());
    const { id, email, displayName, emailVerified } = user;
    return { id, email, displayName, emailVerified };
  }

  @Public()
  @Post('refresh')
  @ApiEnvelope(StatusDto)
  async refresh(
    @Req() req: AppRequest,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StatusDto> {
    try {
      this.cookies.setTokens(
        res,
        await this.sessions.refresh(this.cookies.read(req, 'refresh'), meta),
      );
    } catch (error) {
      this.cookies.clearTokens(res);
      throw error;
    }
    return OK;
  }

  @Public()
  @Post('logout')
  @ApiEnvelope(StatusDto)
  async logout(
    @Req() req: AppRequest,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StatusDto> {
    await this.sessions.logout(this.cookies.read(req, 'refresh'), meta);
    this.cookies.clearTokens(res);
    return OK;
  }

  @Authenticated()
  @Get('me')
  @Header('Cache-Control', 'no-store')
  @ApiEnvelope(MeDto)
  async me(@CurrentUser() auth: AuthContext): Promise<MeDto> {
    const user = await this.users.findById(auth.userId);
    if (!user) throw unauthenticated();
    const { id, email, displayName, emailVerified } = user;
    return {
      user: { id, email, displayName, emailVerified },
      tenant: auth.tenant && {
        tenantId: auth.tenant.scope.tenantId,
        isOwner: auth.tenant.isOwner,
        permissions: [...auth.tenant.permissions],
        locations: [...auth.tenant.locations].map(([locationId, permissions]) => ({
          locationId,
          permissions: [...permissions],
        })),
      },
      platformPermissions: [...auth.platformPermissions],
    };
  }

  @Authenticated()
  @Post('tenant')
  @ApiEnvelope(StatusDto)
  async selectTenant(
    @Body() body: SelectTenantDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StatusDto> {
    const token = await this.sessions.selectTenant(
      auth.sessionId,
      auth.userId,
      body.tenantId,
      meta,
    );
    this.cookies.setAccess(res, token);
    return OK;
  }

  @Authenticated()
  @Get('sessions')
  @ApiEnvelope(SessionDto, 'array')
  async listSessions(@CurrentUser() auth: AuthContext): Promise<SessionDto[]> {
    const sessions = await this.sessions.list(auth.userId);
    return sessions.map(({ id, ip, userAgent, createdAt, lastUsedAt, expiresAt }) => ({
      id,
      current: id === auth.sessionId,
      ip,
      userAgent,
      createdAt,
      lastUsedAt,
      expiresAt,
    }));
  }

  @Authenticated()
  @Delete('sessions')
  @ApiEnvelope(StatusDto)
  async revokeAllSessions(
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StatusDto> {
    await this.sessions.revokeAll(auth.userId, meta);
    this.cookies.clearTokens(res);
    return OK;
  }

  @Authenticated()
  @Delete('sessions/:id')
  @ApiEnvelope(StatusDto)
  async revokeSession(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StatusDto> {
    await this.sessions.revoke(auth.userId, id, meta);
    return OK;
  }

  @Authenticated()
  @AuthRateLimited()
  @Post('email/verification')
  @ApiEnvelope(StatusDto, 'object', 202)
  async resendVerification(@CurrentUser() auth: AuthContext): Promise<StatusDto> {
    await this.accounts.resendVerification(auth.userId);
    return ACCEPTED;
  }

  @Authenticated()
  @AuthRateLimited()
  @Post('email/verify')
  @ApiEnvelope(StatusDto)
  async verifyEmail(
    @Body() body: TokenDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StatusDto> {
    await this.accounts.verifyEmail(auth.userId, body.token, meta);
    return OK;
  }

  @Public()
  @AuthRateLimited()
  @Post('password/forgot')
  @ApiEnvelope(StatusDto, 'object', 202)
  async forgotPassword(
    @Body() body: ForgotPasswordDto,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StatusDto> {
    await this.accounts.forgotPassword(body.email, meta);
    return ACCEPTED;
  }

  @Public()
  @AuthRateLimited()
  @Post('password/reset')
  @ApiEnvelope(StatusDto)
  async resetPassword(
    @Body() body: ResetPasswordDto,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StatusDto> {
    await this.accounts.resetPassword(body.token, body.newPassword, meta);
    return OK;
  }
}
