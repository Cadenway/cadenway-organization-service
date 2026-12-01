import type { OwnershipTransfer } from '../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { TransferAnswer } from '../../models/ownership-transfers/transfer-answer.model.js';
import { OrganizationRefusal } from '../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';

/**
 * Function locateProposedTransfer
 *
 * @description
 * The first checks of an answer of the proposed owner, outside any tenant transaction: the account
 * of the path must be the actor (`404 user.not-found`), and the transfer must exist and propose the
 * actor (`404 ownership-transfer.not-found`), read by id in a read-only system transaction that
 * only locates its organization.
 *
 * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
 * @param {TransferAnswer} answer - The answer.
 * @returns {Promise<OwnershipTransfer>} The transfer, as stored before the answer's transaction.
 * @throws {OrganizationRefusal} `user-not-found` or `ownership-transfer-not-found`.
 */
export async function locateProposedTransfer(
  unitOfWork: OrganizationsUnitOfWork,
  answer: TransferAnswer,
): Promise<OwnershipTransfer> {
  if (answer.userId.toLowerCase() !== answer.actorUserId.toLowerCase()) {
    throw new OrganizationRefusal({ reason: 'user-not-found' });
  }
  const located: OwnershipTransfer | null = await unitOfWork.runAcrossOrganizations(
    (store: OrganizationsStore): Promise<OwnershipTransfer | null> =>
      store.ownershipTransfers.locate(answer.transferId),
    { readOnly: true },
  );
  if (located?.snapshot.toUserId !== answer.actorUserId.toLowerCase()) {
    throw new OrganizationRefusal({ reason: 'ownership-transfer-not-found' });
  }
  return located;
}

/**
 * Function lockProposedTransfer
 *
 * @description
 * In the tenant transaction of the transfer, after the directory entry of the actor: the
 * account-deletion fence (`404 ownership-transfer.not-found` for an account reserved for deletion,
 * as an invitation answers `invitation.not-found`), then the transfer locked `FOR UPDATE`, which
 * must still propose the actor.
 *
 * @param {OrganizationsStore} store - The store of the tenant transaction.
 * @param {OwnershipTransfer} located - The transfer located before the transaction.
 * @param {string} actorUserId - The proposed owner.
 * @returns {Promise<OwnershipTransfer>} The locked transfer.
 * @throws {OrganizationRefusal} `ownership-transfer-not-found`.
 */
export async function lockProposedTransfer(
  store: OrganizationsStore,
  located: OwnershipTransfer,
  actorUserId: string,
): Promise<OwnershipTransfer> {
  const transfer: OwnershipTransfer | null = await store.ownershipTransfers.findForUpdate(
    located.snapshot.organizationId,
    located.id,
  );
  if (transfer?.snapshot.toUserId !== actorUserId.toLowerCase()) {
    throw new OrganizationRefusal({ reason: 'ownership-transfer-not-found' });
  }
  return transfer;
}

/**
 * Function assertNotReservedForDeletion
 *
 * @description
 * Refuses an answer of an account reserved for deletion, with the not-found code of the route,
 * under the share lock of its directory entry the caller took first.
 *
 * @param {OrganizationsStore} store - The store of the tenant transaction.
 * @param {string} actorUserId - The proposed owner.
 * @returns {Promise<void>} Resolves for an account that may answer.
 * @throws {OrganizationRefusal} `ownership-transfer-not-found`.
 */
export async function assertNotReservedForDeletion(
  store: OrganizationsStore,
  actorUserId: string,
): Promise<void> {
  if ((await store.directory.findDeletionAttempt(actorUserId)) !== null) {
    throw new OrganizationRefusal({ reason: 'ownership-transfer-not-found' });
  }
}
