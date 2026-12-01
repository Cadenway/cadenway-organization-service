import { Injectable, NotFoundException } from '@nestjs/common';
import type { CanActivate } from '@nestjs/common';

import { CheckInvitationLinksServed } from '../../../../application/use-cases/queries/invitation-links/check-invitation-links-served/check-invitation-links-served.use-case.js';

/**
 * Class InvitationLinksServedGuard
 *
 * @description
 * Serves the invitation link routes only on a replica that has `INVITATION_LINK_SECRET`: without
 * it, they answer the `404 http.not-found` of a route a release does not serve, before the
 * validation, which the gateway answers as `503 upstream.unavailable`.
 */
@Injectable()
export class InvitationLinksServedGuard implements CanActivate {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the decision, provided by `OrganizationsModule`.
   *
   * @param {CheckInvitationLinksServed} served - Whether the routes are served.
   * @constructor
   */
  public constructor(private readonly served: CheckInvitationLinksServed) {}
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
