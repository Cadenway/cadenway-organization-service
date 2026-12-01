import {
  ENTERPRISE_AUDIT_RETENTION_DAYS,
  ENTERPRISE_PLAN,
  STANDARD_AUDIT_RETENTION_DAYS,
} from '../../../../../domain/policies/audit/audit-retention.policy.js';
import type { AuditRetentionRule } from '../../../../models/audit/audit-retention-rule.model.js';
import type { DueOrganization } from '../../../../models/audit/due-organization.model.js';
import type { BillingEntitlementSnapshot } from '../../../../models/billing/billing-entitlement-snapshot.model.js';
import type { RecordEntitlement } from '../../../../models/billing/record-entitlement.model.js';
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
 * confirm is asked to Billing first (`getBillingEntitlementInternal`, outside any transaction), and
 * its answer, the legacy Free baseline of version zero included, is stored as its plan; while
 * Billing does not answer, the organization keeps 730 days, the longest retention.
 *
 * Fair and bounded: a run resumes after the organization the previous run handled last, reads at
 * most 100 organizations with work, opens at most 5 deleting transactions for one of them and 50
 * in all, each deleting at most 1,000 entries under the seat admission lock of its organization,
 * then records where the next run resumes (wrapping around after the last organization). A large
 * backlog of one organization is drained over several visits and never starves the others.
 * Idempotent: an entry is deleted once, and a run that stops early leaves the rest to the next one.
 */
export class PurgeExpiredAuditEntries {
  // #region Constructor
  /** Takes the port that deletes expired entries, Billing and the recording of a snapshot. */
  public constructor(
    private readonly expired: ExpiredAuditEntries,
    private readonly billing: BillingEntitlements,
    private readonly recordEntitlement: RecordEntitlement,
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
      RULE,
      await this.expired.purgeCursor(),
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
      if (!organization.confirmed) {
        await this.confirmPlan(organization.organizationId);
      }
      let count: number = AUDIT_PURGE_BATCH;
      for (
        let visit: number = 0;
        count === AUDIT_PURGE_BATCH &&
        visit < AUDIT_PURGE_BATCHES_PER_ORGANIZATION &&
        batches < AUDIT_PURGE_MAX_BATCHES;
        visit += 1
      ) {
        signal.throwIfAborted();
        count = await this.expired.deleteExpiredOf(
          organization.organizationId,
          RULE,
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
   * Asks Billing for the plan of an organization and stores it; an unavailable Billing, or a
   * snapshot the projection refuses, leaves the plan unconfirmed for this run.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<void>} Resolves once tried.
   */
  private async confirmPlan(organizationId: string): Promise<void> {
    const snapshot: BillingEntitlementSnapshot | null = await this.billing.find(organizationId);
    if (snapshot === null) {
      return;
    }
    try {
      await this.recordEntitlement(organizationId, snapshot);
    } catch {
      // The organization keeps the longest retention until a later run confirms its plan.
    }
  }
  // #endregion
}
