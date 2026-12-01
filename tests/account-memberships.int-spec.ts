import { generateKeyPairSync } from 'node:crypto';

import { ListAccountMembershipsInternalResponse } from '@cadenway/contracts/validators/internal/organization-service';
import type { Ed25519PrivateJwk, Ed25519PublicJwk } from '@cadenway/nest-common';
import { InternalTokenSigner } from '@cadenway/nest-common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { DeclaredErrors } from './support/declared-errors.js';
import { newId, ServiceStack } from './support/service-stack.js';

/** Creates a disposable Ed25519 issuer key in the JWK forms of the internal token. */
function issuerKey(kid: string): {
  readonly publicJwk: Ed25519PublicJwk;
  readonly privateJwk: Ed25519PrivateJwk;
} {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  if (x === undefined || d === undefined) throw new Error('Ed25519 test key is incomplete.');
  const publicJwk: Ed25519PublicJwk = { kty: 'OKP', crv: 'Ed25519', x, kid };
  return { publicJwk, privateJwk: { ...publicJwk, d } };
}

describe('the memberships of an account for realtime-gateway', () => {
  // Ascending organization IDs: Atelier Nord, Lumen, Orbit, then Sprint 14's demo tenant.
  const atelierNordId = '019a7101-2b3c-7d4e-8f5a-6b7c8d9e0f12';
  const lumenId = '019a7102-2b3c-7d4e-8f5a-6b7c8d9e0f12';
  const orbitId = '019a7103-2b3c-7d4e-8f5a-6b7c8d9e0f12';
  const leftId = '019a7104-2b3c-7d4e-8f5a-6b7c8d9e0f12';
  const laterId = '019a7105-2b3c-7d4e-8f5a-6b7c8d9e0f12';
  // Camille Martin (CM) belongs to the first three and left the fourth.
  const camilleId = newId();
  const formerMemberId = newId();
  const outsiderId = newId();
  const camilleMembers = { atelierNord: newId(), lumen: newId(), orbit: newId(), left: newId() };
  const realtimeKey = issuerKey('realtime-test');
  const searchKey = issuerKey('search-test');
  let stack: ServiceStack;
  let app: NestExpressApplication;
  let realtime: InternalTokenSigner;
  let search: InternalTokenSigner;

  /** Signs a realtime-gateway token with the given actor and organization claims. */
  const realtimeBearer = async (
    claims: Parameters<InternalTokenSigner['sign']>[1] = {
      actor: { type: 'system', id: 'realtime-gateway' },
      organizationId: null,
    },
  ): Promise<string> => `Bearer ${await realtime.sign('organization-service', claims)}`;

  /** Calls the route for an account with a bearer and query. */
  const list = (
    userId: string,
    bearer: string | null,
    query: Readonly<Record<string, string | number>> = {},
  ): Promise<Response> => {
    const call = request(app.getHttpServer()).get(`/internal/v1/users/${userId}/memberships`);
    return (bearer === null ? call : call.set('Authorization', bearer)).query(query);
  };

  beforeAll(async () => {
    vi.stubEnv(
      'REALTIME_GATEWAY_INTERNAL_TOKEN_PUBLIC_JWKS',
      JSON.stringify(realtimeKey.publicJwk),
    );
    vi.stubEnv('SEARCH_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS', JSON.stringify(searchKey.publicJwk));
    stack = await ServiceStack.start('account-memberships');
    app = await stack.startApplication();
    realtime = await InternalTokenSigner.create({
      issuer: 'realtime-gateway',
      privateJwk: realtimeKey.privateJwk,
    });
    search = await InternalTokenSigner.create({
      issuer: 'search-service',
      privateJwk: searchKey.privateJwk,
    });
    await stack.system(
      `insert into organizations
       (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($3, 'Orbit', 'orbit', 'orbit', 'fr', '1-5', 'other', $6),
              ($1, 'Atelier Nord', 'atelier nord', 'atelier-nord', 'fr', '1-5', 'other', $6),
              ($4, 'Left', 'left', 'left', 'fr', '1-5', 'other', $6),
              ($2, 'Lumen', 'lumen', 'lumen', 'fr', '1-5', 'other', $6),
              ($5, 'Later', 'later', 'later', 'fr', '1-5', 'other', $6)`,
      [atelierNordId, lumenId, orbitId, leftId, laterId, outsiderId],
    );
    await stack.system(
      `insert into members (id, organization_id, user_id, role, joined_at, removed_at)
       values ($1, $5, $10, 'admin', now(), null),
              ($2, $6, $10, 'guest', now(), null),
              ($3, $7, $10, 'member', now(), null),
              ($4, $8, $10, 'member', now(), now()),
              ($11, $5, $12, 'member', now(), now()),
              ($13, $5, $14, 'owner', now(), null),
              ($15, $9, $14, 'owner', now(), null)`,
      [
        camilleMembers.atelierNord,
        camilleMembers.lumen,
        camilleMembers.orbit,
        camilleMembers.left,
        atelierNordId,
        lumenId,
        orbitId,
        leftId,
        laterId,
        camilleId,
        newId(),
        formerMemberId,
        newId(),
        outsiderId,
        newId(),
      ],
    );
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('pages the active memberships in ascending organization order, one snapshot per page', async () => {
    const bearer = await realtimeBearer();
    const first = await list(camilleId, bearer, { limit: 2 });
    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toBe('private, no-store');
    const firstPage = ListAccountMembershipsInternalResponse.parse(first.body as unknown);
    expect(firstPage.items).toEqual([
      { organizationId: atelierNordId, memberId: camilleMembers.atelierNord },
      { organizationId: lumenId, memberId: camilleMembers.lumen },
    ]);
    expect(firstPage.nextCursor).toEqual(expect.any(String));

    // Between pages Camille joins Later, after the cursor: the next snapshot sees it.
    const laterMemberId = newId();
    await stack.system(
      `insert into members (id, organization_id, user_id, role, joined_at)
       values ($1, $2, $3, 'member', now())`,
      [laterMemberId, laterId, camilleId],
    );
    const second = await list(camilleId, bearer, {
      limit: 2,
      cursor: firstPage.nextCursor ?? '',
    });
    expect(second.status).toBe(200);
    expect(second.headers['cache-control']).toBe('private, no-store');
    expect(ListAccountMembershipsInternalResponse.parse(second.body as unknown)).toEqual({
      items: [
        { organizationId: orbitId, memberId: camilleMembers.orbit },
        { organizationId: laterId, memberId: laterMemberId },
      ],
      nextCursor: null,
    });

    const whole = await list(camilleId, bearer, { limit: 100 });
    expect(ListAccountMembershipsInternalResponse.parse(whole.body as unknown).items).toEqual([
      { organizationId: atelierNordId, memberId: camilleMembers.atelierNord },
      { organizationId: lumenId, memberId: camilleMembers.lumen },
      { organizationId: orbitId, memberId: camilleMembers.orbit },
      { organizationId: laterId, memberId: laterMemberId },
    ]);
    await stack.system('update members set removed_at = now() where id = $1', [laterMemberId]);
  });

  it('leaves removed memberships out and answers an empty last page to an unknown account', async () => {
    const bearer = await realtimeBearer();
    for (const userId of [formerMemberId, newId()]) {
      const response = await list(userId, bearer);
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(ListAccountMembershipsInternalResponse.parse(response.body as unknown)).toEqual({
        items: [],
        nextCursor: null,
      });
    }

    const outsider = await list(outsiderId, bearer);
    expect(ListAccountMembershipsInternalResponse.parse(outsider.body as unknown)).toEqual({
      items: [
        { organizationId: atelierNordId, memberId: expect.any(String) as string },
        { organizationId: laterId, memberId: expect.any(String) as string },
      ],
      nextCursor: null,
    });
  });

  it('refuses other issuers, actors and claims with the private cache policy', async () => {
    const declared = DeclaredErrors.load();
    const path = `/internal/v1/users/${camilleId}/memberships`;
    const refusals: readonly (readonly [Response, number, string])[] = [
      [await list(camilleId, null), 401, 'auth.token-missing'],
      [await list(camilleId, await stack.bearer(camilleId, null)), 403, 'auth.issuer-not-allowed'],
      [
        await list(
          camilleId,
          `Bearer ${await search.sign('organization-service', {
            actor: { type: 'system', id: 'search-service' },
            organizationId: null,
          })}`,
        ),
        403,
        'auth.issuer-not-allowed',
      ],
      [
        await list(
          camilleId,
          await realtimeBearer({ actor: { type: 'user', id: camilleId }, organizationId: null }),
        ),
        403,
        'auth.actor-not-allowed',
      ],
      [
        await list(
          camilleId,
          await realtimeBearer({
            actor: { type: 'system', id: 'task-service' },
            organizationId: null,
          }),
        ),
        403,
        'auth.actor-not-allowed',
      ],
      [
        await list(
          camilleId,
          await realtimeBearer({
            actor: { type: 'system', id: 'realtime-gateway' },
            organizationId: null,
            role: 'owner',
          }),
        ),
        403,
        'auth.actor-not-allowed',
      ],
    ];
    for (const [response, status, code] of refusals) {
      expect(response.status).toBe(status);
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(response.body).toMatchObject({ status, code });
      expect(declared.declares({ method: 'get', path, status, code })).toBe(true);
    }

    const scoped = await list(
      camilleId,
      await realtimeBearer({
        actor: { type: 'system', id: 'realtime-gateway' },
        organizationId: atelierNordId,
      }),
    );
    expect(scoped.status).toBe(403);
    expect(scoped.headers['cache-control']).toBe('private, no-store');
    expect(scoped.body).toMatchObject({ code: 'auth.organization-not-allowed' });
  });

  it('answers 400 to a tampered, foreign or malformed cursor and to an invalid account', async () => {
    const declared = DeclaredErrors.load();
    const bearer = await realtimeBearer();
    const first = await list(camilleId, bearer, { limit: 1 });
    const cursor = ListAccountMembershipsInternalResponse.parse(first.body as unknown).nextCursor;
    if (cursor === null) throw new Error('The first page has no continuation.');
    const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      readonly s: readonly string[];
      readonly i: string;
      readonly f: string;
    };
    const reencode = (value: unknown): string =>
      Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

    const cases: readonly (readonly [string, Readonly<Record<string, string | number>>])[] = [
      [outsiderId, { cursor }],
      [camilleId, { cursor: reencode({ ...decoded, s: ["' or true --"] }) }],
      [camilleId, { cursor: reencode({ ...decoded, f: 'AAAAAAAAAAAAAAAA' }) }],
      [camilleId, { cursor: reencode({ ...decoded, i: 'CAD-482' }) }],
      [camilleId, { cursor: `${cursor}x` }],
      [camilleId, { cursor: 'not a cursor' }],
      [camilleId, { limit: 101 }],
      [camilleId, { organizationId: atelierNordId }],
      ['CAD-482', {}],
    ];
    for (const [userId, query] of cases) {
      const response = await list(userId, bearer, query);
      expect(response.status).toBe(400);
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(response.body).toMatchObject({ status: 400, code: 'request.invalid' });
      expect(
        declared.declares({
          method: 'get',
          path: `/internal/v1/users/${userId}/memberships`,
          status: 400,
          code: 'request.invalid',
        }),
      ).toBe(true);
    }
  });
});
