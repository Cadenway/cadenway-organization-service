import type {
  OwnershipTransfer,
  ReceivedOwnershipTransferPage,
} from '@cadenway/contracts/types/internal/organization-service';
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
import type { OwnershipTransferView } from '../../../../application/projections/ownership-transfers/ownership-transfer-view.projection.js';
import type { ReceivedOwnershipTransferView } from '../../../../application/projections/ownership-transfers/received-ownership-transfer-view.projection.js';
import { AcceptOwnershipTransfer } from '../../../../application/use-cases/commands/ownership-transfers/accept-ownership-transfer/accept-ownership-transfer.use-case.js';
import { DeclineOwnershipTransfer } from '../../../../application/use-cases/commands/ownership-transfers/decline-ownership-transfer/decline-ownership-transfer.use-case.js';
import { ListReceivedOwnershipTransfers } from '../../../../application/use-cases/queries/ownership-transfers/list-received-ownership-transfers/list-received-ownership-transfers.use-case.js';
import { EmptyBody } from '../../dto/input/invitations/empty-body.dto.js';
import { ListReceivedOwnershipTransfersQuery } from '../../dto/input/ownership-transfers/list-received-ownership-transfers-query.dto.js';
import { ReceivedOwnershipTransferPath } from '../../dto/input/ownership-transfers/received-ownership-transfer-path.dto.js';
import { ReceivedOwnershipTransfersPath } from '../../dto/input/ownership-transfers/received-ownership-transfers-path.dto.js';
import { answerRefusals } from '../../errors/organizations/organization-refusal.problem.js';
import { OwnershipTransfersServedGuard } from '../../guards/ownership-transfers/ownership-transfers-served.guard.js';
import { toClientAddress } from '../../mappers/context/client-address.mapper.js';
import { toActorUserId } from '../../mappers/context/request-context.mapper.js';
import {
  toOwnershipTransferResponse,
  toReceivedOwnershipTransferResponse,
} from '../../mappers/ownership-transfers/ownership-transfer-response.mapper.js';
import { isInstant, toNextCursor, toPagePosition } from '../../mappers/pagination/cursor.mapper.js';

/**
 * Constant RECEIVED_TRANSFERS_LIST
 *
 * @description
 * What defines the list of the transfers proposed to the actor, for its cursors.
 *
 * @type {{ readonly list: string }}
 */
const RECEIVED_TRANSFERS_LIST: { readonly list: string } = { list: 'received-ownership-transfers' };

/**
 * Class ReceivedOwnershipTransfersController
 *
 * @description
 * The routes of the proposed owner (`/internal/v1/users/{userId}/ownership-transfers`), which the
 * gateway calls for `/v1/me/ownership-transfers` with the user the introspection returned. Issuer
 * `api-gateway`, actor `user`, no organization (one the token may carry is ignored). A `userId`
 * other than the actor answers `404 user.not-found`. Served only while
 * `OWNERSHIP_TRANSFERS_ENABLED` is on.
 */
@Controller('internal/v1/users/:userId/ownership-transfers')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'optional' })
@UseGuards(OwnershipTransfersServedGuard)
export class ReceivedOwnershipTransfersController {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use cases, provided by `OrganizationsModule`.
   *
   * @param {ListReceivedOwnershipTransfers} listReceived - The list.
   * @param {AcceptOwnershipTransfer} acceptOwnershipTransfer - The acceptance.
   * @param {DeclineOwnershipTransfer} declineOwnershipTransfer - The refusal.
   * @constructor
   */
  public constructor(
    private readonly listReceived: ListReceivedOwnershipTransfers,
    private readonly acceptOwnershipTransfer: AcceptOwnershipTransfer,
    private readonly declineOwnershipTransfer: DeclineOwnershipTransfer,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method list
   *
   * @description
   * `GET`: `200` with one page of the pending transfers proposed to the actor; `400`,
   * `404 user.not-found`.
   *
   * @param {ReceivedOwnershipTransfersPath} path - The account of the actor.
   * @param {ListReceivedOwnershipTransfersQuery} query - The cursor and the page size.
   * @returns {Promise<ReceivedOwnershipTransferPage>} The page.
   */
  @Get()
  public async list(
    @Param() path: ReceivedOwnershipTransfersPath,
    @Query() query: ListReceivedOwnershipTransfersQuery,
  ): Promise<ReceivedOwnershipTransferPage> {
    const after: PagePosition | null = toPagePosition(
      query.cursor,
      RECEIVED_TRANSFERS_LIST,
      isInstant,
    );
    const page: Page<ReceivedOwnershipTransferView> = await answerRefusals(() =>
      this.listReceived.execute({
        actorUserId: toActorUserId(),
        userId: path.userId,
        after,
        limit: query.limit,
      }),
    );
    return {
      items: page.items.map(toReceivedOwnershipTransferResponse),
      nextCursor: toNextCursor(page.next, RECEIVED_TRANSFERS_LIST),
    };
  }

  /**
   * Method accept
   *
   * @description
   * `POST {transferId}/accept`: `200` with the accepted transfer; `400`,
   * `404 ownership-transfer.not-found` or `user.not-found`, `409 ownership-transfer.not-pending`.
   *
   * @param {EmptyBody} _body - The empty object of the contract, validated only.
   * @param {ReceivedOwnershipTransferPath} path - The account of the actor and the transfer.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<OwnershipTransfer>} The accepted transfer.
   */
  @Post(':transferId/accept')
  @HttpCode(200)
  public async accept(
    @Body() _body: EmptyBody,
    @Param() path: ReceivedOwnershipTransferPath,
    @Req() request: Request,
  ): Promise<OwnershipTransfer> {
    const view: OwnershipTransferView = await answerRefusals(() =>
      this.acceptOwnershipTransfer.execute({
        actorUserId: toActorUserId(),
        userId: path.userId,
        transferId: path.transferId,
        clientAddress: toClientAddress(request),
      }),
    );
    return toOwnershipTransferResponse(view);
  }

  /**
   * Method decline
   *
   * @description
   * `POST {transferId}/decline`: `204`; the refusals of the acceptance.
   *
   * @param {EmptyBody} _body - The empty object of the contract, validated only.
   * @param {ReceivedOwnershipTransferPath} path - The account of the actor and the transfer.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<void>} Resolves once declined.
   */
  @Post(':transferId/decline')
  @HttpCode(204)
  public async decline(
    @Body() _body: EmptyBody,
    @Param() path: ReceivedOwnershipTransferPath,
    @Req() request: Request,
  ): Promise<void> {
    await answerRefusals(() =>
      this.declineOwnershipTransfer.execute({
        actorUserId: toActorUserId(),
        userId: path.userId,
        transferId: path.transferId,
        clientAddress: toClientAddress(request),
      }),
    );
  }
  // #endregion
}
