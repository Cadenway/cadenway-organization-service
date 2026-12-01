/** The complete limits of a Free entitlement snapshot of Billing. */
export interface FreeAllowance {
  // #region Properties
  /** Seats of active owners, administrators and members. */
  readonly seatLimit: number;

  /** Storage limit in decimal bytes, checked to recognize a complete Free snapshot. */
  readonly storageByteLimit: number;
  // #endregion
}

/**
 * The Free allowance of a committed Free snapshot: ten seats and 5,000,000,000 bytes
 * (`asyncapi/billing-service.yaml`, `subscription.changed.v1`: "Jusqu'à 10 membres", "5 Go de
 * stockage").
 */
export const FREE_ALLOWANCE: FreeAllowance = {
  seatLimit: 10,
  storageByteLimit: 5_000_000_000,
};

/**
 * The former Free allowance, five seats and 2,000,000,000 bytes: the version-zero baseline and
 * any Free snapshot Billing committed before it migrated the organization to {@link FREE_ALLOWANCE}
 * (`openapi/internal/billing-service.yaml`, `getBillingEntitlementInternal`).
 */
export const LEGACY_FREE_ALLOWANCE: FreeAllowance = {
  seatLimit: 5,
  storageByteLimit: 2_000_000_000,
};
