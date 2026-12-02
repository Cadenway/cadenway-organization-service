/**
 * Interface DeletedOrganizationView
 *
 * @description
 * The tombstone of an organization deleted for good including the final deletion sequence when known.
 */
export interface DeletedOrganizationView {
  // #region Properties
  /** The organization deleted for good. */
  readonly organizationId: string;

  /** The final deletion sequence, or null when the historical value is unavailable. */
  readonly deletionSequence: number | null;

  /** When its final deletion committed, the `occurredAt` of its `organization.deleted.v1`. */
  readonly deletedAt: Date;

  /** Its owner at the final deletion. */
  readonly ownerUserId: string;

  /** Its name, for the last email of the owner. */
  readonly name: string;
  // #endregion
}
