import { describe, expect, it } from 'vitest';

import { MemberRemovedError } from '../../errors/members/member-removed.error.js';
import { RoleForbiddenError } from '../../errors/members/role-forbidden.error.js';
import { OwnershipTransferNotPendingError } from '../../errors/ownership-transfers/ownership-transfer-not-pending.error.js';
import { OwnershipTransferRecipientIneligibleError } from '../../errors/ownership-transfers/ownership-transfer-recipient-ineligible.error.js';
import type { Role } from '../../value-objects/members/role.value-object.js';
import { Member } from '../member/member.aggregate.js';
import { OwnershipTransfer } from './ownership-transfer.aggregate.js';

const ATELIER_NORD: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const REQUESTED: Date = new Date('2026-11-08T10:00:00Z');

/** A membership of Atelier Nord. */
function membership(id: string, userId: string, role: Role, removed: boolean = false): Member {
  return Member.restore({
    id,
    organizationId: ATELIER_NORD,
    userId,
    role,
    invitationId: null,
    joinedAt: new Date('2026-10-01T00:00:00Z'),
    removedAt: removed ? new Date('2026-11-01T00:00:00Z') : null,
    version: 3,
  });
}

const camille: Member = membership('member-camille', 'user-camille', 'owner');
const ines: Member = membership('member-ines', 'user-ines', 'admin');

/** Camille asks Inès to become the owner of Atelier Nord. */
function pending(): OwnershipTransfer {
  return OwnershipTransfer.restore({
    ...OwnershipTransfer.request(camille, ines, REQUESTED),
    id: '019a6f60-4e5f-7a6b-8c7d-9e0f1a2b3c51',
  });
}

describe('the transfer of ownership', () => {
  it('is pending 7 days from the request, then expired without an answer', () => {
    const transfer = pending();

    expect(transfer.snapshot).toMatchObject({
      fromMemberId: 'member-camille',
      toMemberId: 'member-ines',
      status: 'pending',
      expiresAt: new Date('2026-11-15T10:00:00Z'),
      version: 1,
    });
    expect(transfer.statusAt(new Date('2026-11-15T09:59:59.999Z'))).toBe('pending');
    expect(transfer.statusAt(new Date('2026-11-15T10:00:00Z'))).toBe('expired');
    expect(() => transfer.accept(new Date('2026-11-16T00:00:00Z'))).toThrow(
      OwnershipTransferNotPendingError,
    );
  });

  it('is asked by the owner of an admin or a member only', () => {
    expect(() => OwnershipTransfer.request(ines, camille, REQUESTED)).toThrow(RoleForbiddenError);
    for (const role of ['guest', 'owner'] as const) {
      expect(() =>
        OwnershipTransfer.request(camille, membership('member-x', 'user-x', role), REQUESTED),
      ).toThrow(OwnershipTransferRecipientIneligibleError);
    }
  });

  it('ends once, accepted, declined or cancelled, at version 2', () => {
    const answeredAt = new Date('2026-11-09T08:45:00Z');

    expect(pending().accept(answeredAt).snapshot).toMatchObject({
      status: 'accepted',
      answeredAt,
      version: 2,
    });
    expect(pending().decline(answeredAt).snapshot).toMatchObject({
      status: 'declined',
      reason: null,
    });
    const cancelled = pending().cancel('recipient-ineligible', answeredAt);
    expect(cancelled.snapshot).toMatchObject({
      status: 'cancelled',
      reason: 'recipient-ineligible',
    });
    expect(() => cancelled.accept(answeredAt)).toThrow(OwnershipTransferNotPendingError);
  });

  it('stores an expiry only once its days passed', () => {
    expect(() => pending().expire(new Date('2026-11-10T00:00:00Z'))).toThrow(
      OwnershipTransferNotPendingError,
    );
    expect(pending().expire(new Date('2026-11-16T00:00:00Z')).snapshot.status).toBe('expired');
  });

  it('moves the owner role between the two memberships, each by one version', () => {
    expect(ines.becomeOwner().snapshot).toMatchObject({ role: 'owner', version: 4 });
    expect(camille.handOverOwnership().snapshot).toMatchObject({ role: 'admin', version: 4 });
    expect(() => camille.becomeOwner()).toThrow(OwnershipTransferRecipientIneligibleError);
    expect(() => ines.handOverOwnership()).toThrow(RoleForbiddenError);
    expect(() => membership('m', 'u', 'member', true).becomeOwner()).toThrow(MemberRemovedError);
  });
});
