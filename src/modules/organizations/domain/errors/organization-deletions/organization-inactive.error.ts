import { DomainError } from '../organizations/domain.error.js';

/**
 * Class OrganizationInactiveError
 *
 * @description
 * A request reached an organization whose deletion is scheduled or done: nobody has access to it
 * any more ("Access cut", `openapi/internal/organization-service.yaml`). Every route that acts on
 * the organization of the token answers it `404 organization.not-found`, whoever the actor.
 */
export class OrganizationInactiveError extends DomainError {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the access.
   *
   * @constructor
   */
  public constructor() {
    super('The deletion of the organization is scheduled or done.');
  }
  // #endregion
}
