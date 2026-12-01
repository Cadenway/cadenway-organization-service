import type { AuditRetentionRule } from '../../../../models/audit/audit-retention-rule.model.js';

/**
 * Deletes the audit entries the retention of their organization no longer keeps, across
 * organizations, in bounded system transactions: the plan of each organization is the latest
 * Billing entitlement this service applied (Free without one).
 */
export interface ExpiredAuditEntries {
  // #region Methods
  /**
   * Deletes at most `limit` expired entries in one transaction.
   *
   * @param {AuditRetentionRule} rule - The retention of the plans.
   * @param {number} limit - The most entries to delete.
   * @returns {Promise<number>} How many were deleted; fewer than `limit` means none is left.
   */
  deleteBatch(rule: AuditRetentionRule, limit: number): Promise<number>;
  // #endregion
}
