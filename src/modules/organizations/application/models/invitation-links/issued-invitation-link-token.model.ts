/**
 * Interface IssuedInvitationLinkToken
 *
 * @description
 * A new token of an invitation link, in the three forms the module handles: the token itself, to
 * answer once to the owner or the admin, its keyed digest, by which a link is found, and its
 * sealed form, the only one stored. Never logged, never written in an event or the audit log.
 */
export interface IssuedInvitationLinkToken {
  // #region Properties
  /**
   * Property token
   *
   * @description
   * The secret of the link (`InvitationLinkToken`): 256 random bits in 43 base64url characters.
   *
   * @type {string}
   * @readonly
   */
  readonly token: string;

  /**
   * Property digest
   *
   * @description
   * The keyed digest of the token, 64 lowercase hexadecimal characters.
   *
   * @type {string}
   * @readonly
   */
  readonly digest: string;

  /**
   * Property sealedToken
   *
   * @description
   * The token encrypted at rest.
   *
   * @type {string}
   * @readonly
   */
  readonly sealedToken: string;
  // #endregion
}
