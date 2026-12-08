import type { ExpiredOrganizationCreationReplays } from '../../../../ports/outbound/persistence/organizations/expired-organization-creation-replays.port.js';

/**
 * Constant ORGANIZATION_CREATION_REPLAY_PURGE_BATCH
 *
 * @description
 * The most expired rows one system transaction deletes.
 *
 * @type {number}
 */
export const ORGANIZATION_CREATION_REPLAY_PURGE_BATCH: number = 1_000;

/**
 * Constant ORGANIZATION_CREATION_REPLAY_PURGE_BUDGET_MS
 *
 * @description
 * How long one run keeps deleting, on the monotonic clock of the process, well within the 120 s its
 * job may run: batch after batch until one deletes fewer than its size or the budget is spent, so
 * it follows any admitted rate (at most `KEYED_ORGANIZATION_CREATION_BUDGET` live keyed creations
 * per user); the next tick continues. Each delete is bounded by the end of the budget too.
 *
 * @type {number}
 */
export const ORGANIZATION_CREATION_REPLAY_PURGE_BUDGET_MS: number = 60_000;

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
 * reservation, which its commit precedes. Every delete gets the end of the budget and the job's
 * abort signal: when either comes while it runs, its connection is destroyed and the run fails with
 * `OrganizationCreationReplayPurgeCutShortError`, so a stalled database never holds the run nor its
 * pooled connection, and the queue retries it.
 */
export class PurgeOrganizationCreationReplays {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the store of the expired records and the monotonic clock of the budget.
   *
   * @param {ExpiredOrganizationCreationReplays} expired - The store of the expired records.
   * @param {() => number} now - The monotonic clock, in milliseconds, the store's own.
   * @constructor
   */
  public constructor(
    private readonly expired: ExpiredOrganizationCreationReplays,
    private readonly now: () => number = (): number => performance.now(),
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Deletes expired rows until a batch deletes fewer than its size, the time budget is spent or
   * the job is aborted.
   *
   * @param {AbortSignal} signal - The signal of the job, checked before each batch and given to it.
   * @returns {Promise<number>} How many rows were deleted.
   * @throws {OrganizationCreationReplayPurgeCutShortError} When a delete was cut short once started.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    const deadline: number = this.now() + ORGANIZATION_CREATION_REPLAY_PURGE_BUDGET_MS;
    let deleted: number = 0;
    while (this.now() < deadline) {
      signal.throwIfAborted();
      const count: number = await this.expired.purge(ORGANIZATION_CREATION_REPLAY_PURGE_BATCH, {
        deadline,
        signal,
      });
      deleted += count;
      if (count < ORGANIZATION_CREATION_REPLAY_PURGE_BATCH) {
        break;
      }
    }
    return deleted;
  }
  // #endregion
}
