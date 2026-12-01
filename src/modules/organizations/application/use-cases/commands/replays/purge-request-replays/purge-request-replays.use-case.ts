import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';

/**
 * Constant PURGE_BATCH
 *
 * @description
 * The most expired replay records one system transaction deletes.
 *
 * @type {number}
 */
const PURGE_BATCH: number = 500;

/**
 * Constant PURGE_MAX_BATCHES
 *
 * @description
 * The most transactions of one run; the next tick continues.
 *
 * @type {number}
 */
const PURGE_MAX_BATCHES: number = 20;

/**
 * Class PurgeRequestReplays
 *
 * @description
 * Deletes the replay records of the invitation link and of the transfers of ownership once their 24
 * hours are over (`organization.purge-request-replays`, every ten minutes): the records of the
 * invitation link hold its token, sealed, which must not outlive its replay window. Each batch is a
 * bounded system transaction (a bounded exception of decision 9) that deletes at most 500 expired
 * rows, skipping the rows a write holds; deleting them again is harmless.
 */
export class PurgeRequestReplays {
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
   * Deletes expired records until a batch deletes fewer than its size, 20 batches at most.
   *
   * @param {AbortSignal} signal - The signal of the job, checked before each batch.
   * @returns {Promise<number>} How many records were deleted.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    let deleted: number = 0;
    for (let batch: number = 0; batch < PURGE_MAX_BATCHES; batch += 1) {
      signal.throwIfAborted();
      const count: number = await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<number> =>
          store.requestReplays.purgeExpired(PURGE_BATCH),
      );
      deleted += count;
      if (count < PURGE_BATCH) {
        break;
      }
    }
    return deleted;
  }
  // #endregion
}
