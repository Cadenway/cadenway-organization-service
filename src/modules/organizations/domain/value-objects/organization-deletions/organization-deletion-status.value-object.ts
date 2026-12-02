/**
 * Type OrganizationDeletionStatus
 *
 * @description
 * Where a scheduled deletion stands: `pending` until `deleteAt`, then `completed` by the final
 * deletion, or `cancelled` by the owner before it.
 */
export type OrganizationDeletionStatus = 'pending' | 'cancelled' | 'completed';
