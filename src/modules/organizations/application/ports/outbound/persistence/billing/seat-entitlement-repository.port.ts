import type { SeatEntitlement } from '../../../../../domain/value-objects/billing/seat-entitlement.value-object.js';

/** The tenant's Billing seat projection, bound to the caller's transaction. */
export interface SeatEntitlementRepository {
  // #region Methods
  /** Reads the committed projection, or null for a tenant on the legacy baseline. */
  find(organizationId: string): Promise<SeatEntitlement | null>;

  /** Applies a validated snapshot if the version read under the admission lock still matches. */
  writeNext(
    organizationId: string,
    expectedVersion: number,
    entitlement: SeatEntitlement,
  ): Promise<boolean>;

  /**
   * Stores the legacy Free baseline (version zero) of an organization the projection holds nothing
   * for; a stored snapshot is kept as it is.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {SeatEntitlement} baseline - The Free baseline of version zero.
   * @returns {Promise<void>} Resolves once stored or found.
   */
  writeBaseline(organizationId: string, baseline: SeatEntitlement): Promise<void>;
  // #endregion
}
