import type { DirectoryUser } from '../../../../../domain/aggregates/directory-user/directory-user.aggregate.js';
import type { InvitationLink } from '../../../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import { isWellFormedInvitationLinkToken } from '../../../../../domain/policies/invitation-links/invitation-link-token.policy.js';
import { takesSeat } from '../../../../../domain/policies/members/seat.policy.js';
import type { EmailAddress } from '../../../../../domain/value-objects/email/email-address.value-object.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import type { StoredInvitationLink } from '../../../../models/invitation-links/stored-invitation-link.model.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import { StaleLockSetError } from '../../../../models/transactions/stale-lock-set-error.model.js';
import { retryOnStaleLockSet } from '../../../../services/transactions/stale-lock-retry.service.js';
import type { VerifiedEmailAuthority } from '../../../../ports/outbound/identity/invitations/verified-email-authority.port.js';
import type { InvitationLinkSecrets } from '../../../../ports/outbound/security/invitation-links/invitation-link-secrets.port.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { MyOrganizationView } from '../../../../projections/organizations/my-organization-view.projection.js';
import { userAction } from '../../../../services/audit/user-action.service.js';
import {
  readSeatEntitlement,
  requireAvailableSeat,
} from '../../../../services/members/seat-limit.service.js';
import type { AcceptInvitationLinkInput } from './accept-invitation-link.input.js';

/**
 * Interface AddressCheck
 *
 * @description
 * The verified address of the account that joins a link kept to a domain, as Identity answered it,
 * with the version of the address the directory held just before.
 */
interface AddressCheck {
  // #region Properties
  /** The version of the address in the directory, `null` without an entry. */
  readonly directoryVersion: number | null;

  /** The current verified address from Identity, or `null` without one. */
  readonly verifiedEmail: EmailAddress | null;
  // #endregion
}

/**
 * Class AcceptInvitationLink
 *
 * @description
 * Makes the actor a member of the organization of an invitation link, with its role
 * (`POST /internal/v1/users/{userId}/invitation-links/acceptance`), with the checks in the order of
 * the contract. Outside any transaction: the account of the path, the form of the token, the
 * lookup of its digest, which only locates the organization (`404 invitation-link.not-found`), and
 * the current verified address from Identity when the link is kept to a domain, with the version of
 * the address the directory held before the lookup. Then, in the tenant transaction of that
 * organization: the directory entry of the actor in share mode first, the account-deletion fence
 * (`404 invitation-link.not-found` for a reserved account), and, for a domain, the same version of
 * the address under that lock (an email change applied since runs the join again from a fresh
 * lookup, `StaleLockSetError`); the lock of the invitation link slot, under which the current link
 * must be the one located (disabled, replaced or regenerated since answers `404`); the seat and
 * account admission locks; then, at the instant read once they are all held, the link must work
 * (`409 invitation-link.expired`) and be open to the domain of the address
 * (`403 invitation-link.email-domain-mismatch`); an active member keeps their
 * membership and nothing changes; then the actor must be in the directory
 * (`404 user.not-synchronized`) and, when seat admission is on, a seat must remain under its lock
 * (`409 organization.seat-quota-exceeded`). The membership, `member.joined.v1` with
 * `invitationId: null` and the `invitationLinkId`, and the audit entry commit together.
 */
export class AcceptInvitationLink {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the join.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the join.
   * @param {InvitationLinkSecrets} secrets - The digest of the tokens.
   * @param {VerifiedEmailAuthority} verifiedEmails - The current verified account address.
   * @param {boolean} seatQuotaEnabled - Whether to enforce the committed seat limit.
   * @constructor
   */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly clock: Clock,
    private readonly secrets: InvitationLinkSecrets,
    private readonly verifiedEmails: VerifiedEmailAuthority,
    private readonly seatQuotaEnabled: boolean = false,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Joins the organization of the link.
   *
   * @param {AcceptInvitationLinkInput} input - The actor, the account of the path and the token.
   * @returns {Promise<MyOrganizationView>} The organization joined, as the picker lists it.
   * @throws {OrganizationRefusal} `user-not-found`, `invitation-link-not-found`,
   * `invitation-link-expired`, `invitation-link-email-domain-mismatch`, `user-not-synchronized` or
   * `seat-quota-exceeded`.
   */
  public async execute(input: AcceptInvitationLinkInput): Promise<MyOrganizationView> {
    try {
      if (input.userId.toLowerCase() !== input.actorUserId.toLowerCase()) {
        throw new OrganizationRefusal({ reason: 'user-not-found' });
      }
      if (!isWellFormedInvitationLinkToken(input.token)) {
        throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
      }
      const digest: string = this.secrets.digestOf(input.token);
      const located: InvitationLink | null = await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<InvitationLink | null> =>
          store.invitationLinks.locate(digest),
        { readOnly: true },
      );
      if (located === null) {
        throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
      }
      return await retryOnStaleLockSet(async (): Promise<MyOrganizationView> => {
        const address: AddressCheck | null =
          located.snapshot.allowedEmailDomain === null
            ? null
            : await this.addressOf(input.actorUserId);
        return this.unitOfWork.runInOrganizationOfLink(
          located,
          input.actorUserId,
          (store: OrganizationsStore): Promise<MyOrganizationView> =>
            this.join(store, located, input, address),
        );
      });
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }

