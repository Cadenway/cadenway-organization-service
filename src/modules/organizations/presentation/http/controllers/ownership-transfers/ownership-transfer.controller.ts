import type { OwnershipTransfer } from '@cadenway/contracts/types/internal/organization-service';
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

import type { OwnershipTransferView } from '../../../../application/projections/ownership-transfers/ownership-transfer-view.projection.js';
import { CancelOwnershipTransfer } from '../../../../application/use-cases/commands/ownership-transfers/cancel-ownership-transfer/cancel-ownership-transfer.use-case.js';
import { RequestOwnershipTransfer } from '../../../../application/use-cases/commands/ownership-transfers/request-ownership-transfer/request-ownership-transfer.use-case.js';
import { GetOwnershipTransfer } from '../../../../application/use-cases/queries/ownership-transfers/get-ownership-transfer/get-ownership-transfer.use-case.js';
import { RequestOwnershipTransferBody } from '../../dto/input/ownership-transfers/request-ownership-transfer-body.dto.js';
import { answerRefusals } from '../../errors/organizations/organization-refusal.problem.js';
import { OwnershipTransfersServedGuard } from '../../guards/ownership-transfers/ownership-transfers-served.guard.js';
import { toClientAddress } from '../../mappers/context/client-address.mapper.js';
import { toActorUserId, toOrganizationId } from '../../mappers/context/request-context.mapper.js';
import { toOwnershipTransferResponse } from '../../mappers/ownership-transfers/ownership-transfer-response.mapper.js';
import { transferRequestKey } from '../../validation/ownership-transfers/ownership-transfer.validation.js';
import { toVersionCondition } from '../../validation/versions/if-match.validation.js';

/**
 * Class OwnershipTransferController
 *
 * @description
 * The transfer of ownership of the organization of the token
 * (`/internal/v1/organization/ownership-transfer`), for its owner: read, request and cancel.
 * Issuer `api-gateway`, actor `user`, organization required; every answer is
 * `Cache-Control: private, no-store`. Served only while `OWNERSHIP_TRANSFERS_ENABLED` is on
 * (`OwnershipTransfersServedGuard`).
 */
@Controller('internal/v1/organization/ownership-transfer')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'] })
@UseGuards(OwnershipTransfersServedGuard)
export class OwnershipTransferController {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use cases, provided by `OrganizationsModule`.
   *
   * @param {GetOwnershipTransfer} getOwnershipTransfer - The reading.
   * @param {RequestOwnershipTransfer} requestOwnershipTransfer - The request.
   * @param {CancelOwnershipTransfer} cancelOwnershipTransfer - The cancellation.
   * @constructor
   */
  public constructor(
    private readonly getOwnershipTransfer: GetOwnershipTransfer,
    private readonly requestOwnershipTransfer: RequestOwnershipTransfer,
    private readonly cancelOwnershipTransfer: CancelOwnershipTransfer,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method read
   *
   * @description
   * `GET /internal/v1/organization/ownership-transfer`: `200` with the pending or expired
   * transfer; `403 organization.role-forbidden`, `404 ownership-transfer.not-found` or
   * `organization.not-found`.
   *
   * @returns {Promise<OwnershipTransfer>} The transfer.
   */
  @Get()
  public async read(): Promise<OwnershipTransfer> {
    const view: OwnershipTransferView = await answerRefusals(() =>
      this.getOwnershipTransfer.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
      }),
    );
    return toOwnershipTransferResponse(view);
  }

  /**
   * Method request
   *
   * @description
   * `POST /internal/v1/organization/ownership-transfer`: `201` with `Location` and the pending
   * transfer; `400` (the key included), `403`, `404 member.not-found`,
   * `409 ownership-transfer.replay-superseded` or `idempotency.request-in-progress`,
   * `412 request.version-mismatch`, `422 ownership-transfer.recipient-ineligible` or
   * `idempotency.key-reused`.
   *
   * @param {RequestOwnershipTransferBody} body - The proposed member.
   * @param {string | undefined} requestKey - The `Idempotency-Key`.
   * @param {string | undefined} ifMatch - The `If-Match` on the version of the organization.
   * @param {Response} response - The response, for `Location`.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<OwnershipTransfer>} The transfer.
   */
  @Post()
  @HttpCode(201)
  public async request(
    @Body() body: RequestOwnershipTransferBody,
    @Headers('idempotency-key') requestKey: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
    @Req() request: Request,
  ): Promise<OwnershipTransfer> {
    const idempotencyKey: string = transferRequestKey(requestKey);
    const expectedVersion = toVersionCondition(ifMatch);
    const view: OwnershipTransferView = await answerRefusals(() =>
      this.requestOwnershipTransfer.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
        clientAddress: toClientAddress(request),
        idempotencyKey,
        expectedVersion,
        memberId: body.memberId,
      }),
    );
    response.setHeader('Location', '/internal/v1/organization/ownership-transfer');
    return toOwnershipTransferResponse(view);
  }

  /**
   * Method cancel
   *
   * @description
   * `DELETE /internal/v1/organization/ownership-transfer`: `204`, again without a pending
   * transfer; `403`, `404 organization.not-found`.
   *
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<void>} Resolves once no transfer is pending.
   */
  @Delete()
  @HttpCode(204)
  public async cancel(@Req() request: Request): Promise<void> {
    await answerRefusals(() =>
      this.cancelOwnershipTransfer.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
        clientAddress: toClientAddress(request),
      }),
    );
  }
  // #endregion
}
