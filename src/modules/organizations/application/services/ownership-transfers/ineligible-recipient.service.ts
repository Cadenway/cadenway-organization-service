import type { Member } from '../../../domain/aggregates/member/member.aggregate.js';
import type { OwnershipTransfer } from '../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { TransferEventActor } from '../../models/ownership-transfers/transfer-event-actor.model.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../ports/outbound/time/organizations/clock.port.js';

/**
 * Function followTransferRecipient
 *
 * @description
 * In the transaction that changes or removes a membership, applies that change to the pending
 * transfer of its organization proposed to it (`openapi/internal/organization-service.yaml`,
 * "Transfer of ownership"). The transfer is locked after the membership, the order of the
 * acceptance, and its status is judged at the instant read once it is held:
 *
 * - a change between admin and member from the very version the transfer follows: the contract
 *   keeps the transfer, which follows the new version (`followRecipient`);
 * - anything else (a removal, a change to `guest`, or a membership whose version already diverged
 *   from the transfer's, which only a release without transfers leaves, a guest promoted back
 *   included): the transfer is cancelled, with `organization.ownership-transfer-cancelled.v1`
 *   (`reason: recipient-ineligible`) and the `ownership-transfer.cancelled` audit entry, with the
 *   actor of the change, or the system for a deleted account. A diverged offer is never revived.
 *
 * A transfer already expired ends without an event and stays as stored.
 *
 * @param {OrganizationsStore} store - The store of the transaction of the change.
 * @param {Member} before - The membership as locked, before the change.
 * @param {Member} after - The membership after its change or its removal.
 * @param {TransferEventActor} actor - Who changed it.
 * @param {string | null} clientAddress - The client address of the request, for the audit log.
 * @param {Clock} clock - The time, read once the transfer is held.
 * @returns {Promise<void>} Resolves once applied, or at once without such a transfer.
 */
export async function followTransferRecipient(
  store: OrganizationsStore,
  before: Member,
  after: Member,
  actor: TransferEventActor,
  clientAddress: string | null,
  clock: Clock,
): Promise<void> {
  const organizationId: string = after.snapshot.organizationId;
  const pending: OwnershipTransfer | null =
    await store.ownershipTransfers.findPendingOfRecipientForUpdate(organizationId, after.id);
  const now: Date = clock.now();
  if (pending?.isPendingAt(now) !== true) {
    return;
  }
  const eligible = (member: Member): boolean =>
    member.snapshot.removedAt === null && (member.role === 'admin' || member.role === 'member');
  if (
    eligible(before) &&
    eligible(after) &&
    before.snapshot.version === pending.snapshot.toMemberVersion
  ) {
    await store.ownershipTransfers.saveRecipientVersion(pending.followRecipient(after));
    return;
  }
  const cancelled: OwnershipTransfer = pending.cancel('recipient-ineligible', now);
  await store.ownershipTransfers.update(cancelled);
  await store.events.ownershipTransferCancelled(cancelled, actor);
  await store.audit.record({
    organizationId,
    action: 'ownership-transfer.cancelled',
    actor,
    target: { type: 'member', id: after.id },
    ipAddress: actor.type === 'user' ? clientAddress : null,
    details: { reason: 'recipient-ineligible' },
  });
}
