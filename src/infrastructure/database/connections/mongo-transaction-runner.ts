import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';

@Injectable()
export class MongoTransactionRunner extends TransactionRunner {
  constructor(@InjectConnection() private readonly connection: Connection) {
    super();
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    let result: T | undefined;
    await this.connection.transaction(
      async () => {
        result = await work();
      },
      { readConcern: 'snapshot', writeConcern: { w: 'majority' } },
    );
    return result as T;
  }
}
