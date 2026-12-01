import type { OwnershipTransferCancellation } from './ownership-transfer-cancellation.value-object.js';
import type { OwnershipTransferStatus } from './ownership-transfer-status.value-object.js';

/**
 * Interface OwnershipTransferDraft
 *
 * @description
 * A transfer of ownership about to be stored, before PostgreSQL gives it its id. The stored status
 * is never `expired` while it is pending: expiry is read from `expiresAt`, and stored only when a
 * newer request supersedes an expired one.
 */
export interface OwnershipTransferDraft {
  // #region Properties
  /** The organization. */
  readonly organizationId: string;

  /** The membership of the owner who asked. */
  readonly fromMemberId: string;

  /** The account of the owner who asked. */
  readonly fromUserId: string;

  /** The version of the owner's membership the transfer was made against. */
  readonly fromMemberVersion: number;

  /** The version of the proposed owner's membership the transfer follows. */
  readonly toMemberVersion: number;

  /** The membership of the proposed owner. */
  readonly toMemberId: string;

  /** The account of the proposed owner. */
  readonly toUserId: string;

  /** The stored status. */
  readonly status: OwnershipTransferStatus;

  /** Why it was cancelled, for the status `cancelled` only. */
  readonly reason: OwnershipTransferCancellation | null;

  /** When it was asked. */
  readonly requestedAt: Date;

  /** `requestedAt` plus 7 days. */
  readonly expiresAt: Date;

  /** When it was accepted, declined or cancelled. */
  readonly answeredAt: Date | null;

  /** The version of the transfer: 1 at the request, 2 at its end. */
  readonly version: number;
  // #endregion
}
