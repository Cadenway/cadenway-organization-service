import {
  auditRetentionStart,
  ENTERPRISE_AUDIT_RETENTION_DAYS,
  ENTERPRISE_PLAN,
  STANDARD_AUDIT_RETENTION_DAYS,
} from '../../../../../domain/policies/audit/audit-retention.policy.js';
import type { DueOrganization } from '../../../../models/audit/due-organization.model.js';
import type { PurgeOutcome } from '../../../../models/audit/purge-outcome.model.js';
import type { PurgeWindow } from '../../../../models/audit/purge-window.model.js';
import type { BillingEntitlementAnswer } from '../../../../models/billing/billing-entitlement-answer.model.js';
import type { BillingFailure } from '../../../../models/billing/billing-failure.model.js';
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

/**
 * How many organizations in a row may fail before the run itself fails, so an outage of the
 * database leaves the queue's retry to the job instead of moving the cursor past every organization.
 */
export const AUDIT_PURGE_MAX_CONSECUTIVE_FAILURES: number = 3;

/** The progress of one run. */
interface RunState {
  // #region Properties
  /** The deleting transactions opened. */
  batches: number;

  /** The entries deleted. */
  deleted: number;

  /** The organizations skipped on an error of their own. */
  failedOrganizations: number;

  /** The organizations Billing confirmed nothing for, by reason. */
  readonly unconfirmed: Record<BillingFailure, number>;
  // #endregion
}

/**
 * Deletes the audit entries older than the retention of their organization's applied plan
 * (`openapi/internal/organization-service.yaml`, "Audit log": 90 days, or 730 while the latest
 * entitlement applied from `subscription.changed.v1` is `enterprise`). The applied plan is the
 * Billing projection, the legacy Free baseline of version 0 without one. The start of a retention
 * is `auditRetentionStart` on the clock of the service, the bound the list and the export keep
 * from: an entry the purge may delete is never one they still show.
 *
 * - An entry older than 730 days, the longest retention, is deleted without asking anyone.
 * - An entry between 90 and 730 days old is deleted only when the applied plan is not
 *   `enterprise`, and only by a batch that Billing did not veto right before it
 *   (`getBillingEntitlementInternal`, asked outside any transaction): an `enterprise` answer skips
 *   the organization in this run, and so does no confirmation at all (a refusal, an answer outside
 *   the contract, an unavailable or unconfigured Billing), counted by reason in the outcome. Billing
 *   can only keep entries longer, never shorten their retention. The batch then takes the seat
 *   admission lock and deletes nothing unless the applied plan and its exact version are still
 *   those read with the window, so an upgrade applied meanwhile skips it.
 *
 * Fair and bounded: a run examines at most 500 organizations after the one the previous run handled
 * last, opens at most 5 deleting transactions for one organization and 50 in all, each deleting at
 * most 1,000 entries, stops starting work after 240 seconds, and records after every organization
 * where the next run resumes, so a retry after a slow run never handles the same organizations
 * again. An organization whose purge fails is skipped and counted, the cursor moved past it, so it
 * never stalls the others; 3 failures in a row fail the run. Idempotent: an entry is deleted once.
 */
export class PurgeExpiredAuditEntries {
  // #region Constructor
  /** Takes the port that deletes expired entries, Billing and the clock of the service. */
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
   * @returns {Promise<PurgeOutcome>} What the run deleted and what it skipped.
   * @throws {Error} Once aborted, or the error of the last of 3 organizations failing in a row.
   */
  public async execute(signal: AbortSignal): Promise<PurgeOutcome> {
    signal.throwIfAborted();
    const started: Date = this.clock.now();
    const deadline: number = started.getTime() + AUDIT_PURGE_BUDGET_MS;
    const inTime = (): boolean => this.clock.now().getTime() < deadline;
    const window: PurgeWindow = await this.expired.listDueOrganizations(
      await this.expired.purgeCursor(),
      {
        shortestBefore: auditRetentionStart(STANDARD_AUDIT_RETENTION_DAYS, started),
        longestBefore: auditRetentionStart(ENTERPRISE_AUDIT_RETENTION_DAYS, started),
      },
      AUDIT_PURGE_ORGANIZATIONS,
    );
    const run: RunState = {
      batches: 0,
      deleted: 0,
      failedOrganizations: 0,
      unconfirmed: { unconfigured: 0, refused: 0, invalid: 0, unavailable: 0 },
    };
    let failuresInARow: number = 0;
    for (const organization of window.due) {
      if (run.batches >= AUDIT_PURGE_MAX_BATCHES || !inTime()) {
        return run;
      }
      try {
        await this.purgeOne(organization, run, signal, inTime);
        failuresInARow = 0;
      } catch (error) {
        signal.throwIfAborted();
        run.failedOrganizations += 1;
        failuresInARow += 1;
        if (failuresInARow >= AUDIT_PURGE_MAX_CONSECUTIVE_FAILURES) {
          throw error;
        }
      }
      await this.expired.savePurgeCursor(organization.organizationId);
    }
    await this.expired.savePurgeCursor(window.reachedEnd ? null : window.lastExamined);
    return run;
  }

  /**
   * Deletes the expired entries of one organization within the budget of the run.
   *
   * @param {DueOrganization} organization - The organization and its applied plan.
   * @param {RunState} run - The progress of the run, updated.
   * @param {AbortSignal} signal - Stops the run between two steps.
   * @param {() => boolean} inTime - Whether the run may still start work.
   * @returns {Promise<void>} Resolves once its visit ends.
   */
  private async purgeOne(
    organization: DueOrganization,
    run: RunState,
    signal: AbortSignal,
    inTime: () => boolean,
  ): Promise<void> {
    const { organizationId, applied } = organization;
    let visit: number = 0;
    const room = (): boolean =>
      visit < AUDIT_PURGE_BATCHES_PER_ORGANIZATION &&
      run.batches < AUDIT_PURGE_MAX_BATCHES &&
      inTime();
    const batch = async (shortened: boolean): Promise<number | null> => {
      signal.throwIfAborted();
      const days: number = shortened
        ? STANDARD_AUDIT_RETENTION_DAYS
        : ENTERPRISE_AUDIT_RETENTION_DAYS;
      visit += 1;
      run.batches += 1;
      const count: number | null = await this.expired.deleteOlderThan(
        organizationId,
        auditRetentionStart(days, this.clock.now()),
        AUDIT_PURGE_BATCH,
        shortened ? applied : null,
      );
      run.deleted += count ?? 0;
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
      const answer: BillingEntitlementAnswer = await this.billing.find(organizationId);
      if (answer.failure !== null) {
        // No confirmation is not a veto, but keeps the entries all the same.
        run.unconfirmed[answer.failure] += 1;
        return;
      }
      if (answer.snapshot.plan === ENTERPRISE_PLAN) {
        return;
      }
      count = await batch(true);
    }
  }
  // #endregion
}
