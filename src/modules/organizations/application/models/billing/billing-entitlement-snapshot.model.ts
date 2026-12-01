/** A complete entitlement snapshot of Billing (`BillingEntitlement` of its internal contract). */
export interface BillingEntitlementSnapshot {
  // #region Properties
  /** The plan, `free`, `team` or `enterprise` today. */
  readonly plan: string;

  /** The seats the plan allows. */
  readonly seatLimit: number;

  /** The attachment bytes the plan allows. */
  readonly storageByteLimit: number;

  /** The version of the entitlement in its organization; zero for the legacy Free baseline. */
  readonly version: number;
  // #endregion
}
