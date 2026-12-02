import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { EmailAddress } from '../../../../../domain/value-objects/email/email-address.value-object.js';
import type { MemberDraft } from '../../../../../domain/value-objects/members/member-draft.value-object.js';
import type { MemberActivity } from '../../../../models/members/member-activity.model.js';
import type { MemberFilters } from '../../../../models/members/member-filters.model.js';
import type { Page } from '../../../../models/pagination/page.model.js';
import type { PagePosition } from '../../../../models/pagination/page-position.model.js';
import type { MemberView } from '../../../../projections/members/member-view.projection.js';
import type { RoleCounts } from '../../../../projections/members/role-counts.projection.js';

/**
 * Interface MemberRepository
 *
 * @description
 * The memberships, bound to the transaction of a unit of work. Cross-organization account lookups
 * name the account in a system transaction. Only active memberships are read, a removed one is
 * kept for its version only.
 */
export interface MemberRepository {
  // #region Methods
  /**
   * Method insert
   *
   * @description
   * Stores a new membership; PostgreSQL assigns its id.
   *
   * @param {MemberDraft} draft - The membership to store.
   * @returns {Promise<Member>} The stored membership, with its id.
   */
  insert(draft: MemberDraft): Promise<Member>;

  /**
   * Method findActiveOfUser
   *
   * @description
   * Loads the active membership of an account in an organization.
   *
   * @param {string} organizationId - The organization.
   * @param {string} userId - The account.
   * @param {'share'} lock - Optionally blocks role changes and removals until commit.
   * @returns {Promise<Member | null>} The membership, or `null` when the account is not a member.
   */
  findActiveOfUser(organizationId: string, userId: string, lock?: 'share'): Promise<Member | null>;

  /** Locks the actor and target memberships in ID order and returns their current states. */
  lockActorAndTarget(
    organizationId: string,
    actorUserId: string,
    memberId: string,
  ): Promise<readonly Member[]>;

  /**
   * Method findActiveOfAccountForUpdate
   *
   * @description
   * Loads the active memberships of an account in every organization and locks them until the end
   * of the transaction, by organization then id. A read across organizations, for the removal of a
   * deleted account in a system transaction: a bounded exception of `MODULE.md`, filtered on the
   * account.
   *
   * @param {string} userId - The account.
   * @returns {Promise<readonly Member[]>} The memberships, none when the account belongs nowhere.
   */
  findActiveOfAccountForUpdate(userId: string): Promise<readonly Member[]>;

  /** A bounded list of current owned organizations under the account directory lock. */
  listOwnedOrganizationIds(userId: string, limit: number): Promise<readonly string[]>;

  /**
   * Method update
   *
   * @description
   * Writes the role, the removal and the version of a membership locked by `lockActorAndTarget` or
   * `findActiveOfAccountForUpdate`. A removal also forgets the last activity of the membership,
   * which only an active membership keeps.
   *
   * @param {Member} member - The membership after the change.
   * @returns {Promise<void>} Resolves once written.
   */
  update(member: Member): Promise<void>;

  /**
   * Method recordActivity
   *
   * @description
   * Records a window of activity on the active membership `activity.memberId` of the organization,
   * when its account is `activity.userId`, in one statement that keeps the greatest window and the
   * greatest version of the activity record, each independently: a late, repeated or older event
   * never moves either back, and events applied in any order end in the same state. It leaves the
   * membership's `version` and `updated_at` as they were. A removed or unknown membership, or one of
   * another account, changes nothing.
   *
   * @param {string} organizationId - The organization of the event, the tenant of the transaction.
   * @param {MemberActivity} activity - The window and its version.
   * @returns {Promise<boolean>} `true` when the window or the version advanced.
   */
  recordActivity(organizationId: string, activity: MemberActivity): Promise<boolean>;

  /**
   * Method hasActiveMemberWithEmail
   *
   * @description
   * Whether an active member of an organization has this address, verified, in the user
   * directory: an address an account only signed up with proves nothing.
   *
   * @param {string} organizationId - The organization.
   * @param {EmailAddress} email - The address.
   * @returns {Promise<boolean>} Whether the address is that of a member.
   */
  hasActiveMemberWithEmail(organizationId: string, email: EmailAddress): Promise<boolean>;

  /**
   * Method countSeats
   *
   * @description
   * Counts the active members that take a seat: owner, admins and members.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<number>} The count.
   */
  countSeats(organizationId: string): Promise<number>;

  /**
   * Serializes seat increases for this organization until the transaction ends.
   *
   * @param organizationId - The tenant whose seat capacity is being checked.
   * @returns Resolves after acquiring the transaction-scoped lock.
   */
  lockSeatAdmission(organizationId: string): Promise<void>;

  /**
   * Method lockAccountAdmission
   *
   * @description
   * Serializes the creation of the membership of one account in one organization until the
   * transaction ends, across the acceptance of an invitation and the join with the link; taken
   * after the seat admission lock when both are.
   *
   * @param {string} organizationId - The organization in the current tenant context.
   * @param {string} userId - The account that joins.
   * @returns {Promise<void>} Resolves once acquired.
   */
  lockAccountAdmission(organizationId: string, userId: string): Promise<void>;

  /**
   * Method countByRole
   *
   * @description
   * Counts the active members by role.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<RoleCounts>} The counts.
   */
  countByRole(organizationId: string): Promise<RoleCounts>;

  /**
   * Method view
   *
   * @description
   * Reads an active member with the name, address and two-step verification of its account and its
   * last activity. Both are always read; the use case decides whether the actor sees them.
   *
   * @param {string} organizationId - The organization.
   * @param {string} memberId - Id of the membership.
   * @returns {Promise<MemberView | null>} The member, or `null`.
   */
  view(organizationId: string, memberId: string): Promise<MemberView | null>;

  /**
   * Method list
   *
   * @description
   * One page of the active members that match the filters, sorted by the search key of their name,
   * then by id, each with the two-step verification of its account and its last activity, as
   * `view` reads them.
   *
   * @param {string} organizationId - The organization.
   * @param {MemberFilters} filters - The search and the roles.
   * @param {PagePosition | null} after - Where the previous page ended, or `null`.
   * @param {number} limit - Page size.
   * @returns {Promise<Page<MemberView>>} The page.
   */
  list(
    organizationId: string,
    filters: MemberFilters,
    after: PagePosition | null,
    limit: number,
  ): Promise<Page<MemberView>>;

  /**
   * Method count
   *
   * @description
   * Counts the active members that match the filters, on every page.
   *
   * @param {string} organizationId - The organization.
   * @param {MemberFilters} filters - The search and the roles.
   * @returns {Promise<number>} The count.
   */
  count(organizationId: string, filters: MemberFilters): Promise<number>;
  // #endregion
}
