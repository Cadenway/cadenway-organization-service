import type { AuditCategory } from '../../../domain/value-objects/audit/audit-category.value-object.js';

/** The optional filters of the audit log; they combine. */
export interface AuditLogFilters {
  // #region Properties
  /** The categories to keep, or `null` for every one. */
  readonly categories: readonly AuditCategory[] | null;

  /** The `actor.id` to keep, or `null` for every actor. */
  readonly actorId: string | null;

  /** Keeps the entries that occurred at or after this instant, or `null`. */
  readonly occurredFrom: Date | null;

  /** Keeps the entries that occurred strictly before this instant, or `null`. */
  readonly occurredTo: Date | null;
  // #endregion
}
