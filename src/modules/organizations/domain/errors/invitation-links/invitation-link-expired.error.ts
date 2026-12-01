import { DomainError } from '../organizations/domain.error.js';

/**
 * Class InvitationLinkExpiredError
 *
 * @description
 * The link stopped working at `expiresAt` (`409 invitation-link.expired`, with
 * `details.expiresAt`): it works again once regenerated or created again.
 */
export class InvitationLinkExpiredError extends DomainError {
  // #region Properties
  /**
   * Property expiresAt
   *
   * @description
   * When the link stopped working.
   *
   * @type {Date}
   * @readonly
   */
  public readonly expiresAt: Date;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the use of the link.
   *
   * @param {Date} expiresAt - When the link stopped working.
   * @constructor
   */
  public constructor(expiresAt: Date) {
    super('The invitation link expired.');
    this.expiresAt = expiresAt;
  }
  // #endregion
}
