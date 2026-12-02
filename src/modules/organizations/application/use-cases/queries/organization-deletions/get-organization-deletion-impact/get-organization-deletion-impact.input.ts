/**
 * Interface GetOrganizationDeletionImpactInput
 *
 * @description
 * Who asks what the deletion of the organization of the token removes.
 */
export interface GetOrganizationDeletionImpactInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;
  // #endregion
}
