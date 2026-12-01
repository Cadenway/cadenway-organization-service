/**
 * Class CheckOwnershipTransfersServed
 *
 * @description
 * Whether this release serves the transfer routes: only once identity-service, task-service and
 * realtime-gateway consume `organization.ownership-transferred.v1`
 * (`openapi/internal/organization-service.yaml`, "Transfer of ownership"), which
 * `OWNERSHIP_TRANSFERS_ENABLED` states for the environment.
 */
export class CheckOwnershipTransfersServed {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the decision of the configuration.
   *
   * @param {boolean} served - Whether the transfers are enabled.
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
