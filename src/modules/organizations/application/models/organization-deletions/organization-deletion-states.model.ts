import type { OrganizationDeletionStateModel } from './organization-deletion-state.model.js';

/** A lookup result within the application, with pending timestamps kept as Date values. */
export interface OrganizationDeletionStatesModel {
  // #region Properties
  /** The organizations found in the snapshot. */
  readonly items: readonly OrganizationDeletionStateModel[];

  /** Requested ids not found in either live rows or tombstones. */
  readonly unknown: readonly string[];
  // #endregion
}
