import type { AccountMembership } from '../../../../projections/members/account-membership.projection.js';

/** Reads the active memberships of one account across organizations, in one snapshot. */
export interface AccountMembershipsReader {
  // #region Methods
  /**
   * Reads at most `maximum` active memberships of the account in ascending organization ID order,
   * after `afterOrganizationId` when given. An unknown account has none.
   */
  read(
    userId: string,
    afterOrganizationId: string | null,
    maximum: number,
  ): Promise<readonly AccountMembership[]>;
  // #endregion
}
