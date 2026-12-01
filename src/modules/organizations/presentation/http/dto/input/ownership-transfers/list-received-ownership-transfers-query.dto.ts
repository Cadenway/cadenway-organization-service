import { ListReceivedOwnershipTransfersInternalQueryParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class ListReceivedOwnershipTransfersQuery
 *
 * @description
 * The cursor and the page size of `GET /internal/v1/users/{userId}/ownership-transfers`.
 */
export class ListReceivedOwnershipTransfersQuery extends zodDto(
  ListReceivedOwnershipTransfersInternalQueryParams,
) {}
