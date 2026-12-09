/**
 * Interface RegenerateInvitationLinkInput
 *
 * @description
 * The regeneration of the token of the invitation link ("Regenerate").
 */
export interface RegenerateInvitationLinkInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;

  /** The required `Idempotency-Key`, as received. */
  readonly idempotencyKey: string;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
