import type { BillingEntitlementAnswer } from '../../../../models/billing/billing-entitlement-answer.model.js';

/**
 * The committed entitlement Billing holds for an organization (`getBillingEntitlementInternal`),
 * read outside any transaction. Version zero is the legacy Free baseline of an organization that
 * never changed plan.
 */
export interface BillingEntitlements {
  // #region Methods
  /**
   * Reads the current entitlement of an organization.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<BillingEntitlementAnswer>} The snapshot, or why Billing confirmed none; never
   * rejects.
   */
  find(organizationId: string): Promise<BillingEntitlementAnswer>;
  // #endregion
}
