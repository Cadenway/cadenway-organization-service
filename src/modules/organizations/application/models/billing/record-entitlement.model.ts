import type { BillingEntitlementSnapshot } from './billing-entitlement-snapshot.model.js';

/**
 * Stores a Billing snapshot as the confirmed plan of an organization (`ApplySeatEntitlement` in the
 * tenant of that organization, under its seat admission lock), never over a newer one.
 */
export type RecordEntitlement = (
  organizationId: string,
  snapshot: BillingEntitlementSnapshot,
) => Promise<void>;
