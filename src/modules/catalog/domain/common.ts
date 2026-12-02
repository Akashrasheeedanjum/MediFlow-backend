import { DomainError } from '../../../core/contracts/domain-error';

export type ActiveStatus = 'active' | 'inactive';

/** Comparison form of a name: trimmed, single spaces, lower case. "  Pain  Relief" is "pain relief". */
export const nameKey = (name: string): string =>
  name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');

/** A name as stored: trimmed, single spaces, case kept. */
export const cleanName = (name: string): string => name.trim().replace(/\s+/g, ' ');

export const invalid = (code: string, message: string, details?: unknown) =>
  new DomainError('validation', code, message, details);

/** A record cannot be deactivated or changed while other records depend on it. */
export const inUse = (code: string, message: string) => new DomainError('conflict', code, message);

/** Escapes text for a "contains" search, so that user input is never a pattern. */
export const literalPattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
