/**
 * Interface CreateOrganizationInput
 *
 * @description
 * The creation form ("Create an organization") and its creator (`OrganizationCreation` of the
 * contract).
 */
export interface CreateOrganizationInput {
  // #region Properties
  /**
   * Property actorUserId
   *
   * @description
   * The user of the verified internal token, the future owner.
   *
   * @type {string}
   * @readonly
   */
  readonly actorUserId: string;

  /**
   * Property name
   *
   * @description
   * Name as typed.
   *
   * @type {string}
   * @readonly
   */
  readonly name: string;

  /**
   * Property slug
   *
   * @description
   * Address to use, or `null` to derive it from the name.
   *
   * @type {string | null}
   * @readonly
   */
  readonly slug: string | null;

  /**
   * Property teamSize
   *
   * @description
   * "Team size".
   *
   * @type {string}
   * @readonly
   */
  readonly teamSize: string;

  /**
   * Property primaryUse
   *
   * @description
   * "Main use".
   *
   * @type {string}
   * @readonly
   */
  readonly primaryUse: string;

  /**
   * Property inviteEmails
   *
   * @description
   * Addresses to invite as `member` ("Invite colleagues"), possibly repeated.
   *
   * @type {readonly string[]}
   * @readonly
   */
  readonly inviteEmails: readonly string[];

  /**
   * The client address the gateway forwarded with the request (`X-Forwarded-For`), for the audit
   * log; absent or `null` when none was forwarded.
   */
  readonly clientAddress?: string | null;
  // #endregion
}
