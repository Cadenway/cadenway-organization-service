/**
 * Interface DisableInvitationLinkInput
 *
 * @description
 * The disabling of the invitation link (the switch "Lien d'invitation" turned off).
 */
export interface DisableInvitationLinkInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
