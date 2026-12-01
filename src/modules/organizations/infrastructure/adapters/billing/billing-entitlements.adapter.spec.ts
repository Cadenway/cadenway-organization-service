import type { InternalHttpClient } from '@cadenway/nest-common';
import { describe, expect, it } from 'vitest';

import { HttpBillingEntitlements } from './billing-entitlements.adapter.js';

const ATELIER_NORD: string = '0190f1c0-a3c2-7000-8000-000000000001';

const FREE = { plan: 'free', seatLimit: 5, storageByteLimit: 2_000_000_000, version: 0 };

/** A Billing client that answers `respond`. */
function billing(respond: () => Response | Promise<Response>): HttpBillingEntitlements {
  const client: Pick<InternalHttpClient, 'fetch'> = {
    fetch: () => Promise.resolve(respond()),
  };
  return new HttpBillingEntitlements(client as InternalHttpClient);
}

/** A JSON answer of Billing. */
function json(status: number, body: unknown, cacheControl = 'private, no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': cacheControl },
  });
}

describe('HttpBillingEntitlements', () => {
  it('answers the snapshot of a conforming answer', async () => {
    await expect(billing(() => json(200, FREE)).find(ATELIER_NORD)).resolves.toEqual({
      snapshot: FREE,
      failure: null,
    });
  });

  it.each([
    ['refused', () => json(401, { code: 'auth.invalid-token' })],
    ['refused', () => json(403, { code: 'auth.forbidden' })],
    ['unavailable', () => json(503, { code: 'billing.unavailable' })],
    ['unavailable', () => json(429, { code: 'rate-limited' })],
    ['invalid', () => json(200, { plan: 'team' })],
    ['invalid', () => json(200, FREE, 'max-age=60')],
    [
      'unavailable',
      () => {
        throw new TypeError('fetch failed');
      },
    ],
  ] as const)(
    'answers %s for a failed confirmation, never a snapshot',
    async (failure, respond) => {
      await expect(billing(respond).find(ATELIER_NORD)).resolves.toEqual({
        snapshot: null,
        failure,
      });
    },
  );

  it('answers unconfigured without a client', async () => {
    await expect(new HttpBillingEntitlements(null).find(ATELIER_NORD)).resolves.toEqual({
      snapshot: null,
      failure: 'unconfigured',
    });
  });
});
