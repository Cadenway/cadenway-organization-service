/**
 * Class CheckInvitationLinksServed
 *
 * @description
 * Whether this replica serves the invitation link routes: only with the key of the tokens
 * (`INVITATION_LINK_SECRET`), without which it could neither issue a token nor recognize one.
 */
export class CheckInvitationLinksServed {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the decision of the configuration.
   *
   * @param {boolean} served - Whether the key is configured.
   * @constructor
   */
  public constructor(private readonly served: boolean) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Answers the decision.
   *
   * @returns {boolean} Whether the routes are served.
   */
  public execute(): boolean {
    return this.served;
  }
  // #endregion
}
