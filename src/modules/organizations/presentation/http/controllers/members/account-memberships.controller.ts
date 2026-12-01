import type { AccountMembershipPage } from '@cadenway/contracts/types/internal/organization-service';
import { InternalAccess, principalOf, ProblemException } from '@cadenway/nest-common';
import { Controller, Get, Header, Param, Query, Req } from '@nestjs/common';

import { ListAccountMemberships } from '../../../../application/use-cases/queries/members/list-account-memberships/list-account-memberships.use-case.js';
import { AccountMembershipsPath } from '../../dto/input/members/account-memberships-path.dto.js';
import { AccountMembershipsQuery } from '../../dto/input/members/account-memberships-query.dto.js';
import { answerSearchAuthority } from '../../errors/search/search-authority.problem.js';
import { isUuid, toNextCursor, toPagePosition } from '../../mappers/pagination/cursor.mapper.js';

/** The issuer, and the ID of its system actor, that alone may list the memberships of an account. */
const REALTIME_GATEWAY = 'realtime-gateway';

/**
 * `GET /internal/v1/users/{userId}/memberships` of `openapi/internal/organization-service.yaml`:
 * the active memberships of one account across organizations, for realtime-gateway to relay a
 * change of the account's status message to the room of each organization. It accepts only the
 * issuer `realtime-gateway` with its own `system` actor, no organization, role or scopes. Every
 * response, refusals included, carries `Cache-Control: private, no-store`
 * (`installOrganizationAuthorityCachePolicy` covers the guard and validation refusals).
 */
@Controller('internal/v1/users/:userId/memberships')
@InternalAccess({ issuers: [REALTIME_GATEWAY], actors: ['system'], organization: 'optional' })
export class AccountMembershipsController {
  // #region Constructor
  /** Binds the read-only system query. */
  public constructor(private readonly listAccountMemberships: ListAccountMemberships) {}
  // #endregion

  // #region Methods
  /**
   * Answers one page in ascending organization ID order, read in one snapshot; an unknown account
   * answers an empty last page. The opaque cursor is bound to the account, so a cursor of another
   * account or list answers `400 request.invalid`. A failed read answers
   * `503 organization.unavailable`, never a partial page.
   */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  public async list(
    @Param() path: AccountMembershipsPath,
    @Query() query: AccountMembershipsQuery,
    @Req() request: object,
  ): Promise<AccountMembershipPage> {
    const principal = principalOf(request);
    if (
      principal?.actor.type !== 'system' ||
      principal.actor.id !== REALTIME_GATEWAY ||
      principal.role !== null ||
      principal.scopes.length !== 0
    ) {
      throw new ProblemException({ status: 403, code: 'auth.actor-not-allowed' });
    }
    if (principal.organizationId !== null) {
      throw new ProblemException({ status: 403, code: 'auth.organization-not-allowed' });
    }
    const list = { list: 'account-memberships', userId: path.userId.toLowerCase() };
    const after = toPagePosition(query.cursor, list, isUuid);
    return answerSearchAuthority(async () => {
      const page = await this.listAccountMemberships.execute({
        userId: path.userId,
        after,
        limit: query.limit,
      });
      return {
        items: page.items.map(({ organizationId, memberId }) => ({ organizationId, memberId })),
        nextCursor: toNextCursor(page.next, list),
      };
    });
  }
  // #endregion
}
