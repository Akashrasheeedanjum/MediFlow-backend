export interface AccessClaims {
  userId: string;
  sessionId: string;
  tenantId: string | null;
}

export interface RefreshClaims {
  userId: string;
  sessionId: string;
}

export abstract class TokenService {
  abstract signAccess(claims: AccessClaims): Promise<string>;
  abstract verifyAccess(token: string): Promise<AccessClaims | null>;
  abstract signRefresh(claims: RefreshClaims, expiresAt: Date): Promise<string>;
  abstract verifyRefresh(token: string): Promise<RefreshClaims | null>;
}
