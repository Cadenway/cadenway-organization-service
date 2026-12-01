import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import {
  auditRetentionStart,
  auditRetentionDaysOf,
} from '../../../../../domain/policies/audit/audit-retention.policy.js';
import { assertManagesOrganization } from '../../../../../domain/policies/members/member-permissions.policy.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { requireActorMembership } from '../../../../services/members/actor-membership.service.js';
import { readSeatEntitlement } from '../../../../services/members/seat-limit.service.js';
import type { ListAuditLogInput } from './list-audit-log.input.js';
import type { ListAuditLogOutput } from './list-audit-log.output.js';

/**
 * Lists a page of the audit log of the organization of the request
 * (`GET /internal/v1/audit-log`) in one read-only `REPEATABLE READ` tenant transaction: the
 * actor's membership (`organization-not-found`), its owner or admin role (`role-forbidden`), the
 * applied plan and the page come from one snapshot. Only the entries the retention of the applied
 * plan keeps are listed (the projection, the legacy Free baseline without one), even before the
 * purge deletes the older ones.
 */
export class ListAuditLog {
  // #region Constructor
  /** Takes the transactions of the module and the clock of the retention bound. */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Reads the page.
   *
   * @param {ListAuditLogInput} input - The actor, the organization, the filters and the position.
   * @returns {Promise<ListAuditLogOutput>} The page and the retention in days.
   * @throws {OrganizationRefusal} `organization-not-found` or `role-forbidden`.
   */
  public async execute(input: ListAuditLogInput): Promise<ListAuditLogOutput> {
    const now: Date = this.clock.now();
    try {
      return await this.unitOfWork.runInRequestOrganization(
        async (store: OrganizationsStore): Promise<ListAuditLogOutput> => {
          const actor: Member = await requireActorMembership(
            store,
            input.organizationId,
            input.actorUserId,
          );
          assertManagesOrganization(actor.role);
          // The applied plan: the projection, the legacy Free baseline without one.
          const { plan } = await readSeatEntitlement(store, input.organizationId);
          const days: number = auditRetentionDaysOf(plan);
          return {
            page: await store.auditLog.page(input.organizationId, {
              keptSince: auditRetentionStart(days, now),
              filters: input.filters,
              after: input.after,
              limit: input.limit,
            }),
            retentionDays: days,
          };
        },
        { readOnly: true, isolationLevel: 'repeatable read' },
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
