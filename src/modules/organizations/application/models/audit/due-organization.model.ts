/** An organization the audit purge has work for. */
export interface DueOrganization {
  // #region Properties
  /** The organization. */
  readonly organizationId: string;

  /**
   * Whether it holds an entry between the shortest and the longest retention, which only its plan,
   * asked to Billing, can let the purge delete; entries past the longest are deleted without it.
   */
  readonly needsPlan: boolean;

  /** Whether it holds an entry older than the longest retention, deleted without asking anyone. */
  readonly pastLongest: boolean;
  // #endregion
}
