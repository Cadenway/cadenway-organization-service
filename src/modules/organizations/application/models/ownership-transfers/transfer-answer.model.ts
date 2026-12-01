/**
 * Interface TransferAnswer
 *
 * @description
 * The answer of the proposed owner to a transfer of ownership, accepted or declined, under
 * `/v1/me/ownership-transfers`.
 */
export interface TransferAnswer {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The account of the path, which must be the actor. */
  readonly userId: string;

  /** The transfer. */
  readonly transferId: string;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
