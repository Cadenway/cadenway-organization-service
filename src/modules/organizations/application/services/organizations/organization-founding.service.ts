import type { DirectoryUser } from '../../../domain/aggregates/directory-user/directory-user.aggregate.js';
import { Invitation } from '../../../domain/aggregates/invitation/invitation.aggregate.js';
import { Member } from '../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../domain/aggregates/organization/organization.aggregate.js';
import {
  assertInvitationEmailsAvailable,
  invitationEmailWindowStart,
} from '../../../domain/policies/invitations/invitation-email-allowance.policy.js';
import { LEGACY_FREE_SEAT_ENTITLEMENT } from '../../../domain/value-objects/billing/seat-entitlement.value-object.js';
import type { EmailAddress } from '../../../domain/value-objects/email/email-address.value-object.js';
import { toOrganizationView } from '../../mappers/organizations/organization-view.mapper.js';
import type { FoundedOrganization } from '../../models/organizations/founded-organization.model.js';
import type { OrganizationFounding } from '../../models/organizations/organization-founding.model.js';
import { OrganizationRefusal } from '../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';
import type { InvitationOutcome } from '../../projections/invitations/invitation-outcome.projection.js';
import { userAction } from '../audit/user-action.service.js';

/**
 * Function foundOrganization
 *
 * @description
 * Creates an organization owned by the actor, in the system transaction of `store`, for both
 * creation routes (`POST /internal/v1/organizations` and `/internal/v1/organization-creations`):
 * the plan `free`, its owner membership and the invitations of the form as `member`. It writes the
 * rows of that organization only and appends `organization.created.v1`, `member.joined.v1` and one
 * `invitation.issued.v1` per invited address; the caller's transaction commits or rolls back all of
 * it. An actor the user directory does not know yet answers `user-not-synchronized` and writes
 * nothing. Each invited address takes one email of the sender's daily allowance and of the new
 * organization's: its entries commit with the invitation; a creation with no new invitation does not
 * consume the sender allowance.
 *
 * @param {OrganizationsStore} store - The store of the system transaction.
 * @param {OrganizationFounding} founding - The checked form, its creator and the instant.
 * @returns {Promise<FoundedOrganization>} The organization and the invitation outcomes.
 * @throws {OrganizationRefusal} `user-not-synchronized`.
 * @throws {SlugTakenError} When another organization uses the address.
 * @throws {InvitationDailyLimitReachedError} When the sender cannot send every invitation email.
 */
export async function foundOrganization(
  store: OrganizationsStore,
  founding: OrganizationFounding,
): Promise<FoundedOrganization> {
  const { actorUserId, clientAddress, draft, addresses, now } = founding;
  // Held until the commit: a deletion of the account under way is waited for and then refuses the
  // creation, a later one sees the new owner (`RemoveDeletedUser`).
  const creator: DirectoryUser | null = await store.directory.findForShare(actorUserId);
  const creatorName: string | null = creator?.name ?? null;
  if (creator === null || creatorName === null || !creator.isSynchronized) {
    throw new OrganizationRefusal({ reason: 'user-not-synchronized' });
  }
  const deletionAttempt = await store.directory.findDeletionAttempt(actorUserId);
  if (deletionAttempt !== null) {
    throw new OrganizationRefusal({ reason: 'user-not-synchronized' });
  }
  const needed = addresses.filter((address) => !creator.verifiedEmail?.equals(address)).length;
  if (needed > 0) {
    const usage = await store.invitationEmails.lockSenderUsage(
      actorUserId,
      invitationEmailWindowStart(now),
    );
    assertInvitationEmailsAvailable(usage, needed, now);
  }
  const organization: Organization = await store.organizations.insert(draft);
  const owner: Member = await store.members.insert(Member.owner(organization.id, actorUserId, now));
  await store.events.organizationCreated(organization);
  await store.events.memberJoined(owner);
  await store.audit.record(
    userAction({
      organizationId: organization.id,
      actorUserId,
      clientAddress,
      action: 'organization.created',
      target: { type: 'organization', id: organization.id },
    }),
  );
  await store.audit.record(
    userAction({
      organizationId: organization.id,
      actorUserId,
      clientAddress,
      action: 'member.joined',
      target: { type: 'member', id: owner.id },
      details: { role: owner.role },
    }),
  );
  const invitations: InvitationOutcome[] = [];
  for (const address of addresses) {
    invitations.push(
      creator.verifiedEmail?.equals(address) === true
        ? { email: address.value, outcome: 'already-member', invitationId: null }
        : await invite(store, organization, creatorName, founding, address),
    );
  }
  return {
    organization: toOrganizationView(organization, 'owner', 1, LEGACY_FREE_SEAT_ENTITLEMENT.plan),
    invitations,
  };
}

/**
 * Function invite
 *
 * @description
 * Invites one address of the creation form as `member` and records its email in the ledger. The
 * organization is new, so the address has no pending invitation in it unless the form repeats it,
 * which `distinctAddresses` removed.
 *
 * @param {OrganizationsStore} store - The store of the transaction.
 * @param {Organization} organization - The new organization.
 * @param {string} creatorName - Full name of the creator, the sender of the email.
 * @param {OrganizationFounding} founding - The creation, for its actor and instant.
 * @param {EmailAddress} address - The address.
 * @returns {Promise<InvitationOutcome>} What became of the address.
 */
async function invite(
  store: OrganizationsStore,
  organization: Organization,
  creatorName: string,
  founding: OrganizationFounding,
  address: EmailAddress,
): Promise<InvitationOutcome> {
  const { actorUserId, clientAddress, now } = founding;
  const invitation: Invitation | null = await store.invitations.insertPending(
    Invitation.issue(organization.id, address, 'member', actorUserId, now),
  );
  if (invitation === null) {
    const pending: Invitation | null = await store.invitations.findPendingTo(
      organization.id,
      address,
    );
    return { email: address.value, outcome: 'already-invited', invitationId: pending?.id ?? null };
  }
  await store.invitationEmails.record(invitation, actorUserId);
  await store.events.invitationIssued(invitation, {
    inviterUserId: actorUserId,
    inviterName: creatorName,
    organizationName: organization.snapshot.name,
    memberCount: 1,
    language: organization.snapshot.defaultLanguage,
  });
  await store.audit.record(
    userAction({
      organizationId: organization.id,
      actorUserId,
      clientAddress,
      action: 'invitation.issued',
      target: { type: 'invitation', id: invitation.id, email: invitation.snapshot.email },
      details: { role: invitation.snapshot.role },
    }),
  );
  return { email: address.value, outcome: 'invited', invitationId: invitation.id };
}
