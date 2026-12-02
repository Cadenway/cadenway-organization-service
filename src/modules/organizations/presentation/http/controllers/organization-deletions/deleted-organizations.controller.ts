import type { DeletedOrganizationPage } from '@cadenway/contracts/types/internal/organization-service';
import type { InternalPrincipal } from '@cadenway/nest-common';
import { InternalAccess, principalOf, ProblemException } from '@cadenway/nest-common';
import { Controller, Get, Header, Query, Req } from '@nestjs/common';

import type { DeletedOrganizationPage as DeletedOrganizationPageModel } from '../../../../application/models/organization-deletions/deleted-organization-page.model.js';
import type { DeletedOrganizationPosition } from '../../../../application/models/organization-deletions/deleted-organization-position.model.js';
import { ListDeletedOrganizations } from '../../../../application/use-cases/queries/organization-deletions/list-deleted-organizations/list-deleted-organizations.use-case.js';
import { ListDeletedOrganizationsQuery } from '../../dto/input/organization-deletions/list-deleted-organizations-query.dto.js';
import { answerSearchAuthority } from '../../errors/search/search-authority.problem.js';
import { DeletedOrganizationCursor } from '../../mappers/organization-deletions/deleted-organization-cursor.mapper.js';
import { toDeletedOrganizationResponse } from '../../mappers/organization-deletions/organization-deletion-response.mapper.js';

/**
 * Constant ERASER_ISSUERS
 *
 * @description
 * The services that erase tenant data and recover missed deletions from the tombstones
 * (`listDeletedOrganizationsInternal`), each with its own `system` actor.
 *
 * @type {readonly string[]}
 */
const ERASER_ISSUERS = [
  'identity-service',
  'task-service',
  'storage-service',
  'document-service',
  'notification-service',
  'automation-service',
  'integration-service',
  'search-service',
  'billing-service',
  'realtime-gateway',
] as const;

/**
 * Class DeletedOrganizationsController
 *
 * @description
 * `GET /internal/v1/deleted-organizations`: the tombstones of the organizations deleted for good,
 * for the services that erase tenant data. A `system` actor whose id is its issuer, without an
 * organization (`403 auth.organization-not-allowed`), a delegated role or scopes
 * (`403 auth.actor-not-allowed`); every answer is `Cache-Control: private, no-store`. Served
 * whatever `ORGANIZATION_DELETION_ENABLED`, so consumers can wire their recovery before the
 * scheduling is enabled; it lists nothing until then.
 */
@Controller('internal/v1/deleted-organizations')
@InternalAccess({ issuers: ERASER_ISSUERS, actors: ['system'], organization: 'optional' })
export class DeletedOrganizationsController {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use case and the cursor, provided by `OrganizationsModule`.
   *
   * @param {ListDeletedOrganizations} listDeleted - The list.
   * @param {DeletedOrganizationCursor} cursor - The authenticated cursor of the list.
   * @constructor
   */
  public constructor(
    private readonly listDeleted: ListDeletedOrganizations,
    private readonly cursor: DeletedOrganizationCursor,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method list
   *
   * @description
   * `GET`: `200` with one page of tombstones; `400 request.invalid` for a foreign cursor, `403`,
   * `503 organization.unavailable` when they cannot be read.
   *
   * @param {ListDeletedOrganizationsQuery} query - The cursor and the page size.
   * @param {object} request - The request, for the verified principal.
   * @returns {Promise<DeletedOrganizationPage>} The page.
   */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  public async list(
    @Query() query: ListDeletedOrganizationsQuery,
    @Req() request: object,
  ): Promise<DeletedOrganizationPage> {
    const principal: InternalPrincipal | undefined = principalOf(request);
    if (
      principal?.actor.type !== 'system' ||
      principal.actor.id !== principal.issuer ||
      principal.role !== null ||
      principal.scopes.length !== 0
    ) {
      throw new ProblemException({ status: 403, code: 'auth.actor-not-allowed' });
    }
    if (principal.organizationId !== null) {
      throw new ProblemException({ status: 403, code: 'auth.organization-not-allowed' });
    }
    const after: DeletedOrganizationPosition | null = this.cursor.read(query.cursor);
    return answerSearchAuthority(async (): Promise<DeletedOrganizationPage> => {
      const page: DeletedOrganizationPageModel = await this.listDeleted.execute({
        after,
        limit: query.limit,
      });
      return {
        items: page.items.map(toDeletedOrganizationResponse),
        nextCursor: this.cursor.write(page.next),
      };
    });
  }
  // #endregion
}
