/**
 * Interface OrganizationDeletionScheduledView
 *
 * @description
 * The deletion `POST /internal/v1/organization/deletion` scheduled (`OrganizationDeletionScheduled`
 * of `components/organization-deletion.yaml`), as its replay record keeps it.
 */
export interface OrganizationDeletionScheduledView {
  // #region Properties
  /** Id of the deletion, the `deletionId` of its cancellation and of its events. */
  readonly id: string;

  /** When the organization is deleted for good unless the owner cancels it (ISO 8601). */
  readonly deleteAt: string;
  // #endregion
}
