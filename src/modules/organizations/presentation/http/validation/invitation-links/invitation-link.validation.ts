import {
  CreateInvitationLinkInternalHeader,
  RegenerateInvitationLinkInternalHeader,
} from '@cadenway/contracts/validators/internal/organization-service';

import { validateHeaders } from '../headers/header.validation.js';

/**
 * Function creationKey
 *
 * @description
 * The required `Idempotency-Key` of a creation of the invitation link.
 *
 * @param {string | undefined} value - The header as received.
 * @returns {string} The key.
 * @throws {ProblemException} `400 request.invalid` with an issue on the header when it is missing
 * or malformed.
 */
export function creationKey(value: string | undefined): string {
  return validateHeaders(CreateInvitationLinkInternalHeader, { 'Idempotency-Key': value })[
    'Idempotency-Key'
  ];
}

/**
 * Function regenerationKey
 *
 * @description
 * The required `Idempotency-Key` of a regeneration of the invitation link.
 *
 * @param {string | undefined} value - The header as received.
 * @returns {string} The key.
 * @throws {ProblemException} `400 request.invalid` with an issue on the header when it is missing
 * or malformed.
 */
export function regenerationKey(value: string | undefined): string {
  return validateHeaders(RegenerateInvitationLinkInternalHeader, { 'Idempotency-Key': value })[
    'Idempotency-Key'
  ];
}
