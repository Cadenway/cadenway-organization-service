import type { PagePosition } from '../../../../models/pagination/page-position.model.js';
import type { AccountMembership } from '../../../../projections/members/account-membership.projection.js';

/** One page of the active memberships of an account and the position of the next one. */
export interface ListAccountMembershipsOutput {
  // #region Properties
  /** Active memberships in ascending organization ID order. */
  readonly items: readonly AccountMembership[];

  /** Position of the next page, keyed by the last organization ID, or null on the last page. */
  readonly next: PagePosition | null;
  // #endregion
}
