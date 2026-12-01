/** What one transaction of the erasure of deleted accounts did. */
export interface ErasureStep {
  // #region Properties
  /** How many distinct entries it changed. */
  readonly changed: number;

  /** Whether its window reached the last entry of the directory, so the next one starts over. */
  readonly wrapped: boolean;
  // #endregion
}
