/**
 * Interface ReplayRecord
 *
 * @description
 * The live record of a keyed write, within its 24 hours.
 */
export interface ReplayRecord {
  // #region Properties
  /**
   * Property sameRequest
   *
   * @description
   * Whether the request at hand is equivalent to the one recorded (the same fingerprint).
   *
   * @type {boolean}
   * @readonly
   */
  readonly sameRequest: boolean;

  /**
   * Property resourceId
   *
   * @description
   * The link or the transfer the recorded answer named.
   *
   * @type {string}
   * @readonly
   */
  readonly resourceId: string;

  /**
   * Property response
   *
   * @description
   * The recorded answer, as its use case wrote it (sealed when it holds a secret).
   *
   * @type {string}
   * @readonly
   */
  readonly response: string;
  // #endregion
}
