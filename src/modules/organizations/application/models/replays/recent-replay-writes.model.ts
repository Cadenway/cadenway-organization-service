/**
 * Interface RecentReplayWrites
 *
 * @description
 * The replay records one organization wrote for one operation in the last hour.
 */
export interface RecentReplayWrites {
  // #region Properties
  /** How many. */
  readonly count: number;

  /** When the oldest of them was written, or `null` without any. */
  readonly oldest: Date | null;
  // #endregion
}
