import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';
import type { MemberView } from '../../projections/members/member-view.projection.js';

/**
 * Holds the directory entries of the accounts the audit entry of an action names, first thing in
 * its transaction (`AuditRecorder.holdNames`): its actor and, for an action on a membership, the
 * account of that membership, read without a lock since a membership never changes account. An
 * unknown membership holds only the actor; the action then refuses it.
 *
 * @param {OrganizationsStore} store - The store of the transaction.
 * @param {object} action - The organization, the actor and the membership acted on, if any.
 * @returns {Promise<void>} Resolves once held.
 */
export async function holdAuditNames(
  store: OrganizationsStore,
  action: {
    readonly organizationId: string;
    readonly actorUserId: string;
    readonly memberId?: string;
  },
): Promise<void> {
  const target: MemberView | null =
    action.memberId === undefined
      ? null
      : await store.members.view(action.organizationId, action.memberId);
  await store.audit.holdNames(
    target === null ? [action.actorUserId] : [action.actorUserId, target.userId],
  );
}
