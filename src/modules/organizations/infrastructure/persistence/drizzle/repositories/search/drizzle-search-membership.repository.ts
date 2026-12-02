import type { TenantTransactionRunner } from '@cadenway/nest-common/database';
import { and, eq } from 'drizzle-orm';

import type { MembershipProofRead } from '../../../../../application/models/search/membership-proof-read.model.js';
import type { SearchMembershipReader } from '../../../../../application/ports/outbound/persistence/search/search-membership-reader.port.js';
import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';
import { DrizzleMemberRepository } from '../members/drizzle-member.repository.js';

/**
 * Reads the organization and the active member in one verified tenant snapshot: an organization
 * whose deletion is scheduled or done gives no proof (the access cut of the deletion).
 */
export class DrizzleSearchMembershipReader implements SearchMembershipReader {
  // #region Constructor
  /** Binds the tenant transaction runner. */
  public constructor(private readonly tenant: TenantTransactionRunner) {}
  // #endregion

  // #region Methods
  /** Reads the active member of the request's organization and its API token generation. */
  public findActive(
    organizationId: string,
    actorUserId: string,
  ): Promise<MembershipProofRead | null> {
    return this.tenant.run(
      async ({ db }): Promise<MembershipProofRead | null> => {
        const rows: { apiTokenGeneration: number }[] = await db
          .select({ apiTokenGeneration: organizations.apiTokenGeneration })
          .from(organizations)
          .where(and(eq(organizations.id, organizationId), eq(organizations.lifecycle, 'active')))
          .limit(1);
        const organization: { apiTokenGeneration: number } | undefined = rows[0];
        if (organization === undefined) {
          return null;
        }
        const member: Member | null = await new DrizzleMemberRepository(db).findActiveOfUser(
          organizationId,
          actorUserId,
        );
        return member === null
          ? null
          : { member, apiTokenGeneration: organization.apiTokenGeneration };
      },
      { readOnly: true, isolationLevel: 'repeatable read' },
    );
  }
  // #endregion
}
