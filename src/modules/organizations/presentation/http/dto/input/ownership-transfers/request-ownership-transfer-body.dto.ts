import { RequestOwnershipTransferInternalBody } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';
import { z } from 'zod';

/**
 * Class RequestOwnershipTransferBody
 *
 * @description
 * The body of `POST /internal/v1/organization/ownership-transfer` (`OwnershipTransferRequest`).
 */
export class RequestOwnershipTransferBody extends zodDto(
  z.strictObject(RequestOwnershipTransferInternalBody.shape),
) {}
