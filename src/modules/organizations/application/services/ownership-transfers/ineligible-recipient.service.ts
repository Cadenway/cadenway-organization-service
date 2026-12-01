import type { Member } from '../../../domain/aggregates/member/member.aggregate.js';
import type { OwnershipTransfer } from '../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { TransferEventActor } from '../../models/ownership-transfers/transfer-event-actor.model.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';

/**
 * Function followTransferRecipient
 *
 * @description
 * In the transaction that changes or removes a membership, applies that change to the pending
 * transfer of its organization proposed to it (`openapi/internal/organization-service.yaml`,
 * "Transfer of ownership"):
 *
 * - removed or made a guest: the transfer is cancelled, with
 *   `organization.ownership-transfer-cancelled.v1` (`reason: recipient-ineligible`) and the
 *   `ownership-transfer.cancelled` audit entry, with the actor of the change, or the system for a
 *   deleted account;
 * - made an admin or a member: the contract keeps the transfer, which follows the new version of
 *   the membership (`followRecipient`), so that only a change this release did not follow makes it
 *   unacceptable.
 *
 * A transfer already expired ends without an event and stays as stored. Its lock is taken after the
 * membership's, the order of the acceptance.
 *
 * @param {OrganizationsStore} store - The store of the transaction of the change.
 * @param {Member} member - The membership after its change or its removal.
 * @param {TransferEventActor} actor - Who changed it.
 * @param {string | null} clientAddress - The client address of the request, for the audit log.
 * @param {Date} now - When it changed.
 * @returns {Promise<void>} Resolves once applied, or at once without such a transfer.
 */
export async function followTransferRecipient(
  store: OrganizationsStore,
  member: Member,
  actor: TransferEventActor,
  clientAddress: string | null,
  now: Date,
): Promise<void> {
  const organizationId: string = member.snapshot.organizationId;
  const pending: OwnershipTransfer | null =
    await store.ownershipTransfers.findPendingOfRecipientForUpdate(organizationId, member.id);
  if (pending?.isPendingAt(now) !== true) {
    return;
  }
  if (member.snapshot.removedAt === null && member.role !== 'guest') {
    await store.ownershipTransfers.saveRecipientVersion(pending.followRecipient(member));
    return;
  }
  const cancelled: OwnershipTransfer = pending.cancel('recipient-ineligible', now);
  await store.ownershipTransfers.update(cancelled);
  await store.events.ownershipTransferCancelled(cancelled, actor);
  await store.audit.record({
    organizationId,
    action: 'ownership-transfer.cancelled',
    actor,
    target: { type: 'member', id: member.id },
    ipAddress: actor.type === 'user' ? clientAddress : null,
    details: { reason: 'recipient-ineligible' },
  });
}
