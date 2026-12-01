import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { Stored } from '../../../../infrastructure/database/models/schema.util';
import { isDuplicateKey, oid } from '../../../../infrastructure/database/repositories/mongo.util';
import { normalizeEmail, type NewUser, type User } from '../../domain/entities/user';
import { UserRepository } from '../../domain/repositories/user.repository';
import { USER_MODEL, type UserRecord } from './user.schema';

const toUser = (row: Stored<UserRecord>): User => ({
  id: row._id.toHexString(),
  email: row.email,
  displayName: row.displayName,
  status: row.status,
  emailVerified: row.emailVerifiedAt !== null,
  platformRoleIds: row.platformRoleIds.map((id) => id.toHexString()),
});

@Injectable()
export class MongoUserRepository extends UserRepository {
  constructor(@InjectModel(USER_MODEL) private readonly users: Model<UserRecord>) {
    super();
  }

  async create(user: NewUser): Promise<User | null> {
    try {
      const { displayName, passwordHash, emailVerified } = user;
      const values = {
        email: normalizeEmail(user.email),
        displayName,
        passwordHash,
        emailVerifiedAt: emailVerified ? new Date() : null,
      };
      const [created] = await this.users.create([values]);
      return toUser(created!.toObject() as unknown as Stored<UserRecord>);
    } catch (error) {
      if (isDuplicateKey(error)) return null;
      throw error;
    }
  }

  async findById(id: string): Promise<User | null> {
    const row = await this.users.findOne({ _id: oid(id) }).lean();
    return row ? toUser(row as unknown as Stored<UserRecord>) : null;
  }

  async findByIds(ids: readonly string[]): Promise<User[]> {
    const rows = await this.users.find({ _id: { $in: ids.map(oid) } }).lean();
    return rows.map((row) => toUser(row as unknown as Stored<UserRecord>));
  }

  async findByEmail(email: string): Promise<User | null> {
    const row = await this.users.findOne({ email: normalizeEmail(email) }).lean();
    return row ? toUser(row as unknown as Stored<UserRecord>) : null;
  }

  async findCredentials(email: string) {
    const row = await this.users
      .findOne({ email: normalizeEmail(email) })
      .select('+passwordHash')
      .lean();
    if (!row) return null;
    const stored = row as unknown as Stored<UserRecord>;
    return { user: toUser(stored), passwordHash: stored.passwordHash };
  }

  async setVerificationToken(id: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await this.users.updateOne(
      { _id: oid(id) },
      { $set: { emailVerification: { tokenHash, expiresAt } } },
    );
  }

  async consumeVerificationToken(id: string, tokenHash: string, now: Date): Promise<boolean> {
    const result = await this.users.updateOne(
      {
        _id: oid(id),
        'emailVerification.tokenHash': tokenHash,
        'emailVerification.expiresAt': { $gt: now },
      },
      { $set: { emailVerifiedAt: now }, $unset: { emailVerification: 1 } },
    );
    return result.modifiedCount === 1;
  }

  async setResetToken(id: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await this.users.updateOne(
      { _id: oid(id) },
      { $set: { passwordReset: { tokenHash, expiresAt } } },
    );
  }

  async consumeResetToken(tokenHash: string, passwordHash: string, now: Date) {
    const row = await this.users
      .findOneAndUpdate(
        {
          status: 'active',
          'passwordReset.tokenHash': tokenHash,
          'passwordReset.expiresAt': { $gt: now },
        },
        {
          $set: { passwordHash, emailVerifiedAt: now },
          $unset: { passwordReset: 1, emailVerification: 1 },
        },
        { returnDocument: 'after' },
      )
      .lean();
    return row ? toUser(row as unknown as Stored<UserRecord>) : null;
  }

  async addPlatformRole(id: string, roleId: string): Promise<void> {
    await this.users.updateOne({ _id: oid(id) }, { $addToSet: { platformRoleIds: oid(roleId) } });
  }
}
