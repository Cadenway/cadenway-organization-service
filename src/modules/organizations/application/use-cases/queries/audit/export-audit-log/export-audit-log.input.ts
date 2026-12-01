import type { AuditLogFilters } from '../../../../models/audit/audit-log-filters.model.js';

/** The CSV export of the audit log of the organization of the request (`exportAuditLogInternal`). */
export interface ExportAuditLogInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;

  /** The filters of the export. */
  readonly filters: AuditLogFilters;
  // #endregion
}
