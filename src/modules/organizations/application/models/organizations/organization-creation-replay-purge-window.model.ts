/**
 * Interface OrganizationCreationReplayPurgeWindow
 *
 * @description
 * When a call of the purge of the keyed creation records must be over, and the signal that cancels
 * it sooner.
 */
export interface OrganizationCreationReplayPurgeWindow {
  // #region Properties
  /**
   * Property deadline
   *
   * @description
   * The instant, in milliseconds on the monotonic clock of the purge (`performance.now()`), the call
   * must be over by.
   *
   * @type {number}
   * @readonly
   */
  readonly deadline: number;

  /**
   * Property signal
   *
   * @description
   * The abort signal of the job.
   *
   * @type {AbortSignal}
   * @readonly
   */
  readonly signal: AbortSignal;
  // #endregion
}
