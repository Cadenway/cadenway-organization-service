import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { TransferAnswer } from '../../../../models/ownership-transfers/transfer-answer.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { userAction } from '../../../../services/audit/user-action.service.js';
import {
  assertNotReservedForDeletion,
  locateProposedTransfer,
  lockProposedTransfer,
} from '../../../../services/ownership-transfers/proposed-transfer.service.js';

/**
 * Class DeclineOwnershipTransfer
 *
 * @description
 * Declines a transfer proposed to the actor
 * (`POST /internal/v1/users/{userId}/ownership-transfers/{transferId}/decline`), with the checks of
 * the acceptance; nothing changes in the organization. The declined transfer,
 * `organization.ownership-transfer-cancelled.v1` with `reason: declined` and the
 * `ownership-transfer.cancelled` audit entry commit together. Locks the directory entry of the
 * actor, then the transfer.
 */
export class DeclineOwnershipTransfer {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the refusal.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the refusal.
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
   * Declines the transfer.
   *
   * @param {TransferAnswer} input - The actor, the account of the path and the transfer.
   * @returns {Promise<void>} Resolves once declined.
   * @throws {OrganizationRefusal} `user-not-found`, `ownership-transfer-not-found` or
   * `ownership-transfer-not-pending`.
   */
  public async execute(input: TransferAnswer): Promise<void> {
    try {
      const located: OwnershipTransfer = await locateProposedTransfer(this.unitOfWork, input);
      await this.unitOfWork.runInOrganizationOfTransfer(
        located,
        input.actorUserId,
        async (store: OrganizationsStore): Promise<void> => {
          await store.audit.holdNames([input.actorUserId]);
          await assertNotReservedForDeletion(store, input.actorUserId);
          const transfer: OwnershipTransfer = await lockProposedTransfer(
            store,
            located,
            input.actorUserId,
          );
          // Read once the transfer is held, which the scheduling of a deletion locks too.
          const organization = await store.organizations.find(transfer.snapshot.organizationId);
          if (organization?.isActive() !== true) {
            throw new OrganizationRefusal({ reason: 'ownership-transfer-not-found' });
          }
          // Read once the transfer is held: a refusal that waited past the expiry is refused.
          const declined: OwnershipTransfer = transfer.decline(this.clock.now());
          await store.ownershipTransfers.update(declined);
          await store.events.ownershipTransferCancelled(declined, {
            type: 'user',
            id: input.actorUserId,
          });
          await store.audit.record(
            userAction({
              organizationId: declined.snapshot.organizationId,
              actorUserId: input.actorUserId,
              clientAddress: input.clientAddress,
              action: 'ownership-transfer.cancelled',
              target: { type: 'member', id: declined.snapshot.toMemberId },
              details: { reason: 'declined' },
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
