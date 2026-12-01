import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';

/**
 * Class ApplyOwnershipTransferRollout
 *
 * @description
 * Applies the switch `OWNERSHIP_TRANSFERS_ENABLED` of a starting replica to the row that remembers
 * it (`ownership_transfer_rollouts`), in one system transaction, before the replica serves:
 *
 * - off: the row says off, so the next replica that starts with the routes on knows the offers may
 *   have outlived a release that does not cancel them;
 * - on, while the row says off: every pending transfer is stored as expired, without an event,
 *   then the row says on. A release before this one, or one with the routes off rolled back below,
 *   changes and removes members without cancelling the transfers proposed to them, and a member
 *   made a guest and back keeps the id the transfer names: no such offer survives a re-enable. The
 *   owner asks again;
 * - on, while the row says on: nothing.
 *
 * Replicas starting together take the row lock one after the other. Rolling this service back
 * below the release that brings the switch requires turning it off first, on every replica, so the
 * row says off when the routes come back.
 */
export class ApplyOwnershipTransferRollout {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transactions of the module.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @constructor
   */
  public constructor(private readonly unitOfWork: OrganizationsUnitOfWork) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Applies the switch of this replica.
   *
   * @param {boolean} enabled - Whether this replica serves the transfer routes.
   * @returns {Promise<number>} How many pending transfers were closed.
   */
  public async execute(enabled: boolean): Promise<number> {
    return this.unitOfWork.runAcrossOrganizations(
      async (store: OrganizationsStore): Promise<number> => {
        const wasEnabled: boolean = await store.ownershipTransfers.lockRollout();
        if (wasEnabled === enabled) {
          return 0;
        }
        const closed: number = enabled ? await store.ownershipTransfers.expireAllPending() : 0;
        await store.ownershipTransfers.saveRollout(enabled);
        return closed;
      },
    );
  }
  // #endregion
}
