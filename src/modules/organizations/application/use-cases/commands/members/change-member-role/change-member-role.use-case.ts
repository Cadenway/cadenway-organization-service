import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import { takesSeat } from '../../../../../domain/policies/members/seat.policy.js';
import { toMemberViewFor } from '../../../../mappers/members/member-view.mapper.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { cancelTransferToIneligibleRecipient } from '../../../../services/ownership-transfers/ineligible-recipient.service.js';
import type { MemberView } from '../../../../projections/members/member-view.projection.js';
import { requireManagingMembership } from '../../../../services/members/actor-membership.service.js';
import { requireAvailableSeat } from '../../../../services/members/seat-limit.service.js';
import { assertVersionMatches } from '../../../../services/versions/version-check.service.js';
import type { ChangeMemberRoleInput } from './change-member-role.input.js';
import { holdAuditNames } from '../../../../services/audit/audit-names.service.js';
import { userAction } from '../../../../services/audit/user-action.service.js';

/**
 * Class ChangeMemberRole
 *
 * @description
 * Gives a member of the organization of the request another role
 * (`PATCH /internal/v1/members/{memberId}`) in its tenant
 * transaction. Checks, in order: the actor belongs to it (`organization-not-found`), is its owner
 * or an admin (`role-forbidden`), the member exists in it (`member-not-found`), `If-Match` matches
 * (`version-mismatch`), and the member is not the owner (`owner-protected`). The same role answers
 * the member unchanged and appends nothing; another one writes the next version and appends
 * `member.role-changed.v1` in the same transaction; a change to `guest` also cancels the pending
 * transfer of ownership proposed to the member (`reason: recipient-ineligible`).
 */
export class ChangeMemberRole {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The transactions of the module.
   *
   * @type {OrganizationsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: OrganizationsUnitOfWork;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the change.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the change, for a transfer it cancels.
   * @param {boolean} seatQuotaEnabled - Whether to enforce the committed seat limit.
   * @constructor
   */
  public constructor(
    unitOfWork: OrganizationsUnitOfWork,
    private readonly clock: Clock,
    private readonly seatQuotaEnabled: boolean = false,
  ) {
    this.unitOfWork = unitOfWork;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Changes the role.
   *
   * @param {ChangeMemberRoleInput} input - The actor, the organization, the member and its role.
   * @returns {Promise<MemberView>} The member after the change.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden`, `member-not-found`,
   * `version-mismatch` or `owner-protected`.
   */
  public async execute(input: ChangeMemberRoleInput): Promise<MemberView> {
    try {
      return await this.unitOfWork.runInRequestOrganization(
        async (store: OrganizationsStore): Promise<MemberView> => {
          await holdAuditNames(store, input);
          const { actor, member } = await requireManagingMembership(store, input);
          assertVersionMatches(input.expectedVersion, member.snapshot.version);
          const changed: Member = member.changeRole(input.role);
          if (changed !== member) {
            if (this.seatQuotaEnabled && !takesSeat(member.role) && takesSeat(changed.role)) {
              await store.members.lockSeatAdmission(input.organizationId);
              await requireAvailableSeat(store, input.organizationId);
            }
            await store.members.update(changed);
            await store.events.memberRoleChanged(changed, member.role, input.actorUserId);
            await store.audit.record(
              userAction({
                organizationId: input.organizationId,
                actorUserId: input.actorUserId,
                clientAddress: input.clientAddress,
                action: 'member.role-changed',
                target: { type: 'member', id: changed.id },
                details: { role: changed.role, previousRole: member.role },
              }),
            );
            await cancelTransferToIneligibleRecipient(
              store,
              changed,
              { type: 'user', id: input.actorUserId },
              input.clientAddress ?? null,
              this.clock.now(),
            );
          }
          const view: MemberView | null = await store.members.view(
            input.organizationId,
            input.memberId,
          );
          if (view === null) {
            throw new OrganizationRefusal({ reason: 'member-not-found' });
          }
          return toMemberViewFor(view, actor.role);
        },
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
