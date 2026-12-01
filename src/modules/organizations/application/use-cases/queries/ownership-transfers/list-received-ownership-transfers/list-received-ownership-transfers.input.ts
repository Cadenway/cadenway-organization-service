import type { PagePosition } from '../../../../models/pagination/page-position.model.js';

/**
 * Interface ListReceivedOwnershipTransfersInput
 *
 * @description
 * One page of the transfers proposed to the actor.
 */
export interface ListReceivedOwnershipTransfersInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The account of the path, which must be the actor. */
  readonly userId: string;

  /** Where the previous page ended, or `null`. */
  readonly after: PagePosition | null;

  /** Page size. */
  readonly limit: number;
  // #endregion
}
