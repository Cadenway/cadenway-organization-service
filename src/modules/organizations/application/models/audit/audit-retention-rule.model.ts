/** The retention of the audit log by plan, as the domain decides it (`audit-retention.policy`). */
export interface AuditRetentionRule {
  // #region Properties
  /** The days kept on any plan but the extended one. */
  readonly standardDays: number;

  /** The plan that keeps the log longer. */
  readonly extendedPlan: string;

  /** The days kept on that plan. */
  readonly extendedDays: number;

  /**
   * The days kept while the plan of an organization is not confirmed: the longest retention, so an
   * unknown plan never keeps an entry indefinitely nor deletes the history of an extended plan.
   */
  readonly unconfirmedDays: number;
  // #endregion
}
