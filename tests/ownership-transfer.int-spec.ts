import { createHash } from 'node:crypto';

import { eventSchemas as identityEvents } from '@cadenway/contracts/events/identity-service';
import type { OwnershipTransfer } from '@cadenway/contracts/types/internal/organization-service';
import {
  AcceptOwnershipTransferInternalResponse,
  GetOwnershipTransferInternalResponse,
  ListReceivedOwnershipTransfersInternalResponse,
  RequestOwnershipTransferInternalResponse,
} from '@cadenway/contracts/validators/internal/organization-service';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { DeclaredErrors } from './support/declared-errors.js';
import type { SeenError } from './support/declared-errors.js';
import { newId, ServiceStack } from './support/service-stack.js';

// The transfer of ownership end to end, on real PostgreSQL and NATS, with
// OWNERSHIP_TRANSFERS_ENABLED on: the request of the owner with its replays and its replacement,
// the answer of the proposed owner, the cancellation by the owner, by a demotion to guest and by
// the deletion of the account, the expiry read from the transfer, the account-deletion fence, and
// the exact events. Camille Martin owns Atelier Nord, Inès Robert is an admin, Hugo Dubois a
// member and Nadia Garnier a guest.

/** An account of the directory. */
interface Person {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

const camille: Person = {
  id: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30',
  name: 'Camille Martin',
  email: 'camille.martin@ateliernord.fr',
};
const ines: Person = { id: newId(), name: 'Inès Robert', email: 'ines.robert@ateliernord.fr' };
const hugo: Person = { id: newId(), name: 'Hugo Dubois', email: 'hugo.dubois@ateliernord.fr' };
const nadia: Person = { id: newId(), name: 'Nadia Garnier', email: 'nadia@cabinet-garnier.fr' };
const lea: Person = { id: newId(), name: 'Léa Petit', email: 'lea.petit@ateliernord.fr' };

/**
 * Checks a body against the validator of the contract: parsing it must keep it whole.
 *
 * @param schema - The validator of the response.
 * @param response - The response.
 */
function conforms(schema: z.ZodType, response: Response): void {
  expect(schema.parse(response.body)).toEqual(response.body);
}

describe('ownership transfer', () => {
  let stack: ServiceStack;
  let app: NestExpressApplication;
  const atelierNord: string = newId();
  const memberIds: Map<string, string> = new Map<string, string>();
  const errors: SeenError[] = [];

  /** Adds a membership and remembers its id. */
  async function addMember(person: Person, role: string): Promise<void> {
    const rows = await stack.system<{ id: string }>(
      `insert into members (id, organization_id, user_id, role, joined_at)
       values (uuidv7(), $1, $2, $3, now()) returning id`,
      [atelierNord, person.id, role],
    );
    memberIds.set(person.id, rows[0]?.id ?? '');
  }

  /** Remembers an error answer for the check of the declared codes. */
  function seen(method: string, path: string, response: Response): Response {
    if (response.status >= 400) {
      errors.push({
        method,
        path,
        status: response.status,
        code: (response.body as { code: string }).code,
      });
    }
    return response;
  }

  /** `POST /internal/v1/organization/ownership-transfer`. */
  async function ask(
    actor: Person,
    recipient: Person | string,
    key: string | null,
    ifMatch?: string,
  ): Promise<Response> {
    let call = request(app.getHttpServer())
      .post('/internal/v1/organization/ownership-transfer')
      .set('Authorization', await stack.bearer(actor.id, atelierNord))
      .set('X-Forwarded-For', '198.51.100.4')
      .send({
        memberId: typeof recipient === 'string' ? recipient : (memberIds.get(recipient.id) ?? ''),
      });
    if (key !== null) call = call.set('Idempotency-Key', key);
    if (ifMatch !== undefined) call = call.set('If-Match', ifMatch);
    return seen('post', '/internal/v1/organization/ownership-transfer', await call);
  }

  /** `GET /internal/v1/organization/ownership-transfer`. */
  async function read(actor: Person): Promise<Response> {
    return seen(
      'get',
      '/internal/v1/organization/ownership-transfer',
      await request(app.getHttpServer())
        .get('/internal/v1/organization/ownership-transfer')
        .set('Authorization', await stack.bearer(actor.id, atelierNord)),
    );
  }

  /** `DELETE /internal/v1/organization/ownership-transfer`. */
  async function cancel(actor: Person): Promise<Response> {
    return seen(
      'delete',
      '/internal/v1/organization/ownership-transfer',
      await request(app.getHttpServer())
        .delete('/internal/v1/organization/ownership-transfer')
        .set('Authorization', await stack.bearer(actor.id, atelierNord)),
    );
  }

  /** An answer of the proposed owner. */
  async function answer(
    actor: Person,
    transferId: string,
    verb: 'accept' | 'decline',
  ): Promise<Response> {
    const path = `/internal/v1/users/${actor.id}/ownership-transfers/${transferId}/${verb}`;
    return seen(
      'post',
      path,
      await request(app.getHttpServer())
        .post(path)
        .set('Authorization', await stack.bearer(actor.id, null))
        .send({}),
    );
  }

  /** `GET /internal/v1/users/{userId}/ownership-transfers`. */
  async function received(actor: Person, userId: string = actor.id): Promise<Response> {
    const path = `/internal/v1/users/${userId}/ownership-transfers`;
    return seen(
      'get',
      path,
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', await stack.bearer(actor.id, null)),
    );
  }

  /** Waits for the last event of a name to be the one expected. */
  async function lastEventMatches(name: string, expected: Record<string, unknown>): Promise<void> {
    await vi.waitFor(
      () => {
        expect(stack.lastEvent(name)).toMatchObject(expected);
      },
      { timeout: 15_000, interval: 250 },
    );
  }

  /** The role and version of a membership. */
  async function membership(person: Person): Promise<{ role: string; version: number }> {
    const rows = await stack.system<{ role: string; version: number }>(
      `select role, version from members where id = $1`,
      [memberIds.get(person.id)],
    );
    return rows[0] ?? { role: 'none', version: 0 };
  }

  beforeAll(async () => {
    vi.stubEnv('OWNERSHIP_TRANSFERS_ENABLED', 'true');
    stack = await ServiceStack.start('ownership-transfer');
    await stack.system(
      `insert into directory_users (user_id, name, name_key, email, email_verified)
       select (p->>'id')::uuid, p->>'name', lower(p->>'name'), p->>'email', true
       from jsonb_array_elements($1::jsonb) as p`,
      [JSON.stringify([camille, ines, hugo, nadia, lea])],
    );
    await stack.system(
      `insert into organizations
        (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, 'Atelier Nord', 'atelier nord', 'atelier-nord', 'fr', '6-20', 'other', $2)`,
      [atelierNord, camille.id],
    );
    await addMember(camille, 'owner');
    await addMember(ines, 'admin');
    await addMember(hugo, 'member');
    await addMember(nadia, 'guest');
    await addMember(lea, 'member');
    app = await stack.startApplication();
  }, 240_000);

  afterAll(async () => {
    await stack.stop();
  });

  let toInes: OwnershipTransfer;

  it('asks Inès for the owner only, after the key, the version and the recipient', async () => {
    expect((await ask(ines, hugo, null)).body).toMatchObject({
      status: 403,
      code: 'organization.role-forbidden',
    });
    expect((await ask(camille, ines, null)).body).toMatchObject({
      status: 400,
      code: 'request.invalid',
      details: { issues: [expect.objectContaining({ in: 'header', path: 'Idempotency-Key' })] },
    });
    expect((await ask(ines, hugo, 'ines-key')).body).toMatchObject({
      status: 403,
      code: 'organization.role-forbidden',
    });
    expect((await ask(camille, ines, 'stale-key', '"5"')).body).toMatchObject({
      status: 412,
      code: 'request.version-mismatch',
      details: { version: 1 },
    });
    expect((await ask(camille, newId(), 'unknown-key')).body).toMatchObject({
      status: 404,
      code: 'member.not-found',
    });
    expect((await ask(camille, nadia, 'guest-key')).body).toMatchObject({
      status: 422,
      code: 'ownership-transfer.recipient-ineligible',
      details: { role: 'guest' },
    });
    expect((await ask(camille, camille, 'owner-key')).body).toMatchObject({
      code: 'ownership-transfer.recipient-ineligible',
      details: { role: 'owner' },
    });

    const created = await ask(camille, ines, 'key-1', '"1"');

    expect(created.status).toBe(201);
    expect(created.headers.location).toBe('/internal/v1/organization/ownership-transfer');
    expect(created.headers['cache-control']).toBe('private, no-store');
    conforms(RequestOwnershipTransferInternalResponse, created);
    toInes = created.body as OwnershipTransfer;
    expect(toInes).toMatchObject({
      status: 'pending',
      from: { userId: camille.id, memberId: memberIds.get(camille.id), name: 'Camille Martin' },
      to: { userId: ines.id, memberId: memberIds.get(ines.id), name: 'Inès Robert' },
      answeredAt: null,
    });
    expect(Date.parse(toInes.expiresAt) - Date.parse(toInes.requestedAt)).toBe(7 * 86_400_000);
    await lastEventMatches('organization.ownership-transfer-requested.v1', {
      organizationId: atelierNord,
      actor: { type: 'user', id: camille.id },
      version: 1,
      transferId: toInes.id,
      requester: {
        userId: camille.id,
        memberId: memberIds.get(camille.id),
        name: 'Camille Martin',
      },
      recipient: { userId: ines.id, memberId: memberIds.get(ines.id), role: 'admin' },
      organization: { name: 'Atelier Nord' },
      expiresAt: toInes.expiresAt,
    });

    const replayed = await ask(camille, ines, 'key-1');
    expect(replayed.status).toBe(201);
    expect(replayed.body).toEqual(toInes);
    expect((await ask(camille, hugo, 'key-1')).body).toMatchObject({
      status: 422,
      code: 'idempotency.key-reused',
    });
    const current = await read(camille);
    conforms(GetOwnershipTransferInternalResponse, current);
    expect(current.body).toEqual(toInes);
    expect((await read(ines)).body).toMatchObject({ code: 'organization.role-forbidden' });
  });

  it('replaces the pending transfer, and answers a replay of it as superseded', async () => {
    const toHugo = await ask(camille, hugo, 'key-2');

    expect(toHugo.status).toBe(201);
    await lastEventMatches('organization.ownership-transfer-cancelled.v1', {
      version: 2,
      actor: { type: 'user', id: camille.id },
      transferId: toInes.id,
      recipientUserId: ines.id,
      reason: 'replaced',
    });
    expect((await ask(camille, ines, 'key-1')).body).toMatchObject({
      status: 409,
      code: 'ownership-transfer.replay-superseded',
      details: { transferId: toInes.id },
    });
    expect((await answer(ines, toInes.id, 'accept')).body).toMatchObject({
      status: 409,
      code: 'ownership-transfer.not-pending',
      details: { status: 'cancelled' },
    });

    const list = await received(hugo);
    conforms(ListReceivedOwnershipTransfersInternalResponse, list);
    expect(list.body).toEqual({
      items: [
        {
          id: (toHugo.body as OwnershipTransfer).id,
          organization: { id: atelierNord, name: 'Atelier Nord', slug: 'atelier-nord' },
          requestedBy: { userId: camille.id, name: 'Camille Martin' },
          expiresAt: (toHugo.body as OwnershipTransfer).expiresAt,
        },
      ],
      nextCursor: null,
    });
    expect((await received(ines)).body).toEqual({ items: [], nextCursor: null });
    expect((await received(ines, hugo.id)).body).toMatchObject({ code: 'user.not-found' });
  });

  it('lets Hugo decline once, which ends the pending transfer', async () => {
    const pending = (await read(camille)).body as OwnershipTransfer;

    expect((await answer(ines, pending.id, 'decline')).body).toMatchObject({
      status: 404,
      code: 'ownership-transfer.not-found',
    });
    expect((await answer(hugo, pending.id, 'decline')).status).toBe(204);
    await lastEventMatches('organization.ownership-transfer-cancelled.v1', {
      actor: { type: 'user', id: hugo.id },
      transferId: pending.id,
      recipientUserId: hugo.id,
      reason: 'declined',
    });
    expect((await answer(hugo, pending.id, 'decline')).body).toMatchObject({
      status: 409,
      code: 'ownership-transfer.not-pending',
      details: { status: 'declined' },
    });
    expect((await read(camille)).body).toMatchObject({
      status: 404,
      code: 'ownership-transfer.not-found',
    });
    expect((await cancel(camille)).status).toBe(204);
  });

  it('cancels the transfer of a recipient who becomes a guest', async () => {
    const toLea = (await ask(camille, lea, 'key-3')).body as OwnershipTransfer;

    const demoted = await request(app.getHttpServer())
      .patch(`/internal/v1/members/${memberIds.get(lea.id) ?? ''}`)
      .set('Authorization', await stack.bearer(ines.id, atelierNord))
      .send({ role: 'guest' });

    expect(demoted.status).toBe(200);
    await lastEventMatches('organization.ownership-transfer-cancelled.v1', {
      actor: { type: 'user', id: ines.id },
      transferId: toLea.id,
      reason: 'recipient-ineligible',
    });
    expect((await read(camille)).body).toMatchObject({ code: 'ownership-transfer.not-found' });
  });

  it('refuses an account reserved for deletion as if the transfer did not exist', async () => {
    const toInesAgain = (await ask(camille, ines, 'key-4')).body as OwnershipTransfer;
    await stack.system(`update directory_users set deletion_attempt_id = $2 where user_id = $1`, [
      ines.id,
      newId(),
    ]);

    expect((await answer(ines, toInesAgain.id, 'accept')).body).toMatchObject({
      status: 404,
      code: 'ownership-transfer.not-found',
    });
    await stack.system(`update directory_users set deletion_attempt_id = null where user_id = $1`, [
      ines.id,
    ]);
    toInes = toInesAgain;
  });

  it('makes Inès the owner and Camille an admin, with ownership-transferred.v1 only', async () => {
    const roleChangedBefore = stack.lastEvent('member.role-changed.v1');
    const before = { camille: await membership(camille), ines: await membership(ines) };

    const accepted = await answer(ines, toInes.id, 'accept');

    expect(accepted.status).toBe(200);
    conforms(AcceptOwnershipTransferInternalResponse, accepted);
    expect(accepted.body).toMatchObject({ id: toInes.id, status: 'accepted' });
    expect((accepted.body as OwnershipTransfer).answeredAt).not.toBeNull();
    expect(await membership(ines)).toEqual({ role: 'owner', version: before.ines.version + 1 });
    expect(await membership(camille)).toEqual({
      role: 'admin',
      version: before.camille.version + 1,
    });
    const organizations = await stack.system<{ owner_user_id: string; version: number }>(
      `select owner_user_id, version from organizations where id = $1`,
      [atelierNord],
    );
    expect(organizations[0]).toEqual({ owner_user_id: ines.id, version: 2 });
    await lastEventMatches('organization.ownership-transferred.v1', {
      organizationId: atelierNord,
      actor: { type: 'user', id: ines.id },
      version: 2,
      transferId: toInes.id,
      newOwner: {
        memberId: memberIds.get(ines.id),
        userId: ines.id,
        role: 'owner',
        previousRole: 'admin',
        membershipVersion: before.ines.version + 1,
      },
      previousOwner: {
        memberId: memberIds.get(camille.id),
        userId: camille.id,
        role: 'admin',
        previousRole: 'owner',
        membershipVersion: before.camille.version + 1,
      },
    });
    expect(stack.lastEvent('member.role-changed.v1')).toEqual(roleChangedBefore);
    const audit = await stack.system<{ action: string; details: Record<string, unknown> }>(
      `select action, details from audit_entries
       where organization_id = $1 and action = 'organization.ownership-transferred'`,
      [atelierNord],
    );
    expect(audit).toEqual([
      {
        action: 'organization.ownership-transferred',
        details: { previousOwnerUserId: camille.id, previousOwnerName: 'Camille Martin' },
      },
    ]);
    expect((await read(camille)).body).toMatchObject({ code: 'organization.role-forbidden' });
  });

  it('reads an expired transfer as expired, refuses its answer and lets a new one replace it', async () => {
    const toHugo = (await ask(ines, hugo, 'ines-key-1')).body as OwnershipTransfer;
    await stack.system(
      `update ownership_transfers set expires_at = now() - interval '1 second' where id = $1`,
      [toHugo.id],
    );
    const cancelledBefore = stack.lastEvent('organization.ownership-transfer-cancelled.v1');

    expect((await read(ines)).body).toMatchObject({ id: toHugo.id, status: 'expired' });
    expect((await answer(hugo, toHugo.id, 'accept')).body).toMatchObject({
      status: 409,
      code: 'ownership-transfer.not-pending',
      details: { status: 'expired' },
    });
    expect((await received(hugo)).body).toEqual({ items: [], nextCursor: null });
    expect((await ask(ines, camille, 'ines-key-2')).status).toBe(201);
    const stored = await stack.system<{ status: string }>(
      `select status from ownership_transfers where id = $1`,
      [toHugo.id],
    );
    expect(stored[0]?.status).toBe('expired');
    expect(stack.lastEvent('organization.ownership-transfer-cancelled.v1')).toEqual(
      cancelledBefore,
    );
    expect((await cancel(ines)).status).toBe(204);
  });

  it('refuses an acceptance that waited on the organization until the transfer expired', async () => {
    const toCamille = (await ask(ines, camille, 'ines-key-4')).body as OwnershipTransfer;
    const holder = new pg.Client({
      connectionString: (stack.migrator.options as { connectionString: string }).connectionString,
    });
    await holder.connect();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.system_access', 'on', true)`);
      await holder.query(`select id from organizations where id = $1 for update`, [atelierNord]);
      await holder.query(
        `update ownership_transfers set expires_at = clock_timestamp() + interval '1 second'
         where id = $1`,
        [toCamille.id],
      );
      const acceptance = answer(camille, toCamille.id, 'accept');
      await vi.waitFor(async () => {
        const waits = await stack.system<{ count: string }>(
          `select count(distinct pid) from pg_locks where not granted`,
        );
        expect(Number(waits[0]?.count)).toBe(1);
      });
      await holder.query('select pg_sleep(1.5)');
      await holder.query('commit');

      expect((await acceptance).body).toMatchObject({
        status: 409,
        code: 'ownership-transfer.not-pending',
        details: { status: 'expired' },
      });
    } finally {
      await holder.end();
    }
    expect(await membership(camille)).toMatchObject({ role: 'admin' });
  });

  it('refuses a transfer whose recipient a release without transfers demoted and restored', async () => {
    const toCamille = (await ask(ines, camille, 'ines-key-5')).body as OwnershipTransfer;
    // As a release that neither cancels nor follows transfers would: guest, then admin again.
    for (const role of ['guest', 'admin']) {
      await stack.system(`update members set role = $2, version = version + 1 where id = $1`, [
        memberIds.get(camille.id),
        role,
      ]);
    }

    expect((await answer(camille, toCamille.id, 'accept')).body).toMatchObject({
      status: 409,
      code: 'ownership-transfer.not-pending',
      details: { status: 'cancelled' },
    });
    await lastEventMatches('organization.ownership-transfer-cancelled.v1', {
      actor: { type: 'system', id: 'organization-service' },
      transferId: toCamille.id,
      reason: 'recipient-ineligible',
    });
    expect(await membership(camille)).toMatchObject({ role: 'admin' });
    expect((await read(ines)).body).toMatchObject({ code: 'ownership-transfer.not-found' });
  });

  it('refuses a transfer whose owner membership changed since the request', async () => {
    const toCamille = (await ask(ines, camille, 'ines-key-6')).body as OwnershipTransfer;
    await stack.system(`update members set version = version + 1 where id = $1`, [
      memberIds.get(ines.id),
    ]);

    expect((await answer(camille, toCamille.id, 'accept')).body).toMatchObject({
      status: 409,
      code: 'ownership-transfer.not-pending',
      details: { status: 'cancelled' },
    });
    expect(await membership(ines)).toMatchObject({ role: 'owner' });
  });

  it('follows a role change this release makes, and waits for a logo write without deadlock', async () => {
    const toCamille = (await ask(ines, camille, 'ines-key-7')).body as OwnershipTransfer;
    const changed = await request(app.getHttpServer())
      .patch(`/internal/v1/members/${memberIds.get(camille.id) ?? ''}`)
      .set('Authorization', await stack.bearer(ines.id, atelierNord))
      .send({ role: 'member' });
    expect(changed.status).toBe(200);
    const holder = new pg.Client({
      connectionString: (stack.migrator.options as { connectionString: string }).connectionString,
    });
    await holder.connect();
    try {
      // The locks of a logo write by the owner: its membership, then the organization.
      await holder.query('begin');
      await holder.query(`select set_config('app.system_access', 'on', true)`);
      await holder.query(`select id from members where id = $1 for update`, [
        memberIds.get(ines.id),
      ]);
      const acceptance = answer(camille, toCamille.id, 'accept');
      await vi.waitFor(async () => {
        const waits = await stack.system<{ count: string }>(
          `select count(distinct pid) from pg_locks where not granted`,
        );
        expect(Number(waits[0]?.count)).toBe(1);
      });
      await holder.query(`select id from organizations where id = $1 for update`, [atelierNord]);
      await holder.query('commit');

      const accepted = await acceptance;
      expect(accepted.status).toBe(200);
      expect(accepted.body).toMatchObject({ id: toCamille.id, status: 'accepted' });
    } finally {
      await holder.end();
    }
    expect(await membership(camille)).toMatchObject({ role: 'owner' });
    expect(await membership(ines)).toMatchObject({ role: 'admin' });
    await lastEventMatches('organization.ownership-transferred.v1', {
      transferId: toCamille.id,
      newOwner: { userId: camille.id, previousRole: 'member' },
      previousOwner: { userId: ines.id, role: 'admin' },
    });
  });

  it('cancels, never revives, an offer whose recipient a release without transfers demoted', async () => {
    const toInes = (await ask(camille, ines, 'camille-key-1')).body as OwnershipTransfer;
    await stack.system(`update members set role = 'guest', version = version + 1 where id = $1`, [
      memberIds.get(ines.id),
    ]);

    const promoted = await request(app.getHttpServer())
      .patch(`/internal/v1/members/${memberIds.get(ines.id) ?? ''}`)
      .set('Authorization', await stack.bearer(camille.id, atelierNord))
      .send({ role: 'admin' });

    expect(promoted.status).toBe(200);
    await lastEventMatches('organization.ownership-transfer-cancelled.v1', {
      actor: { type: 'user', id: camille.id },
      transferId: toInes.id,
      reason: 'recipient-ineligible',
    });
    expect((await answer(ines, toInes.id, 'accept')).body).toMatchObject({
      status: 409,
      code: 'ownership-transfer.not-pending',
      details: { status: 'cancelled' },
    });
  });

  it('judges If-Match on the version a concurrent profile update commits', async () => {
    const before = await stack.system<{ version: number }>(
      `select version from organizations where id = $1`,
      [atelierNord],
    );
    const version: number = before[0]?.version ?? 0;
    const holder = new pg.Client({
      connectionString: (stack.migrator.options as { connectionString: string }).connectionString,
    });
    await holder.connect();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.system_access', 'on', true)`);
      await holder.query(`select id from organizations where id = $1 for update`, [atelierNord]);
      await holder.query(`update organizations set version = version + 1 where id = $1`, [
        atelierNord,
      ]);
      const requested = ask(camille, ines, 'camille-key-2', `"${String(version)}"`);
      await vi.waitFor(async () => {
        const waits = await stack.system<{ count: string }>(
          `select count(distinct pid) from pg_locks where not granted`,
        );
        expect(Number(waits[0]?.count)).toBe(1);
      });
      await holder.query('commit');

      expect((await requested).body).toMatchObject({
        status: 412,
        code: 'request.version-mismatch',
        details: { version: version + 1 },
      });
    } finally {
      await holder.end();
    }
    expect((await read(camille)).body).toMatchObject({ code: 'ownership-transfer.not-found' });
  });

