import type { BillingEntitlementSnapshot } from './billing-entitlement-snapshot.model.js';
import type { BillingFailure } from './billing-failure.model.js';

/** What Billing answered for the entitlement of an organization: a snapshot, or why none. */
export type BillingEntitlementAnswer =
  | { readonly snapshot: BillingEntitlementSnapshot; readonly failure: null }
  | { readonly snapshot: null; readonly failure: BillingFailure };
