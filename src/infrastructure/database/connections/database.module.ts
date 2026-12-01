import { Global, Logger, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import mongoose, { type Connection } from 'mongoose';
import { databaseConfig, type DatabaseConfig } from '../../../config/namespaces/database.config';
import { DatabaseHealth } from '../../../core/contracts/database-health';
import { TransactionRunner } from '../../../core/contracts/transaction-runner';
import { MongoDatabaseHealth } from './mongo-database-health';
import { MongoTransactionRunner } from './mongo-transaction-runner';

// Queries made inside connection.transaction() join it without passing a session around.
mongoose.set('transactionAsyncLocalStorage', true);
// An unknown filter field must fail. Dropping it silently would widen the query.
mongoose.set('strictQuery', 'throw');

const logger = new Logger('Database');

function observe(connection: Connection): Connection {
  connection.on('connected', () => logger.log('MongoDB connected'));
  connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  connection.on('reconnected', () => logger.log('MongoDB reconnected'));
  // The message may contain the connection string, so only the error type is logged.
  connection.on('error', (error: Error) => logger.error(`MongoDB error: ${error.name}`));
  return connection;
}

@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [databaseConfig.KEY],
      useFactory: (config: DatabaseConfig) => ({
        uri: config.uri,
        // Indexes and collections are managed by migrations only.
        autoIndex: false,
        autoCreate: false,
        retryAttempts: 3,
        retryDelay: 2_000,
        verboseRetryLog: false,
        serverSelectionTimeoutMS: 10_000,
        maxPoolSize: 20,
        connectionFactory: observe,
        connectionErrorFactory: (error: Error) =>
          Object.assign(new Error(`MongoDB connection failed: ${error.name}`), {
            name: 'MongoConnectionFailed',
          }),
      }),
    }),
  ],
  providers: [
    { provide: TransactionRunner, useClass: MongoTransactionRunner },
    { provide: DatabaseHealth, useClass: MongoDatabaseHealth },
  ],
  exports: [TransactionRunner, DatabaseHealth],
})
export class DatabaseModule {}
