/**
 * Interface InvitationLinkView
 *
 * @description
 * The invitation link as its owner and admins see it (`InvitationLink` of
 * `components/invitation-link.yaml`), with its token. Dates are ISO 8601 strings, so that a
 * replayed answer is the original one, byte for byte.
 */
export interface InvitationLinkView {
  // #region Properties
  /**
   * Property id
   *
   * @description
   * Id of the link.
   *
   * @type {string}
   * @readonly
   */
  readonly id: string;

  /**
   * Property token
   *
   * @description
   * The secret of the link.
   *
   * @type {string}
   * @readonly
   */
  readonly token: string;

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
   * Property validityDays
   *
   * @description
   * How many days it works.
   *
   * @type {number}
   * @readonly
   */
  readonly validityDays: number;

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
   * Property status
   *
   * @description
   * `active` or `expired`.
   *
   * @type {'active' | 'expired'}
   * @readonly
   */
  readonly status: 'active' | 'expired';

  /**
   * Property createdBy
   *
   * @description
   * Who created or last regenerated it; `name` is `null` once the account is deleted.
   *
   * @type {{ readonly userId: string; readonly name: string | null }}
   * @readonly
   */
  readonly createdBy: { readonly userId: string; readonly name: string | null };

  /**
   * Property createdAt
   *
   * @description
   * When it was created or regenerated, ISO 8601.
   *
   * @type {string}
   * @readonly
   */
  readonly createdAt: string;

  /**
   * Property expiresAt
   *
   * @description
   * When it stops working, ISO 8601.
   *
   * @type {string}
   * @readonly
   */
  readonly expiresAt: string;
  // #endregion
}
