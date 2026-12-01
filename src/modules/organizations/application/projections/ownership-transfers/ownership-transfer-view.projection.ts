import type { OwnershipTransferStatus } from '../../../domain/value-objects/ownership-transfers/ownership-transfer-status.value-object.js';

/**
 * Interface OwnershipTransferView
 *
 * @description
 * A transfer of ownership as its owner and the gateway see it (`OwnershipTransfer` of
 * `components/ownership-transfer.yaml`). Dates are ISO 8601 strings, so that a replayed answer is
 * the original one; a party's `name` is `null` once its account is deleted.
 */
export interface OwnershipTransferView {
  // #region Properties
  /** Id of the transfer. */
  readonly id: string;

  /** Where it stands at the read. */
  readonly status: OwnershipTransferStatus;

  /** The owner who asked. */
  readonly from: {
    readonly userId: string;
    readonly memberId: string;
    readonly name: string | null;
  };

  /** The proposed owner. */
  readonly to: {
    readonly userId: string;
    readonly memberId: string;
    readonly name: string | null;
  };

  /** When it was asked. */
  readonly requestedAt: string;

  /** `requestedAt` plus 7 days. */
  readonly expiresAt: string;

  /** When it was accepted, declined or cancelled; `null` while pending or expired. */
  readonly answeredAt: string | null;
  // #endregion
}
