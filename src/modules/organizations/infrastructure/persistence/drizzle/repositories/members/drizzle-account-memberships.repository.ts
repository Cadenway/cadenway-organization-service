import type { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';

import type { AccountMembershipsReader } from '../../../../../application/ports/outbound/persistence/members/account-memberships-reader.port.js';
import { members } from '../../schemas/members/member.schema.js';
import { activeOrganization } from '../../mappers/organizations/organization-lifecycle.mapper.js';

/** Largest read: a page of 100 and its lookahead row. */
const MAX_PAGE_WITH_LOOKAHEAD = 101;

/**
 * Reads the active memberships of one account in a read-only system snapshot. The query crosses
 * organizations, so no tenant context applies: it names its rows by `members.user_id` and
 * `removed_at is null`. The partial `members_user_organization_active_index` (`user_id`,
 * `organization_id`) serves it: the scan starts after the cursor's organization, in order, and
 * stops at the limit, without a sort.
 */
export class DrizzleAccountMembershipsReader implements AccountMembershipsReader {
  // #region Constructor
  /** Binds the system runner of the kit. */
  public constructor(private readonly system: SystemTransactionRunner) {}
  // #endregion

  // #region Methods
  /** Reads one keyset page in one `REPEATABLE READ READ ONLY` statement. */
  public read(
    userId: string,
    afterOrganizationId: string | null,
    maximum: number,
  ): ReturnType<AccountMembershipsReader['read']> {
    if (!Number.isInteger(maximum) || maximum < 1 || maximum > MAX_PAGE_WITH_LOOKAHEAD) {
      return Promise.reject(new Error('The account membership page exceeds its bound.'));
    }
    return this.system.run(
      ({ db }) =>
        db
          .select({ organizationId: members.organizationId, memberId: members.id })
          .from(members)
          .where(
            and(
              eq(members.userId, userId),
              isNull(members.removedAt),
              // Nobody has access to an organization whose deletion is scheduled or done.
              activeOrganization(members.organizationId),
              afterOrganizationId === null
                ? undefined
                : gt(members.organizationId, afterOrganizationId),
            ),
          )
          .orderBy(asc(members.organizationId))
          .limit(maximum),
      { readOnly: true, isolationLevel: 'repeatable read' },
    );
  }
  // #endregion
}
