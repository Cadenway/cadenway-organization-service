import { GetBillingEntitlementInternalResponse } from '@cadenway/contracts/validators/internal/billing-service';
import type { InternalHttpClient } from '@cadenway/nest-common';
import { assertNoActiveTransaction } from '@cadenway/nest-common/database';

import type { BillingEntitlementSnapshot } from '../../../application/models/billing/billing-entitlement-snapshot.model.js';
import type { BillingEntitlements } from '../../../application/ports/outbound/billing/audit/billing-entitlements.port.js';

/**
 * `BillingEntitlements` on `GET /internal/v1/billing/entitlement` of billing-service
 * (`getBillingEntitlementInternal`), signed for the organization with the `system` actor
 * `organization-service`, as its contract requires. Only a `200` with a JSON body the generated
 * validator accepts and `Cache-Control: private, no-store` answers a snapshot; anything else,
 * `503 billing.unavailable` and a failure of the transport included, answers `null`, so the caller
 * keeps its conservative choice. Never called inside a transaction.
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
   * @returns {Promise<BillingEntitlementSnapshot | null>} The snapshot, or `null`.
   */
  public async find(organizationId: string): Promise<BillingEntitlementSnapshot | null> {
    assertNoActiveTransaction();
    if (this.billing === null) {
      return null;
    }
    try {
      const response: Response = await this.billing.fetch('/internal/v1/billing/entitlement', {
        claims: {
          organizationId,
          actor: { type: 'system', id: 'organization-service' },
          scopes: [],
        },
        headers: { accept: 'application/json, application/problem+json' },
        signal: AbortSignal.timeout(2_000),
        cache: 'no-store',
      });
      const mediaType: string | undefined = response.headers
        .get('content-type')
        ?.split(';', 1)[0]
        ?.trim();
      if (
        response.status === 200 &&
        mediaType === 'application/json' &&
        response.headers.get('cache-control')?.trim().toLowerCase() === 'private, no-store'
      ) {
        return GetBillingEntitlementInternalResponse.parse(await response.json());
      }
      void response.body?.cancel().catch(() => undefined);
    } catch {
      // An unavailable Billing, a refusal or a malformed answer confirms nothing.
    }
    return null;
  }
  // #endregion
}
