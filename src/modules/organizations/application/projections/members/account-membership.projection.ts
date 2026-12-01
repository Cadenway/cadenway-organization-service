/** One active membership of an account: the organization and the membership there. */
export interface AccountMembership {
  // #region Properties
  /** The organization the account is an active member of. */
  readonly organizationId: string;

  /** The active membership of the account in that organization. */
  readonly memberId: string;
  // #endregion
}
