import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import {
  auditRetentionStart,
  auditRetentionDaysOf,
} from '../../../../../domain/policies/audit/audit-retention.policy.js';
import { assertManagesOrganization } from '../../../../../domain/policies/members/member-permissions.policy.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { Page } from '../../../../models/pagination/page.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { AuditEntryView } from '../../../../projections/audit/audit-entry-view.projection.js';
import { requireActorMembership } from '../../../../services/members/actor-membership.service.js';
import { readSeatEntitlement } from '../../../../services/members/seat-limit.service.js';
import type { ExportAuditLogInput } from './export-audit-log.input.js';
import type { ExportAuditLogOutput } from './export-audit-log.output.js';

/** The most entries one export holds (`openapi/public/organizations.yaml`, `exportAuditLog`). */
export const AUDIT_EXPORT_MAX_ROWS: number = 10_000;

/**
 * Reads every entry of the audit log of the organization of the request that the list would page
 * with the same filters (`GET /internal/v1/audit-log/export`), in one read-only `REPEATABLE READ`
 * tenant transaction, after the same checks as the list. Reads one entry more than the limit at
 * most: more than 10,000 matching entries refuse the export as a whole
 * (`audit-export-row-limit-reached`) before anything is answered.
 */
export class ExportAuditLog {
  // #region Constructor
  /** Takes the transactions of the module and the clock of the retention bound. */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Reads the entries of the export.
   *
   * @param {ExportAuditLogInput} input - The actor, the organization and the filters.
   * @returns {Promise<ExportAuditLogOutput>} The entries and the slug of the organization.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden` or
   * `audit-export-row-limit-reached`.
   */
  public async execute(input: ExportAuditLogInput): Promise<ExportAuditLogOutput> {
    const now: Date = this.clock.now();
    try {
      return await this.unitOfWork.runInRequestOrganization(
        async (store: OrganizationsStore): Promise<ExportAuditLogOutput> => {
          const actor: Member = await requireActorMembership(
            store,
            input.organizationId,
            input.actorUserId,
          );
          assertManagesOrganization(actor.role);
          const organization: Organization | null = await store.organizations.find(
            input.organizationId,
          );
          if (organization === null) {
            throw new OrganizationRefusal({ reason: 'organization-not-found' });
          }
          // The applied plan: the projection, the legacy Free baseline without one.
          const { plan } = await readSeatEntitlement(store, input.organizationId);
          const days: number = auditRetentionDaysOf(plan);
          const page: Page<AuditEntryView> = await store.auditLog.page(input.organizationId, {
            keptSince: auditRetentionStart(days, now),
            filters: input.filters,
            after: null,
            limit: AUDIT_EXPORT_MAX_ROWS,
          });
          if (page.next !== null) {
            throw new OrganizationRefusal({
              reason: 'audit-export-row-limit-reached',
              maxRows: AUDIT_EXPORT_MAX_ROWS,
            });
          }
          return { slug: organization.snapshot.slug, exportedAt: now, entries: page.items };
        },
        { readOnly: true, isolationLevel: 'repeatable read' },
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
