import type { DeletedOrganizationPosition } from '../../../../models/organization-deletions/deleted-organization-position.model.js';

/**
 * Interface ListDeletedOrganizationsInput
 *
 * @description
 * One page of the tombstones of the organizations deleted for good.
 */
export interface ListDeletedOrganizationsInput {
  // #region Properties
  /** The last tombstone of the previous page, or `null` for the first page. */
  readonly after: DeletedOrganizationPosition | null;

  /** Page size. */
  readonly limit: number;
  // #endregion
}
