import { isIP } from 'node:net';

import { principalOf } from '@cadenway/nest-common';
import type { Request } from 'express';

/**
 * The client address of a request for the audit log: the one address the gateway forwards in
 * `X-Forwarded-For` (`openapi/internal/organization-service.yaml`, "Client address"), read only
 * from a verified token of the issuer `api-gateway`; any other caller's header is ignored. A
 * header that is not exactly one IPv4 or IPv6 address of 45 characters at most is not an address
 * the gateway sent, and records `null`, as a request without it does.
 *
 * @param {Request} request - The request, after the internal token guard.
 * @returns {string | null} The address, or `null`.
 */
export function toClientAddress(request: Request): string | null {
  if (principalOf(request)?.issuer !== 'api-gateway') {
    return null;
  }
  const header: string | string[] | undefined = request.headers['x-forwarded-for'];
  if (typeof header !== 'string') {
    return null;
  }
  const address: string = header.trim();
  return address.length <= 45 && isIP(address) !== 0 ? address : null;
}
