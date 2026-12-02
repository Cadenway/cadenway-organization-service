import type { RemovedMemberActivityCleaner } from '../../../../ports/outbound/persistence/members/removed-member-activity-cleaner.port.js';

/**
 * Class ClearRemovedMemberActivity
 *
 * @description
 * Clears the last activity of the removed memberships (the system job
 * `organization.clear-removed-member-activity`, every hour, whatever
 * `ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED` says): only an active membership keeps a window, and
 * this release clears it with the removal, but a replica of an earlier release still serving during
 * a rolling upgrade, or after a rollback, removes memberships without clearing it. The migrator
 * runs the same cleanup on every run; this catches what older replicas remove after it.
 */
export class ClearRemovedMemberActivity {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the cleaner.
   *
   * @param {RemovedMemberActivityCleaner} cleaner - The bounded system cleanup.
   * @constructor
   */
  public constructor(private readonly cleaner: RemovedMemberActivityCleaner) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Runs one cleanup.
   *
   * @param {AbortSignal} signal - The signal of the job.
   * @returns {Promise<number>} The memberships cleared.
   */
  public execute(signal: AbortSignal): Promise<number> {
    return this.cleaner.clear(signal);
  }
  // #endregion
}
