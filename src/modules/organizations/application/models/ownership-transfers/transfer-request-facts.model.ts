import type { Role } from '../../../domain/value-objects/members/role.value-object.js';

/**
 * Interface TransferRequestFacts
 *
 * @description
 * What `organization.ownership-transfer-requested.v1` carries besides the transfer, for the message
 * notification-service sends the proposed owner.
 */
export interface TransferRequestFacts {
  // #region Properties
  /** The name of the owner who asked, 1 to 120 characters. */
  readonly requesterName: string;

  /** The role of the proposed owner at the request. */
  readonly recipientRole: Role;

  /** The name of the organization. */
  readonly organizationName: string;
  // #endregion
}
