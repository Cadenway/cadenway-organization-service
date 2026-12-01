import type { AuditEntryDraft } from '../../../../models/audit/audit-entry-draft.model.js';

/**
 * Records the entries of the audit log of an organization in the transaction of the store that
 * provides it, so an entry commits or rolls back with the action it describes. The recorder reads
 * the names the entry keeps (the actor, a member target, the previous owner of a transfer) from
 * the user directory and the label of an organization target from the organization, as they are
 * in that transaction. An entry is never changed once recorded, except for the names of a deleted
 * account, which the hourly reconciliation clears (`ExpiredAuditEntries.forgetDeletedAccounts`).
 */
export interface AuditRecorder {
  // #region Methods
  /**
   * Holds, until the transaction ends, the directory entries of the accounts the entries of this
   * transaction will name (its actor, the account of a member target), in share mode. A use case
   * that locks memberships calls it first, before any other lock: the deletion of an account locks
   * its directory entry, then its memberships, so taking the directory entries first keeps one lock
   * order, and a deletion and an action that names the account always run one after the other.
   *
   * @param {readonly string[]} userIds - The accounts.
   * @returns {Promise<void>} Resolves once held.
   */
  holdNames(userIds: readonly string[]): Promise<void>;

  /**
   * Records one entry. A fact of another service whose `sourceEventId` is already recorded in the
   * organization is ignored, so a redelivery records nothing more.
   *
   * @param {AuditEntryDraft} entry - The entry.
   * @returns {Promise<void>} Resolves once written in the transaction.
   */
  record(entry: AuditEntryDraft): Promise<void>;
  // #endregion
}
