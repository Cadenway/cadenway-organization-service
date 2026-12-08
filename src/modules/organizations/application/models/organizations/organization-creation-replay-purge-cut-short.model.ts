/**
 * Class OrganizationCreationReplayPurgeCutShortError
 *
 * @description
 * A delete of the purge of the keyed creation records given up on once started, by the deadline of
 * its run or the abort of its job: its connection was destroyed, so the call settled at once even
 * on a stalled socket, and its outcome is unknown (a commit may have taken effect). The run fails,
 * so the queue retries it: a delete of expired rows is safe to run again.
 */
export class OrganizationCreationReplayPurgeCutShortError extends Error {
  // #region Properties
  /**
   * Property trigger
   *
   * @description
   * What cut the delete short.
   *
   * @type {'deadline' | 'abort'}
   * @readonly
   */
  public readonly trigger: 'deadline' | 'abort';
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Names what cut the delete short.
   *
   * @param {'deadline' | 'abort'} trigger - The deadline of the run or the abort of the job.
   * @param {unknown} cause - The error the discarded transaction settled with.
   * @constructor
   */
  public constructor(trigger: 'deadline' | 'abort', cause?: unknown) {
    super(`The purge of the keyed organization creation records was cut short by its ${trigger}.`, {
      cause,
    });
    this.name = 'OrganizationCreationReplayPurgeCutShortError';
    this.trigger = trigger;
  }
  // #endregion
}
