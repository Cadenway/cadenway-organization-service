import type { VersionCondition } from '../../../../models/versions/version-condition.model.js';

/**
 * Interface RequestOwnershipTransferInput
 *
 * @description
 * The request of the owner that a member becomes the owner ("Transférer la propriété").
 */
export interface RequestOwnershipTransferInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;

  /** The required `Idempotency-Key`, as received. */
  readonly idempotencyKey: string;

  /** The `If-Match` on the version of the organization, or `null` without one. */
  readonly expectedVersion: VersionCondition;

  /** The membership of the proposed owner. */
  readonly memberId: string;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
