import {
  QUOTA_THRESHOLD_REACHED_V1,
  quotaThresholdReachedV1Schema,
  SUBSCRIPTION_CHANGED_V1,
  SUBSCRIPTION_CHANGED_V2,
  subscriptionChangedV1Schema,
  subscriptionChangedV2Schema,
} from '@cadenway/contracts/events/billing-service';
import type { EventConsumers } from '@cadenway/nest-messaging';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { RecordBillingFact } from '../../../../application/use-cases/commands/audit/record-billing-fact/record-billing-fact.use-case.js';
import type { RecordSubscriptionChange } from '../../../../application/use-cases/commands/audit/record-subscription-change/record-subscription-change.use-case.js';

/**
 * Whether a fact comes from the Billing system actor, the only one that publishes these facts;
 * any other one makes the payload invalid, a dead letter.
 *
 * @param {object} payload - The payload.
 * @returns {boolean} `true` for the Billing system actor.
 */
function fromBilling({
  actor,
}: {
  readonly actor: { readonly type: string; readonly id: string | null };
}): boolean {
  return actor.type === 'system' && actor.id === 'billing-service';
}

const subscriptionSchemas = {
  [SUBSCRIPTION_CHANGED_V1]: subscriptionChangedV1Schema.refine(fromBilling, {
    path: ['actor'],
    error: 'Expected the Billing system actor.',
  }),
};

/** An account id as the audit log keeps it, a UUID in any case (stored lower-cased). */
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * `subscription.changed.v2` from the owner (`user`, an account id) or the Billing system actor,
 * the two actors of the contract; any other one is a dead letter.
 */
const subscriptionV2Schemas = {
  [SUBSCRIPTION_CHANGED_V2]: subscriptionChangedV2Schema.refine(
    ({ actor }) => fromBilling({ actor }) || (actor.type === 'user' && ACCOUNT_ID.test(actor.id)),
    { path: ['actor'], error: 'Expected the owner or the Billing system actor.' },
  ),
};

const quotaSchemas = {
  [QUOTA_THRESHOLD_REACHED_V1]: quotaThresholdReachedV1Schema.refine(fromBilling, {
    path: ['actor'],
    error: 'Expected the Billing system actor.',
  }),
};

/** The redelivery schedule of the directory consumers: 32 deliveries over about 25 h 43 min. */
const REDELIVERY = {
  delaysMs: [1_000, 5_000, 30_000, 120_000, 600_000, 1_800_000, 3_600_000],
  maxDeliveries: 32,
} as const;

/**
 * Records the facts of billing-service in the audit log (`asyncapi/billing-service.yaml`): the
 * durable consumers `organization-service__record-subscription-change` on
 * `evt.subscription.changed.v1` and `organization-service__record-quota-threshold` on
 * `evt.quota.threshold-reached.v1`, independent of the seat projection's consumer of the same
 * subject, subscribed while `AUDIT_LOG_BILLING_EVENTS_ENABLED` is on; and
 * `organization-service__record-subscription-change-v2` on `evt.subscription.changed.v2`,
 * subscribed while `AUDIT_LOG_SUBSCRIPTION_V2_ENABLED` is on. Each starts from what `EVENTS` still
 * holds (`deliverPolicy: 'all'`: the entries keep the instant of the fact) and runs in the tenant
 * transaction of the event's organization, where the deduplicator records the event id with the
 * entries. Each consumer is subscribed once cadenway-ops grants it.
 */
export class BillingAuditFactsHandler implements OnApplicationBootstrap {
  // #region Constructor
  /** Receives the consumers, the recording use cases and the rollout switches. */
  public constructor(
    private readonly consumers: EventConsumers,
    private readonly recordBillingFact: RecordBillingFact,
    private readonly recordSubscriptionChange: RecordSubscriptionChange,
    private readonly enabled: boolean,
    private readonly subscriptionV2Enabled: boolean,
  ) {}
  // #endregion

  // #region Methods
  /** Subscribes the consumers the deployment enables. */
  public async onApplicationBootstrap(): Promise<void> {
    if (this.enabled) {
      await this.subscribeV1Facts();
    }
    if (this.subscriptionV2Enabled) {
      await this.consumers.subscribe({
        handler: 'record-subscription-change-v2',
        schemas: subscriptionV2Schemas,
        event: SUBSCRIPTION_CHANGED_V2,
        deliverPolicy: 'all',
        redelivery: REDELIVERY,
        handle: async (event) => {
          await this.recordSubscriptionChange.execute({
            eventId: event.id,
            organizationId: event.organizationId,
            occurredAt: event.occurredAt,
            actor:
              event.actor.type === 'user'
                ? { type: 'user', id: event.actor.id }
                : { type: 'system', id: 'billing-service' },
            changes: event.changes,
            plan: event.plan,
            seatQuantity: event.seatQuantity,
            entitlementVersion: event.entitlementVersion,
            scheduledSeatChange: event.scheduledSeatChange,
            scheduledPlanChange: event.scheduledPlanChange,
          });
        },
      });
    }
  }

  /**
   * Subscribes the consumers of `subscription.changed.v1` and `quota.threshold-reached.v1`.
   *
   * @returns {Promise<void>} Resolves once both are subscribed.
   */
  private async subscribeV1Facts(): Promise<void> {
    await this.consumers.subscribe({
      handler: 'record-subscription-change',
      schemas: subscriptionSchemas,
      event: SUBSCRIPTION_CHANGED_V1,
      deliverPolicy: 'all',
      redelivery: REDELIVERY,
      handle: async ({ id, organizationId, occurredAt, plan, version }) => {
        await this.recordBillingFact.execute({
          fact: 'subscription.changed',
          eventId: id,
          organizationId,
          occurredAt,
          plan,
          version,
        });
      },
    });
    await this.consumers.subscribe({
      handler: 'record-quota-threshold',
      schemas: quotaSchemas,
      event: QUOTA_THRESHOLD_REACHED_V1,
      deliverPolicy: 'all',
      redelivery: REDELIVERY,
      handle: async ({ id, organizationId, occurredAt, metric, thresholdPercent }) => {
        await this.recordBillingFact.execute({
          fact: 'quota.threshold-reached',
          eventId: id,
          organizationId,
          occurredAt,
          metric,
          thresholdPercent,
        });
      },
    });
  }
  // #endregion
}
