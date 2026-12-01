import {
  ENTERPRISE_AUDIT_RETENTION_DAYS,
  STANDARD_AUDIT_RETENTION_DAYS,
  auditRetentionDaysOf,
} from '../../../../../domain/policies/audit/audit-retention.policy.js';
import type { DueOrganization } from '../../../../models/audit/due-organization.model.js';
import type { BillingEntitlementSnapshot } from '../../../../models/billing/billing-entitlement-snapshot.model.js';
import type { BillingEntitlements } from '../../../../ports/outbound/billing/audit/billing-entitlements.port.js';
import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';

/** The most entries one transaction of the purge deletes. */
export const AUDIT_PURGE_BATCH: number = 1_000;

/** The most organizations one run of the purge reads. */
export const AUDIT_PURGE_ORGANIZATIONS: number = 100;

/** The most deleting transactions one run opens for one organization; the next visit continues. */
export const AUDIT_PURGE_BATCHES_PER_ORGANIZATION: number = 5;

/** The most deleting transactions one run of the purge opens; the next run continues. */
export const AUDIT_PURGE_MAX_BATCHES: number = 50;

/** The shortest and the longest retention, in days. */
const RETENTION: { readonly shortestDays: number; readonly longestDays: number } = {
  shortestDays: STANDARD_AUDIT_RETENTION_DAYS,
  longestDays: ENTERPRISE_AUDIT_RETENTION_DAYS,
};

/**
 * Deletes the audit entries older than the retention of their organization's plan: 90 days, or
 * 730 on `enterprise` (`openapi/public/organizations.yaml`, "Audit log"; a change of plan applies
 * to the entries already kept).
 *
 * The plan is Billing's, asked afresh in each run (`getBillingEntitlementInternal`, outside any
 * transaction) and used for this run only, never stored: the local Billing projection decides
 * nothing here. An entry older than 730 days, the longest retention, is deleted without asking;
 * an organization holding entries between 90 and 730 days old asks Billing first, and keeps 730
 * days when Billing does not answer, answers outside its contract or says `enterprise`, 90 days
 * otherwise. So a missing answer never deletes an `enterprise` history early, and no entry is kept
 * beyond 730 days.
 *
 * Fair and bounded: a run resumes after the organization the previous run handled last, reads at
 * most 100 organizations with work, opens at most 5 deleting transactions for one of them and 50
 * in all, each deleting at most 1,000 entries, then records where the next run resumes (wrapping
 * around after the last organization). A large backlog of one organization is drained over several
 * visits and never starves the others. Idempotent: an entry is deleted once, and a run that stops
 * early leaves the rest to the next one.
 */
export class PurgeExpiredAuditEntries {
  // #region Constructor
  /** Takes the port that deletes expired entries and Billing. */
  public constructor(
    private readonly expired: ExpiredAuditEntries,
    private readonly billing: BillingEntitlements,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Runs the purge.
   *
   * @param {AbortSignal} signal - Stops the run between two steps.
   * @returns {Promise<number>} How many entries were deleted.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    signal.throwIfAborted();
    const due: readonly DueOrganization[] = await this.expired.listDueOrganizations(
      await this.expired.purgeCursor(),
      RETENTION,
      AUDIT_PURGE_ORGANIZATIONS,
    );
    let deleted: number = 0;
    let batches: number = 0;
    let last: string | null = null;
    for (const organization of due) {
      if (batches >= AUDIT_PURGE_MAX_BATCHES) {
        break;
      }
      signal.throwIfAborted();
      const days: number = organization.needsPlan
        ? await this.retentionOf(organization.organizationId)
        : RETENTION.longestDays;
      let count: number = AUDIT_PURGE_BATCH;
      for (
        let visit: number = 0;
        count === AUDIT_PURGE_BATCH &&
        visit < AUDIT_PURGE_BATCHES_PER_ORGANIZATION &&
        batches < AUDIT_PURGE_MAX_BATCHES;
        visit += 1
      ) {
        signal.throwIfAborted();
        count = await this.expired.deleteOlderThan(
          organization.organizationId,
          days,
          AUDIT_PURGE_BATCH,
        );
        batches += 1;
        deleted += count;
      }
      last = organization.organizationId;
    }
    const finished: boolean = last === (due.at(-1)?.organizationId ?? null);
    await this.expired.savePurgeCursor(
      finished && due.length < AUDIT_PURGE_ORGANIZATIONS ? null : last,
    );
    return deleted;
  }

  /**
   * The retention of an organization for this run, from the plan Billing answers now; the longest
   * without an answer.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<number>} The retention, in days.
   */
  private async retentionOf(organizationId: string): Promise<number> {
    const snapshot: BillingEntitlementSnapshot | null = await this.billing.find(organizationId);
    return snapshot === null ? RETENTION.longestDays : auditRetentionDaysOf(snapshot.plan);
  }
  // #endregion
}
