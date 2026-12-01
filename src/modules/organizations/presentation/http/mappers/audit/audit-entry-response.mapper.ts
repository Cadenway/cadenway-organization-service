import type { AuditEntry } from '@cadenway/contracts/types/internal/organization-service';

import type { AuditEntryView } from '../../../../application/projections/audit/audit-entry-view.projection.js';

/**
 * Maps a stored entry to `AuditEntry` of `components/audit-log.yaml`.
 *
 * @param {AuditEntryView} entry - The entry.
 * @returns {AuditEntry} The entry the contract answers.
 */
export function toAuditEntryResponse(entry: AuditEntryView): AuditEntry {
  return {
    id: entry.id,
    occurredAt: entry.occurredAt.toISOString(),
    category: entry.category,
    action: entry.action,
    actor: { ...entry.actor },
    target: entry.target === null ? null : { ...entry.target },
    ipAddress: entry.ipAddress,
    details: { ...entry.details },
  };
}
