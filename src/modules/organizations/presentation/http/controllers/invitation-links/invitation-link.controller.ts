import type { InvitationLink } from '@cadenway/contracts/types/internal/organization-service';
import { InternalAccess } from '@cadenway/nest-common';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import type { InvitationLinkView } from '../../../../application/projections/invitation-links/invitation-link-view.projection.js';
import { CreateInvitationLink } from '../../../../application/use-cases/commands/invitation-links/create-invitation-link/create-invitation-link.use-case.js';
import { DisableInvitationLink } from '../../../../application/use-cases/commands/invitation-links/disable-invitation-link/disable-invitation-link.use-case.js';
import { RegenerateInvitationLink } from '../../../../application/use-cases/commands/invitation-links/regenerate-invitation-link/regenerate-invitation-link.use-case.js';
import { GetInvitationLink } from '../../../../application/use-cases/queries/invitation-links/get-invitation-link/get-invitation-link.use-case.js';
import { CreateInvitationLinkBody } from '../../dto/input/invitation-links/create-invitation-link-body.dto.js';
import { EmptyBody } from '../../dto/input/invitations/empty-body.dto.js';
import { answerRefusals } from '../../errors/organizations/organization-refusal.problem.js';
import { InvitationLinksServedGuard } from '../../guards/invitation-links/invitation-links-served.guard.js';
import { toClientAddress } from '../../mappers/context/client-address.mapper.js';
import { toActorUserId, toOrganizationId } from '../../mappers/context/request-context.mapper.js';
import { toInvitationLinkResponse } from '../../mappers/invitation-links/invitation-link-response.mapper.js';
import {
  creationKey,
  regenerationKey,
} from '../../validation/invitation-links/invitation-link.validation.js';

/**
 * Class InvitationLinkController
 *
 * @description
 * The invitation link of the organization of the token
 * (`/internal/v1/organization/invitation-link`), for its owner and admins: read, create, regenerate
 * and disable. Issuer `api-gateway`, actor `user`, organization required. Every answer is
 * `Cache-Control: private, no-store` (`installOrganizationAuthorityCachePolicy`): it holds the token.
 * Not served without `INVITATION_LINK_SECRET` (`InvitationLinksServedGuard`).
 */
@Controller('internal/v1/organization/invitation-link')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'] })
@UseGuards(InvitationLinksServedGuard)
export class InvitationLinkController {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use cases, provided by `OrganizationsModule`.
   *
   * @param {GetInvitationLink} getInvitationLink - The reading.
   * @param {CreateInvitationLink} createInvitationLink - The creation.
   * @param {RegenerateInvitationLink} regenerateInvitationLink - The regeneration.
   * @param {DisableInvitationLink} disableInvitationLink - The disabling.
   * @constructor
   */
  public constructor(
    private readonly getInvitationLink: GetInvitationLink,
    private readonly createInvitationLink: CreateInvitationLink,
    private readonly regenerateInvitationLink: RegenerateInvitationLink,
    private readonly disableInvitationLink: DisableInvitationLink,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method read
   *
   * @description
   * `GET /internal/v1/organization/invitation-link`: `200` with the link and its token; `403`,
   * `404 invitation-link.not-found` or `organization.not-found`.
   *
   * @returns {Promise<InvitationLink>} The link.
   */
  @Get()
  public async read(): Promise<InvitationLink> {
    const view: InvitationLinkView = await answerRefusals(() =>
      this.getInvitationLink.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
      }),
    );
    return toInvitationLinkResponse(view);
  }

  /**
   * Method create
   *
   * @description
   * `POST /internal/v1/organization/invitation-link`: `201` with `Location` and the new link;
   * `400` (the key included), `403`, `404`, `409 invitation-link.replay-superseded` or
   * `idempotency.request-in-progress`, `422 idempotency.key-reused`.
   *
   * @param {CreateInvitationLinkBody} body - The settings.
   * @param {string | undefined} requestKey - The `Idempotency-Key`.
   * @param {Response} response - The response, for `Location`.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<InvitationLink>} The link.
   */
  @Post()
  @HttpCode(201)
  public async create(
    @Body() body: CreateInvitationLinkBody,
    @Headers('idempotency-key') requestKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
    @Req() request: Request,
  ): Promise<InvitationLink> {
    const idempotencyKey: string = creationKey(requestKey);
    const view: InvitationLinkView = await answerRefusals(
      () =>
        this.createInvitationLink.execute({
          actorUserId: toActorUserId(),
          organizationId: toOrganizationId(),
          clientAddress: toClientAddress(request),
          idempotencyKey,
          role: body.role ?? 'member',
          validityDays: body.validityDays ?? 7,
          allowedEmailDomain: body.allowedEmailDomain ?? null,
        }),
      response,
    );
    response.setHeader('Location', '/internal/v1/organization/invitation-link');
    return toInvitationLinkResponse(view);
  }

  /**
   * Method regenerate
   *
   * @description
   * `POST /internal/v1/organization/invitation-link/regenerate`: `200` with the new token and
   * expiry; the refusals of the creation, and `404 invitation-link.not-found` without a link.
   *
   * @param {EmptyBody} _body - The empty object of the contract, validated only.
   * @param {string | undefined} requestKey - The `Idempotency-Key`.
   * @param {Response} response - The response, for `Retry-After`.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<InvitationLink>} The link.
   */
  @Post('regenerate')
  @HttpCode(200)
  public async regenerate(
    @Body() _body: EmptyBody,
    @Headers('idempotency-key') requestKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
    @Req() request: Request,
  ): Promise<InvitationLink> {
    const idempotencyKey: string = regenerationKey(requestKey);
    const view: InvitationLinkView = await answerRefusals(
      () =>
        this.regenerateInvitationLink.execute({
          actorUserId: toActorUserId(),
          organizationId: toOrganizationId(),
          clientAddress: toClientAddress(request),
          idempotencyKey,
        }),
      response,
    );
    return toInvitationLinkResponse(view);
  }

  /**
   * Method disable
   *
   * @description
   * `DELETE /internal/v1/organization/invitation-link`: `204`, again with no link; `403`, `404`.
   *
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<void>} Resolves once no link is left.
   */
  @Delete()
  @HttpCode(204)
  public async disable(@Req() request: Request): Promise<void> {
    await answerRefusals(() =>
      this.disableInvitationLink.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
        clientAddress: toClientAddress(request),
      }),
    );
  }
  // #endregion
}
