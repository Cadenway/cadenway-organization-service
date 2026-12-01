/**
 * Interface AcceptInvitationLinkInput
 *
 * @description
 * A join with the invitation link of an organization ("Rejoindre").
 */
export interface AcceptInvitationLinkInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The account of the path, which must be the actor. */
  readonly userId: string;

  /** The token as sent, from the fragment of the link. */
  readonly token: string;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
