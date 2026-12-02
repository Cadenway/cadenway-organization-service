import type { Member } from '@cadenway/contracts/types/internal/organization-service';

import type { MemberView } from '../../../../application/projections/members/member-view.projection.js';

/**
 * Function toMemberResponse
 *
 * @description
 * The `Member` of the contract. Its `version` gives the `ETag` of a single member.
 * `twoStepVerificationEnabled` and `lastActiveAt` are present when the use case kept them for the
 * actor (the owner and the admins) and absent otherwise, as the contract says; `lastActiveAt` is
 * then `null` while no activity is recorded.
 *
 * @param {MemberView} view - The member, as the actor may read it.
 * @returns {Member} The body.
 */
export function toMemberResponse(view: MemberView): Member {
  const member: Member = {
    id: view.id,
    userId: view.userId,
    name: view.name,
    email: view.email,
    role: view.role,
    joinedAt: view.joinedAt.toISOString(),
    version: view.version,
  };
  const twoStep: Pick<Member, 'twoStepVerificationEnabled'> =
    view.twoStepVerificationEnabled === null
      ? {}
      : { twoStepVerificationEnabled: view.twoStepVerificationEnabled };
  const activity: Pick<Member, 'lastActiveAt'> =
    view.lastActiveAt === undefined
      ? {}
      : { lastActiveAt: view.lastActiveAt === null ? null : view.lastActiveAt.toISOString() };
  return { ...member, ...twoStep, ...activity };
}
