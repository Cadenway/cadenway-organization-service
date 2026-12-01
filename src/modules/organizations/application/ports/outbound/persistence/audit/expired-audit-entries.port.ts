import type { PurgeWindow } from '../../../../models/audit/purge-window.model.js';

/**
 * The maintenance of the audit log across organizations, in bounded system transactions: the
 * deletion of the entries a retention no longer keeps, and the forgetting of the names of the
 * accounts the user directory holds as deleted. The retention of an organization is decided by the
 * caller, from Billing; this port never reads a plan.
 */
export interface ExpiredAuditEntries {
  // #region Methods
  /**
   * Examines at most `limit` organizations after `after`, in id order, and answers those that hold
   * an entry older than `shortestDays`, with whether one of them is younger than `longestDays`
   * (only a plan can let the purge delete it). Read in one read-only statement.
   *
   * @param {string | null} after - The organization the previous run stopped after, or `null`.
   * @param {object} retention - The shortest and the longest retention, in days.
   * @param {number} limit - The most organizations to examine.
   * @returns {Promise<PurgeWindow>} The organizations with work and where the window ended.
   */
  listDueOrganizations(
    after: string | null,
    retention: { readonly shortestDays: number; readonly longestDays: number },
    limit: number,
  ): Promise<PurgeWindow>;

  /**
   * Deletes, in one transaction, at most `limit` of the oldest entries of one organization older
   * than `days`.
   *
   * @param {string} organizationId - The organization.
   * @param {number} days - The retention to apply, in days.
   * @param {number} limit - The most entries to delete.
   * @returns {Promise<number>} How many were deleted.
   */
  deleteOlderThan(organizationId: string, days: number, limit: number): Promise<number>;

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
