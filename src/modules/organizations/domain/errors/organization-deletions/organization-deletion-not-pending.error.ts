import { DomainError } from '../organizations/domain.error.js';

/**
 * Class OrganizationDeletionNotPendingError
 *
 * @description
 * A deletion of an organization that can no longer be cancelled or carried out: it was cancelled,
 * it was carried out, or, for a cancellation, its `deleteAt` has passed ("nothing can stop a final
 * deletion once due", `openapi/public/organizations.yaml`). A cancellation answers it
 * `404 organization-deletion.not-found`.
 */
export class OrganizationDeletionNotPendingError extends DomainError {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the transition.
   *
   * @constructor
   */
  public constructor() {
    super('The deletion of the organization is no longer pending.');
  }
  // #endregion
}
