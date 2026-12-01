import {
  ENTERPRISE_AUDIT_RETENTION_DAYS,
  ENTERPRISE_PLAN,
  STANDARD_AUDIT_RETENTION_DAYS,
} from '../../../../../domain/policies/audit/audit-retention.policy.js';
import type { AuditRetentionRule } from '../../../../models/audit/audit-retention-rule.model.js';
import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';

/** The most entries one transaction of the purge deletes. */
export const AUDIT_PURGE_BATCH: number = 1_000;

/** The most organizations one run of the purge reads. */
export const AUDIT_PURGE_ORGANIZATIONS: number = 100;

/** The most deleting transactions one run of the purge opens; the next run continues. */
export const AUDIT_PURGE_MAX_BATCHES: number = 50;

/** The retention of the plans, as the domain decides it. */
const RULE: AuditRetentionRule = {
  standardDays: STANDARD_AUDIT_RETENTION_DAYS,
  extendedPlan: ENTERPRISE_PLAN,
  extendedDays: ENTERPRISE_AUDIT_RETENTION_DAYS,
  unconfirmedDays: ENTERPRISE_AUDIT_RETENTION_DAYS,
};

/**
 * Deletes the audit entries older than the retention of their organization's current plan: 90
 * days, or 730 on `enterprise` (`openapi/public/organizations.yaml`, "Audit log"; a change of plan
 * applies to the entries already kept). An organization whose plan the Billing projection does not
 * confirm keeps 730 days, the longest retention, until its plan is known (`ExpiredAuditEntries`). Bounded: at most 100 organizations a run, batches of 1,000 entries of
 * one organization, each in its own transaction under the seat admission lock, at most 50 batches
 * a run. Idempotent: an entry is deleted once, and a run that stops early leaves the rest to the
 * next one.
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
   * @param {AbortSignal} signal - Stops the run between two transactions.
   * @returns {Promise<number>} How many entries were deleted.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    signal.throwIfAborted();
    const organizationIds: readonly string[] = await this.expired.listDueOrganizations(
      RULE,
      AUDIT_PURGE_ORGANIZATIONS,
    );
    let deleted: number = 0;
    let batches: number = 0;
    for (const organizationId of organizationIds) {
      let count: number = AUDIT_PURGE_BATCH;
      while (count === AUDIT_PURGE_BATCH && batches < AUDIT_PURGE_MAX_BATCHES) {
        signal.throwIfAborted();
        count = await this.expired.deleteExpiredOf(organizationId, RULE, AUDIT_PURGE_BATCH);
        batches += 1;
        deleted += count;
      }
    }
    return deleted;
  }
  // #endregion
}
