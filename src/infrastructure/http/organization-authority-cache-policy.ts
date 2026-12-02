import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';

/**
 * Protects internal authority reads (the memberships of an account included), organization
 * profile reads, the member reads and writes (whose `ETag` is the version of the membership, the
 * concurrency token of `If-Match`, which the last activity of the member does not move: a
 * conditional read must never answer `304` over a newer `lastActiveAt`), the read of an invitation
 * in any state (whose status changes with time, without a new version), the audit log and its
 * export, the invitation link (whose answers hold its token or depend on it), the transfers of
 * ownership, the deletion of an organization and the deleted
 * organizations from cached responses, refusals included: the
 * middleware runs before the guards and the validation.
 */
export function installOrganizationAuthorityCachePolicy(
  app: Pick<NestExpressApplication, 'use'>,
): void {
  const path =
    /^\/internal\/v1\/(?:organizations?|members(?:\/[^/]+)?|search-(?:organizations|membership)|billing-(?:organizations|memberships|active-seats)|quota-notification-recipients(?:\/lookup)?|automation-recipients\/check|audit-log(?:\/export)?|invitations\/[^/]+|organization\/(?:invitation-link(?:\/regenerate)?|ownership-transfer|deletion(?:-impact)?)|deleted-organizations|pending-organization-deletions|organization-deletion-states\/lookup|invitation-links\/inspection|users\/[^/]+\/(?:memberships|account-deletion-reservations\/[^/]+|invitation-links\/acceptance|ownership-transfers(?:\/[^/]+\/(?:accept|decline))?|organization-deletions(?:\/[^/]+\/cancellation)?))\/?$/iu;
  app.use(path, (request: Request, response: Response, next: NextFunction): void => {
    response.setHeader('Cache-Control', 'private, no-store');
    if (request.method === 'GET' || request.method === 'HEAD') {
      delete request.headers['if-none-match'];
      delete request.headers['if-modified-since'];
    }
    next();
  });
  app.use(
    path,
    (error: unknown, _request: Request, response: Response, next: NextFunction): void => {
      if (!response.headersSent) response.setHeader('Cache-Control', 'private, no-store');
      next(error);
    },
  );
}
