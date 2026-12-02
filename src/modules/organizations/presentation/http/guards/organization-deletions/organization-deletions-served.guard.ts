import { Injectable, NotFoundException } from '@nestjs/common';
import type { CanActivate } from '@nestjs/common';

import { CheckOrganizationDeletionsServed } from '../../../../application/use-cases/queries/organization-deletions/check-organization-deletions-served/check-organization-deletions-served.use-case.js';

/**
 * Class OrganizationDeletionsServedGuard
 *
 * @description
 * Rollout of the deletion ("Rollout of the deletion", `openapi/public/organizations.yaml`): while
 * `ORGANIZATION_DELETION_ENABLED` is off, the four deletion routes answer the `404 http.not-found`
 * of a route this release does not serve, before the validation, which the gateway answers as
 * `503 upstream.unavailable` with `details.service: organization-service`.
 */
@Injectable()
export class OrganizationDeletionsServedGuard implements CanActivate {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the decision, provided by `OrganizationsModule`.
   *
   * @param {CheckOrganizationDeletionsServed} served - Whether the routes are served.
   * @constructor
   */
  public constructor(private readonly served: CheckOrganizationDeletionsServed) {}
  // #endregion

  // #region Methods
  /**
   * Method canActivate
   *
   * @description
   * Lets the request through when the routes are served.
   *
   * @returns {boolean} `true`.
   * @throws {NotFoundException} When they are not.
   */
  public canActivate(): boolean {
    if (!this.served.execute()) {
      throw new NotFoundException();
    }
    return true;
  }
  // #endregion
}
