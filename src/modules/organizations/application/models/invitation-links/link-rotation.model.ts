import type { InvitationLink } from '../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import type { InvitationLinkDraft } from '../../../domain/value-objects/invitation-links/invitation-link-draft.value-object.js';
import type { ReplayOperation } from '../replays/replay-operation.model.js';

/**
 * Interface LinkRotation
 *
 * @description
 * One keyed creation or regeneration of the invitation link.
 */
export interface LinkRotation {
  // #region Properties
  /**
   * Property organizationId
   *
   * @description
   * The organization of the token.
   *
   * @type {string}
   * @readonly
   */
  readonly organizationId: string;

  /**
   * Property actorUserId
   *
   * @description
   * The owner or admin who rotates the link.
   *
   * @type {string}
   * @readonly
   */
  readonly actorUserId: string;

  /**
   * Property clientAddress
   *
   * @description
   * The client address of the request, for the audit log.
   *
   * @type {string | null | undefined}
   * @readonly
   */
  readonly clientAddress?: string | null;

  /**
   * Property idempotencyKey
   *
   * @description
   * The required `Idempotency-Key`.
   *
   * @type {string}
   * @readonly
   */
  readonly idempotencyKey: string;

  /**
   * Property operation
   *
   * @description
   * The keyed write, the scope of the key.
   *
   * @type {ReplayOperation}
   * @readonly
   */
  readonly operation: ReplayOperation;

  /**
   * Property request
   *
   * @description
   * The canonical form of the request, which an equivalent retry repeats.
   *
   * @type {string}
   * @readonly
   */
  readonly request: string;

  /**
   * Property action
   *
   * @description
   * The audit action of the rotation.
   *
   * @type {'invitation-link.created' | 'invitation-link.regenerated'}
   * @readonly
   */
  readonly action: 'invitation-link.created' | 'invitation-link.regenerated';

  /**
   * Property next
   *
   * @description
   * The link that replaces the current one, from the time read once the slot is held; it throws
   * the refusal when there is none to regenerate.
   *
   * @type {(current: InvitationLink | null, now: Date) => InvitationLinkDraft}
   * @readonly
   */
  readonly next: (current: InvitationLink | null, now: Date) => InvitationLinkDraft;
  // #endregion
}
