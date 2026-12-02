import type { DeletedOrganizationView } from '../../projections/organization-deletions/deleted-organization-view.projection.js';
import type { DeletedOrganizationPosition } from './deleted-organization-position.model.js';

/**
 * Interface DeletedOrganizationPage
 *
 * @description
 * One page of tombstones and where the next one starts, `null` at the end of those known at the
 * time of the read.
 */
export interface DeletedOrganizationPage {
  // #region Properties
  /** The tombstones of the page, in the order of their deletion. */
  readonly items: readonly DeletedOrganizationView[];

  /** Where the next page starts, or `null`. */
  readonly next: DeletedOrganizationPosition | null;
  // #endregion
}
