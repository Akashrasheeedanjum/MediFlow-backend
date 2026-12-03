import { Injectable, Logger } from '@nestjs/common';
import { conflict, DomainError } from '../../../core/contracts/domain-error';
import { Mailer, type MailMessage } from '../../../core/contracts/mailer';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { createOneTimeToken, hashToken } from '../../../core/security/one-time-token';
import { AuditLog } from '../../audit/domain/audit-log';
import { normalizeEmail, type User } from '../../identity/domain/entities/user';
import { UserRepository } from '../../identity/domain/repositories/user.repository';
import { PlatformSettingsService } from '../../platform/application/platform-settings.service';
import { InvitationAcceptanceService } from '../../tenancy/application/invitation-acceptance.service';
import { SessionRepository } from '../domain/session';
import type { ClientInfo } from './client-info';
import { PasswordHasher } from './contracts/password-hasher';
import { SessionService, type IssuedTokens } from './session.service';

const VERIFY_TTL_MS = 24 * 60 * 60 * 1_000;
const RESET_TTL_MS = 30 * 60 * 1_000;

const invalidToken = () =>
  new DomainError('validation', 'TOKEN_INVALID', 'The link is invalid or has expired');

@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);
  private decoyHash: Promise<string> | undefined;

  constructor(
    private readonly users: UserRepository,
    private readonly sessionStore: SessionRepository,
    private readonly sessions: SessionService,
    private readonly passwords: PasswordHasher,
    private readonly transactions: TransactionRunner,
    private readonly mailer: Mailer,
    private readonly audit: AuditLog,
    private readonly settings: PlatformSettingsService,
    private readonly acceptance: InvitationAcceptanceService,
  ) {}

  /** Behaves the same whether or not the email is taken, so it cannot be used to find accounts. */
  async register(
    input: { email: string; password: string; displayName: string },
    client: ClientInfo,
  ): Promise<void> {
    await this.settings.assertSelfRegistration();
    const passwordHash = await this.passwords.hash(input.password);
    const email = normalizeEmail(input.email);
    const user = await this.users.create({ email, passwordHash, displayName: input.displayName });
    if (!user) return this.deliver({ to: email, template: 'already-registered' });
    await this.record('auth.registered', user.id, client);
    await this.sendVerification(user);
  }

  async login(
    input: { email: string; password: string },
    client: ClientInfo,
  ): Promise<{ user: User; tokens: IssuedTokens }> {
    const found = await this.users.findCredentials(input.email);
    // Hash even for unknown emails, so that timing does not reveal which accounts exist.
    const hash = found?.passwordHash ?? (await this.getDecoyHash());
    const matches = await this.passwords.verify(hash, input.password);
    if (!found || !matches || found.user.status !== 'active') {
      await this.record('auth.login.failed', found?.user.id ?? null, client);
      throw new DomainError(
        'unauthenticated',
        'INVALID_CREDENTIALS',
        'The email or password is incorrect',
      );
    }
    const tokens = await this.sessions.start(found.user.id, client);
    await this.record('auth.login.succeeded', found.user.id, client);
    return { user: found.user, tokens };
  }

  async resendVerification(userId: string): Promise<void> {
    const user = await this.users.findById(userId);
    if (user && !user.emailVerified) await this.sendVerification(user);
  }

  /**
   * Needs the signed-in user as well as the token. Otherwise someone could register with another
   * person's address and have that person verify the account by following the link.
   */
  async verifyEmail(userId: string, token: string, client: ClientInfo): Promise<void> {
    const ok = await this.users.consumeVerificationToken(userId, hashToken(token), new Date());
    if (!ok) throw invalidToken();
    await this.record('auth.email.verified', userId, client);
  }

  async forgotPassword(email: string, client: ClientInfo): Promise<void> {
    const user = await this.users.findByEmail(email);
    if (user?.status !== 'active') return;
    const token = createOneTimeToken();
    const expiresAt = new Date(Date.now() + RESET_TTL_MS);
    await this.users.setResetToken(user.id, hashToken(token), expiresAt);
    await this.record('auth.password.reset-requested', user.id, client);
    await this.deliver({ to: user.email, template: 'reset-password', token, expiresAt });
  }

  async resetPassword(token: string, password: string, client: ClientInfo): Promise<void> {
    const passwordHash = await this.passwords.hash(password);
    await this.transactions.run(async () => {
      const user = await this.users.consumeResetToken(hashToken(token), passwordHash, new Date());
      if (!user) throw invalidToken();
      await this.sessionStore.revokeAll(user.id, 'password-reset');
      await this.record('auth.password.reset', user.id, client);
    });
  }

  async previewInvitation(token: string) {
    const { invitation, tenant } = await this.acceptance.preview(token);
    const accountExists = (await this.users.findByEmail(invitation.email)) !== null;
    return { companyName: tenant.name, email: invitation.email, accountExists };
  }

  /**
   * For invited people without an account. The secret token was sent to the address, so holding it
   * proves the address. An existing account must sign in instead.
   */
  async acceptInvitationAsNewUser(
    input: { token: string; password: string; displayName: string },
    client: ClientInfo,
  ): Promise<{ user: User; tokens: IssuedTokens }> {
    const { invitation } = await this.acceptance.preview(input.token);
    const passwordHash = await this.passwords.hash(input.password);
    const user = await this.transactions.run(async () => {
      const created = await this.users.create({
        email: invitation.email,
        passwordHash,
        displayName: input.displayName,
        emailVerified: true,
      });
      if (!created) throw conflict('ACCOUNT_EXISTS', 'Sign in to accept the invitation');
      const actor = {
        userId: created.id,
        email: created.email,
        emailVerified: true,
        isPlatformUser: false,
        requestId: client.requestId,
        ip: client.ip,
      };
      await this.acceptance.acceptInTransaction(input.token, actor);
      return created;
    });
    await this.record('auth.registered-by-invitation', user.id, client);
    return { user, tokens: await this.sessions.start(user.id, client) };
  }

  private async sendVerification(user: User): Promise<void> {
    const token = createOneTimeToken();
    const expiresAt = new Date(Date.now() + VERIFY_TTL_MS);
    await this.users.setVerificationToken(user.id, hashToken(token), expiresAt);
    await this.deliver({ to: user.email, template: 'verify-email', token, expiresAt });
  }

  /** Delivery problems must not change the response, which could reveal that an account exists. */
  private async deliver(message: MailMessage): Promise<void> {
    try {
      await this.mailer.send(message);
    } catch {
      this.logger.error(`Sending "${message.template}" failed`);
    }
  }

  private getDecoyHash(): Promise<string> {
    this.decoyHash ??= this.passwords.hash(createOneTimeToken());
    return this.decoyHash;
  }

  private record(action: string, userId: string | null, client: ClientInfo): Promise<void> {
    return this.audit.recordPlatform({
      action,
      actorId: userId,
      targetType: 'user',
      targetId: userId,
      requestId: client.requestId,
      ip: client.ip,
    });
  }
}
