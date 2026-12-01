import type { AuditLogFilters } from '../../../../models/audit/audit-log-filters.model.js';
import type { PagePosition } from '../../../../models/pagination/page-position.model.js';
import type { Page } from '../../../../models/pagination/page.model.js';
import type { AuditEntryView } from '../../../../projections/audit/audit-entry-view.projection.js';

/** Reads the audit log of an organization and forgets the names of a deleted account. */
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
   * When the audit log started: the instant the migration that created it ran, the cutoff of the
   * release before which no fact of another service is recorded.
   *
   * @returns {Promise<Date>} The instant.
   */
  startedAt(): Promise<Date>;

  /**
   * Clears the name of an account deleted by identity-service from every entry of every
   * organization: as actor, as the account of a member target and as the previous owner of a
   * transfer. Keeps the ids. Runs in a system transaction; repeating it changes nothing.
   *
   * @param {string} userId - The deleted account.
   * @returns {Promise<number>} How many entries changed.
   */
  forgetAccount(userId: string): Promise<number>;
  // #endregion
}
