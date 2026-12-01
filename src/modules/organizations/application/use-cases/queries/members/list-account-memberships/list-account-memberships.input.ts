import type { PagePosition } from '../../../../models/pagination/page-position.model.js';

/** The account named by realtime-gateway and the validated page request. */
export interface ListAccountMembershipsInput {
  // #region Properties
  /** Account whose active memberships are listed. */
  readonly userId: string;

  /** Where the previous page ended, keyed by its last organization ID, or null for the first page. */
  readonly after: PagePosition | null;

  /** Maximum number of memberships to return, 1 to 100. */
  readonly limit: number;
  // #endregion
}
