import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { securityConfig, type SecurityConfig } from '../../../../config/namespaces/security.config';
import type { AppRequest } from '../../../../common/types/authenticated-request';
import { forbidden } from '../../../../core/contracts/domain-error';
import { AuthCookies } from '../cookies';
import { CsrfService } from '../csrf.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Covers every unsafe request, including login, so that nobody can be logged in by a third party. */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly csrf: CsrfService,
    private readonly cookies: AuthCookies,
    @Inject(securityConfig.KEY) private readonly config: SecurityConfig,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AppRequest>();
    if (SAFE_METHODS.has(request.method)) return true;

    const { origin } = request.headers;
    const originAllowed = origin === undefined || this.config.corsOrigins.includes(origin);
    const nonce = this.cookies.read(request, 'csrf');
    if (!originAllowed || !this.csrf.isValid(nonce, request.headers['x-csrf-token'])) {
      throw forbidden('CSRF_FAILED', 'The CSRF check failed');
    }
    return true;
  }
}
