import type { AuditEntryView } from '../../../../projections/audit/audit-entry-view.projection.js';

/** Every entry of an export and what names its file. */
export interface ExportAuditLogOutput {
  // #region Properties
  /** The address slug of the organization, the start of the file name. */
  readonly slug: string;

  /** The instant of the export, whose UTC day ends the file name. */
  readonly exportedAt: Date;

  /** Every matching entry the retention keeps, the most recent first, 10,000 at most. */
  readonly entries: readonly AuditEntryView[];
  // #endregion
}