  /**
   * Method addressOf
   *
   * @description
   * The address a domain check judges: the version of the address the directory holds, read first,
   * then the current verified address from Identity, outside any transaction. Identity is the
   * authority on the address; the directory version tells the join whether an email change reached
   * this service since, in which case it looks the address up again.
   *
   * @param {string} actorUserId - The account that joins.
   * @returns {Promise<AddressCheck>} The address and the directory version it was read against.
   */
  private async addressOf(actorUserId: string): Promise<AddressCheck> {
    const entry: DirectoryUser | null = await this.unitOfWork.runAcrossOrganizations(
      (store: OrganizationsStore): Promise<DirectoryUser | null> =>
        store.directory.find(actorUserId),
      { readOnly: true },
    );
    return {
      directoryVersion: entry?.snapshot.emailVersion ?? null,
      verifiedEmail: await this.verifiedEmails.find(actorUserId),
    };
  }

  /**
   * Method join
   *
   * @description
   * The work of the tenant transaction, in the order of the contract.
   *
   * @param {OrganizationsStore} store - The store of the tenant transaction.
   * @param {InvitationLink} located - The link the digest located.
   * @param {AcceptInvitationLinkInput} input - The join.
   * @param {AddressCheck | null} address - The address to judge, when the link is kept to a domain.
   * @returns {Promise<MyOrganizationView>} The organization joined.
   * @throws {StaleLockSetError} When the directory applied an email change since the address was
   * looked up: the join runs again with a fresh lookup.
   */
  private async join(
    store: OrganizationsStore,
    located: InvitationLink,
    input: AcceptInvitationLinkInput,
    address: AddressCheck | null,
  ): Promise<MyOrganizationView> {
    const organizationId: string = located.snapshot.organizationId;
    // The directory entry first, before any other lock: account deletion either reserves the
    // account before this check, or finds the membership this transaction commits.
    const entry: DirectoryUser | null = await store.directory.findForShare(input.actorUserId);
    if ((await store.directory.findDeletionAttempt(input.actorUserId)) !== null) {
      throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
    }
    if (address !== null && (entry?.snapshot.emailVersion ?? null) !== address.directoryVersion) {
      // An email change committed between the lookup and this lock: the address may be stale.
      throw new StaleLockSetError();
    }
    const current: StoredInvitationLink | null =
      await store.invitationLinks.lockSlot(organizationId);
    if (current?.link.id !== located.id) {
      throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
    }
    // Read after the slot is locked, which the scheduling of a deletion takes too.
    const organization: Organization | null = await store.organizations.find(organizationId);
    if (organization?.isActive() !== true) {
      throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
    }
    const role = current.link.snapshot.role;
    const requiresSeat: boolean = this.seatQuotaEnabled && takesSeat(role);
    if (requiresSeat) {
      await store.members.lockSeatAdmission(organizationId);
    }
    // Serializes this membership with the acceptance of an invitation by the same account.
    await store.members.lockAccountAdmission(organizationId, input.actorUserId);
    // Read once the last lock is held, on every attempt: a join that waited on a rotation, another
    // join or the admission locks past the expiry is refused, and the membership is dated after it.
    const now: Date = this.clock.now();
    current.link.assertWorksAt(now);
    current.link.assertAdmits(address?.verifiedEmail ?? null);
    let member: Member | null = await store.members.findActiveOfUser(
      organizationId,
      input.actorUserId,
    );
    if (member === null) {
      if (entry?.isSynchronized !== true || entry.isDeleted) {
        throw new OrganizationRefusal({ reason: 'user-not-synchronized' });
      }
      if (requiresSeat) {
        await requireAvailableSeat(store, organizationId);
      }
      member = await store.members.insert(
        Member.joiningWithLink(organizationId, input.actorUserId, role, now),
      );
      await store.events.memberJoined(member, current.link.id);
      await store.audit.record(
        userAction({
          organizationId,
          actorUserId: input.actorUserId,
          clientAddress: input.clientAddress,
          action: 'member.joined',
          target: { type: 'member', id: member.id },
          details: { role: member.role },
        }),
      );
    }
    return {
      id: organization.id,
      name: organization.snapshot.name,
      slug: organization.snapshot.slug,
      role: member.role,
      memberCount: await store.members.countSeats(organizationId),
      plan: (await readSeatEntitlement(store, organizationId)).plan,
      joinedAt: member.snapshot.joinedAt,
      deletion: null,
    };
  }
  // #endregion
}
