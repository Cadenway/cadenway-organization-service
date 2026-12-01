import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';

/** The most entries one transaction of the forgetting changes. */
export const AUDIT_FORGET_BATCH: number = 1_000;

/** The most transactions one run of the forgetting opens; the next run continues. */
export const AUDIT_FORGET_MAX_BATCHES: number = 10;

/**
 * Reconciles the audit log with the tombstones of the user directory: clears the names that
 * accounts the directory holds as deleted still carry, as actor, as the account of a member target
 * or as the previous owner of a transfer, keeping the ids (`user.deleted.v1`, "Audit log"). It
 * catches what `RemoveDeletedUser` could not: a deletion applied by a release without the audit
 * log while this one was rolled out or rolled back, and the entries such a release recorded
 * afterwards. Bounded: batches of 1,000 entries, each in its own system transaction, at most 10 a
 * run, until a batch changes fewer. Idempotent: a cleared name stays cleared.
 */
export class ForgetDeletedAccounts {
  // #region Constructor
  /** Takes the port that clears the names. */
  public constructor(private readonly entries: ExpiredAuditEntries) {}
  // #endregion

  // #region Methods
  /**
   * Runs the forgetting.
   *
   * @param {AbortSignal} signal - Stops the run between two transactions.
   * @returns {Promise<number>} How many entries changed.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    let changed: number = 0;
    for (let batch: number = 0; batch < AUDIT_FORGET_MAX_BATCHES; batch += 1) {
      signal.throwIfAborted();
      const count: number = await this.entries.forgetDeletedAccounts(AUDIT_FORGET_BATCH);
      changed += count;
      if (count < AUDIT_FORGET_BATCH) {
        break;
      }
    }
    return changed;
  }
  // #endregion
}
