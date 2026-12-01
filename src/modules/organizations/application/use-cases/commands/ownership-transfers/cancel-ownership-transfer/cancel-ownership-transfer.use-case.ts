import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import { RoleForbiddenError } from '../../../../../domain/errors/members/role-forbidden.error.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import { StaleLockSetError } from '../../../../models/transactions/stale-lock-set-error.model.js';
import { retryOnStaleLockSet } from '../../../../services/transactions/stale-lock-retry.service.js';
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
 * entry commit together. Locks the directory entries of the actor and of the recipient it reads
 * first, the organization (`FOR NO KEY UPDATE`), the actor's membership, then the transfer, the
 * order of the request; a transfer replaced in between, whose recipient's entry is not held, runs
 * the work again. The time of the cancellation is read once the transfer is held.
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
    try {
      await retryOnStaleLockSet(() =>
        this.unitOfWork.runInRequestOrganization(
          async (store: OrganizationsStore): Promise<void> => {
            const seen: OwnershipTransfer | null = await store.ownershipTransfers.findPending(
              input.organizationId,
              false,
            );
            const held: string[] = (
              seen === null ? [input.actorUserId] : [input.actorUserId, seen.snapshot.toUserId]
            ).map((userId: string): string => userId.toLowerCase());
            await store.audit.holdNames(held);
            const organization: Organization | null = await store.organizations.findForChange(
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
            if (pending !== null && !held.includes(pending.snapshot.toUserId.toLowerCase())) {
              // Replaced since the first read: its recipient's entry is not held, so run again.
              throw new StaleLockSetError();
            }
            const now: Date = this.clock.now();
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
        ),
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
