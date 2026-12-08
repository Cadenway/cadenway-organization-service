import type { OrganizationCreationReplayPurgeWindow } from '../../../../models/organizations/organization-creation-replay-purge-window.model.js';

/**
 * Interface ExpiredOrganizationCreationReplays
 *
 * @description
 * The deletion of the keyed creation records whose time ran out, across users, in bounded system
 * transactions that never outlast the window of their call.
 */
export interface ExpiredOrganizationCreationReplays {
  // #region Methods
  /**
   * Method purge
   *
   * @description
   * Deletes, in one system transaction, at most `limit` rows whose time ran out (records past their
   * 24 hours, reservations past their lease), oldest first, skipping the rows another transaction
   * holds. When the deadline or the abort of `window` comes first, the connection is destroyed and
   * the call rejects at once, however stuck the database is.
   *
   * @param {number} limit - The most rows to delete.
   * @param {OrganizationCreationReplayPurgeWindow} window - The deadline and the abort signal.
   * @returns {Promise<number>} How many were deleted.
   * @throws {OrganizationCreationReplayPurgeCutShortError} When cut short once started.
   */
  purge(limit: number, window: OrganizationCreationReplayPurgeWindow): Promise<number>;
  // #endregion
}
