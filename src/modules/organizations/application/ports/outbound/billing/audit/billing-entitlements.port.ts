import type { BillingEntitlementSnapshot } from '../../../../models/billing/billing-entitlement-snapshot.model.js';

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
   * @returns {Promise<BillingEntitlementSnapshot | null>} The snapshot, or `null` when Billing is not
   * configured, unavailable (`503 billing.unavailable`) or answers anything the contract does not.
   */
  find(organizationId: string): Promise<BillingEntitlementSnapshot | null>;
  // #endregion
}
