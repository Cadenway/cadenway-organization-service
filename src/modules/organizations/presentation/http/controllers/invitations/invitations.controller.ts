import type {
  Invitation,
  InvitationBatchResult,
  InvitationPage,
  InvitationState,
} from '@cadenway/contracts/types/internal/organization-service';
import { InternalAccess } from '@cadenway/nest-common';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import type { PagePosition } from '../../../../application/models/pagination/page-position.model.js';
import type { InvitationStateView } from '../../../../application/projections/invitations/invitation-state-view.projection.js';
import type { InvitationView } from '../../../../application/projections/invitations/invitation-view.projection.js';
import type { InviteMembersOutput } from '../../../../application/use-cases/commands/invitations/invite-members/invite-members.output.js';
import { InviteMembers } from '../../../../application/use-cases/commands/invitations/invite-members/invite-members.use-case.js';
import { ResendInvitation } from '../../../../application/use-cases/commands/invitations/resend-invitation/resend-invitation.use-case.js';
import { RevokeInvitation } from '../../../../application/use-cases/commands/invitations/revoke-invitation/revoke-invitation.use-case.js';
import { GetInvitation } from '../../../../application/use-cases/queries/invitations/get-invitation/get-invitation.use-case.js';
import type { ListInvitationsOutput } from '../../../../application/use-cases/queries/invitations/list-invitations/list-invitations.output.js';
import { ListInvitations } from '../../../../application/use-cases/queries/invitations/list-invitations/list-invitations.use-case.js';
import { EmptyBody } from '../../dto/input/invitations/empty-body.dto.js';
import { GetInvitationPath } from '../../dto/input/invitations/get-invitation-path.dto.js';
import { InvitationPath } from '../../dto/input/invitations/invitation-path.dto.js';
import { InviteMembersBody } from '../../dto/input/invitations/invite-members-body.dto.js';
import { ListInvitationsQuery } from '../../dto/input/invitations/list-invitations-query.dto.js';
import { answerRefusals } from '../../errors/organizations/organization-refusal.problem.js';
import { toClientAddress } from '../../mappers/context/client-address.mapper.js';
import { toActorUserId, toOrganizationId } from '../../mappers/context/request-context.mapper.js';
import {
  toInvitationResponse,
  toInvitationResultResponse,
  toInvitationStateResponse,
} from '../../mappers/invitations/invitation-response.mapper.js';
import { isInstant, toNextCursor, toPagePosition } from '../../mappers/pagination/cursor.mapper.js';
import { invitationBatchKey } from '../../validation/invitations/invitation.validation.js';

/**
 * Constant PENDING_LIST
 *
 * @description
 * What defines the pending list, for its cursors.
 *
 * @type {{ readonly list: string }}
 */
const PENDING_LIST: { readonly list: string } = { list: 'pending-invitations' };

/**
 * Class InvitationsController
 *
 * @description
 * The invitation routes of an organization in `openapi/internal/organization-service.yaml`, which
 * the gateway calls for `openapi/public/members.yaml`. Every route accepts the issuer
 * `api-gateway` and the actor `user` only, and acts on the organization of the token; only its
 * owner and its admins reach them.
 */
@Controller('internal/v1/invitations')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'] })
export class InvitationsController {
  // #region Properties
  /**
   * Property inviteMembers
   *
   * @description
   * Use case of the batch.
   *
   * @type {InviteMembers}
   * @readonly
   */
  private readonly inviteMembers: InviteMembers;

  /**
   * Property getInvitation
   *
   * @description
   * Use case of the read of one invitation.
   *
   * @type {GetInvitation}
   * @readonly
   */
  private readonly getInvitation: GetInvitation;

  /**
   * Property listInvitations
   *
   * @description
   * Use case of the pending list.
   *
   * @type {ListInvitations}
   * @readonly
   */
  private readonly listInvitations: ListInvitations;

  /**
   * Property resendInvitation
   *
   * @description
   * Use case of the resend.
   *
   * @type {ResendInvitation}
   * @readonly
   */
  private readonly resendInvitation: ResendInvitation;

  /**
   * Property revokeInvitation
   *
   * @description
   * Use case of the revocation.
   *
   * @type {RevokeInvitation}
   * @readonly
   */
  private readonly revokeInvitation: RevokeInvitation;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use cases, provided by `OrganizationsModule`.
   *
   * @param {InviteMembers} inviteMembers - Use case of the batch.
   * @param {GetInvitation} getInvitation - Use case of the read of one invitation.
   * @param {ListInvitations} listInvitations - Use case of the pending list.
   * @param {ResendInvitation} resendInvitation - Use case of the resend.
   * @param {RevokeInvitation} revokeInvitation - Use case of the revocation.
   * @constructor
   */
  public constructor(
    inviteMembers: InviteMembers,
    getInvitation: GetInvitation,
    listInvitations: ListInvitations,
    resendInvitation: ResendInvitation,
    revokeInvitation: RevokeInvitation,
  ) {
    this.inviteMembers = inviteMembers;
    this.getInvitation = getInvitation;
    this.listInvitations = listInvitations;
    this.resendInvitation = resendInvitation;
    this.revokeInvitation = revokeInvitation;
  }
  // #endregion

