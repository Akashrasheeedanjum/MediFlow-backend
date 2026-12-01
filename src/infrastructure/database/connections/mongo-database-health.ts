import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ConnectionStates, type Connection } from 'mongoose';
import { DatabaseHealth } from '../../../core/contracts/database-health';

@Injectable()
export class MongoDatabaseHealth extends DatabaseHealth {
  constructor(@InjectConnection() private readonly connection: Connection) {
    super();
  }

  async isHealthy(): Promise<boolean> {
    if (this.connection.readyState !== ConnectionStates.connected) return false;
    try {
      await this.connection.db?.command({ ping: 1 }, { timeoutMS: 2_000 });
      return true;
    } catch {
      return false;
    }
  }
}
