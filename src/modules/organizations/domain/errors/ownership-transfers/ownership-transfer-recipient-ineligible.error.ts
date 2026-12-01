import { DomainError } from '../organizations/domain.error.js';
import type { Role } from '../../value-objects/members/role.value-object.js';

/**
 * Class OwnershipTransferRecipientIneligibleError
 *
 * @description
 * The proposed owner is a guest or the owner (`422 ownership-transfer.recipient-ineligible`, with
 * `details.role`): only an admin or a member becomes the owner (`openapi/public/organizations.yaml`).
 */
export class OwnershipTransferRecipientIneligibleError extends DomainError {
  // #region Properties
  /**
   * Property role
   *
   * @description
   * The role of the proposed member.
   *
   * @type {Role}
   * @readonly
   */
  public readonly role: Role;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the request.
   *
   * @param {Role} role - The role of the proposed member.
   * @constructor
   */
  public constructor(role: Role) {
    super('Only an admin or a member can become the owner.');
    this.role = role;
  }
  // #endregion
}
