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
const PURGE_BATCH: number = 1_000;

/**
 * Constant PURGE_BUDGET_MS
 *
 * @description
 * How long one run keeps deleting, on the monotonic clock of the process, well within the 120 s its
 * job may run: a run deletes batch after batch until one deletes fewer than its size or the budget
 * is spent, so it follows any admitted write rate (60 fresh keyed writes per organization and
 * operation in any hour) instead of a fixed ceiling; the next tick continues.
 *
 * @type {number}
 */
const PURGE_BUDGET_MS: number = 60_000;

/**
 * Class PurgeRequestReplays
 *
 * @description
 * Deletes the replay records of the invitation link and of the transfers of ownership once their 24
 * hours are over (`organization.purge-request-replays`, every ten minutes): the records of the
 * invitation link hold its token, sealed, which must not outlive its replay window. Each batch is a
 * bounded system transaction (a bounded exception of decision 9) that deletes at most 1,000 expired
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
   * Deletes expired records until a batch deletes fewer than its size, the time budget is spent or
   * the job is aborted.
   *
   * @param {AbortSignal} signal - The signal of the job, checked before each batch.
   * @returns {Promise<number>} How many records were deleted.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    const deadline: number = performance.now() + PURGE_BUDGET_MS;
    let deleted: number = 0;
    while (performance.now() < deadline) {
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
