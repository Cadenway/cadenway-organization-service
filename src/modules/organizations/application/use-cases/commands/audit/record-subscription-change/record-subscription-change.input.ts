/**
 * The members of a `subscription.changed.v2` event of billing-service that its audit entries need
 * (`asyncapi/billing-service.yaml`, `subscriptionChangedV2`). The price, the billing period, the
 * status and the limits are not part of the log.
 */
export interface RecordSubscriptionChangeInput {
  // #region Properties
  /** The id of the event, which keys each of its entries with the fact it records. */
  readonly eventId: string;

  /** The organization of the event, the one of the tenant transaction of the delivery. */
  readonly organizationId: string;

  /** When billing-service committed the change, as its event carries it (never a `Date`). */
  readonly occurredAt: string;

  /** The owner who made the change in the application, or the Billing system actor. */
  readonly actor:
    | { readonly type: 'user'; readonly id: string }
    | { readonly type: 'system'; readonly id: 'billing-service' };

  /** Every fact the event records. */
  readonly changes: readonly string[];

  /** The plan after the change. */
  readonly plan: string;

  /** Seats billed for the current period, `null` without a paid subscription. */
  readonly seatQuantity: number | null;

  /** The version of the committed entitlement, the `version` of `subscription.changed.v1`. */
  readonly entitlementVersion: number;

  /** The seat decrease scheduled for the renewal, or `null`. */
  readonly scheduledSeatChange: {
    readonly requestedQuantity: number;
    readonly effectiveAt: string;
  } | null;

  /** The plan change scheduled for the renewal, or `null`. */
  readonly scheduledPlanChange: { readonly plan: string; readonly effectiveAt: string } | null;
  // #endregion
}
