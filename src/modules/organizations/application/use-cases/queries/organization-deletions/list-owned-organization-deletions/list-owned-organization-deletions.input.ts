import type { PagePosition } from '../../../../models/pagination/page-position.model.js';

/**
 * Interface ListOwnedOrganizationDeletionsInput
 *
 * @description
 * One page of the pending deletions of the organizations the actor owns.
 */
export interface ListOwnedOrganizationDeletionsInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The `userId` of the path, which must be the actor. */
  readonly userId: string;

  /** Where the previous page ended, or `null`. */
  readonly after: PagePosition | null;

  /** Page size. */
  readonly limit: number;
  // #endregion
}
