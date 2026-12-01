import type { AuditAction } from '../../../domain/value-objects/audit/audit-action.value-object.js';
import type { AuditDetails } from '../../models/audit/audit-details.model.js';
import type { AuditEntryDraft } from '../../models/audit/audit-entry-draft.model.js';
import type { AuditTargetReference } from '../../models/audit/audit-target-reference.model.js';

/**
 * The audit entry of an action a user made through the gateway, recorded with the client address
 * the gateway forwarded with the request (`null` when it sent none).
 *
 * @param {object} action - The organization, the user, the client address, the action, its target
 * and its details.
 * @returns {AuditEntryDraft} The entry to record in the transaction of the action.
 */
export function userAction(action: {
  readonly organizationId: string;
  readonly actorUserId: string;
  readonly clientAddress: string | null | undefined;
  readonly action: AuditAction;
  readonly target: AuditTargetReference | null;
  readonly details?: AuditDetails;
}): AuditEntryDraft {
  return {
    organizationId: action.organizationId,
    action: action.action,
    actor: { type: 'user', id: action.actorUserId },
    target: action.target,
    ipAddress: action.clientAddress ?? null,
    details: action.details ?? {},
  };
}
