import { describe, expect, it } from 'vitest';

import { OrganizationDeletionConfirmationMismatchError } from '../../errors/organization-deletions/organization-deletion-confirmation-mismatch.error.js';
import { OrganizationDeletionNotPendingError } from '../../errors/organization-deletions/organization-deletion-not-pending.error.js';
import { OrganizationLifecycleError } from '../../errors/organization-deletions/organization-lifecycle.error.js';
import { RoleForbiddenError } from '../../errors/members/role-forbidden.error.js';
import type { Role } from '../../value-objects/members/role.value-object.js';
import { Member } from '../member/member.aggregate.js';
import { Organization } from '../organization/organization.aggregate.js';
import { OrganizationDeletion } from './organization-deletion.aggregate.js';

const ATELIER_NORD: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const CAMILLE: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';
const SCHEDULED: Date = new Date('2026-12-02T10:00:00Z');
const DELETE_AT: Date = new Date('2027-01-01T10:00:00Z');

/** A membership of Atelier Nord. */
function membership(userId: string, role: Role): Member {
  return Member.restore({
    id: `member-${role}`,
    organizationId: ATELIER_NORD,
    userId,
    role,
    invitationId: null,
    joinedAt: new Date('2026-10-01T00:00:00Z'),
    removedAt: null,
    version: 1,
  });
}

/** Atelier Nord, owned by Camille Martin, at version 4. */
function atelierNord(): Organization {
  return Organization.restore({
    id: ATELIER_NORD,
    name: 'Atelier Nord',
    slug: 'atelier-nord',
    description: null,
    website: null,
    defaultLanguage: 'fr',
    plan: 'free',
    teamSize: '6-20',
    primaryUse: 'other',
    ownerUserId: CAMILLE,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    version: 4,
    lifecycle: 'active',
    deletionSequence: 0,
    apiTokenGeneration: 0,
  });
}

/** Camille schedules the deletion of Atelier Nord. */
function pending(): OrganizationDeletion {
  return OrganizationDeletion.restore({
    ...OrganizationDeletion.schedule(membership(CAMILLE, 'owner'), SCHEDULED),
    id: '019a7a10-2b3c-7d4e-8f5a-6b7c8d9e0f11',
  });
}

describe('the deletion of an organization', () => {
  it('is scheduled by the owner only, 30 days later', () => {
    expect(pending().snapshot).toMatchObject({
      organizationId: ATELIER_NORD,
      ownerUserId: CAMILLE,
      status: 'pending',
      deleteAt: DELETE_AT,
      endedAt: null,
    });
    expect(() =>
      OrganizationDeletion.schedule(
        membership('019a5f3c-0000-7000-8000-000000000001', 'admin'),
        SCHEDULED,
      ),
    ).toThrow(RoleForbiddenError);
  });

  it('is cancelled by its owner before deleteAt, never after', () => {
    const justBefore: Date = new Date(DELETE_AT.getTime() - 1);
    expect(pending().cancel(CAMILLE.toUpperCase(), justBefore).snapshot).toMatchObject({
      status: 'cancelled',
      endedAt: justBefore,
    });
    expect(() => pending().cancel(CAMILLE, DELETE_AT)).toThrow(OrganizationDeletionNotPendingError);
    expect(() => pending().cancel('019a5f3c-0000-7000-8000-000000000002', justBefore)).toThrow(
      OrganizationDeletionNotPendingError,
    );
    const cancelled: OrganizationDeletion = pending().cancel(CAMILLE, justBefore);
    expect(() => cancelled.cancel(CAMILLE, justBefore)).toThrow(
      OrganizationDeletionNotPendingError,
    );
  });

  it('is carried out from deleteAt on, once', () => {
    expect(() => pending().complete(new Date(DELETE_AT.getTime() - 1))).toThrow(
      OrganizationDeletionNotPendingError,
    );
    const completed: OrganizationDeletion = pending().complete(DELETE_AT);
    expect(completed.snapshot).toMatchObject({ status: 'completed', endedAt: DELETE_AT });
    expect(() => completed.complete(DELETE_AT)).toThrow(OrganizationDeletionNotPendingError);
    expect(completed.isCancellableAt(SCHEDULED)).toBe(false);
  });
});

describe('the deletion state of the organization', () => {
  it('requires the exact name, surrounding white space aside', () => {
    expect(() => {
      atelierNord().assertDeletionConfirmed('  Atelier Nord ');
    }).not.toThrow();
    expect(() => {
      atelierNord().assertDeletionConfirmed('atelier nord');
    }).toThrow(OrganizationDeletionConfirmationMismatchError);
  });

  it('moves the version and the deletion sequence at each transition', () => {
    const scheduled: Organization = atelierNord().scheduleDeletion();
    expect(scheduled.snapshot).toMatchObject({
      lifecycle: 'deletion-scheduled',
      version: 5,
      deletionSequence: 1,
      apiTokenGeneration: 0,
    });
    expect(scheduled.isActive()).toBe(false);
    expect(() => scheduled.scheduleDeletion()).toThrow(OrganizationLifecycleError);

    const restored: Organization = scheduled.cancelDeletion();
    expect(restored.snapshot).toMatchObject({
      lifecycle: 'active',
      version: 6,
      deletionSequence: 2,
      apiTokenGeneration: 1,
    });
    expect(() => restored.cancelDeletion()).toThrow(OrganizationLifecycleError);

    const deleted: Organization = restored.scheduleDeletion().completeDeletion();
    expect(deleted.snapshot).toMatchObject({
      lifecycle: 'deleted',
      version: 8,
      deletionSequence: 4,
      apiTokenGeneration: 1,
    });
    expect(() => deleted.cancelDeletion()).toThrow(OrganizationLifecycleError);
  });
});
