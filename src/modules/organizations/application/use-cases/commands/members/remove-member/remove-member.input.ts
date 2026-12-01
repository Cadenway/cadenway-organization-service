/**
 * Interface RemoveMemberInput
 *
 * @description
 * The removal of a member of the organization of the request ("Retirer le membre").
 */
export interface RemoveMemberInput {
  // #region Properties
  /**
   * Property actorUserId
   *
   * @description
   * The user of the verified internal token.
   *
   * @type {string}
   * @readonly
   */
  readonly actorUserId: string;

  /**
   * Property organizationId
   *
   * @description
   * The organization of the verified internal token.
   *
   * @type {string}
   * @readonly
   */
  readonly organizationId: string;

  /**
   * Property memberId
   *
   * @description
   * Id of the membership.
   *
   * @type {string}
   * @readonly
   */
  readonly memberId: string;

  /**
   * The client address the gateway forwarded with the request (`X-Forwarded-For`), for the audit
   * log; absent or `null` when none was forwarded.
   */
  readonly clientAddress?: string | null;
  // #endregion
}
