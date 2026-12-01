import type { AuditAction } from '../../../domain/value-objects/audit/audit-action.value-object.js';
import type { AuditActorReference } from './audit-actor-reference.model.js';
import type { AuditDetails } from './audit-details.model.js';
import type { AuditTargetReference } from './audit-target-reference.model.js';

/**
 * An audit entry to record in the transaction of the action it describes. Its category follows
 * from its action (`categoryOf`).
 */
export interface AuditEntryDraft {
  // #region Properties
  /** The organization whose log keeps the entry; the transaction must be allowed to write it. */
  readonly organizationId: string;

  /** What happened. */
  readonly action: AuditAction;

  /** Who did it. */
  readonly actor: AuditActorReference;

  /** What it was on, or `null` when it has no target. */
  readonly target: AuditTargetReference | null;

  /**
   * The client address the gateway forwarded with the request, or `null`: always for the system
   * and for the facts of other services.
   */
  readonly ipAddress: string | null;

  /** The values of the action. */
  readonly details: AuditDetails;

  /**
   * When the fact was committed, for a fact of another service: its `occurredAt` as the event
   * carries it, every fractional digit kept (never through a `Date`); absent for this service's own
   * actions, dated by the database when the entry is written.
   */
  readonly occurredAt?: string;

  /**
   * The id of the event a fact of another service came from: one entry per event id and
   * organization, so that a redelivery records nothing more.
   */
  readonly sourceEventId?: string;
  // #endregion
}
