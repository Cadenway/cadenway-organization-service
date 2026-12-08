import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';

/**
 * Constant PURGE_BATCH
 *
 * @description
 * The most expired rows one system transaction deletes.
 *
 * @type {number}
 */
const PURGE_BATCH: number = 1_000;

/**
 * Constant PURGE_BUDGET_MS
 *
 * @description
 * How long one run keeps deleting, on the monotonic clock of the process, well within the 120 s its
 * job may run: batch after batch until one deletes fewer than its size or the budget is spent, so
 * it follows any admitted rate (at most `KEYED_ORGANIZATION_CREATION_BUDGET` live keyed creations
 * per user); the next tick continues.
 *
 * @type {number}
 */
const PURGE_BUDGET_MS: number = 60_000;

/**
 * Class PurgeOrganizationCreationReplays
 *
 * @description
 * Deletes the rows of the keyed creations of organizations whose time ran out
 * (`organization.purge-organization-creation-replays`, every ten minutes): records past their 24
 * hours, which a key can no longer need since it runs a creation only within its retry window, and
 * reservations past their lease, abandoned by construction. Each batch is a bounded system
 * transaction (a bounded exception of decision 9, the table belonging to no organization) that
 * deletes at most 1,000 rows, skipping the rows a creation holds; deleting them again is harmless.
 * A record is never deleted before its 24 hours: they run from the end of the lease of its
 * reservation, which its commit precedes.
 */
export class PurgeOrganizationCreationReplays {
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
   * Deletes expired rows until a batch deletes fewer than its size, the time budget is spent or
   * the job is aborted.
   *
   * @param {AbortSignal} signal - The signal of the job, checked before each batch.
   * @returns {Promise<number>} How many rows were deleted.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    const deadline: number = performance.now() + PURGE_BUDGET_MS;
    let deleted: number = 0;
    while (performance.now() < deadline) {
      signal.throwIfAborted();
      const count: number = await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<number> =>
          store.organizationCreationReplays.purgeExpired(PURGE_BATCH),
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
