import type { KeyedCreationAnswer } from './keyed-creation-answer.model.js';

/**
 * Interface StoredOrganizationCreation
 *
 * @description
 * The live row of a key of a keyed creation: a reservation, while its creation runs under its
 * lease, or the record of its final answer, within its 24 hours.
 */
export interface StoredOrganizationCreation {
  // #region Properties
  /**
   * Property state
   *
   * @description
   * `reserved` while the creation of the key runs, `committed` once its answer is recorded.
   *
   * @type {'reserved' | 'committed'}
   * @readonly
   */
  readonly state: 'reserved' | 'committed';

  /**
   * Property sameRequest
   *
   * @description
   * Whether the request at hand is equivalent to the one of the row (the same fingerprint).
   *
   * @type {boolean}
   * @readonly
   */
  readonly sameRequest: boolean;

  /**
   * Property answer
   *
   * @description
   * The recorded answer, `null` for a reservation.
   *
   * @type {KeyedCreationAnswer | null}
   * @readonly
   */
  readonly answer: KeyedCreationAnswer | null;
  // #endregion
}
