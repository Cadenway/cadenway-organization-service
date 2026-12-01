import type { ErasureStep } from '../../../../models/audit/erasure-step.model.js';
import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';

/** The most entries one transaction of the forgetting changes. */
export const AUDIT_FORGET_BATCH: number = 1_000;

/** The most transactions one run of the forgetting opens; the next run continues. */
export const AUDIT_FORGET_MAX_BATCHES: number = 20;

/**
 * Reconciles the audit log with the tombstones of the user directory: clears the names that
 * accounts the directory holds as deleted still carry, as actor, as the account of a member target
 * or as the previous owner of a transfer, keeping the ids (`user.deleted.v1`, "Audit log"):
 * `RemoveDeletedUser` leaves them all to it, and it also catches a deletion applied by a release
 * without the audit log. Bounded: each system transaction reads a window of at most 1,000 directory
 * entries after the cursor of the erasure and changes at most 1,000 distinct entries; at most 20
 * transactions a run, until the windows reach the end of the directory. Idempotent: a cleared name
 * stays cleared, and the next run continues from the cursor.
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
      const step: ErasureStep = await this.entries.forgetDeletedAccounts(AUDIT_FORGET_BATCH);
      changed += step.changed;
      if (step.wrapped) {
        break;
      }
    }
    return changed;
  }
  // #endregion
}
