/**
 * Class CheckOrganizationDeletionsServed
 *
 * @description
 * Whether this release serves the four deletion routes (the scheduling, the deletion impact, the
 * owner's pending deletions and their cancellation): only once every deployed service that keeps
 * data of organizations or acts on them consumes the three deletion events and recovers missed
 * deletions ("Rollout of the deletion", `openapi/public/organizations.yaml`), which
 * `ORGANIZATION_DELETION_ENABLED` states for the environment.
 */
export class CheckOrganizationDeletionsServed {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the decision of the configuration.
   *
   * @param {boolean} served - Whether the deletion is enabled.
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
