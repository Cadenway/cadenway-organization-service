import type { OrganizationLogoActor } from '../../../../models/logo/organization-logo-actor.model.js';

/** Verified organization actor and optional profile version. */
export interface RemoveOrganizationLogoInput extends OrganizationLogoActor {
  // #region Properties
  /** Optional strong profile version. */
  readonly expectedVersion?: number;

  /**
   * The client address the gateway forwarded with the request (`X-Forwarded-For`), for the audit
   * log; absent or `null` when none was forwarded.
   */
  readonly clientAddress?: string | null;
  // #endregion
}
