import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { CheckOrganizationDeletionsServed } from '../../../../application/use-cases/queries/organization-deletions/check-organization-deletions-served/check-organization-deletions-served.use-case.js';
import { OrganizationDeletionsServedGuard } from './organization-deletions-served.guard.js';

describe('the organization deletions served guard', () => {
  it('lets the routes through once the deletion is enabled', () => {
    expect(
      new OrganizationDeletionsServedGuard(
        new CheckOrganizationDeletionsServed(true),
      ).canActivate(),
    ).toBe(true);
  });

  it('answers the 404 of a route the release does not serve while it is off', () => {
    expect(() =>
      new OrganizationDeletionsServedGuard(
        new CheckOrganizationDeletionsServed(false),
      ).canActivate(),
    ).toThrow(NotFoundException);
  });
});
