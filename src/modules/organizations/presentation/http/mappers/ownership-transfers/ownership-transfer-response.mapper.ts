import type {
  OwnershipTransfer,
  ReceivedOwnershipTransfer,
} from '@cadenway/contracts/types/internal/organization-service';

import type { OwnershipTransferView } from '../../../../application/projections/ownership-transfers/ownership-transfer-view.projection.js';
import type { ReceivedOwnershipTransferView } from '../../../../application/projections/ownership-transfers/received-ownership-transfer-view.projection.js';

/**
 * Function toOwnershipTransferResponse
 *
 * @description
 * The `OwnershipTransfer` of the contract.
 *
 * @param {OwnershipTransferView} view - The transfer.
 * @returns {OwnershipTransfer} The body.
 */
export function toOwnershipTransferResponse(view: OwnershipTransferView): OwnershipTransfer {
  return {
    id: view.id,
    status: view.status,
    from: { ...view.from },
    to: { ...view.to },
    requestedAt: view.requestedAt,
    expiresAt: view.expiresAt,
    answeredAt: view.answeredAt,
  };
}

/**
 * Function toReceivedOwnershipTransferResponse
 *
 * @description
 * The `ReceivedOwnershipTransfer` of the contract.
 *
 * @param {ReceivedOwnershipTransferView} view - The transfer proposed to the actor.
 * @returns {ReceivedOwnershipTransfer} The item.
 */
export function toReceivedOwnershipTransferResponse(
  view: ReceivedOwnershipTransferView,
): ReceivedOwnershipTransfer {
  return {
    id: view.id,
    organization: { ...view.organization },
    requestedBy: { ...view.requestedBy },
    expiresAt: view.expiresAt.toISOString(),
  };
}