  it('judges the owner before answering a held key as in progress', async () => {
    const keyLock = (actor: Person, key: string): string =>
      [
        'request-replay',
        atelierNord,
        actor.id,
        'ownership-transfer.request',
        createHash('sha256').update(key, 'utf8').digest('hex'),
      ].join(':');
    const holder = new pg.Client({
      connectionString: (stack.migrator.options as { connectionString: string }).connectionString,
    });
    await holder.connect();
    try {
      for (const [actor, key] of [
        [ines, 'held-key'],
        [camille, 'camille-key-3'],
      ] as const) {
        await holder.query(`select pg_advisory_lock(hashtextextended($1, 0))`, [
          keyLock(actor, key),
        ]);
      }

      expect((await ask(ines, hugo, 'held-key')).body).toMatchObject({
        status: 403,
        code: 'organization.role-forbidden',
      });
      expect((await ask(camille, hugo, 'camille-key-3')).body).toMatchObject({
        status: 409,
        code: 'idempotency.request-in-progress',
      });
    } finally {
      await holder.end();
    }
  });

  it('cancels the transfer to an account deleted by identity-service, from the system', async () => {
    const toHugo = (await ask(camille, hugo, 'camille-key-9')).body as OwnershipTransfer;

    stack.publish(
      'user.deleted.v1',
      identityEvents['user.deleted.v1'].parse({
        id: newId(),
        occurredAt: new Date().toISOString(),
        organizationId: null,
        actor: { type: 'system', id: 'identity-service' },
        version: 10,
        userId: hugo.id,
      }),
    );

    await lastEventMatches('organization.ownership-transfer-cancelled.v1', {
      actor: { type: 'system', id: 'organization-service' },
      transferId: toHugo.id,
      recipientUserId: hugo.id,
      reason: 'recipient-ineligible',
    });
  });

  it('answers only the codes the contract declares', () => {
    const declared: DeclaredErrors = DeclaredErrors.load();

    expect(errors.length).toBeGreaterThan(10);
    expect(errors.filter((error) => !declared.declares(error))).toEqual([]);
  });
});
