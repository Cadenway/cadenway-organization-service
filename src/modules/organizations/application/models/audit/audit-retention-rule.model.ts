/** The retention of the audit log by plan, as the domain decides it (`audit-retention.policy`). */
export interface AuditRetentionRule {
  // #region Properties
  /** The days kept on any plan but the extended one. */
  readonly standardDays: number;

  /** The plan that keeps the log longer. */
  readonly extendedPlan: string;

  /** The days kept on that plan. */
  readonly extendedDays: number;
  // #endregion
}
