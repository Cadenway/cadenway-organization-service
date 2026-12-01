import type { OwnershipTransferDraft } from './ownership-transfer-draft.value-object.js';

/**
 * Interface OwnershipTransferState
 *
 * @description
 * A stored transfer of ownership.
 */
export interface OwnershipTransferState extends OwnershipTransferDraft {
  // #region Properties
  /** Id of the transfer, a UUID v7, the `transferId` of the routes and events. */
  readonly id: string;
  // #endregion
}
