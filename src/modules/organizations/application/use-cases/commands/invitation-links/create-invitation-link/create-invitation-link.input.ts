/**
 * Interface CreateInvitationLinkInput
 *
 * @description
 * The creation of the invitation link of the organization of the token (the switch "Lien
 * d'invitation"), with the settings of `InvitationLinkCreation` after their defaults.
 */
export interface CreateInvitationLinkInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;

  /** The required `Idempotency-Key`, as received. */
  readonly idempotencyKey: string;

  /** The role the link grants, `member` by default. */
  readonly role: 'member';

  /** How many days it works, 7 by default. */
  readonly validityDays: 1 | 7 | 30;

  /** The lowercase domain it is kept to, `null` by default. */
  readonly allowedEmailDomain: string | null;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
