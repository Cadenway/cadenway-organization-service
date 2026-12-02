import { DomainError } from '../organizations/domain.error.js';

/**
 * Class OrganizationDeletionConfirmationMismatchError
 *
 * @description
 * The name typed under "Saisissez « Atelier Nord » pour confirmer", once its surrounding white
 * space is removed, is not exactly the current name of the organization
 * (`422 organization.deletion-confirmation-mismatch`, `components/organization-deletion.yaml`).
 */
export class OrganizationDeletionConfirmationMismatchError extends DomainError {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the deletion.
   *
   * @constructor
   */
  public constructor() {
    super('The confirmation is not the name of the organization.');
  }
  // #endregion
}
