import type { OrganizationLogoActor } from '../../../../models/logo/organization-logo-actor.model.js';

/** Gateway-verified reservation and optional strong profile version. */
export interface PublishOrganizationLogoInput extends OrganizationLogoActor {
  // #region Properties
  /** Opaque owner reservation identifier. */
  readonly uploadId: string;

  /** Optional strong profile version. */
  readonly expectedVersion?: number;

  /**
   * The client address the gateway forwarded with the request (`X-Forwarded-For`), for the audit
   * log; absent or `null` when none was forwarded.
   */
  readonly clientAddress?: string | null;
  // #endregion
}
