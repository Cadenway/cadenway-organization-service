import type { AuditEntryDraft } from '../../../../models/audit/audit-entry-draft.model.js';

/**
 * Records the entries of the audit log of an organization in the transaction of the store that
 * provides it, so an entry commits or rolls back with the action it describes. The recorder reads
 * the names the entry keeps (the actor, a member target, the previous owner of a transfer) from
 * the user directory and the label of an organization target from the organization, as they are
 * in that transaction. An entry is never changed once recorded, except for the names that
 * `AuditLogRepository.forgetAccount` clears.
 */
export interface AuditRecorder {
  // #region Methods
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
