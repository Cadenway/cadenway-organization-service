import { recordsSubscriptionChangeFromV1 } from '../../../../../domain/policies/audit/subscription-audit.policy.js';
import type { AuditEntryDraft } from '../../../../models/audit/audit-entry-draft.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { RecordBillingFactInput } from './record-billing-fact.input.js';

/**
 * Records a fact of billing-service in the audit log of its organization, with the system actor
 * `billing-service`, no client address and the instant billing-service committed it
 * (`openapi/internal/organization-service.yaml`, "Audit log"). Runs in the tenant transaction of
 * the delivery, which the deduplicator of the kit opened for the organization of the event and
 * which records its id with the entry. Idempotent: the entry is keyed by the event id in its
 * organization, so a delivery that the deduplicator did not catch records nothing more.
 * `subscription.changed` has no target; a quota has its metric as target. A fact committed before
 * the log started (`AuditLogRepository.precedesStart`, the migration that created it) is not recorded:
 * the log holds nothing from before its release, while the consumers start from what `EVENTS`
 * still holds, so the facts published after the release and before the switch is on are caught up.
 *
 * A `subscription.changed` entry keeps the entitlement version of its event and is decided under
 * the lock of the organization's subscription entries. It is skipped when an entry of the same
 * plan change, the same entitlement version and plan, was recorded from `subscription.changed.v2`
 * first, whatever the switch. While the entries of v2 are recorded (`subscriptionV2Enabled`), it
 * is recorded only before the organization's cutover point or for a version lower than it
 * (`recordsSubscriptionChangeFromV1`, `asyncapi/billing-service.yaml`); the switch off, the
 * cutover point is ignored, so no plan change is left to a v2 consumer that no longer runs.
 */
export class RecordBillingFact {
  // #region Constructor
  /** Takes the transactions of the module and whether the v2 subscription entries are recorded. */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly subscriptionV2Enabled: boolean = false,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Records the fact.
   *
   * @param {RecordBillingFactInput} input - The event.
   * @returns {Promise<void>} Resolves once recorded, or found recorded.
   */
  public execute(input: RecordBillingFactInput): Promise<void> {
    const common: Pick<
      AuditEntryDraft,
      'organizationId' | 'actor' | 'ipAddress' | 'occurredAt' | 'sourceEventId'
    > = {
      organizationId: input.organizationId,
      actor: { type: 'system', id: 'billing-service' },
      ipAddress: null,
      occurredAt: input.occurredAt,
      sourceEventId: input.eventId,
    };
    const entry: AuditEntryDraft =
      input.fact === 'subscription.changed'
        ? {
            ...common,
            action: 'subscription.changed',
            target: null,
            details: { plan: input.plan },
            subscriptionEntitlementVersion: input.version,
          }
        : {
            ...common,
            action: 'quota.threshold-reached',
            target: { type: 'quota', metric: input.metric },
            details: { metric: input.metric, thresholdPercent: input.thresholdPercent },
          };
    return this.unitOfWork.runInRequestOrganization(
      async (store: OrganizationsStore): Promise<void> => {
        // A fact committed before the log started is outside it, whenever it is delivered.
        if (await store.auditLog.precedesStart(input.occurredAt)) {
          return;
        }
        if (input.fact === 'subscription.changed') {
          await store.auditLog.lockSubscriptionEntries(input.organizationId);
          if (this.subscriptionV2Enabled) {
            const cutover: number | null = await store.auditLog.subscriptionCutover(
              input.organizationId,
            );
            if (!recordsSubscriptionChangeFromV1(cutover, input.version)) {
              return;
            }
          }
          // The same plan change already recorded from v2, which reached this service first.
          if (
            await store.auditLog.hasSubscriptionChange(
              input.organizationId,
              input.version,
              input.plan,
            )
          ) {
            return;
          }
        }
        await store.audit.record(entry);
      },
    );
  }
  // #endregion
}
