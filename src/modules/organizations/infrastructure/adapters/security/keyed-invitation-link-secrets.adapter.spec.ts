import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { isWellFormedInvitationLinkToken } from '../../../domain/policies/invitation-links/invitation-link-token.policy.js';
import { KeyedInvitationLinkSecrets } from './keyed-invitation-link-secrets.adapter.js';

const SECRET: string = randomBytes(32).toString('base64url');

describe('the keyed invitation link secrets', () => {
  it('issues tokens of 256 bits in the form of the contract, each with a new digest', () => {
    const secrets = new KeyedInvitationLinkSecrets(SECRET);
    const first = secrets.issue();
    const second = secrets.issue();

    expect(first.token).toHaveLength(43);
    expect(isWellFormedInvitationLinkToken(first.token)).toBe(true);
    expect(first.digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(second.token).not.toBe(first.token);
    expect(secrets.digestOf(first.token)).toBe(first.digest);
    expect(first.sealedToken).not.toContain(first.token);
    expect(secrets.open(first.sealedToken)).toBe(first.token);
  });

  it('gives the same token the same digest on every replica, and another key another one', () => {
    const token: string = 'ExampleOnlyInvitationLinkToken0000';

    expect(new KeyedInvitationLinkSecrets(SECRET).digestOf(token)).toBe(
      new KeyedInvitationLinkSecrets(SECRET).digestOf(token),
    );
    expect(
      new KeyedInvitationLinkSecrets(randomBytes(32).toString('base64url')).digestOf(token),
    ).not.toBe(new KeyedInvitationLinkSecrets(SECRET).digestOf(token));
  });

  it('refuses a sealed value that was altered or sealed with another key', () => {
    const secrets = new KeyedInvitationLinkSecrets(SECRET);
    const sealed: string = secrets.seal('{"token":"ExampleOnlyInvitationLinkToken0000"}');
    const [prefix, iv, body] = sealed.split('.');
    const altered: string = `${prefix ?? ''}.${iv ?? ''}.${(body ?? '').slice(0, -2)}AA`;

    expect(() => secrets.open(altered)).toThrow();
    expect(() =>
      new KeyedInvitationLinkSecrets(randomBytes(32).toString('base64url')).open(sealed),
    ).toThrow();
    expect(() => secrets.open('plain text')).toThrow();
  });

  it('refuses a key that is not 32 bytes', () => {
    expect(() => new KeyedInvitationLinkSecrets(randomBytes(16).toString('base64url'))).toThrow();
  });
});
