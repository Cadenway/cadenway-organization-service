import type { Member } from '../../../domain/aggregates/member/member.aggregate.js';

/**
 * Interface MembershipProofRead
 *
 * @description
 * What the membership proof reads in one tenant snapshot: the active membership of the actor in an
 * active organization, and the generation of the personal API tokens of that organization.
 */
export interface MembershipProofRead {
  // #region Properties
  /** The active membership. */
  readonly member: Member;

  /** The `apiTokenGeneration` of the organization: one more at each cancelled deletion. */
  readonly apiTokenGeneration: number;
  // #endregion
}
