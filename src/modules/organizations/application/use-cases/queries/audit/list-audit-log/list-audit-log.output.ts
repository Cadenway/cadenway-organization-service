import type { Page } from '../../../../models/pagination/page.model.js';
import type { AuditEntryView } from '../../../../projections/audit/audit-entry-view.projection.js';

/** A page of the audit log and how long the log keeps an entry. */
export interface ListAuditLogOutput {
  // #region Properties
  /** The entries, the most recent first, and where the next page starts. */
  readonly page: Page<AuditEntryView>;

  /** How many days the log of the organization keeps an entry on its current plan. */
  readonly retentionDays: number;
  // #endregion
}
