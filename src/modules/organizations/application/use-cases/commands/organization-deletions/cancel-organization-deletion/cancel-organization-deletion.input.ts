/**
 * Interface CancelOrganizationDeletionInput
 *
 * @description
 * The cancellation by the owner of a pending deletion ("Annuler la suppression"), from outside the
 * organization.
 */
export interface CancelOrganizationDeletionInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The `userId` of the path, which must be the actor. */
  readonly userId: string;

  /** The deletion to cancel. */
  readonly deletionId: string;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
