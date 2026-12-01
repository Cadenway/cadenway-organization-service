import { RequestOwnershipTransferInternalHeader } from '@cadenway/contracts/validators/internal/organization-service';
import { ProblemException } from '@cadenway/nest-common';

import type { VersionCondition } from '../../../../application/models/versions/version-condition.model.js';
import { toVersionCondition } from '../versions/if-match.validation.js';

/**
 * Function transferRequestKey
 *
 * @description
 * The `Idempotency-Key` of a request of transfer of ownership, validated by the contract, or the
 * code of its issue: the use case answers it after the owner authorization, as the contract orders
 * the checks.
 *
 * @param {string | undefined} value - The header as received.
 * @returns {string | { readonly issue: string }} The key, or its issue.
 */
export function transferRequestKey(value: string | undefined): string | { readonly issue: string } {
  const result = RequestOwnershipTransferInternalHeader.safeParse({ 'Idempotency-Key': value });
  return result.success
    ? result.data['Idempotency-Key']
    : { issue: result.error.issues[0]?.code ?? 'invalid_type' };
}

/**
 * Function transferVersionCondition
 *
 * @description
 * The `If-Match` of a request of transfer of ownership, or `malformed`, which the use case answers
 * with `400 request.invalid` after the authorization and the replay.
 *
 * @param {string | undefined} header - The header as received.
 * @returns {VersionCondition | 'malformed'} The condition.
 */
export function transferVersionCondition(
  header: string | undefined,
): VersionCondition | 'malformed' {
  try {
    return toVersionCondition(header);
  } catch (error) {
    if (error instanceof ProblemException) {
      return 'malformed';
    }
    throw error;
  }
}
