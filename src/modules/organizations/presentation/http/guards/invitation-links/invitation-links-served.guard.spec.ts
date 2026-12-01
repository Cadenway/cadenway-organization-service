import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { CheckInvitationLinksServed } from '../../../../application/use-cases/queries/invitation-links/check-invitation-links-served/check-invitation-links-served.use-case.js';
import { InvitationLinksServedGuard } from './invitation-links-served.guard.js';

describe('the invitation links served guard', () => {
  it('lets the routes through on a replica with the key of the tokens', () => {
    expect(new InvitationLinksServedGuard(new CheckInvitationLinksServed(true)).canActivate()).toBe(
      true,
    );
  });

  it('answers the 404 of a route the release does not serve without the key', () => {
    expect(() =>
      new InvitationLinksServedGuard(new CheckInvitationLinksServed(false)).canActivate(),
    ).toThrow(NotFoundException);
  });
});
