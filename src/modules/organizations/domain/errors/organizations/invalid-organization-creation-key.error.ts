import { DomainError } from './domain.error.js';

/**
 * Class InvalidOrganizationCreationKeyError
 *
 * @description
 * An `Idempotency-Key` of a keyed creation that is not a UUIDv7 (`400 request.invalid`, answered
 * before the replay lookup, without `Idempotency-Key-Status`).
 */
export class InvalidOrganizationCreationKeyError extends DomainError {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the key.
   *
   * @constructor
   */
  public constructor() {
    super('The idempotency key of an organization creation must be a UUIDv7.');
  }
  // #endregion
}
