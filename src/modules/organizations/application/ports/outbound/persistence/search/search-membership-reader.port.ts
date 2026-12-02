import type { MembershipProofRead } from '../../../../models/search/membership-proof-read.model.js';

/** Loads the actor's active membership from the verified tenant. */
export interface SearchMembershipReader {
  // #region Methods
  /**
   * Reads the active membership of the signed user in the signed organization, with the API token
   * generation of the organization; `null` without one, or when the deletion of the organization
   * is scheduled or done.
   */
  findActive(organizationId: string, actorUserId: string): Promise<MembershipProofRead | null>;
  // #endregion
}
