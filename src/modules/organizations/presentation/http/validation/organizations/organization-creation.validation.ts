import { CreateOrganizationKeyedInternalHeader } from '@cadenway/contracts/validators/internal/organization-service';

import { validateHeaders } from '../headers/header.validation.js';

/**
 * Function requiredOrganizationCreationKey
 *
 * @description
 * Validates the required `Idempotency-Key` of `POST /internal/v1/organization-creations` as the
 * published contract declares it: present, and a UUIDv7.
 *
 * @param {string | undefined} value - The header, if sent.
 * @returns {string} The key.
 * @throws {ProblemException} `400 request.invalid` for a missing key or one the contract refuses.
 */
export function requiredOrganizationCreationKey(value: string | undefined): string {
  return validateHeaders(CreateOrganizationKeyedInternalHeader, { 'Idempotency-Key': value })[
    'Idempotency-Key'
  ];
}
