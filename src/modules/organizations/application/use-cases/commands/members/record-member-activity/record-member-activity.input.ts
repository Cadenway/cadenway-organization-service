import type { MemberActivity } from '../../../../models/members/member-activity.model.js';

/**
 * Interface RecordMemberActivityInput
 *
 * @description
 * What `user.activity-recorded.v1` tells this service: a window of activity of a membership of an
 * organization. Nothing else of the event is passed on.
 */
export interface RecordMemberActivityInput {
  // #region Properties
  /**
   * Property organizationId
   *
   * @description
   * The organization of the event, the tenant its consumer runs in.
   *
   * @type {string}
   * @readonly
   */
  readonly organizationId: string;

  /**
   * Property activity
   *
   * @description
   * The membership, its account, the window and the version of the activity record.
   *
   * @type {MemberActivity}
   * @readonly
   */
  readonly activity: MemberActivity;
  // #endregion
}
