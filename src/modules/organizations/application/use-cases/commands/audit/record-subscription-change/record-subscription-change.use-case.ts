import {
  auditedSubscriptionChanges,
  UNVERSIONED_PLAN_CHANGE_WINDOW_SECONDS,
} from '../../../../../domain/policies/audit/subscription-audit.policy.js';
import type { AuditedSubscriptionChange } from '../../../../../domain/policies/audit/subscription-audit.policy.js';
import type { AuditDetails } from '../../../../models/audit/audit-details.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { RecordSubscriptionChangeInput } from './record-subscription-change.input.js';

/**
 * Records a `subscription.changed.v2` event of billing-service in the audit log of its
 * organization (`asyncapi/billing-service.yaml`, `subscriptionChangedV2`): one entry per audited
 * value of `changes`, each keyed by the event id and that value, in the `billing` category,
 * without target nor address, with the event's actor (the owner, named from the directory, or
 * Cadenway) and the instant Billing committed it. Runs in the tenant transaction of the delivery,
 * whose deduplicator records the event id with the entries.
 *
 * The first v2 event handled for an organization keeps its entitlement version as the
 * organization's cutover point, after which `RecordBillingFact` records only the v1 events of a
 * lower version. Around the cutover a plan change can come through both versions: the
 * `subscription.changed` entry of a v2 event, and only that one, is skipped when the same plan
 * change is already recorded (`recordedFromV1`); it keeps its entitlement version, so a v1 event of
 * the same change delivered later is skipped as well. Both use cases decide under the lock of the
 * organization's subscription entries. A fact committed before the log started records nothing.
 */
export class RecordSubscriptionChange {
  // #region Constructor
  /** Takes the transactions of the module. */
  public constructor(private readonly unitOfWork: OrganizationsUnitOfWork) {}
  // #endregion

  // #region Methods
  /**
   * Records the audited facts of the event.
   *
   * @param {RecordSubscriptionChangeInput} input - The event.
   * @returns {Promise<void>} Resolves once recorded, or found recorded.
   */
  public execute(input: RecordSubscriptionChangeInput): Promise<void> {
    return this.unitOfWork.runInRequestOrganization(
      async (store: OrganizationsStore): Promise<void> => {
        // The directory entry of the owner first, before any other lock (see `AuditRecorder`).
        await store.audit.holdNames(input.actor.type === 'user' ? [input.actor.id] : []);
        if (await store.auditLog.precedesStart(input.occurredAt)) {
          return;
        }
        await store.auditLog.lockSubscriptionEntries(input.organizationId);
        await store.auditLog.startSubscriptionCutover(
          input.organizationId,
          input.entitlementVersion,
        );
        for (const { change, action } of auditedSubscriptionChanges(input.changes)) {
          const planChange: boolean = action === 'subscription.changed';
          if (planChange && (await this.recordedFromV1(store, input))) {
            continue;
          }
          await store.audit.record({
            organizationId: input.organizationId,
            action,
            actor: input.actor,
            target: null,
            ipAddress: null,
            details: detailsOf({ change, action }, input),
            occurredAt: input.occurredAt,
            sourceEventId: input.eventId,
            sourceFact: change,
            ...(planChange ? { subscriptionEntitlementVersion: input.entitlementVersion } : {}),
          });
        }
      },
    );
  }

  /**
   * Whether the plan change of the event was already recorded: an entry of the same entitlement
   * version and plan, recorded from v1 or by an earlier delivery, or an entry of the same plan
   * that a release before this one recorded from v1 without its entitlement version, within
   * `UNVERSIONED_PLAN_CHANGE_WINDOW_SECONDS` of the event (a v2 event replayed from the stream
   * once the switch is turned on).
   *
   * @param {OrganizationsStore} store - The transaction.
   * @param {RecordSubscriptionChangeInput} input - The event.
   * @returns {Promise<boolean>} `true` when recorded.
   */
  private async recordedFromV1(
    store: OrganizationsStore,
    input: RecordSubscriptionChangeInput,
  ): Promise<boolean> {
    return (
      (await store.auditLog.hasSubscriptionChange(
        input.organizationId,
        input.entitlementVersion,
        input.plan,
      )) ||
      (await store.auditLog.hasUnversionedSubscriptionChange(
        input.organizationId,
        input.plan,
        input.occurredAt,
        UNVERSIONED_PLAN_CHANGE_WINDOW_SECONDS,
      ))
    );
  }
  // #endregion
}

/**
 * The details of the entry of one audited fact (`components/audit-log.yaml`, `AuditDetails`).
 *
 * @param {AuditedSubscriptionChange} fact - The fact and its action.
 * @param {RecordSubscriptionChangeInput} input - The event.
 * @returns {AuditDetails} The details.
 */
function detailsOf(
  { action }: AuditedSubscriptionChange,
  input: RecordSubscriptionChangeInput,
): AuditDetails {
  switch (action) {
    case 'subscription.changed':
      return { plan: input.plan };
    case 'subscription.seats-changed':
      return input.seatQuantity === null ? {} : { seatQuantity: input.seatQuantity };
    case 'subscription.seat-change-scheduled':
      return input.scheduledSeatChange === null
        ? {}
        : {
            seatQuantity: input.scheduledSeatChange.requestedQuantity,
            effectiveAt: input.scheduledSeatChange.effectiveAt,
          };
    case 'subscription.plan-change-scheduled':
      return input.scheduledPlanChange === null
        ? {}
        : {
            plan: input.scheduledPlanChange.plan,
            effectiveAt: input.scheduledPlanChange.effectiveAt,
          };
    default:
      return {};
  }
}
