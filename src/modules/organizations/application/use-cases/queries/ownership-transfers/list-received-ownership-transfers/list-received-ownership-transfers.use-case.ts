import type { Page } from '../../../../models/pagination/page.model.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { ReceivedOwnershipTransferView } from '../../../../projections/ownership-transfers/received-ownership-transfer-view.projection.js';
import type { ListReceivedOwnershipTransfersInput } from './list-received-ownership-transfers.input.js';

/**
 * Class ListReceivedOwnershipTransfers
 *
 * @description
 * Lists the pending transfers, not expired, proposed to the actor in every organization, the most
 * recent first (`GET /internal/v1/users/{userId}/ownership-transfers`): a read-only system
 * transaction filtered on the actor, a bounded exception of decision 9. A `userId` other than the
 * actor answers `404 user.not-found`.
 */
export class ListReceivedOwnershipTransfers {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the list.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The instant that tells pending from expired.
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
   * Lists one page.
   *
   * @param {ListReceivedOwnershipTransfersInput} input - The actor, the account and the page.
   * @returns {Promise<Page<ReceivedOwnershipTransferView>>} The page.
   * @throws {OrganizationRefusal} `user-not-found`.
   */
  public async execute(
    input: ListReceivedOwnershipTransfersInput,
  ): Promise<Page<ReceivedOwnershipTransferView>> {
    if (input.userId.toLowerCase() !== input.actorUserId.toLowerCase()) {
      throw new OrganizationRefusal({ reason: 'user-not-found' });
    }
    const now: Date = this.clock.now();
    return this.unitOfWork.runAcrossOrganizations(
      (store: OrganizationsStore): Promise<Page<ReceivedOwnershipTransferView>> =>
        store.ownershipTransfers.listReceived(input.actorUserId, now, input.after, input.limit),
      { readOnly: true },
    );
  }
  // #endregion
}
