import {
  ENTERPRISE_AUDIT_RETENTION_DAYS,
  ENTERPRISE_PLAN,
  STANDARD_AUDIT_RETENTION_DAYS,
} from '../../../../../domain/policies/audit/audit-retention.policy.js';
import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';

/** The most entries one transaction of the purge deletes. */
export const AUDIT_PURGE_BATCH: number = 1_000;

/** The most transactions one run of the purge opens; the next run continues. */
export const AUDIT_PURGE_MAX_BATCHES: number = 20;

/**
 * Deletes the audit entries older than the retention of their organization's current plan: 90
 * days, or 730 on `enterprise` (`openapi/public/organizations.yaml`, "Audit log"; a change of plan
 * applies to the entries already kept). Bounded: batches of 1,000 entries, each in its own system
 * transaction, one after the other until a batch deletes fewer or 20 batches ran, so a run never
 * holds locks or a connection for long and a large backlog drains over several runs. Idempotent:
 * an entry is deleted once, and a run that stops early leaves the rest to the next one.
 */
export class PurgeExpiredAuditEntries {
  // #region Constructor
  /** Takes the port that deletes expired entries. */
  public constructor(private readonly expired: ExpiredAuditEntries) {}
  // #endregion

  // #region Methods
  /**
   * Runs the purge.
   *
   * @param {AbortSignal} signal - Stops the run between two batches.
   * @returns {Promise<number>} How many entries were deleted.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    let deleted: number = 0;
    for (let batch: number = 0; batch < AUDIT_PURGE_MAX_BATCHES; batch += 1) {
      signal.throwIfAborted();
      const count: number = await this.expired.deleteBatch(
        {
          standardDays: STANDARD_AUDIT_RETENTION_DAYS,
          extendedPlan: ENTERPRISE_PLAN,
          extendedDays: ENTERPRISE_AUDIT_RETENTION_DAYS,
        },
        AUDIT_PURGE_BATCH,
      );
      deleted += count;
      if (count < AUDIT_PURGE_BATCH) {
        break;
      }
    }
    return deleted;
  }
  // #endregion
}
