import { ListReceivedOwnershipTransfersInternalParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class ReceivedOwnershipTransfersPath
 *
 * @description
 * The path of `GET /internal/v1/users/{userId}/ownership-transfers`.
 */
export class ReceivedOwnershipTransfersPath extends zodDto(
  ListReceivedOwnershipTransfersInternalParams,
) {}
