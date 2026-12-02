/**
 * Interface OrganizationMemberCountsView
 *
 * @description
 * The people who lose access when the organization is deleted (`OrganizationMemberCounts` of
 * `components/organization-deletion.yaml`), counted in one read of its members.
 */
export interface OrganizationMemberCountsView {
  // #region Properties
  /** Members that take a seat: the owner, the admins and the members. */
  readonly members: number;

  /** Guests, who take no seat. */
  readonly guests: number;
  // #endregion
}
