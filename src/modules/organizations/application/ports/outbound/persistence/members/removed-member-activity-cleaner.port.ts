/**
 * Interface RemovedMemberActivityCleaner
 *
 * @description
 * Clears the last activity a removed membership still holds: the removals of a release before
 * `0023` leave it. Bounded system transactions, idempotent.
 */
export interface RemovedMemberActivityCleaner {
  // #region Methods
  /**
   * Method clear
   *
   * @description
   * Clears every removed membership that still holds a window, batch after batch.
   *
   * @param {AbortSignal} signal - Checked before each batch.
   * @returns {Promise<number>} The memberships cleared.
   */
  clear(signal: AbortSignal): Promise<number>;
  // #endregion
}
