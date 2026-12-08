import type { OrganizationCreated } from '@cadenway/contracts/types/internal/organization-service';
import { formatEtag, InternalAccess } from '@cadenway/nest-common';
import { Body, Controller, Headers, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';

import type { FoundedOrganization } from '../../../../application/models/organizations/founded-organization.model.js';
import { OrganizationRefusal } from '../../../../application/models/refusals/organization-refusal.model.js';
import type { CreateOrganizationKeyedOutput } from '../../../../application/use-cases/commands/organizations/create-organization-keyed/create-organization-keyed.output.js';
import { CreateOrganizationKeyed } from '../../../../application/use-cases/commands/organizations/create-organization-keyed/create-organization-keyed.use-case.js';
import { CreateOrganizationKeyedBody } from '../../dto/input/organizations/create-organization-keyed-body.dto.js';
import { answerRefusals } from '../../errors/organizations/organization-refusal.problem.js';
import { toClientAddress } from '../../mappers/context/client-address.mapper.js';
import { toActorUserId } from '../../mappers/context/request-context.mapper.js';
import { toInvitationResultResponse } from '../../mappers/invitations/invitation-response.mapper.js';
import { toOrganizationResponse } from '../../mappers/organizations/organization-response.mapper.js';
import { requiredOrganizationCreationKey } from '../../validation/organizations/organization-creation.validation.js';

/**
 * Constant KEY_STATUS_HEADER
 *
 * @description
 * The header that tells what became of the `Idempotency-Key` of a request, from the replay lookup
 * on: `recorded`, `replayed` or `refused`.
 *
 * @type {string}
 */
const KEY_STATUS_HEADER: string = 'Idempotency-Key-Status';

/**
 * Class OrganizationCreationsController
 *
 * @description
 * `POST /internal/v1/organization-creations` of `openapi/internal/organization-service.yaml`
 * (`createOrganizationKeyedInternal`): the creation of an organization under an `Idempotency-Key`
 * the actor chose, a UUIDv7, which only a release that records keyed creations serves, so a
 * previous release answers it `404`. It runs the creation of `POST /internal/v1/organizations`,
 * which stays unchanged. Issuer `api-gateway`, actor `user`; the organization the token may carry
 * is ignored.
 *
 * `Idempotency-Key-Status` is set on every answer given at or after the replay lookup, and on no
 * other: neither on the `401` and `403` of the guard, nor on a `400` of the validation, nor on a
 * failure of the service.
 */
@Controller('internal/v1/organization-creations')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'optional' })
export class OrganizationCreationsController {
  // #region Properties
  /**
   * Property createOrganizationKeyed
   *
   * @description
   * Use case of the keyed creation.
   *
   * @type {CreateOrganizationKeyed}
   * @readonly
   */
  private readonly createOrganizationKeyed: CreateOrganizationKeyed;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use case, provided by `OrganizationsModule`.
   *
   * @param {CreateOrganizationKeyed} createOrganizationKeyed - Use case of the keyed creation.
   * @constructor
   */
  public constructor(createOrganizationKeyed: CreateOrganizationKeyed) {
    this.createOrganizationKeyed = createOrganizationKeyed;
  }
  // #endregion

  // #region Methods
  /**
   * Method create
   *
   * @description
   * `201` with the organization and the invitation outcomes, `Location` and `ETag`, recorded or
   * replayed; `400` without `Idempotency-Key-Status`; `404 user.not-synchronized`,
   * `409 organization.slug-taken`, `422 organization.slug-invalid` or `organization.slug-reserved`
   * and `429 invitation.daily-limit-reached`, recorded or replayed; `409
   * idempotency.request-in-progress`, `422 idempotency.key-reused`, `422 idempotency.key-expired`
   * and `429 organization.keyed-creation-limit-reached`, refused and never recorded. A `429` carries
   * `Retry-After`, computed at the time of the answer, a replayed one included.
   *
   * @param {CreateOrganizationKeyedBody} body - The creation form.
   * @param {string | undefined} requestKey - The `Idempotency-Key` header.
   * @param {Response} response - The response, for its headers.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<OrganizationCreated>} The body of the `201`.
   */
  @Post()
  @HttpCode(201)
  public async create(
    @Body() body: CreateOrganizationKeyedBody,
    @Headers('idempotency-key') requestKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
    @Req() request: Request,
  ): Promise<OrganizationCreated> {
    const idempotencyKey: string = requiredOrganizationCreationKey(requestKey);
    const output: CreateOrganizationKeyedOutput = await answerRefusals(
      () =>
        this.createOrganizationKeyed.execute({
          actorUserId: toActorUserId(),
          clientAddress: toClientAddress(request),
          idempotencyKey,
          name: body.name,
          slug: body.slug ?? null,
          teamSize: body.teamSize,
          primaryUse: body.primaryUse,
          inviteEmails: body.inviteEmails,
        }),
      response,
    );
    response.setHeader(KEY_STATUS_HEADER, output.keyStatus);
    const { answer } = output;
    if (answer.kind === 'refused') {
      return answerRefusals((): Promise<never> => {
        throw new OrganizationRefusal(answer.refusal);
      }, response);
    }
    const created: FoundedOrganization = answer.created;
    response.setHeader('Location', '/internal/v1/organization');
    response.setHeader('ETag', formatEtag(created.organization.version));
    return {
      organization: toOrganizationResponse(created.organization),
      invitations: created.invitations.map(toInvitationResultResponse),
    };
  }
  // #endregion
}
