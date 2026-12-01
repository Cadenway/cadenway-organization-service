import { describe, expect, it } from 'vitest';

import { InvitationLinkDomainMismatchError } from '../../errors/invitation-links/invitation-link-domain-mismatch.error.js';
import { InvitationLinkExpiredError } from '../../errors/invitation-links/invitation-link-expired.error.js';
import { isWellFormedInvitationLinkToken } from '../../policies/invitation-links/invitation-link-token.policy.js';
import { EmailAddress } from '../../value-objects/email/email-address.value-object.js';
import { InvitationLink } from './invitation-link.aggregate.js';

const ATELIER_NORD: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const CAMILLE: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';
const INES: string = '019a5f3c-9e1f-7b2a-8c3d-4e5f6a7b8c31';
const CREATED: Date = new Date('2026-11-08T09:30:00Z');

/** The link of Atelier Nord in the mockup: member, 7 days, kept to ateliernord.fr. */
function atelierNordLink(): InvitationLink {
  return InvitationLink.restore({
    ...InvitationLink.issue(
      ATELIER_NORD,
      { role: 'member', validityDays: 7, allowedEmailDomain: 'AtelierNord.fr' },
      CAMILLE,
      CREATED,
    ),
    id: '019a6f40-2c3d-7e4f-8a5b-6c7d8e9f0a31',
  });
}

describe('the invitation link', () => {
  it('works for its number of days from its creation, with its domain in lowercase', () => {
    const link = atelierNordLink();

    expect(link.snapshot).toMatchObject({
      role: 'member',
      validityDays: 7,
      allowedEmailDomain: 'ateliernord.fr',
      expiresAt: new Date('2026-11-15T09:30:00Z'),
    });
    expect(link.statusAt(new Date('2026-11-15T09:29:59.999Z'))).toBe('active');
    expect(link.statusAt(new Date('2026-11-15T09:30:00Z'))).toBe('expired');
  });

  it('refuses a use once expired, with when it expired', () => {
    expect(() => {
      atelierNordLink().assertWorksAt(new Date('2026-11-16T00:00:00Z'));
    }).toThrow(InvitationLinkExpiredError);
    try {
      atelierNordLink().assertWorksAt(new Date('2026-11-16T00:00:00Z'));
    } catch (error) {
      expect(error).toMatchObject({ expiresAt: new Date('2026-11-15T09:30:00Z') });
    }
  });

  it('keeps its role, domain and days on regeneration, which start again from then', () => {
    const regenerated = atelierNordLink().regenerate(INES, new Date('2026-11-20T08:00:00Z'));

    expect(regenerated).toEqual({
      organizationId: ATELIER_NORD,
      role: 'member',
      validityDays: 7,
      allowedEmailDomain: 'ateliernord.fr',
      createdByUserId: INES,
      createdAt: new Date('2026-11-20T08:00:00Z'),
      expiresAt: new Date('2026-11-27T08:00:00Z'),
    });
  });

  it('admits an address at its domain without regard to case, never a subdomain', () => {
    const link = atelierNordLink();

    expect(() => {
      link.assertAdmits(EmailAddress.parse('Marc.Roux@ATELIERNORD.fr'));
    }).not.toThrow();
    for (const email of ['marc@lyon.ateliernord.fr', 'marc@lumen.coop']) {
      expect(() => {
        link.assertAdmits(EmailAddress.parse(email));
      }).toThrow(InvitationLinkDomainMismatchError);
    }
    expect(() => {
      link.assertAdmits(null);
    }).toThrow(InvitationLinkDomainMismatchError);
  });

  it('admits anybody, without an address too, when kept to no domain', () => {
    const open = InvitationLink.restore({
      ...InvitationLink.issue(
        ATELIER_NORD,
        { role: 'member', validityDays: 1, allowedEmailDomain: null },
        CAMILLE,
        CREATED,
      ),
      id: '019a6f40-2c3d-7e4f-8a5b-6c7d8e9f0a32',
    });

    expect(() => {
      open.assertAdmits(null);
    }).not.toThrow();
    expect(open.snapshot.expiresAt).toEqual(new Date('2026-11-09T09:30:00Z'));
  });

  it('compares only tokens of the form it issues', () => {
    expect(isWellFormedInvitationLinkToken('ExampleOnlyInvitationLinkToken0000')).toBe(true);
    expect(isWellFormedInvitationLinkToken('a'.repeat(21))).toBe(false);
    expect(isWellFormedInvitationLinkToken('a'.repeat(65))).toBe(false);
    expect(isWellFormedInvitationLinkToken('')).toBe(false);
    expect(isWellFormedInvitationLinkToken('ExampleOnlyInvitation/LinkToken0000')).toBe(false);
  });
});
