import { DomainError } from './domain.error.js';

/**
 * Class OrganizationKeyedCreationLimitReachedError
 *
 * @description
 * A keyed creation with a fresh key while its user already holds as many keyed creations as the
 * replay record budget allows (`429 organization.keyed-creation-limit-reached`, with
 * `details.nextAvailableAt`). Nothing is created, sent, emitted or recorded, and the key is not
 * reserved.
 */
export class OrganizationKeyedCreationLimitReachedError extends DomainError {
  // #region Properties
  /**
   * Property nextAvailableAt
   *
   * @description
   * When a place in the budget frees up: the expiry of the record whose end brings the count below
   * the budget, or a short delay away when running creations alone fill it.
   *
   * @type {Date}
   * @readonly
   */
  public readonly nextAvailableAt: Date;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the creation.
   *
   * @param {Date} nextAvailableAt - When a place frees up.
   * @constructor
   */
  public constructor(nextAvailableAt: Date) {
    super('The replay record budget of keyed organization creations has been reached.');
    this.nextAvailableAt = nextAvailableAt;
  }
  // #endregion
}
