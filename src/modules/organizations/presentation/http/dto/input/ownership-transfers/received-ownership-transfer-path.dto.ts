import { AcceptOwnershipTransferInternalParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class ReceivedOwnershipTransferPath
 *
 * @description
 * The path of the acceptance and the refusal of a transfer: the account and the transfer.
 */
export class ReceivedOwnershipTransferPath extends zodDto(AcceptOwnershipTransferInternalParams) {}
