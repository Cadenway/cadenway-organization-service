import { GetBillingEntitlementInternalResponse } from '@cadenway/contracts/validators/internal/billing-service';
import type { InternalHttpClient } from '@cadenway/nest-common';
import { assertNoActiveTransaction } from '@cadenway/nest-common/database';

import type { BillingEntitlementAnswer } from '../../../application/models/billing/billing-entitlement-answer.model.js';
import type { BillingFailure } from '../../../application/models/billing/billing-failure.model.js';
import type { BillingEntitlements } from '../../../application/ports/outbound/billing/audit/billing-entitlements.port.js';

/**
 * `BillingEntitlements` on `GET /internal/v1/billing/entitlement` of billing-service
 * (`getBillingEntitlementInternal`), signed for the organization with the `system` actor
 * `organization-service`, as its contract requires. Only a `200` with a JSON body the generated
 * validator accepts and `Cache-Control: private, no-store` answers a snapshot. Anything else answers
 * why none: `refused` for a client error but `429` (a token Billing does not trust included),
 * `unavailable` for a server error, `429`, a timeout, a transport failure or an open circuit,
 * `invalid` for any other answer, `unconfigured` without a client. Never called inside a
 * transaction.
 */
export class HttpBillingEntitlements implements BillingEntitlements {
  // #region Constructor
  /** Takes the signed client of Billing, or `null` when Billing is not configured. */
  public constructor(private readonly billing: InternalHttpClient | null) {}
  // #endregion

  // #region Methods
  /**
   * Reads the current entitlement of an organization.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<BillingEntitlementAnswer>} The snapshot, or why Billing confirmed none.
   */
  public async find(organizationId: string): Promise<BillingEntitlementAnswer> {
    assertNoActiveTransaction();
    if (this.billing === null) {
      return failed('unconfigured');
    }
    let response: Response;
    try {
      response = await this.billing.fetch('/internal/v1/billing/entitlement', {
        claims: {
          organizationId,
          actor: { type: 'system', id: 'organization-service' },
          scopes: [],
        },
        headers: { accept: 'application/json, application/problem+json' },
        signal: AbortSignal.timeout(2_000),
        cache: 'no-store',
      });
    } catch {
      return failed('unavailable');
    }
    const mediaType: string | undefined = response.headers
      .get('content-type')
      ?.split(';', 1)[0]
      ?.trim();
    if (
      response.status === 200 &&
      mediaType === 'application/json' &&
      response.headers.get('cache-control')?.trim().toLowerCase() === 'private, no-store'
    ) {
      try {
        return {
          snapshot: GetBillingEntitlementInternalResponse.parse(await response.json()),
          failure: null,
        };
      } catch {
        // A body cut short or outside the contract confirms nothing.
        return failed('invalid');
      }
    }
    void response.body?.cancel().catch(() => undefined);
    if (response.status >= 500 || response.status === 429) {
      return failed('unavailable');
    }
    return failed(response.status >= 400 ? 'refused' : 'invalid');
  }
  // #endregion
}

/**
 * The answer of no confirmation.
 *
 * @param {BillingFailure} failure - Why Billing confirmed nothing.
 * @returns {BillingEntitlementAnswer} The answer without a snapshot.
 */
function failed(failure: BillingFailure): BillingEntitlementAnswer {
  return { snapshot: null, failure };
}
