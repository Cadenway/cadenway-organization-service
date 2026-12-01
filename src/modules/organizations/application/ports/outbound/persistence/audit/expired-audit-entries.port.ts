import type { AppliedPlan } from '../../../../models/audit/applied-plan.model.js';
import type { ErasureStep } from '../../../../models/audit/erasure-step.model.js';
import type { PurgeWindow } from '../../../../models/audit/purge-window.model.js';

/**
 * The maintenance of the audit log across organizations, in bounded system transactions: the
 * deletion of the entries a retention no longer keeps, and the forgetting of the names of the
 * accounts the user directory holds as deleted.
 */
export interface ExpiredAuditEntries {
  // #region Methods
  /**
   * Examines at most `limit` organizations after `after`, in id order, and answers those that hold
   * an entry that occurred before `shortestBefore`, with the plan applied to each (the Billing
   * projection, the legacy Free baseline of version 0 without one), whether one of those entries
   * occurred at or after `longestBefore` and whether one occurred before it. Read in one read-only
   * statement. The bounds come from `auditRetentionStart`, as those of the list and the export.
   *
   * @param {string | null} after - The organization the previous run stopped after, or `null`.
   * @param {object} cutoffs - The start of the shortest and of the longest retention.
   * @param {number} limit - The most organizations to examine.
   * @returns {Promise<PurgeWindow>} The organizations with work and where the window ended.
   */
  listDueOrganizations(
    after: string | null,
    cutoffs: { readonly shortestBefore: Date; readonly longestBefore: Date },
    limit: number,
  ): Promise<PurgeWindow>;

  /**
   * Deletes, in one transaction, at most `limit` of the oldest entries of one organization that
   * occurred before `before`, the start of its retention (`auditRetentionStart`, the bound the list
   * and the export keep from). With `whileApplied`, the transaction first takes the seat admission
   * lock `ApplySeatEntitlement` holds while it applies a Billing snapshot, reads the applied plan
   * again and deletes nothing unless its plan and exact version are still those given.
   *
   * @param {string} organizationId - The organization.
   * @param {Date} before - The start of the retention: older entries are deleted.
   * @param {number} limit - The most entries to delete.
   * @param {AppliedPlan | null} whileApplied - The applied plan the deletion depends on, or `null`.
   * @returns {Promise<number | null>} How many were deleted, or `null` when the plan changed.
   */
  deleteOlderThan(
    organizationId: string,
    before: Date,
    limit: number,
    whileApplied: AppliedPlan | null,
  ): Promise<number | null>;

  /**
   * Where the next run of the purge starts: after the organization a run handled last.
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
   * Clears, in one transaction, the names that accounts the user directory holds as deleted still
   * carry (as actor, as the account of a member target or as the previous owner of a transfer),
   * keeping the ids: at most `limit` distinct entries, for the deleted accounts among a bounded
   * window of the directory after its own cursor, which the transaction moves past the window only
   * when it selected fewer than `limit` candidates, whatever a concurrent deletion left it to change.
   *
   * @param {number} limit - The most entries to change.
   * @returns {Promise<ErasureStep>} What it changed and whether the window reached the end.
   */
  forgetDeletedAccounts(limit: number): Promise<ErasureStep>;
  // #endregion
}
