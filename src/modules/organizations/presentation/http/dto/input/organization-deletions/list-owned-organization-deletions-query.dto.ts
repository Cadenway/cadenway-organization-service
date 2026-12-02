import { ListOwnedOrganizationDeletionsInternalQueryParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class ListOwnedOrganizationDeletionsQuery
 *
 * @description
 * The cursor and the page size of `GET /internal/v1/users/{userId}/organization-deletions`.
 */
export class ListOwnedOrganizationDeletionsQuery extends zodDto(
  ListOwnedOrganizationDeletionsInternalQueryParams,
) {}
