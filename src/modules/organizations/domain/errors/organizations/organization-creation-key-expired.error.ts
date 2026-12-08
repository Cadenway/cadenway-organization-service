import { DomainError } from './domain.error.js';

/**
 * Class OrganizationCreationKeyExpiredError
 *
 * @description
 * A key without a replay record whose instant falls outside the retry window of a keyed creation
 * (`422 idempotency.key-expired`): nothing is created, recorded or reserved.
 */
export class OrganizationCreationKeyExpiredError extends DomainError {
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
    super('The idempotency key of the organization creation is outside its retry window.');
  }
  // #endregion
}
