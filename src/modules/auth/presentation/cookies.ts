import type { CookieOptions, Response } from 'express';
import { Inject, Injectable } from '@nestjs/common';
import { apiBasePath } from '../../../api/versioning/api-path';
import { appConfig, type AppConfig } from '../../../config/namespaces/app.config';
import { securityConfig, type SecurityConfig } from '../../../config/namespaces/security.config';
import type { AppRequest } from '../../../common/types/authenticated-request';
import type { IssuedTokens } from '../application/session.service';

type CookieName = 'access' | 'refresh' | 'csrf';

/**
 * SameSite=Lax works for an API and a web app on the same site, for example localhost:3000 and
 * localhost:4000, or app.example.com and api.example.com.
 */
@Injectable()
export class AuthCookies {
  constructor(
    @Inject(appConfig.KEY) private readonly app: AppConfig,
    @Inject(securityConfig.KEY) private readonly security: SecurityConfig,
  ) {}

  read(request: AppRequest, name: CookieName): string | undefined {
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const value = cookies?.[this.nameOf(name)];
    return typeof value === 'string' ? value : undefined;
  }

  setTokens(response: Response, tokens: IssuedTokens): void {
    this.setAccess(response, tokens.accessToken);
    response.cookie(this.nameOf('refresh'), tokens.refreshToken, {
      ...this.options('refresh'),
      expires: tokens.refreshExpiresAt,
    });
  }

  setAccess(response: Response, accessToken: string): void {
    response.cookie(this.nameOf('access'), accessToken, {
      ...this.options('access'),
      maxAge: this.security.accessTtlMs,
    });
  }

  setCsrf(response: Response, nonce: string): void {
    response.cookie(this.nameOf('csrf'), nonce, this.options('csrf'));
  }

  clearTokens(response: Response): void {
    response.clearCookie(this.nameOf('access'), this.options('access'));
    response.clearCookie(this.nameOf('refresh'), this.options('refresh'));
  }

  /** Browsers refuse __Host- cookies set by sibling subdomains, so these cannot be planted. */
  private nameOf(name: CookieName): string {
    if (!this.app.isProduction) return `mf_${name}`;
    return name === 'refresh' ? '__Secure-mf_refresh' : `__Host-mf_${name}`;
  }

  private options(name: CookieName): CookieOptions {
    return {
      httpOnly: true,
      secure: this.app.isProduction,
      sameSite: 'lax',
      path: name === 'refresh' ? `/${apiBasePath(this.app)}/auth` : '/',
    };
  }
}
