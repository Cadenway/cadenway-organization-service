/** Authenticates positions for the pending deletion export. */
export interface PendingDeletionCursor {
  // #region Methods
  /** Reads the last organization id, or null for the first page. */
  read(cursor: string | undefined): string | null;

  /** Encodes the last organization id, or returns null at the end. */
  write(organizationId: string | null): string | null;
  // #endregion
}
