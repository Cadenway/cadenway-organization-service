import type {
  InvitationLinkPreview,
  MyOrganization,
} from '@cadenway/contracts/types/internal/organization-service';
import { InternalAccess } from '@cadenway/nest-common';
import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

import type { InvitationLinkPreviewView } from '../../../../application/projections/invitation-links/invitation-link-preview-view.projection.js';
import type { MyOrganizationView } from '../../../../application/projections/organizations/my-organization-view.projection.js';
import { AcceptInvitationLink } from '../../../../application/use-cases/commands/invitation-links/accept-invitation-link/accept-invitation-link.use-case.js';
import { InspectInvitationLink } from '../../../../application/use-cases/queries/invitation-links/inspect-invitation-link/inspect-invitation-link.use-case.js';
import { InvitationLinkAcceptancePath } from '../../dto/input/invitation-links/invitation-link-acceptance-path.dto.js';
import { InvitationLinkTokenBody } from '../../dto/input/invitation-links/invitation-link-token-body.dto.js';
import { answerRefusals } from '../../errors/organizations/organization-refusal.problem.js';
import { InvitationLinksServedGuard } from '../../guards/invitation-links/invitation-links-served.guard.js';
import { toClientAddress } from '../../mappers/context/client-address.mapper.js';
import { toActorUserId } from '../../mappers/context/request-context.mapper.js';
import { toInvitationLinkPreviewResponse } from '../../mappers/invitation-links/invitation-link-response.mapper.js';
import { toMyOrganizationResponse } from '../../mappers/organizations/organization-response.mapper.js';

/**
 * Class InvitationLinkInspectionController
 *
 * @description
 * `POST /internal/v1/invitation-links/inspection`: the organization of a token, for the join page,
 * before the person signs in. Issuer `api-gateway`, actor `anonymous` or `user`, no organization
 * (one the token may carry is ignored). Not served without `INVITATION_LINK_SECRET`.
 */
@Controller('internal/v1/invitation-links/inspection')
@InternalAccess({
  issuers: ['api-gateway'],
  actors: ['anonymous', 'user'],
  organization: 'optional',
})
@UseGuards(InvitationLinksServedGuard)
export class InvitationLinkInspectionController {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use case, provided by `OrganizationsModule`.
   *
   * @param {InspectInvitationLink} inspectInvitationLink - The inspection.
   * @constructor
   */
  public constructor(private readonly inspectInvitationLink: InspectInvitationLink) {}
  // #endregion

  // #region Methods
  /**
   * Method inspect
   *
   * @description
   * `200` with what the join page shows; `400`, `404 invitation-link.not-found`,
   * `409 invitation-link.expired`.
   *
   * @param {InvitationLinkTokenBody} body - The token.
   * @returns {Promise<InvitationLinkPreview>} The preview.
   */
  @Post()
  @HttpCode(200)
  public async inspect(@Body() body: InvitationLinkTokenBody): Promise<InvitationLinkPreview> {
    const view: InvitationLinkPreviewView = await answerRefusals(() =>
      this.inspectInvitationLink.execute(body.token),
    );
    return toInvitationLinkPreviewResponse(view);
  }
  // #endregion
}

/**
 * Class InvitationLinkAcceptanceController
 *
 * @description
 * `POST /internal/v1/users/{userId}/invitation-links/acceptance`: the join with a link, by the user
 * the introspection returned. Issuer `api-gateway`, actor `user`, no organization (one the token
 * may carry is ignored). Not served without `INVITATION_LINK_SECRET`.
 */
@Controller('internal/v1/users/:userId/invitation-links/acceptance')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'optional' })
@UseGuards(InvitationLinksServedGuard)
export class InvitationLinkAcceptanceController {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use case, provided by `OrganizationsModule`.
   *
   * @param {AcceptInvitationLink} acceptInvitationLink - The join.
   * @constructor
   */
  public constructor(private readonly acceptInvitationLink: AcceptInvitationLink) {}
  // #endregion

  // #region Methods
  /**
   * Method accept
   *
   * @description
   * `200` with the organization joined; `400`, `403 invitation-link.email-domain-mismatch`,
   * `404 invitation-link.not-found`, `user.not-synchronized` or `user.not-found`,
   * `409 invitation-link.expired` or `organization.seat-quota-exceeded`, `503 upstream.unavailable`.
   *
   * @param {InvitationLinkTokenBody} body - The token.
   * @param {InvitationLinkAcceptancePath} path - The account of the actor.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<MyOrganization>} The organization joined.
   */
  @Post()
  @HttpCode(200)
  public async accept(
    @Body() body: InvitationLinkTokenBody,
    @Param() path: InvitationLinkAcceptancePath,
    @Req() request: Request,
  ): Promise<MyOrganization> {
    const view: MyOrganizationView = await answerRefusals(() =>
      this.acceptInvitationLink.execute({
        actorUserId: toActorUserId(),
        userId: path.userId,
        token: body.token,
        clientAddress: toClientAddress(request),
      }),
    );
    return toMyOrganizationResponse(view);
  }
  // #endregion
}
