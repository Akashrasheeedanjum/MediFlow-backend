import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { securityConfig, type SecurityConfig } from '../../../config/namespaces/security.config';
import {
  TokenService,
  type AccessClaims,
  type RefreshClaims,
} from '../application/contracts/token-service';

const ISSUER = 'mediflow-api';
const ACCESS = 'mediflow-access';
const REFRESH = 'mediflow-refresh';
const ID = /^[a-f\d]{24}$/;
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);

@Injectable()
export class JwtTokenService extends TokenService {
  constructor(
    private readonly jwt: JwtService,
    @Inject(securityConfig.KEY) private readonly config: SecurityConfig,
  ) {
    super();
  }

  signAccess({ userId, sessionId, tenantId }: AccessClaims): Promise<string> {
    return this.jwt.signAsync(
      { sid: sessionId, tid: tenantId },
      {
        subject: userId,
        secret: this.config.accessSecret,
        algorithm: 'HS256',
        issuer: ISSUER,
        audience: ACCESS,
        expiresIn: Math.floor(this.config.accessTtlMs / 1_000),
      },
    );
  }

  async verifyAccess(token: string): Promise<AccessClaims | null> {
    const claims = await this.verify(token, this.config.accessSecret, ACCESS);
    if (!claims || !isId(claims.sub) || !isId(claims.sid)) return null;
    if (claims.tid !== null && !isId(claims.tid)) return null;
    return { userId: claims.sub, sessionId: claims.sid, tenantId: claims.tid };
  }

  signRefresh({ userId, sessionId }: RefreshClaims, expiresAt: Date): Promise<string> {
    return this.jwt.signAsync(
      // jti makes every rotation produce a different token.
      { sid: sessionId, jti: randomUUID(), exp: Math.floor(expiresAt.getTime() / 1_000) },
      {
        subject: userId,
        secret: this.config.refreshSecret,
        algorithm: 'HS256',
        issuer: ISSUER,
        audience: REFRESH,
      },
    );
  }

  async verifyRefresh(token: string): Promise<RefreshClaims | null> {
    const claims = await this.verify(token, this.config.refreshSecret, REFRESH);
    if (!claims || !isId(claims.sub) || !isId(claims.sid)) return null;
    return { userId: claims.sub, sessionId: claims.sid };
  }

  private async verify(token: string, secret: string, audience: string) {
    try {
      return await this.jwt.verifyAsync<Record<string, unknown>>(token, {
        secret,
        audience,
        issuer: ISSUER,
        algorithms: ['HS256'],
      });
    } catch {
      return null;
    }
  }
}
