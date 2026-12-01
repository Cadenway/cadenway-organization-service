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
  // #endregion
}
