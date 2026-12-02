import type { VersionCondition } from '../../../../models/versions/version-condition.model.js';

/**
 * Interface ScheduleOrganizationDeletionInput
 *
 * @description
 * The request of the owner to delete the organization of the token ("Supprimer l'organisation").
 * The headers are parsed at the boundary but judged by the use case, in the order of the contract:
 * after the owner authorization.
 */
export interface ScheduleOrganizationDeletionInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;

  /** The `Idempotency-Key` as received, or the code of its issue when missing or malformed. */
  readonly idempotencyKey: string | { readonly issue: string };

  /** The `If-Match` on the version of the organization, `null` without one, `malformed` else. */
  readonly expectedVersion: VersionCondition | 'malformed';

  /** The name the owner typed to confirm. */
  readonly confirmationName: string;

  /** The client address the gateway forwarded, for the audit log. */
  readonly clientAddress?: string | null;
  // #endregion
}
