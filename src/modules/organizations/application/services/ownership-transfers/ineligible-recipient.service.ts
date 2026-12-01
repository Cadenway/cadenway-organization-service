import type { Member } from '../../../domain/aggregates/member/member.aggregate.js';
import type { OwnershipTransfer } from '../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { TransferEventActor } from '../../models/ownership-transfers/transfer-event-actor.model.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';

/**
 * Function cancelTransferToIneligibleRecipient
 *
 * @description
 * In the transaction that removes a membership or makes it a guest, cancels the pending transfer
 * of its organization proposed to it (`openapi/internal/organization-service.yaml`, "Transfer of
 * ownership"): `organization.ownership-transfer-cancelled.v1` with `reason: recipient-ineligible`
 * and the `ownership-transfer.cancelled` audit entry, with the actor of the change, or the system
 * for a deleted account. A transfer already expired ends without an event and stays as stored. Its
 * lock is taken after the membership's, the order of the acceptance.
 *
 * @param {OrganizationsStore} store - The store of the transaction of the change.
 * @param {Member} member - The membership after its removal or its change to `guest`.
 * @param {TransferEventActor} actor - Who changed it.
 * @param {string | null} clientAddress - The client address of the request, for the audit log.
 * @param {Date} now - When it changed.
 * @returns {Promise<void>} Resolves once cancelled, or at once without such a transfer.
 */
export async function cancelTransferToIneligibleRecipient(
  store: OrganizationsStore,
  member: Member,
  actor: TransferEventActor,
  clientAddress: string | null,
  now: Date,
): Promise<void> {
  if (member.snapshot.removedAt === null && member.role !== 'guest') {
    return;
  }
  const organizationId: string = member.snapshot.organizationId;
  const pending: OwnershipTransfer | null =
    await store.ownershipTransfers.findPendingOfRecipientForUpdate(organizationId, member.id);
  if (pending?.isPendingAt(now) !== true) {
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
