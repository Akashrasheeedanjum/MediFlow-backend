import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import type { Stored } from '../../../../infrastructure/database/models/schema.util';
import { oid } from '../../../../infrastructure/database/repositories/mongo.util';
import {
  SessionRepository,
  type NewSession,
  type RevocationReason,
  type Session,
} from '../../domain/session';
import { SESSION_MODEL, type SessionRecord } from './session.schema';

const toSession = (input: unknown): Session | null => {
  const row = input as Stored<SessionRecord> | null;
  return (
    row && {
      id: row._id.toHexString(),
      userId: row.userId.toHexString(),
      activeTenantId: row.activeTenantId?.toHexString() ?? null,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      ip: row.ip,
      userAgent: row.userAgent,
    }
  );
};

const active = (now: Date) => ({ revokedAt: null, expiresAt: { $gt: now } });

@Injectable()
export class MongoSessionRepository extends SessionRepository {
  constructor(@InjectModel(SESSION_MODEL) private readonly sessions: Model<SessionRecord>) {
    super();
  }

  async create(session: NewSession): Promise<Session> {
    const [created] = await this.sessions.create([
      { ...session, userId: oid(session.userId), lastUsedAt: new Date() },
    ]);
    return toSession(created) as Session;
  }

  async findActive(id: string, now: Date) {
    return toSession(await this.sessions.findOne({ _id: oid(id), ...active(now) }).lean());
  }

  async listActive(userId: string, now: Date) {
    const rows = await this.sessions
      .find({ userId: oid(userId), ...active(now) })
      .sort({ lastUsedAt: -1 })
      .lean();
    return rows.map((row) => toSession(row) as Session);
  }

  async rotate(id: string, currentHash: string, nextHash: string, now: Date) {
    const row = await this.sessions
      .findOneAndUpdate(
        { _id: oid(id), tokenHash: currentHash, ...active(now) },
        { $set: { tokenHash: nextHash, lastUsedAt: now } },
        { returnDocument: 'after' },
      )
      .lean();
    return toSession(row);
  }

  async setActiveTenant(id: string, userId: string, tenantId: string | null, now: Date) {
    const row = await this.sessions
      .findOneAndUpdate(
        { _id: oid(id), userId: oid(userId), ...active(now) },
        { $set: { activeTenantId: tenantId ? new Types.ObjectId(tenantId) : null } },
        { returnDocument: 'after' },
      )
      .lean();
    return toSession(row);
  }

  async revoke(id: string, userId: string, reason: RevocationReason) {
    const result = await this.sessions.updateOne(
      { _id: oid(id), userId: oid(userId), revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
    );
    return result.modifiedCount === 1;
  }

  async revokeAll(userId: string, reason: RevocationReason) {
    await this.sessions.updateMany(
      { userId: oid(userId), revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
    );
  }
}
