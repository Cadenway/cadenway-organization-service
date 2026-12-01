import { DomainError } from '../organizations/domain.error.js';
import type { OwnershipTransferStatus } from '../../value-objects/ownership-transfers/ownership-transfer-status.value-object.js';

/**
 * Class OwnershipTransferNotPendingError
 *
 * @description
 * An answer to a transfer that is no longer pending (`409 ownership-transfer.not-pending`, with
 * `details.status`): expired, accepted, declined or cancelled.
 */
export class OwnershipTransferNotPendingError extends DomainError {
  // #region Properties
  /**
   * Property status
   *
   * @description
   * Where the transfer stands.
   *
   * @type {OwnershipTransferStatus}
   * @readonly
   */
  public readonly status: OwnershipTransferStatus;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the answer.
   *
   * @param {OwnershipTransferStatus} status - Where the transfer stands.
   * @constructor
   */
  public constructor(status: OwnershipTransferStatus) {
    super('The transfer of ownership is no longer pending.');
    this.status = status;
  }
  // #endregion
}
