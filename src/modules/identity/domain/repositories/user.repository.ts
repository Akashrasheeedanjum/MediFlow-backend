import type { NewUser, User } from '../entities/user';

/** Password hashes leave this contract only through findCredentials. */
export abstract class UserRepository {
  /** Returns null when the email is already taken. */
  abstract create(user: NewUser): Promise<User | null>;
  abstract findById(id: string): Promise<User | null>;
  abstract findByIds(ids: readonly string[]): Promise<User[]>;
  abstract findByEmail(email: string): Promise<User | null>;
  abstract findCredentials(email: string): Promise<{ user: User; passwordHash: string } | null>;
  abstract setVerificationToken(id: string, tokenHash: string, expiresAt: Date): Promise<void>;
  /** Single use: true for one caller only. */
  abstract consumeVerificationToken(id: string, tokenHash: string, now: Date): Promise<boolean>;
  abstract setResetToken(id: string, tokenHash: string, expiresAt: Date): Promise<void>;
  /** Single use. Also marks the email verified, because the token was delivered to it. */
  abstract consumeResetToken(
    tokenHash: string,
    passwordHash: string,
    now: Date,
  ): Promise<User | null>;
  abstract addPlatformRole(id: string, roleId: string): Promise<void>;
}