  // #region Methods
  /**
   * Method invite
   *
   * @description
   * `POST /internal/v1/invitations`: `200` with the outcome of each distinct address, replayed for
   * an equivalent batch under the same `Idempotency-Key`; `400`,
   * `403 organization.role-forbidden`, `404 organization.not-found`,
   * `409 idempotency.request-in-progress`, `422 idempotency.key-reused`,
   * `429 invitation.daily-limit-reached`, or `invitation.keyed-batch-limit-reached` with a key,
   * with `Retry-After`.
   *
   * @param {InviteMembersBody} body - The addresses and the role.
   * @param {string | undefined} requestKey - The `Idempotency-Key` header, if sent.
   * @param {Response} response - The response, for `Retry-After`.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<InvitationBatchResult>} The outcomes.
   */
  @Post()
  @HttpCode(200)
  public async invite(
    @Body() body: InviteMembersBody,
    @Headers('idempotency-key') requestKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
    @Req() request: Request,
  ): Promise<InvitationBatchResult> {
    const idempotencyKey: string | undefined = invitationBatchKey(requestKey);
    const output: InviteMembersOutput = await answerRefusals(
      () =>
        this.inviteMembers.execute({
          actorUserId: toActorUserId(),
          clientAddress: toClientAddress(request),
          organizationId: toOrganizationId(),
          emails: body.emails,
          role: body.role,
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        }),
      response,
    );
    return { invitations: output.invitations.map(toInvitationResultResponse) };
  }

  /**
   * Method get
   *
   * @description
   * `GET /internal/v1/invitations/{invitationId}`: `200` with the invitation in any state; `400`,
   * `403 organization.role-forbidden`, `404 invitation.not-found` or `organization.not-found`.
   * Uncacheable, without `ETag` and never conditional: its `status` moves from `pending` to
   * `expired` with time, without a new `version`, so no tag derived from the version can validate
   * a copy. `Cache-Control: private, no-store` comes from `installOrganizationAuthorityCachePolicy`,
   * before the guards and the validation, so refusals carry it too. The handler writes the body
   * itself with `end`, which neither the kit's `EtagInterceptor` (it sees no returned body) nor the
   * `ETag` and freshness check of Express `send` reach; a refusal still goes through the problem
   * filter of the kit.
   *
   * @param {GetInvitationPath} path - The id of the invitation.
   * @param {Response} response - The response the handler writes.
   * @returns {Promise<void>} Resolves once the body is written.
   */
  @Get(':invitationId')
  public async get(@Param() path: GetInvitationPath, @Res() response: Response): Promise<void> {
    const view: InvitationStateView = await answerRefusals(() =>
      this.getInvitation.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
        invitationId: path.invitationId,
      }),
    );
    const body: InvitationState = toInvitationStateResponse(view);
    response
      .status(200)
      .setHeader('Content-Type', 'application/json; charset=utf-8')
      .end(JSON.stringify(body));
  }

  /**
   * Method list
   *
   * @description
   * `GET /internal/v1/invitations`: `200` with one page of pending invitations and `total`; `400`,
   * `403 organization.role-forbidden`, `404 organization.not-found`.
   *
   * @param {ListInvitationsQuery} query - The cursor and the page size.
   * @returns {Promise<InvitationPage>} The page.
   */
  @Get()
  public async list(@Query() query: ListInvitationsQuery): Promise<InvitationPage> {
    const after: PagePosition | null = toPagePosition(query.cursor, PENDING_LIST, isInstant);
    const output: ListInvitationsOutput = await answerRefusals(() =>
      this.listInvitations.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
        after,
        limit: query.limit,
      }),
    );
    return {
      items: output.page.items.map(toInvitationResponse),
      nextCursor: toNextCursor(output.page.next, PENDING_LIST),
      total: output.total,
    };
  }

  /**
   * Method revoke
   *
   * @description
   * `DELETE /internal/v1/invitations/{invitationId}`: `204`, again for a revoked one; `400`,
   * `403 organization.role-forbidden`, `404 invitation.not-found`, `409 invitation.answered`.
   *
   * @param {InvitationPath} path - The id of the invitation.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<void>} Resolves once revoked.
   */
  @Delete(':invitationId')
  @HttpCode(204)
  public async revoke(@Param() path: InvitationPath, @Req() request: Request): Promise<void> {
    await answerRefusals(() =>
      this.revokeInvitation.execute({
        actorUserId: toActorUserId(),
        clientAddress: toClientAddress(request),
        organizationId: toOrganizationId(),
        invitationId: path.invitationId,
      }),
    );
  }

  /**
   * Method resend
   *
   * @description
   * `POST /internal/v1/invitations/{invitationId}/resend`: `200` with the invitation, its new
   * expiry and its `ETag`; `400`, `403 organization.role-forbidden`, `404 invitation.not-found`,
   * `409 invitation.revoked` or `invitation.answered`, `429 invitation.resend-throttled` or
   * `invitation.daily-limit-reached` with `Retry-After`.
   *
   * @param {EmptyBody} _body - The empty object of the contract, validated only.
   * @param {InvitationPath} path - The id of the invitation.
   * @param {Response} response - The response, for `Retry-After`.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<Invitation>} The invitation.
   */
  @Post(':invitationId/resend')
  @HttpCode(200)
  public async resend(
    @Body() _body: EmptyBody,
    @Param() path: InvitationPath,
    @Res({ passthrough: true }) response: Response,
    @Req() request: Request,
  ): Promise<Invitation> {
    const view: InvitationView = await answerRefusals(
      () =>
        this.resendInvitation.execute({
          actorUserId: toActorUserId(),
          clientAddress: toClientAddress(request),
          organizationId: toOrganizationId(),
          invitationId: path.invitationId,
        }),
      response,
    );
    return toInvitationResponse(view);
  }
  // #endregion
}
