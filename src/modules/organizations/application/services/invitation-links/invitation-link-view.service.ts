import type { DirectoryUser } from '../../../domain/aggregates/directory-user/directory-user.aggregate.js';
import { assertManagesOrganization } from '../../../domain/policies/members/member-permissions.policy.js';
import type { Member } from '../../../domain/aggregates/member/member.aggregate.js';
import type { InvitationLinkState } from '../../../domain/value-objects/invitation-links/invitation-link-state.value-object.js';
import type { StoredInvitationLink } from '../../models/invitation-links/stored-invitation-link.model.js';
import { OrganizationRefusal } from '../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';
import type { InvitationLinkView } from '../../projections/invitation-links/invitation-link-view.projection.js';
import { requireActorMembership } from '../members/actor-membership.service.js';

/**
 * Function requireLinkManager
 *
 * @description
 * The active membership of the actor, held in share mode until the commit, when it may manage the
 * invitation link: the owner and the admins only (`openapi/public/members.yaml`).
 *
 * @param {OrganizationsStore} store - The store of the tenant transaction.
 * @param {string} organizationId - The organization of the token.
 * @param {string} actorUserId - The actor.
 * @returns {Promise<Member>} The membership.
 * @throws {OrganizationRefusal} `organization-not-found` for a non-member.
 * @throws {RoleForbiddenError} For a member or a guest.
 */
export async function requireLinkManager(
  store: OrganizationsStore,
  organizationId: string,
  actorUserId: string,
): Promise<Member> {
  const actor: Member = await requireActorMembership(store, organizationId, actorUserId, 'share');
  assertManagesOrganization(actor.role);
  return actor;
}

/**
 * Function asLinkRouteRefusal
 *
 * @description
 * The refusal the reading and the regeneration of the link answer for an actor who is not a member
 * of the organization of the token: `404 invitation-link.not-found`, the only `404` those two routes
 * declare (`openapi/internal/organization-service.yaml`), still a `404` that tells nothing about
 * the organization. Any other error passes through.
 *
 * @param {unknown} error - What the use case caught, already mapped to a refusal.
 * @returns {unknown} The refusal to answer, or the error itself.
 */
export function asLinkRouteRefusal(error: unknown): unknown {
  return error instanceof OrganizationRefusal && error.refusal.reason === 'organization-not-found'
    ? new OrganizationRefusal({ reason: 'invitation-link-not-found' })
    : error;
}

/**
 * Function invitationLinkViewOf
 *
 * @description
 * The link as its owner and admins see it, with its token and the current name of its creator
 * (`null` once the account is deleted).
 *
 * @param {OrganizationsStore} store - The store of the transaction.
 * @param {StoredInvitationLink} stored - The link.
 * @param {string} token - Its token, opened or just issued.
 * @param {Date} now - The instant that tells `active` from `expired`.
 * @returns {Promise<InvitationLinkView>} The view.
 */
export async function invitationLinkViewOf(
  store: OrganizationsStore,
  stored: StoredInvitationLink,
  token: string,
  now: Date,
): Promise<InvitationLinkView> {
  const state: InvitationLinkState = stored.link.snapshot;
  const creator: DirectoryUser | null = await store.directory.find(state.createdByUserId);
  return {
    id: state.id,
    token,
    role: state.role,
    validityDays: state.validityDays,
    allowedEmailDomain: state.allowedEmailDomain,
    status: stored.link.statusAt(now),
    createdBy: {
      userId: state.createdByUserId,
      name: creator === null || creator.isDeleted ? null : creator.name,
    },
    createdAt: state.createdAt.toISOString(),
    expiresAt: state.expiresAt.toISOString(),
  };
}
