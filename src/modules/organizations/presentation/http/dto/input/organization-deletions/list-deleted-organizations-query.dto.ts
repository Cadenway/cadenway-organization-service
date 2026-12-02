import { ListDeletedOrganizationsInternalQueryParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class ListDeletedOrganizationsQuery
 *
 * @description
 * The authenticated cursor and the page size of `GET /internal/v1/deleted-organizations`.
 */
export class ListDeletedOrganizationsQuery extends zodDto(
  ListDeletedOrganizationsInternalQueryParams,
) {}
