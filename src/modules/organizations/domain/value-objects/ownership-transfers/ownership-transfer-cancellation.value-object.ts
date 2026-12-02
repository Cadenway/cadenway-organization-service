/**
 * Type OwnershipTransferCancellation
 *
 * @description
 * Why a pending transfer was cancelled (`reason` of `organization.ownership-transfer-cancelled.v1`,
 * besides `declined`, which has a status of its own): `cancelled` by the owner, `replaced` by a
 * newer request, `recipient-ineligible` once the proposed owner was removed or became a guest,
 * `organization-deletion-scheduled` when the owner scheduled the deletion of the organization.
 */
export type OwnershipTransferCancellation =
  'cancelled' | 'replaced' | 'recipient-ineligible' | 'organization-deletion-scheduled';
