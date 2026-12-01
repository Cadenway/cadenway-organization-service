import type { ReplayOperation } from './replay-operation.model.js';

/**
 * Interface ReplayScope
 *
 * @description
 * What an `Idempotency-Key` is scoped to: the verified organization, the acting user and the
 * operation. The same key in another organization, from another user or for another operation
 * never replays.
 */
export interface ReplayScope {
  // #region Properties
  /**
   * Property organizationId
   *
   * @description
   * The organization of the token.
   *
   * @type {string}
   * @readonly
   */
  readonly organizationId: string;

  /**
   * Property actorUserId
   *
   * @description
   * The acting user.
   *
   * @type {string}
   * @readonly
   */
  readonly actorUserId: string;

  /**
   * Property operation
   *
   * @description
   * The keyed write.
   *
   * @type {ReplayOperation}
   * @readonly
   */
  readonly operation: ReplayOperation;

  /**
   * Property key
   *
   * @description
   * The `Idempotency-Key` as received; the store keeps only its digest.
   *
   * @type {string}
   * @readonly
   */
  readonly key: string;
  // #endregion
}
