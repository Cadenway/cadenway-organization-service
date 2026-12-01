/**
 * Type TransferEventActor
 *
 * @description
 * Who ended a transfer of ownership, the `actor` of `organization.ownership-transfer-cancelled.v1`:
 * the owner, the proposed owner, the owner or admin who removed them or made them a guest, or the
 * system for a deleted account.
 */
export type TransferEventActor =
  | { readonly type: 'user'; readonly id: string }
  | { readonly type: 'system'; readonly id: 'organization-service' };
