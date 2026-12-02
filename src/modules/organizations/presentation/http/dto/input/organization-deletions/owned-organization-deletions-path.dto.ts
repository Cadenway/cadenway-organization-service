import { ListOwnedOrganizationDeletionsInternalParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class OwnedOrganizationDeletionsPath
 *
 * @description
 * The path of `GET /internal/v1/users/{userId}/organization-deletions`.
 */
export class OwnedOrganizationDeletionsPath extends zodDto(
  ListOwnedOrganizationDeletionsInternalParams,
) {}
