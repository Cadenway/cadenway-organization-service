/**
 * Interface CancelOwnershipTransferInput
 *
 * @description
 * The cancellation of the pending transfer by the owner.
 */
export interface CancelOwnershipTransferInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
