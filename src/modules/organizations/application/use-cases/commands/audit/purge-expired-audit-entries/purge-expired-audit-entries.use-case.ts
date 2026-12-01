import {
  ENTERPRISE_AUDIT_RETENTION_DAYS,
  ENTERPRISE_PLAN,
  STANDARD_AUDIT_RETENTION_DAYS,
} from '../../../../../domain/policies/audit/audit-retention.policy.js';
import type { DueOrganization } from '../../../../models/audit/due-organization.model.js';
import type { PurgeWindow } from '../../../../models/audit/purge-window.model.js';
import type { BillingEntitlementSnapshot } from '../../../../models/billing/billing-entitlement-snapshot.model.js';
import type { BillingEntitlements } from '../../../../ports/outbound/billing/audit/billing-entitlements.port.js';
import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';

/** The most entries one transaction of the purge deletes. */
export const AUDIT_PURGE_BATCH: number = 1_000;

/** The most organizations one run of the purge examines. */
export const AUDIT_PURGE_ORGANIZATIONS: number = 500;

/** The most deleting transactions one run opens for one organization; the next visit continues. */
export const AUDIT_PURGE_BATCHES_PER_ORGANIZATION: number = 5;

/** The most deleting transactions one run of the purge opens; the next run continues. */
export const AUDIT_PURGE_MAX_BATCHES: number = 50;

/** How long one run of the purge may work, in milliseconds: 240 s of the 300 s of its job. */
export const AUDIT_PURGE_BUDGET_MS: number = 240_000;

/** The shortest and the longest retention, in days. */
const RETENTION: { readonly shortestDays: number; readonly longestDays: number } = {
  shortestDays: STANDARD_AUDIT_RETENTION_DAYS,
  longestDays: ENTERPRISE_AUDIT_RETENTION_DAYS,
};

/**
 * Deletes the audit entries older than the retention of their organization's applied plan
 * (`openapi/internal/organization-service.yaml`, "Audit log": 90 days, or 730 while the latest
 * entitlement applied from `subscription.changed.v1` is `enterprise`). The applied plan is the
 * Billing projection, the legacy Free baseline of version 0 without one.
 *
 * - An entry older than 730 days, the longest retention, is deleted without asking anyone.
 * - An entry between 90 and 730 days old is deleted only when the applied plan is not
 *   `enterprise`, and only by a batch that Billing did not veto right before it
 *   (`getBillingEntitlementInternal`, asked outside any transaction): an `enterprise` answer or any
 *   failure skips the organization in this run. Billing can only keep entries longer, never shorten
 *   their retention. The batch then takes the seat admission lock and deletes nothing unless the
 *   applied plan and its version are still those read with the window, so an upgrade applied
 *   meanwhile skips it.
 *
 * Fair and bounded: a run examines at most 500 organizations after the one the previous run handled
 * last, opens at most 5 deleting transactions for one organization and 50 in all, each deleting at
 * most 1,000 entries, stops starting work after 240 seconds, and records after every organization
 * where the next run resumes, so a retry after a slow run never handles the same organizations
 * again. Idempotent: an entry is deleted once.
 */
export class PurgeExpiredAuditEntries {
  // #region Constructor
  /** Takes the port that deletes expired entries, Billing and the clock of the run's budget. */
  public constructor(
    private readonly expired: ExpiredAuditEntries,
    private readonly billing: BillingEntitlements,
    private readonly clock: Clock,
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
    const deadline: number = this.clock.now().getTime() + AUDIT_PURGE_BUDGET_MS;
    const inTime = (): boolean => this.clock.now().getTime() < deadline;
    const window: PurgeWindow = await this.expired.listDueOrganizations(
      await this.expired.purgeCursor(),
      RETENTION,
      AUDIT_PURGE_ORGANIZATIONS,
    );
    const budget: { batches: number; deleted: number } = { batches: 0, deleted: 0 };
    for (const organization of window.due) {
      if (budget.batches >= AUDIT_PURGE_MAX_BATCHES || !inTime()) {
        return budget.deleted;
      }
      await this.purgeOne(organization, budget, signal, inTime);
      await this.expired.savePurgeCursor(organization.organizationId);
    }
    await this.expired.savePurgeCursor(window.reachedEnd ? null : window.lastExamined);
    return budget.deleted;
  }

  /**
   * Deletes the expired entries of one organization within the budget of the run.
   *
   * @param {DueOrganization} organization - The organization and its applied plan.
   * @param {object} budget - The batches opened and the entries deleted so far in the run.
   * @param {AbortSignal} signal - Stops the run between two steps.
   * @param {() => boolean} inTime - Whether the run may still start work.
   * @returns {Promise<void>} Resolves once its visit ends.
   */
  private async purgeOne(
    organization: DueOrganization,
    budget: { batches: number; deleted: number },
    signal: AbortSignal,
    inTime: () => boolean,
  ): Promise<void> {
    const { organizationId, applied } = organization;
    let visit: number = 0;
    const room = (): boolean =>
      visit < AUDIT_PURGE_BATCHES_PER_ORGANIZATION &&
      budget.batches < AUDIT_PURGE_MAX_BATCHES &&
      inTime();
    const batch = async (shortened: boolean): Promise<number | null> => {
      signal.throwIfAborted();
      const count: number | null = await this.expired.deleteOlderThan(
        organizationId,
        shortened ? RETENTION.shortestDays : RETENTION.longestDays,
        AUDIT_PURGE_BATCH,
        shortened ? applied : null,
      );
      visit += 1;
      budget.batches += 1;
      budget.deleted += count ?? 0;
      return count;
    };
    let count: number | null = organization.pastLongest ? AUDIT_PURGE_BATCH : 0;
    while (count === AUDIT_PURGE_BATCH && room()) {
      count = await batch(false);
    }
    if (!organization.needsPlan || applied.plan === ENTERPRISE_PLAN) {
      return;
    }
    count = AUDIT_PURGE_BATCH;
    while (count === AUDIT_PURGE_BATCH && room()) {
      signal.throwIfAborted();
      if (await this.vetoed(organizationId)) {
        return;
      }
      count = await batch(true);
    }
  }

  /**
   * Whether Billing keeps the entries of an organization longer now: an `enterprise` answer, or no
   * answer at all.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<boolean>} `true` to skip the shorter retention in this run.
   */
  private async vetoed(organizationId: string): Promise<boolean> {
    const snapshot: BillingEntitlementSnapshot | null = await this.billing.find(organizationId);
    return snapshot === null || snapshot.plan === ENTERPRISE_PLAN;
  }
  // #endregion
}
