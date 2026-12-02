import type { AuditEntryDraft } from '../../../../models/audit/audit-entry-draft.model.js';
import { isDeletedForGood } from '../../../../services/organization-deletions/deleted-organization.service.js';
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
 * `subscription.changed` has no target; a quota has its metric as target, and a monthly allowance
 * keeps the month it measured in `details.periodStart`. A fact committed before
 * the log started (`AuditLogRepository.precedesStart`, the migration that created it) is not recorded:
 * the log holds nothing from before its release, while the consumers start from what `EVENTS`
 * still holds, so the facts published after the release and before the switch is on are caught up.
 */
export class RecordBillingFact {
  // #region Constructor
  /** Takes the transactions of the module. */
  public constructor(private readonly unitOfWork: OrganizationsUnitOfWork) {}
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
        ? { ...common, action: 'subscription.changed', target: null, details: { plan: input.plan } }
        : {
            ...common,
            action: 'quota.threshold-reached',
            target: { type: 'quota', metric: input.metric },
            details:
              input.periodStart === undefined
                ? { metric: input.metric, thresholdPercent: input.thresholdPercent }
                : {
                    metric: input.metric,
                    thresholdPercent: input.thresholdPercent,
                    periodStart: input.periodStart,
                  },
          };
    return this.unitOfWork.runInRequestOrganization(
      async (store: OrganizationsStore): Promise<void> => {
        // A fact committed before the log started is outside it, whenever it is delivered.
        if (await store.auditLog.precedesStart(input.occurredAt)) {
          return;
        }
        // The log of an organization whose deletion is scheduled still records; one deleted for
        // good is being erased, log included, or already erased: its late facts are acknowledged
        // and dropped, never retried.
        if (await isDeletedForGood(store, input.organizationId)) {
          return;
        }
        await store.audit.record(entry);
      },
      { reachInactive: true },
    );
  }
  // #endregion
}
