import {
  ENTERPRISE_AUDIT_RETENTION_DAYS,
  STANDARD_AUDIT_RETENTION_DAYS,
  auditRetentionDaysOf,
} from '../../../../../domain/policies/audit/audit-retention.policy.js';
import type { DueOrganization } from '../../../../models/audit/due-organization.model.js';
import type { PurgeWindow } from '../../../../models/audit/purge-window.model.js';
import type { BillingEntitlementSnapshot } from '../../../../models/billing/billing-entitlement-snapshot.model.js';
import type { BillingEntitlements } from '../../../../ports/outbound/billing/audit/billing-entitlements.port.js';
import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';

/** The most entries one transaction of the purge deletes. */
export const AUDIT_PURGE_BATCH: number = 1_000;

/** The most organizations one run of the purge examines. */
export const AUDIT_PURGE_ORGANIZATIONS: number = 500;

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
 * An entry older than 730 days, the longest retention, is deleted without asking anyone. An entry
 * between 90 and 730 days old is deleted only by a batch that Billing allowed right before it
 * (`getBillingEntitlementInternal`, asked afresh before each such batch, outside any transaction,
 * never stored): a plan other than `enterprise` allows it; `enterprise`, a failure or an answer
 * outside the contract stops the deletion of such entries for that organization in this run. The
 * local Billing projection decides nothing here.
 *
 * Fair and bounded: a run examines at most 500 organizations after the one the previous run handled
 * last, opens at most 5 deleting transactions for one organization and 50 in all, each deleting at
 * most 1,000 entries, then records where the next run resumes (wrapping around after the last
 * organization). Idempotent: an entry is deleted once, and a run that stops early leaves the rest
 * to the next one.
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
    const window: PurgeWindow = await this.expired.listDueOrganizations(
      await this.expired.purgeCursor(),
      RETENTION,
      AUDIT_PURGE_ORGANIZATIONS,
    );
    const budget: { batches: number; deleted: number } = { batches: 0, deleted: 0 };
    let stoppedAfter: string | null = null;
    let complete: boolean = true;
    for (const organization of window.due) {
      if (budget.batches >= AUDIT_PURGE_MAX_BATCHES) {
        complete = false;
        break;
      }
      await this.purgeOne(organization, budget, signal);
      stoppedAfter = organization.organizationId;
    }
    await this.expired.savePurgeCursor(
      !complete ? stoppedAfter : window.reachedEnd ? null : window.lastExamined,
    );
    return budget.deleted;
  }

  /**
   * Deletes the expired entries of one organization within the budget of the run: first those past
   * 730 days, then, batch by batch, those past 90 days while Billing allows each batch.
   *
   * @param {DueOrganization} organization - The organization.
   * @param {object} budget - The batches opened and the entries deleted so far in the run.
   * @param {AbortSignal} signal - Stops the run between two steps.
   * @returns {Promise<void>} Resolves once its visit ends.
   */
  private async purgeOne(
    organization: DueOrganization,
    budget: { batches: number; deleted: number },
    signal: AbortSignal,
  ): Promise<void> {
    const { organizationId } = organization;
    let visit: number = 0;
    const room = (): boolean =>
      visit < AUDIT_PURGE_BATCHES_PER_ORGANIZATION && budget.batches < AUDIT_PURGE_MAX_BATCHES;
    const batch = async (days: number): Promise<number> => {
      signal.throwIfAborted();
      const count: number = await this.expired.deleteOlderThan(
        organizationId,
        days,
        AUDIT_PURGE_BATCH,
      );
      visit += 1;
      budget.batches += 1;
      budget.deleted += count;
      return count;
    };
    let count: number = organization.pastLongest ? AUDIT_PURGE_BATCH : 0;
    while (count === AUDIT_PURGE_BATCH && room()) {
      count = await batch(RETENTION.longestDays);
    }
    if (!organization.needsPlan) {
      return;
    }
    count = AUDIT_PURGE_BATCH;
    while (count === AUDIT_PURGE_BATCH && room()) {
      signal.throwIfAborted();
      if ((await this.retentionOf(organizationId)) !== RETENTION.shortestDays) {
        return;
      }
      count = await batch(RETENTION.shortestDays);
    }
  }

  /**
   * The retention Billing allows now for an organization; the longest without an answer.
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
