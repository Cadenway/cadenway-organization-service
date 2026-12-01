import type * as NestCommon from '@cadenway/nest-common';
import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { toClientAddress } from './client-address.mapper.js';

// The kit's guard attaches the verified principal to the request; the fake request carries it.
vi.mock('@cadenway/nest-common', async (importOriginal) => ({
  ...(await importOriginal<typeof NestCommon>()),
  principalOf: (request: { readonly principal?: unknown }): unknown => request.principal,
}));

/** A request verified for `issuer`, carrying `forwarded` in `X-Forwarded-For`. */
function requestFrom(issuer: string | null, forwarded?: string | string[]): Request {
  return {
    principal: issuer === null ? undefined : { issuer },
    headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
  } as unknown as Request;
}

describe('client address of the audit log', () => {
  it('keeps the one IPv4 or IPv6 address the gateway forwards', () => {
    expect(toClientAddress(requestFrom('api-gateway', '192.0.2.14'))).toBe('192.0.2.14');
    expect(toClientAddress(requestFrom('api-gateway', ' 2001:db8::7 '))).toBe('2001:db8::7');
  });

  it('records nothing without the header, from another issuer or for anything but one address', () => {
    expect(toClientAddress(requestFrom('api-gateway'))).toBeNull();
    expect(toClientAddress(requestFrom('search-service', '192.0.2.14'))).toBeNull();
    expect(toClientAddress(requestFrom(null, '192.0.2.14'))).toBeNull();
    expect(toClientAddress(requestFrom('api-gateway', '192.0.2.14, 198.51.100.1'))).toBeNull();
    expect(toClientAddress(requestFrom('api-gateway', 'not-an-address'))).toBeNull();
    expect(toClientAddress(requestFrom('api-gateway', ['192.0.2.14']))).toBeNull();
  });
});
