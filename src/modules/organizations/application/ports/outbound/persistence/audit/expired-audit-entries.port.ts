import type { AuditRetentionRule } from '../../../../models/audit/audit-retention-rule.model.js';
import type { DueOrganization } from '../../../../models/audit/due-organization.model.js';

/**
 * The maintenance of the audit log across organizations, in bounded system transactions: the
 * deletion of the entries the retention no longer keeps, and the forgetting of the names of the
 * accounts the user directory holds as deleted.
 *
 * The retention of an organization is that of its plan when the Billing projection confirms it
 * (a row of `organization_seat_entitlements`, the legacy Free baseline of version zero included),
 * and otherwise 730 days, the longest: its plan is unknown, and the longest retention neither keeps
 * an entry indefinitely nor deletes the history of an `enterprise` organization early.
 */
export interface ExpiredAuditEntries {
  // #region Methods
  /**
   * The organizations after `after`, in id order, that hold an entry the purge may delete: older
   * than the retention of a confirmed plan, or, without one, older than the shortest retention,
   * since confirming the plan may let the purge delete it. Read in one read-only statement.
   *
   * @param {AuditRetentionRule} rule - The retention of the plans.
   * @param {string | null} after - The organization the previous run stopped after, or `null`.
   * @param {number} limit - The most organizations to answer.
   * @returns {Promise<readonly DueOrganization[]>} The organizations.
   */
  listDueOrganizations(
    rule: AuditRetentionRule,
    after: string | null,
    limit: number,
  ): Promise<readonly DueOrganization[]>;

  /**
   * Deletes, in one transaction, at most `limit` entries of one organization older than the
   * retention of its plan, read again under the seat admission lock that `ApplySeatEntitlement`
   * holds while it applies a Billing snapshot: a change of plan committed meanwhile is honored, and
   * one being applied waits for the deletion. Without a confirmed plan, the longest retention.
   *
   * @param {string} organizationId - The organization.
   * @param {AuditRetentionRule} rule - The retention of the plans.
   * @param {number} limit - The most entries to delete.
   * @returns {Promise<number>} How many were deleted.
   */
  deleteExpiredOf(organizationId: string, rule: AuditRetentionRule, limit: number): Promise<number>;

  /**
   * Where the next run of the purge starts: after the organization the previous run handled last.
   *
   * @returns {Promise<string | null>} The organization, or `null` to start from the first.
   */
  purgeCursor(): Promise<string | null>;

  /**
   * Records where the next run of the purge starts.
   *
   * @param {string | null} after - The organization handled last, or `null` to wrap around.
   * @returns {Promise<void>} Resolves once committed.
   */
  savePurgeCursor(after: string | null): Promise<void>;

  /**
   * Clears, in one transaction, the names of at most `limit` entries that still name an account
   * the user directory holds as deleted (as actor, as the account of a member target or as the
   * previous owner of a transfer), keeping the ids: `user.deleted.v1` leaves them to this
   * reconciliation, which also catches what a release without the audit log left.
   *
   * @param {number} limit - The most entries to change.
   * @returns {Promise<number>} How many changed.
   */
  forgetDeletedAccounts(limit: number): Promise<number>;
  // #endregion
}
