import { RequestOwnershipTransferInternalHeader } from '@cadenway/contracts/validators/internal/organization-service';

import { validateHeaders } from '../headers/header.validation.js';

/**
 * Function transferRequestKey
 *
 * @description
 * The required `Idempotency-Key` of a request of transfer of ownership.
 *
 * @param {string | undefined} value - The header as received.
 * @returns {string} The key.
 * @throws {ProblemException} `400 request.invalid` with an issue on the header when it is missing
 * or malformed.
 */
export function transferRequestKey(value: string | undefined): string {
  return validateHeaders(RequestOwnershipTransferInternalHeader, { 'Idempotency-Key': value })[
    'Idempotency-Key'
  ];
}
