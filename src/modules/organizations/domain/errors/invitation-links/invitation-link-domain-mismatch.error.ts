import { DomainError } from '../organizations/domain.error.js';

/**
 * Class InvitationLinkDomainMismatchError
 *
 * @description
 * The link is kept to a domain and the verified address of the person is not at it, or there is
 * none (`403 invitation-link.email-domain-mismatch`, with `details.allowedEmailDomain`).
 */
export class InvitationLinkDomainMismatchError extends DomainError {
  // #region Properties
  /**
   * Property allowedEmailDomain
   *
   * @description
   * The domain the link is kept to.
   *
   * @type {string}
   * @readonly
   */
  public readonly allowedEmailDomain: string;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the join.
   *
   * @param {string} allowedEmailDomain - The domain the link is kept to.
   * @constructor
   */
  public constructor(allowedEmailDomain: string) {
    super('The verified address is not at the domain of the invitation link.');
    this.allowedEmailDomain = allowedEmailDomain;
  }
  // #endregion
}
