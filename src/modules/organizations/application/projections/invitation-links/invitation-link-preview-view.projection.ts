/**
 * Interface InvitationLinkPreviewView
 *
 * @description
 * What the join page shows of a working link (`InvitationLinkPreview`): its organization, the role
 * it grants, the domain it is kept to and its expiry, never its token.
 */
export interface InvitationLinkPreviewView {
  // #region Properties
  /**
   * Property organization
   *
   * @description
   * The organization of the link; `memberCount` counts the seats, never the guests.
   *
   * @type {object}
   * @readonly
   */
  readonly organization: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly description: string | null;
    readonly memberCount: number;
  };

  /**
   * Property role
   *
   * @description
   * The role the link grants.
   *
   * @type {string}
   * @readonly
   */
  readonly role: string;

  /**
   * Property allowedEmailDomain
   *
   * @description
   * The domain it is kept to, or `null`.
   *
   * @type {string | null}
   * @readonly
   */
  readonly allowedEmailDomain: string | null;

  /**
   * Property expiresAt
   *
   * @description
   * When it stops working.
   *
   * @type {Date}
   * @readonly
   */
  readonly expiresAt: Date;
  // #endregion
}
