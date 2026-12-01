import { Injectable, NotFoundException } from '@nestjs/common';
import type { CanActivate } from '@nestjs/common';

import { CheckOwnershipTransfersServed } from '../../../../application/use-cases/queries/ownership-transfers/check-ownership-transfers-served/check-ownership-transfers-served.use-case.js';

/**
 * Class OwnershipTransfersServedGuard
 *
 * @description
 * Rollout of the transfer of ownership (`openapi/public/organizations.yaml`): while
 * `OWNERSHIP_TRANSFERS_ENABLED` is off, the transfer routes answer the `404 http.not-found` of a
 * route this release does not serve, before the validation, which the gateway answers as
 * `503 upstream.unavailable` with `details.service: organization-service`.
 */
@Injectable()
export class OwnershipTransfersServedGuard implements CanActivate {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the decision, provided by `OrganizationsModule`.
   *
   * @param {CheckOwnershipTransfersServed} served - Whether the routes are served.
   * @constructor
   */
  public constructor(private readonly served: CheckOwnershipTransfersServed) {}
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
