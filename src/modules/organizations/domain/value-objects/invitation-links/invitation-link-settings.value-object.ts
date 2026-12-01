/**
 * Interface InvitationLinkSettings
 *
 * @description
 * What a creation of the invitation link chooses (`InvitationLinkCreation` of
 * `components/invitation-link.yaml`): the role it grants, `member` only in this version, how many
 * days it works (1, 7 or 30) and the address domain it is kept to, or `null` for anybody holding
 * it.
 */
export interface InvitationLinkSettings {
  // #region Properties
  /**
   * Property role
   *
   * @description
   * The role the link grants.
   *
   * @type {'member'}
   * @readonly
   */
  readonly role: 'member';

  /**
   * Property validityDays
   *
   * @description
   * How many days the link works after its creation or its last regeneration.
   *
   * @type {1 | 7 | 30}
   * @readonly
   */
  readonly validityDays: 1 | 7 | 30;

  /**
   * Property allowedEmailDomain
   *
   * @description
   * The lowercase domain the verified address of a person who joins must be at, or `null`.
   *
   * @type {string | null}
   * @readonly
   */
  readonly allowedEmailDomain: string | null;
  // #endregion
}
