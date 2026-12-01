import { LEGACY_FREE_ALLOWANCE } from './free-allowance.value-object.js';

/** The versioned part of a Billing entitlement that Organization needs for seat admission. */
export interface SeatEntitlement {
  // #region Properties
  /** Billing's plan identifier, including identifiers introduced after this deployment. */
  readonly plan: string;

  /** Maximum number of active memberships that take a seat. */
  readonly seatLimit: number;

  /** Monotone version assigned by Billing. Version zero is the legacy Free baseline. */
  readonly version: number;
  // #endregion
}

/**
 * Effective entitlement before Billing has committed a version for an organization: Billing's
 * version-zero legacy Free snapshot, until Billing commits the current Free allowance at version
 * one or a paid plan.
 */
export const LEGACY_FREE_SEAT_ENTITLEMENT: SeatEntitlement = {
  plan: 'free',
  seatLimit: LEGACY_FREE_ALLOWANCE.seatLimit,
  version: 0,
};
