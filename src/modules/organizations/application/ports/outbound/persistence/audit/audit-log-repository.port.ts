import type { AuditLogFilters } from '../../../../models/audit/audit-log-filters.model.js';
import type { PagePosition } from '../../../../models/pagination/page-position.model.js';
import type { Page } from '../../../../models/pagination/page.model.js';
import type { AuditEntryView } from '../../../../projections/audit/audit-entry-view.projection.js';

/** Reads the audit log of an organization and when it started. */
export interface AuditLogRepository {
  // #region Methods
  /**
   * One page of the entries of an organization that occurred at or after `keptSince` and match
   * `filters`, `occurredAt` descending then `id` descending, after `after`. Reads `limit + 1`
   * entries at most: `next` is set only when more match.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {object} query - The retention bound, the filters, the position and the page size.
   * @returns {Promise<Page<AuditEntryView>>} The page and the position of the next one.
   */
  page(
    organizationId: string,
    query: {
      readonly keptSince: Date;
      readonly filters: AuditLogFilters;
      readonly after: PagePosition | null;
      readonly limit: number;
    },
  ): Promise<Page<AuditEntryView>>;

  /**
   * Whether an instant precedes the start of the audit log (the migration that created it ran
   * then), the cutoff of the release before which no fact of another service is recorded. The
   * database compares the instant as given, every fractional digit included.
   *
   * @param {string} instant - An ISO 8601 instant, as an event carries it.
   * @returns {Promise<boolean>} `true` before the start.
   */
  precedesStart(instant: string): Promise<boolean>;

  /**
   * Takes the lock of the subscription entries of an organization until the transaction ends, so
   * the recordings from `subscription.changed.v1` and `subscription.changed.v2` of one organization
   * decide on its cutover point and its entries one after the other.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<void>} Resolves once held.
   */
  lockSubscriptionEntries(organizationId: string): Promise<void>;

  /**
   * The cutover point of an organization: the entitlement version of the first
   * `subscription.changed.v2` event handled for it, or `null` before any.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<number | null>} The cutover point.
   */
  subscriptionCutover(organizationId: string): Promise<number | null>;

  /**
   * Keeps the cutover point of an organization when it has none yet.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {number} entitlementVersion - The entitlement version of the v2 event handled.
   * @returns {Promise<void>} Resolves once kept, or found kept.
   */
  startSubscriptionCutover(organizationId: string, entitlementVersion: number): Promise<void>;

  /**
   * Whether a `subscription.changed` entry, recorded from either version of the event, carries
   * this entitlement version and plan.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {number} entitlementVersion - The entitlement version (the v1 `version`).
   * @param {string} plan - The plan.
   * @returns {Promise<boolean>} `true` when one does.
   */
  hasSubscriptionChange(
    organizationId: string,
    entitlementVersion: number,
    plan: string,
  ): Promise<boolean>;

  /**
   * Whether a `subscription.changed` entry without entitlement version (recorded from
   * `subscription.changed.v1` by a release before this one) carries this plan and occurred within
   * `windowSeconds` of an instant, either side.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {string} plan - The plan.
   * @param {string} occurredAt - The instant, ISO 8601 as an event carries it.
   * @param {number} windowSeconds - The half-width of the window.
   * @returns {Promise<boolean>} `true` when one does.
   */
  hasUnversionedSubscriptionChange(
    organizationId: string,
    plan: string,
    occurredAt: string,
    windowSeconds: number,
  ): Promise<boolean>;
  // #endregion
}
