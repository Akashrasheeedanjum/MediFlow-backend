export type ErrorKind =
  'validation' | 'unauthenticated' | 'forbidden' | 'not-found' | 'conflict' | 'unavailable';

/** Expected failure. The message is safe to show to API clients. */
export class DomainError extends Error {
  constructor(
    readonly kind: ErrorKind,
    readonly code: string,
    message: string,
    /** Safe to show, like the message. For example, which fields failed and why. */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const notFound = (what: string) =>
  new DomainError('not-found', 'NOT_FOUND', `${what} not found`);
export const forbidden = (code: string, message: string) =>
  new DomainError('forbidden', code, message);
export const conflict = (code: string, message: string) =>
  new DomainError('conflict', code, message);
export const unauthenticated = (message = 'Authentication is required') =>
  new DomainError('unauthenticated', 'UNAUTHENTICATED', message);
