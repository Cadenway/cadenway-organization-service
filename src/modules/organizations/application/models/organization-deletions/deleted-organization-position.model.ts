/**
 * Interface DeletedOrganizationPosition
 *
 * @description
 * Where a page of tombstones ended: the last returned one, in the order of their deletion
 * (`deletedAt`, then the organization id).
 */
export interface DeletedOrganizationPosition {
  // #region Properties
  /** When the last returned organization was deleted. */
  readonly deletedAt: Date;

  /** The last returned organization. */
  readonly organizationId: string;
  // #endregion
}
