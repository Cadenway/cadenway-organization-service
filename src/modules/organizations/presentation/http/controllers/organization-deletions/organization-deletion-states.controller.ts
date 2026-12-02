import type {
  OrganizationDeletionStateEntry,
  OrganizationDeletionStates,
  PendingOrganizationDeletionPage,
} from '@cadenway/contracts/types/internal/organization-service';
import { InternalAccess } from '@cadenway/nest-common';
import { Body, Controller, Get, Header, HttpCode, Post, Query, Req } from '@nestjs/common';

import type { OrganizationDeletionStateModel } from '../../../../application/models/organization-deletions/organization-deletion-state.model.js';
import { GetOrganizationDeletionStates } from '../../../../application/use-cases/queries/organization-deletions/get-organization-deletion-states/get-organization-deletion-states.use-case.js';
import { ListPendingOrganizationDeletions } from '../../../../application/use-cases/queries/organization-deletions/list-pending-organization-deletions/list-pending-organization-deletions.use-case.js';
import { OrganizationDeletionStatesLookupBody } from '../../dto/input/organization-deletions/organization-deletion-states-lookup-body.dto.js';
import { PendingOrganizationDeletionsQuery } from '../../dto/input/organization-deletions/pending-organization-deletions-query.dto.js';
import { answerSearchAuthority } from '../../errors/search/search-authority.problem.js';
import {
  DELETION_EXPORT_ISSUERS,
  requireDeletionExportPrincipal,
} from '../../guards/organization-deletions/deletion-export-access.guard.js';

/** Cross-organization deletion recovery reads, available independently of the deletion switch. */
@Controller('internal/v1')
@InternalAccess({ issuers: DELETION_EXPORT_ISSUERS, actors: ['system'], organization: 'optional' })
export class OrganizationDeletionStatesController {
  // #region Constructor
  /** Binds both read-only recovery use cases. */
  public constructor(
    private readonly pending: ListPendingOrganizationDeletions,
    private readonly states: GetOrganizationDeletionStates,
  ) {}
  // #endregion

  // #region Methods
  /** Lists one page of pending deletions to an authorized system actor. */
  @Get('pending-organization-deletions')
  @Header('Cache-Control', 'private, no-store')
  public async list(
    @Query() query: PendingOrganizationDeletionsQuery,
    @Req() request: object,
  ): Promise<PendingOrganizationDeletionPage> {
    requireDeletionExportPrincipal(request);
    return answerSearchAuthority(async (): Promise<PendingOrganizationDeletionPage> => {
      const page = await this.pending.execute(query);
      return {
        items: page.items.map((item) => ({ ...item, deleteAt: item.deleteAt.toISOString() })),
        nextCursor: page.nextCursor,
      };
    });
  }

  /** Resolves a bounded set of deletion states in one snapshot. */
  @Post('organization-deletion-states/lookup')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  public async lookup(
    @Body() body: OrganizationDeletionStatesLookupBody,
    @Req() request: object,
  ): Promise<OrganizationDeletionStates> {
    requireDeletionExportPrincipal(request);
    return answerSearchAuthority(async (): Promise<OrganizationDeletionStates> => {
      const result = await this.states.execute(body);
      return {
        items: result.items.map(
          (item: OrganizationDeletionStateModel): OrganizationDeletionStateEntry =>
            item.status === 'pending-deletion'
              ? {
                  ...item,
                  pendingDeletion: {
                    ...item.pendingDeletion,
                    deleteAt: item.pendingDeletion.deleteAt.toISOString(),
                  },
                }
              : item,
        ),
        unknown: [...result.unknown],
      };
    });
  }
  // #endregion
}
