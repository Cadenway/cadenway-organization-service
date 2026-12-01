/**
 * Interface GetInvitationLinkInput
 *
 * @description
 * The reading of the invitation link by an owner or an admin ("Copier").
 */
export interface GetInvitationLinkInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;
  // #endregion
}
