import type { DirectoryUser } from '../../../domain/aggregates/directory-user/directory-user.aggregate.js';
import type { OwnershipTransfer } from '../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { OwnershipTransferState } from '../../../domain/value-objects/ownership-transfers/ownership-transfer-state.value-object.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';
import type { OwnershipTransferView } from '../../projections/ownership-transfers/ownership-transfer-view.projection.js';

/**
 * Function partyNameOf
 *
 * @description
 * The current name of a party of a transfer, `null` once the account is deleted or never named.
 *
 * @param {OrganizationsStore} store - The store of the transaction.
 * @param {string} userId - The account.
 * @returns {Promise<string | null>} The name.
 */
async function partyNameOf(store: OrganizationsStore, userId: string): Promise<string | null> {
  const entry: DirectoryUser | null = await store.directory.find(userId);
  return entry === null || entry.isDeleted ? null : entry.name;
}

/**
 * Function ownershipTransferViewOf
 *
 * @description
 * A transfer as the contract answers it, its status read at `now` and the names of its parties
 * from the directory.
 *
 * @param {OrganizationsStore} store - The store of the transaction.
 * @param {OwnershipTransfer} transfer - The transfer.
 * @param {Date} now - The instant that tells `pending` from `expired`.
 * @returns {Promise<OwnershipTransferView>} The view.
 */
export async function ownershipTransferViewOf(
  store: OrganizationsStore,
  transfer: OwnershipTransfer,
  now: Date,
): Promise<OwnershipTransferView> {
  const state: OwnershipTransferState = transfer.snapshot;
  return {
    id: state.id,
    status: transfer.statusAt(now),
    from: {
      userId: state.fromUserId,
      memberId: state.fromMemberId,
      name: await partyNameOf(store, state.fromUserId),
    },
    to: {
      userId: state.toUserId,
      memberId: state.toMemberId,
      name: await partyNameOf(store, state.toUserId),
    },
    requestedAt: state.requestedAt.toISOString(),
    expiresAt: state.expiresAt.toISOString(),
    answeredAt: state.answeredAt?.toISOString() ?? null,
  };
}
