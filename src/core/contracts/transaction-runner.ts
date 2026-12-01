/**
 * Runs work in one database transaction. The work may be retried on transient conflicts, so it
 * must not have side effects outside the database (no email, no HTTP calls).
 */
export abstract class TransactionRunner {
  abstract run<T>(work: () => Promise<T>): Promise<T>;
}
