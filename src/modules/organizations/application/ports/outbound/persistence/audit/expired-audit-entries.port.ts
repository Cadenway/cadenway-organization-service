import type { AuditRetentionRule } from '../../../../models/audit/audit-retention-rule.model.js';

/**
 * The maintenance of the audit log across organizations, in bounded system transactions: the
 * deletion of the entries the retention no longer keeps, and the forgetting of the names of the
 * accounts the user directory holds as deleted.
 *
 * Only an organization whose plan is confirmed is purged: one with a row of the Billing projection
 * (`organization_seat_entitlements`). Without one, its plan is unknown (the projection is not
 * enabled, or Billing never sent a snapshot), and its entries are kept until it is known, since an
 * `enterprise` organization would otherwise lose irreversibly the entries older than 90 days.
 */
export interface ExpiredAuditEntries {
  // #region Methods
  /**
   * The organizations with a confirmed plan that hold an entry older than its retention, in id
   * order, read in one read-only statement.
   *
   * @param {AuditRetentionRule} rule - The retention of the plans.
   * @param {number} limit - The most organizations to answer.
   * @returns {Promise<readonly string[]>} Their ids.
   */
  listDueOrganizations(rule: AuditRetentionRule, limit: number): Promise<readonly string[]>;

  /**
   * Deletes, in one transaction, at most `limit` entries of one organization older than the
   * retention of its plan, read again under the seat admission lock that `ApplySeatEntitlement`
   * holds while it applies a Billing snapshot: a change of plan committed meanwhile is honored, and
   * one being applied waits for the deletion. Deletes nothing once the plan is no longer confirmed.
   *
   * @param {string} organizationId - The organization.
   * @param {AuditRetentionRule} rule - The retention of the plans.
   * @param {number} limit - The most entries to delete.
   * @returns {Promise<number>} How many were deleted.
   */
  deleteExpiredOf(organizationId: string, rule: AuditRetentionRule, limit: number): Promise<number>;

  /**
   * Clears, in one transaction, the names of at most `limit` entries that still name an account
   * the user directory holds as deleted (as actor, as the account of a member target or as the
   * previous owner of a transfer), keeping the ids: the entries a deletion applied by a release
   * without the audit log, or recorded while one ran, left named.
   *
   * @param {number} limit - The most entries to change.
   * @returns {Promise<number>} How many changed.
   */
  forgetDeletedAccounts(limit: number): Promise<number>;
  // #endregion
}
