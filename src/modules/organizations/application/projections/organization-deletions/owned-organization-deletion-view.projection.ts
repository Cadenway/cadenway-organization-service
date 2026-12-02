/**
 * Interface OwnedOrganizationDeletionView
 *
 * @description
 * A pending deletion of an organization the actor owns (`OwnedOrganizationDeletion` of
 * `components/organization-deletion.yaml`), which the owner can still cancel.
 */
export interface OwnedOrganizationDeletionView {
  // #region Properties
  /** Id of the deletion, the `deletionId` of its cancellation. */
  readonly id: string;

  /** The organization to delete. */
  readonly organizationId: string;

  /** Its name. */
  readonly name: string;

  /** Its address, kept until the final deletion. */
  readonly slug: string;

  /** When the organization is deleted for good unless the owner cancels it. */
  readonly deleteAt: Date;
  // #endregion
}
