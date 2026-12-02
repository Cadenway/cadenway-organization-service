/** A pending deletion and the organization sequence read in the same snapshot. */
export interface PendingOrganizationDeletionView {
  // #region Properties
  /** The organization whose deletion is pending. */
  readonly organizationId: string;

  /** The current deletion sequence. */
  readonly deletionSequence: number;

  /** The pending deletion. */
  readonly deletionId: string;

  /** When final deletion is due. */
  readonly deleteAt: Date;
  // #endregion
}
