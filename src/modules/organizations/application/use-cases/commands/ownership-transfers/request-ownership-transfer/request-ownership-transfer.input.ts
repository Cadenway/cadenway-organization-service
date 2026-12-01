import type { VersionCondition } from '../../../../models/versions/version-condition.model.js';

/**
 * Interface RequestOwnershipTransferInput
 *
 * @description
 * The request of the owner that a member becomes the owner ("Transférer la propriété"). The
 * headers are parsed at the boundary but judged by the use case, in the order of the contract:
 * after the owner authorization.
 */
export interface RequestOwnershipTransferInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;

  /** The `Idempotency-Key` as received, or the code of its issue when missing or malformed. */
  readonly idempotencyKey: string | { readonly issue: string };

  /** The `If-Match` on the version of the organization, `null` without one, `malformed` else. */
  readonly expectedVersion: VersionCondition | 'malformed';

  /** The membership of the proposed owner. */
  readonly memberId: string;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
