/**
 * Interface DeletedOrganizationView
 *
 * @description
 * The tombstone of an organization deleted for good (`DeletedOrganization` of
 * `openapi/internal/organization-service.yaml`): nothing else of it is kept.
 */
export interface DeletedOrganizationView {
  // #region Properties
  /** The organization deleted for good. */
  readonly organizationId: string;

  /** When its final deletion committed, the `occurredAt` of its `organization.deleted.v1`. */
  readonly deletedAt: Date;

  /** Its owner at the final deletion. */
  readonly ownerUserId: string;

  /** Its name, for the last email of the owner. */
  readonly name: string;
  // #endregion
}
