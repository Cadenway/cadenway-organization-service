import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import { RoleForbiddenError } from '../../../../../domain/errors/members/role-forbidden.error.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { userAction } from '../../../../services/audit/user-action.service.js';
import { requireActorMembership } from '../../../../services/members/actor-membership.service.js';
import type { CancelOwnershipTransferInput } from './cancel-ownership-transfer.input.js';

/**
 * Class CancelOwnershipTransfer
 *
 * @description
 * Cancels the pending transfer of the organization of the token
 * (`DELETE /internal/v1/organization/ownership-transfer`): the owner only; without a pending
 * transfer, or with an expired one, nothing changes and nothing is emitted. Otherwise the end of the
 * transfer, `organization.ownership-transfer-cancelled.v1` with `reason: cancelled` and the audit
 * entry commit together. Locks the organization, then the actor's membership, then the transfer, the
 * order of the request.
 */
export class CancelOwnershipTransfer {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the cancellation.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the cancellation.
   * @constructor
   */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Cancels the pending transfer, if any.
   *
   * @param {CancelOwnershipTransferInput} input - The actor and the organization.
   * @returns {Promise<void>} Resolves once no transfer is pending.
   * @throws {OrganizationRefusal} `organization-not-found` or `role-forbidden`.
   */
  public async execute(input: CancelOwnershipTransferInput): Promise<void> {
    const now: Date = this.clock.now();
    try {
      await this.unitOfWork.runInRequestOrganization(
        async (store: OrganizationsStore): Promise<void> => {
          const seen: OwnershipTransfer | null = await store.ownershipTransfers.findPending(
            input.organizationId,
            false,
          );
          await store.audit.holdNames(
            seen === null ? [input.actorUserId] : [input.actorUserId, seen.snapshot.toUserId],
          );
          const organization: Organization | null = await store.organizations.findForUpdate(
            input.organizationId,
          );
          const actor: Member = await requireActorMembership(
            store,
            input.organizationId,
            input.actorUserId,
            'share',
          );
          if (organization === null) {
            throw new OrganizationRefusal({ reason: 'organization-not-found' });
          }
          if (actor.role !== 'owner') {
            throw new RoleForbiddenError();
          }
          const pending: OwnershipTransfer | null = await store.ownershipTransfers.findPending(
            input.organizationId,
            true,
          );
          if (pending?.isPendingAt(now) !== true) {
            return;
          }
          const cancelled: OwnershipTransfer = pending.cancel('cancelled', now);
          await store.ownershipTransfers.update(cancelled);
          await store.events.ownershipTransferCancelled(cancelled, {
            type: 'user',
            id: input.actorUserId,
          });
          await store.audit.record(
            userAction({
              organizationId: input.organizationId,
              actorUserId: input.actorUserId,
              clientAddress: input.clientAddress,
              action: 'ownership-transfer.cancelled',
              target: { type: 'member', id: cancelled.snapshot.toMemberId },
              details: { reason: 'cancelled' },
            }),
          );
        },
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
