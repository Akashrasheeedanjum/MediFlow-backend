import { assertOwnKey, createObjectKey } from '../../src/infrastructure/storage/object-key';
import { linkFor } from '../../src/infrastructure/messaging/mail/mail-link';
import { issueTenantScope } from '../../src/core/tenancy/tenant-scope';

const a = issueTenantScope('a'.repeat(24));
const b = issueTenantScope('b'.repeat(24));

describe('object keys', () => {
  it('start with the company of the scope and never repeat', () => {
    const key = createObjectKey(a);
    expect(key.startsWith(a.tenantId + '/')).toBe(true);
    expect(createObjectKey(a)).not.toBe(key);
    expect(() => assertOwnKey(a, key)).not.toThrow();
  });

  it('are refused for other companies', () => {
    expect(() => assertOwnKey(b, createObjectKey(a))).toThrow('not found');
  });

  it.each(['', '/', a.tenantId, a.tenantId + '/../x', a.tenantId + '/x/y', '../' + a.tenantId])(
    'refuses %s',
    (key) => expect(() => assertOwnKey(a, key)).toThrow('not found'),
  );

  it('need a verified scope', () => {
    expect(() => createObjectKey({ tenantId: a.tenantId })).toThrow('verified');
  });
});

describe('mail links', () => {
  it('lead to the web application and encode the token', () => {
    expect(linkFor('https://app.test', { to: 'x', template: 'reset-password', token: 'a&b' })).toBe(
      'https://app.test/reset-password?token=a%26b',
    );
  });
});
