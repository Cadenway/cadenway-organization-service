import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';

/**
 * Protects internal authority reads (the memberships of an account included), organization
 * profile reads, the read of an invitation in any state (whose status changes with time, without a
 * new version) and the audit log and its export from cached responses, refusals included: the
 * middleware runs before the guards and the validation.
 */
export function installOrganizationAuthorityCachePolicy(
  app: Pick<NestExpressApplication, 'use'>,
): void {
  const path =
    /^\/internal\/v1\/(?:organizations?|search-(?:organizations|membership)|billing-(?:organizations|memberships|active-seats)|quota-notification-recipients(?:\/lookup)?|automation-recipients\/check|audit-log(?:\/export)?|invitations\/[^/]+|users\/[^/]+\/(?:memberships|account-deletion-reservations\/[^/]+))\/?$/iu;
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
