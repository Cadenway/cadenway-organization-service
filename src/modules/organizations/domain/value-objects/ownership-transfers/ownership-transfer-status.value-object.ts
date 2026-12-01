/**
 * Type OwnershipTransferStatus
 *
 * @description
 * Where a transfer of ownership stands (`OwnershipTransfer.status` of
 * `components/ownership-transfer.yaml`): `pending` until the proposed owner answers, `expired` once
 * its 7 days passed without an answer, `accepted`, `declined`, or `cancelled` by the owner, by a
 * newer request or because the proposed owner stopped being an admin or a member.
 */
export type OwnershipTransferStatus = 'pending' | 'expired' | 'accepted' | 'declined' | 'cancelled';
