import type { OwnedOrganizationDeletionPage } from '@cadenway/contracts/types/internal/organization-service';
import { InternalAccess } from '@cadenway/nest-common';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

import type { Page } from '../../../../application/models/pagination/page.model.js';
import type { PagePosition } from '../../../../application/models/pagination/page-position.model.js';
import type { OwnedOrganizationDeletionView } from '../../../../application/projections/organization-deletions/owned-organization-deletion-view.projection.js';
import { CancelOrganizationDeletion } from '../../../../application/use-cases/commands/organization-deletions/cancel-organization-deletion/cancel-organization-deletion.use-case.js';
import { ListOwnedOrganizationDeletions } from '../../../../application/use-cases/queries/organization-deletions/list-owned-organization-deletions/list-owned-organization-deletions.use-case.js';
import { EmptyBody } from '../../dto/input/invitations/empty-body.dto.js';
import { ListOwnedOrganizationDeletionsQuery } from '../../dto/input/organization-deletions/list-owned-organization-deletions-query.dto.js';
import { OrganizationDeletionCancellationPath } from '../../dto/input/organization-deletions/organization-deletion-cancellation-path.dto.js';
import { OwnedOrganizationDeletionsPath } from '../../dto/input/organization-deletions/owned-organization-deletions-path.dto.js';
import { answerRefusals } from '../../errors/organizations/organization-refusal.problem.js';
import { OrganizationDeletionsServedGuard } from '../../guards/organization-deletions/organization-deletions-served.guard.js';
import { toClientAddress } from '../../mappers/context/client-address.mapper.js';
import { toActorUserId } from '../../mappers/context/request-context.mapper.js';
import { toOwnedOrganizationDeletionResponse } from '../../mappers/organization-deletions/organization-deletion-response.mapper.js';
import { isInstant, toNextCursor, toPagePosition } from '../../mappers/pagination/cursor.mapper.js';

/**
 * Constant OWNED_DELETIONS_LIST
 *
 * @description
 * What defines the list of the pending deletions of the actor, for its cursors.
 *
 * @type {{ readonly list: string }}
 */
const OWNED_DELETIONS_LIST: { readonly list: string } = { list: 'owned-organization-deletions' };

/**
 * Class OwnedOrganizationDeletionsController
 *
 * @description
 * The routes of the owner outside the organization
 * (`/internal/v1/users/{userId}/organization-deletions`), which the gateway calls for
 * `/v1/me/organization-deletions` with the user the introspection returned: the pending deletions
 * of the organizations they own, and the cancellation of one. Issuer `api-gateway`, actor `user`,
 * no organization (one the token may carry is ignored). A `userId` other than the actor answers
 * `404 user.not-found`. Served only while `ORGANIZATION_DELETION_ENABLED` is on.
 */
@Controller('internal/v1/users/:userId/organization-deletions')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'optional' })
@UseGuards(OrganizationDeletionsServedGuard)
export class OwnedOrganizationDeletionsController {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use cases, provided by `OrganizationsModule`.
   *
   * @param {ListOwnedOrganizationDeletions} listOwned - The list.
   * @param {CancelOrganizationDeletion} cancelDeletion - The cancellation.
   * @constructor
   */
  public constructor(
    private readonly listOwned: ListOwnedOrganizationDeletions,
    private readonly cancelDeletion: CancelOrganizationDeletion,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method list
   *
   * @description
   * `GET`: `200` with one page of the pending deletions of the organizations the actor owns;
   * `400`, `404 user.not-found`.
   *
   * @param {OwnedOrganizationDeletionsPath} path - The account of the actor.
   * @param {ListOwnedOrganizationDeletionsQuery} query - The cursor and the page size.
   * @returns {Promise<OwnedOrganizationDeletionPage>} The page.
   */
  @Get()
  public async list(
    @Param() path: OwnedOrganizationDeletionsPath,
    @Query() query: ListOwnedOrganizationDeletionsQuery,
  ): Promise<OwnedOrganizationDeletionPage> {
    const after: PagePosition | null = toPagePosition(
      query.cursor,
      OWNED_DELETIONS_LIST,
      isInstant,
    );
    const page: Page<OwnedOrganizationDeletionView> = await answerRefusals(() =>
      this.listOwned.execute({
        actorUserId: toActorUserId(),
        userId: path.userId,
        after,
        limit: query.limit,
      }),
    );
    return {
      items: page.items.map(toOwnedOrganizationDeletionResponse),
      nextCursor: toNextCursor(page.next, OWNED_DELETIONS_LIST),
    };
  }

  /**
   * Method cancel
   *
   * @description
   * `POST {deletionId}/cancellation`: `204`; `400`, `404 organization-deletion.not-found` or
   * `user.not-found`.
   *
   * @param {EmptyBody} _body - The empty object of the contract, validated only.
   * @param {OrganizationDeletionCancellationPath} path - The account of the actor and the deletion.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<void>} Resolves once cancelled.
   */
  @Post(':deletionId/cancellation')
  @HttpCode(204)
  public async cancel(
    @Body() _body: EmptyBody,
    @Param() path: OrganizationDeletionCancellationPath,
    @Req() request: Request,
  ): Promise<void> {
    await answerRefusals(() =>
      this.cancelDeletion.execute({
        actorUserId: toActorUserId(),
        userId: path.userId,
        deletionId: path.deletionId,
        clientAddress: toClientAddress(request),
      }),
    );
  }
  // #endregion
}
