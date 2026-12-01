import type { BillingFailure } from '../billing/billing-failure.model.js';

/** What one run of the audit purge did and what it skipped. */
export interface PurgeOutcome {
  // #region Properties
  /** How many entries it deleted. */
  readonly deleted: number;

  /** How many organizations it skipped on an error of their own, the cursor moved past them. */
  readonly failedOrganizations: number;

  /**
   * How many organizations it kept at the longer retention because Billing confirmed nothing, by
   * reason; an `enterprise` answer, a valid veto, counts in none.
   */
  readonly unconfirmed: Readonly<Record<BillingFailure, number>>;
  // #endregion
}
