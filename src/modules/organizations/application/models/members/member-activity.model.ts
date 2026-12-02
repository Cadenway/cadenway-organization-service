/**
 * Interface MemberActivity
 *
 * @description
 * A five-minute window of activity of a membership, as `user.activity-recorded.v1` of
 * identity-service reports it: the membership, its account, the start of the window and the version
 * of the activity record of that membership. Nothing else of the event is kept: no session, no
 * device, no route, no history.
 */
export interface MemberActivity {
  // #region Properties
  /**
   * Property memberId
   *
   * @description
   * Id of the membership, as the membership proof of this service gave it to identity-service.
   *
   * @type {string}
   * @readonly
   */
  readonly memberId: string;

  /**
   * Property userId
   *
   * @description
   * Account of the session, which must be the account of the membership.
   *
   * @type {string}
   * @readonly
   */
  readonly userId: string;

  /**
   * Property lastActiveAt
   *
   * @description
   * Start of the five-minute UTC window of the activity.
   *
   * @type {Date}
   * @readonly
   */
  readonly lastActiveAt: Date;

  /**
   * Property version
   *
   * @description
   * Version of the activity record of the membership, 1 for its first window, independent of the
   * version of the membership and of the account.
   *
   * @type {number}
   * @readonly
   */
  readonly version: number;
  // #endregion
}
