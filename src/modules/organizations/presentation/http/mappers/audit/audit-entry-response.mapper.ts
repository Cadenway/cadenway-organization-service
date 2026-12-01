import type { AuditEntry } from '@cadenway/contracts/types/internal/organization-service';

import type { AuditEntryView } from '../../../../application/projections/audit/audit-entry-view.projection.js';

/**
 * Maps a stored entry to `AuditEntry` of `components/audit-log.yaml`, without the deletion flags,
 * which the contract does not answer.
 *
 * @param {AuditEntryView} entry - The entry.
 * @returns {AuditEntry} The entry the contract answers.
 */
export function toAuditEntryResponse(entry: AuditEntryView): AuditEntry {
  return {
    id: entry.id,
    occurredAt: entry.occurredAt,
    category: entry.category,
    action: entry.action,
    actor: { type: entry.actor.type, id: entry.actor.id, name: entry.actor.name },
    target:
      entry.target === null
        ? null
        : { type: entry.target.type, id: entry.target.id, label: entry.target.label },
    ipAddress: entry.ipAddress,
    details: { ...entry.details },
  };
}
