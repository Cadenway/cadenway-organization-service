/**
 * The plan applied to an organization: its Billing projection (`organization_seat_entitlements`),
 * or the legacy Free baseline of version 0 when the projection holds none.
 */
export interface AppliedPlan {
  // #region Properties
  /** The plan. */
  readonly plan: string;

  /**
   * The version of the applied entitlement, exact, in decimal (a `bigint` column up to 2^53 - 1);
   * `'0'` for the legacy Free baseline.
   */
  readonly version: string;
  // #endregion
}
