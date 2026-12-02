import type { OrganizationDeletionStatus } from './organization-deletion-status.value-object.js';

/**
 * Interface OrganizationDeletionState
 *
 * @description
 * A stored deletion of an organization (`openapi/internal/organization-service.yaml`, "Deletion of
 * an organization"): at most one is pending per organization.
 */
export interface OrganizationDeletionState {
  // #region Properties
  /** Id assigned by PostgreSQL, a UUID v7: the `deletionId` of the events and of the cancellation. */
  readonly id: string;

  /** The organization to delete. */
  readonly organizationId: string;

  /** The owner who scheduled it, the only person who may cancel it. */
  readonly ownerUserId: string;

  /** Where it stands. */
  readonly status: OrganizationDeletionStatus;

  /** When it was scheduled. */
  readonly scheduledAt: Date;

  /** When the organization is deleted for good: `scheduledAt` plus 30 days. */
  readonly deleteAt: Date;

  /** When it was cancelled or carried out; `null` while pending. */
  readonly endedAt: Date | null;
  // #endregion
}
