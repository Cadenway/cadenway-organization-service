import type { AuditLogFilters } from '../../../../models/audit/audit-log-filters.model.js';
import type { PagePosition } from '../../../../models/pagination/page-position.model.js';

/** A page of the audit log of the organization of the request (`listAuditLogInternal`). */
export interface ListAuditLogInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;

  /** The filters, the same for every page of one list. */
  readonly filters: AuditLogFilters;

  /** Where the previous page ended, or `null` for the first page. */
  readonly after: PagePosition | null;

  /** The page size. */
  readonly limit: number;
  // #endregion
}
