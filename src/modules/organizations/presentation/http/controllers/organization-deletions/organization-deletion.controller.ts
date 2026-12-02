import type {
  OrganizationDeletionScheduled,
  OrganizationMemberCounts,
} from '@cadenway/contracts/types/internal/organization-service';
import { InternalAccess } from '@cadenway/nest-common';
import { Body, Controller, Get, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

import type { OrganizationDeletionScheduledView } from '../../../../application/projections/organization-deletions/organization-deletion-scheduled-view.projection.js';
import type { OrganizationMemberCountsView } from '../../../../application/projections/organization-deletions/organization-member-counts-view.projection.js';
import { ScheduleOrganizationDeletion } from '../../../../application/use-cases/commands/organization-deletions/schedule-organization-deletion/schedule-organization-deletion.use-case.js';
import { GetOrganizationDeletionImpact } from '../../../../application/use-cases/queries/organization-deletions/get-organization-deletion-impact/get-organization-deletion-impact.use-case.js';
import { ScheduleOrganizationDeletionBody } from '../../dto/input/organization-deletions/schedule-organization-deletion-body.dto.js';
import { answerRefusals } from '../../errors/organizations/organization-refusal.problem.js';
import { OrganizationDeletionsServedGuard } from '../../guards/organization-deletions/organization-deletions-served.guard.js';
import { toClientAddress } from '../../mappers/context/client-address.mapper.js';
import { toActorUserId, toOrganizationId } from '../../mappers/context/request-context.mapper.js';
import {
  deletionRequestKey,
  deletionVersionCondition,
} from '../../validation/organization-deletions/organization-deletion.validation.js';

/**
 * Class OrganizationDeletionController
 *
 * @description
 * The deletion of the organization of the token, for its owner: what it removes
 * (`GET /internal/v1/organization/deletion-impact`) and its scheduling
 * (`POST /internal/v1/organization/deletion`). Issuer `api-gateway`, actor `user`, organization
 * required; every answer is `Cache-Control: private, no-store`. Served only while
 * `ORGANIZATION_DELETION_ENABLED` is on (`OrganizationDeletionsServedGuard`).
 */
@Controller('internal/v1/organization')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'] })
@UseGuards(OrganizationDeletionsServedGuard)
export class OrganizationDeletionController {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use cases, provided by `OrganizationsModule`.
   *
   * @param {GetOrganizationDeletionImpact} getImpact - The counts.
   * @param {ScheduleOrganizationDeletion} scheduleDeletion - The scheduling.
   * @constructor
   */
  public constructor(
    private readonly getImpact: GetOrganizationDeletionImpact,
    private readonly scheduleDeletion: ScheduleOrganizationDeletion,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method impact
   *
   * @description
   * `GET deletion-impact`: `200` with the members and the guests; `403
   * organization.role-forbidden`, `404 organization.not-found`.
   *
   * @returns {Promise<OrganizationMemberCounts>} The counts.
   */
  @Get('deletion-impact')
  public async impact(): Promise<OrganizationMemberCounts> {
    const counts: OrganizationMemberCountsView = await answerRefusals(() =>
      this.getImpact.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
      }),
    );
    return { members: counts.members, guests: counts.guests };
  }

  /**
   * Method schedule
   *
   * @description
   * `POST deletion`: `202` with the scheduled deletion; `400` (the key included), `403`, `404`,
   * `409 organization.deletion-scheduled`, `organization.deletion-replay-superseded` or
   * `idempotency.request-in-progress`, `412 request.version-mismatch`,
   * `422 organization.deletion-confirmation-mismatch` or `idempotency.key-reused`.
   *
   * @param {ScheduleOrganizationDeletionBody} body - The confirmation name.
   * @param {string | undefined} requestKey - The `Idempotency-Key`.
   * @param {string | undefined} ifMatch - The `If-Match` on the version of the organization.
   * @param {Request} request - The request, for the client address of the audit log.
   * @returns {Promise<OrganizationDeletionScheduled>} The scheduled deletion.
   */
  @Post('deletion')
  @HttpCode(202)
  public async schedule(
    @Body() body: ScheduleOrganizationDeletionBody,
    @Headers('idempotency-key') requestKey: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
    @Req() request: Request,
  ): Promise<OrganizationDeletionScheduled> {
    const view: OrganizationDeletionScheduledView = await answerRefusals(() =>
      this.scheduleDeletion.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
        clientAddress: toClientAddress(request),
        idempotencyKey: deletionRequestKey(requestKey),
        expectedVersion: deletionVersionCondition(ifMatch),
        confirmationName: body.confirmationName,
      }),
    );
    return { id: view.id, deleteAt: view.deleteAt };
  }
  // #endregion
}
