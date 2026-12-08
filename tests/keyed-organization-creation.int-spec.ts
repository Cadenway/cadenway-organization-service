import { createHash } from 'node:crypto';

import type { OrganizationCreated } from '@cadenway/contracts/types/internal/organization-service';
import { runWithOrganizationContext } from '@cadenway/nest-common';
import type { OrganizationContext } from '@cadenway/nest-common';
import { TenantTransactionRunner } from '@cadenway/nest-common/database';
import { JobScheduler } from '@cadenway/nest-jobs/runtime';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import request from 'supertest';
import type { Response, Test } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { PURGE_ORGANIZATION_CREATION_REPLAYS_QUEUE } from '../src/config/job-queues.js';
import { KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS } from '../src/modules/organizations/domain/policies/organizations/keyed-organization-creation.policy.js';
import { PurgeOrganizationCreationReplays } from '../src/modules/organizations/application/use-cases/commands/organizations/purge-organization-creation-replays/purge-organization-creation-replays.use-case.js';
import { DeclaredErrors } from './support/declared-errors.js';
import type { SeenError } from './support/declared-errors.js';
import { newId, ServiceStack } from './support/service-stack.js';

// A replay record budget of 3 keyed creations per user instead of 100, injected through the
// constant `CreateOrganizationKeyed` takes by default, so the budget is reached without 100 rows.
vi.mock(
  '../src/modules/organizations/domain/policies/organizations/keyed-organization-creation-budget.policy.js',
  async (importOriginal: () => Promise<Record<string, unknown>>) => ({
    ...(await importOriginal()),
    KEYED_ORGANIZATION_CREATION_BUDGET: 3,
  }),
);

// The keyed creation of organizations (`POST /internal/v1/organization-creations`,
// `createOrganizationKeyedInternal` of `@cadenway/contracts` 0.68.0), on real PostgreSQL and NATS.
// Each test signs up an account of its own, so its keys, its budget and its sender allowance are
// its own.

/** The route under test. */
const KEYED = '/internal/v1/organization-creations';

/** One minute, in milliseconds. */
const MINUTE = 60_000;

/** An account of identity-service. */
interface Account {
  readonly id: string;
  readonly email: string;
}

/**
 * A UUIDv7 carrying an instant, as a client generates one, unique per call.
 *
 * @param instant - The instant of the key, in epoch milliseconds.
 * @returns The key.
 */
function keyAt(instant: number = Date.now()): string {
  const hex: string = Math.floor(instant).toString(16).padStart(12, '0');
  const random: string = newId().replaceAll('-', '').slice(-15);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${random.slice(0, 3)}-a${random.slice(3, 6)}-${random.slice(6, 15)}000`;
}

/**
 * The SHA-256 digest, in hexadecimal, a key is stored under.
 *
 * @param value - The key.
 * @returns The digest.
 */
function digestOf(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

describe('keyed creation of organizations', () => {
  let stack: ServiceStack;
  let app: NestExpressApplication;
  let people = 0;

  /** Every client error the route answered, checked against the contract at the end. */
  const errors: SeenError[] = [];

  /**
   * Signs up an account of its own for a test, verified, in the directory of the service.
   *
   * @returns The account.
   */
  async function account(): Promise<Account> {
    people += 1;
    const person: Account = {
      id: newId(),
      email: `camille.martin.${String(people)}@ateliernord.fr`,
    };
    await stack.system(
      `insert into directory_users (user_id, name, email, email_verified, email_version)
       values ($1, 'Camille Martin', $2, true, 1)`,
      [person.id, person.email],
    );
    stack.verifiedEmails.set(person.id, 1, person.email);
    return person;
  }

  /**
   * Sends a keyed creation as the gateway would.
   *
   * @param actor - The account, or `null` for no token at all.
   * @param key - The `Idempotency-Key`, or `null` for none.
   * @param body - The creation form.
   * @param bearer - Another `Authorization`, such as an anonymous token.
   * @returns The response.
   */
  async function create(
    actor: Account | null,
    key: string | null,
    body: Readonly<Record<string, unknown>>,
    bearer?: string,
  ): Promise<Response> {
    let pending: Test = request(app.getHttpServer()).post(KEYED);
    const authorization: string | undefined =
      bearer ?? (actor === null ? undefined : await stack.bearer(actor.id, null));
    if (authorization !== undefined) {
      pending = pending.set('Authorization', authorization);
    }
    if (key !== null) {
      pending = pending.set('Idempotency-Key', key);
    }
    const response: Response = await pending.send(body);
    const code: unknown = (response.body as { code?: unknown } | undefined)?.code;
    if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 401 &&
      response.status !== 403 &&
      typeof code === 'string'
    ) {
      errors.push({ method: 'post', path: KEYED, status: response.status, code });
    }
    return response;
  }

  /**
   * The `Idempotency-Key-Status` of a response.
   *
   * @param response - The response.
   * @returns The header, or `undefined` without it.
   */
  function keyStatusOf(response: Response): string | undefined {
    return response.headers['idempotency-key-status'];
  }

  /**
   * The rows of the keyed creations of an account.
   *
   * @param actor - The account.
   * @returns Its rows, oldest first.
   */
  function rowsOf(
    actor: Account,
  ): Promise<{ readonly state: string; readonly key_digest: string; readonly expires_at: Date }[]> {
    return stack.system(
      `select state, key_digest, expires_at from organization_creation_replays
       where actor_user_id = $1 order by created_at`,
      [actor.id],
    );
  }

  /**
   * The organizations an account owns.
   *
   * @param actor - The account.
   * @returns Their names.
   */
  async function ownedBy(actor: Account): Promise<string[]> {
    const rows = await stack.system<{ name: string }>(
      'select name from organizations where owner_user_id = $1 order by name',
      [actor.id],
    );
    return rows.map((row) => row.name);
  }

  /**
   * Records invitation emails of a sender, as earlier batches would have sent them.
   *
   * @param actor - The sender.
   * @param count - How many.
   * @param hoursAgo - How long ago they went out.
   */
  async function sent(actor: Account, count: number, hoursAgo: number): Promise<void> {
    const client: pg.PoolClient = await stack.migrator.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.invitation_sender_id', $1::uuid::text, true)`, [
        actor.id,
      ]);
      await client.query(
        `insert into invitation_sender_emails (sender_id, sent_at)
         select $1, now() - make_interval(hours => $3) from generate_series(1, $2)`,
        [actor.id, count, hoursAgo],
      );
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    stack = await ServiceStack.start('keyed-organization-creation');
    app = await stack.startApplication();
    // The purge runs on no schedule here: the tests read the rows they wrote.
    await app
      .get(JobScheduler)
      .unschedule(PURGE_ORGANIZATION_CREATION_REPLAYS_QUEUE, { key: 'every-ten-minutes' });
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('creates once, records the answer for 24 hours from its commit and replays it', async () => {
    const camille: Account = await account();
    const key: string = keyAt();
    const form = { name: 'Atelier Nord Replay', inviteEmails: ['ines.robert@ateliernord.fr'] };

    const before: number = Date.now();
    const created: Response = await create(camille, key, form);
    const after: number = Date.now();
    const replayed: Response = await create(camille, key.toUpperCase(), form);

    expect(created.status).toBe(201);
    expect(keyStatusOf(created)).toBe('recorded');
    expect(created.headers.location).toBe('/internal/v1/organization');
    expect(created.headers.etag).toBe('"1"');
    expect((created.body as OrganizationCreated).invitations).toMatchObject([
      { email: 'ines.robert@ateliernord.fr', outcome: 'invited' },
    ]);
    expect(replayed.status).toBe(201);
    expect(keyStatusOf(replayed)).toBe('replayed');
    expect(replayed.body).toEqual(created.body);
    expect(replayed.headers.etag).toBe('"1"');
    expect(await ownedBy(camille)).toEqual(['Atelier Nord Replay']);
    const rows = await rowsOf(camille);
    expect(rows).toMatchObject([{ state: 'committed', key_digest: digestOf(key) }]);
    // 24 hours from the end of the lease, which follows the commit.
    const expiry: number = rows[0]?.expires_at.getTime() ?? 0;
    expect(expiry).toBeGreaterThanOrEqual(before + 24 * 60 * MINUTE);
    expect(expiry).toBeLessThanOrEqual(after + 24 * 60 * MINUTE + 30_000 + 1_000);
  });

  it('refuses another body under a recorded key without recording it', async () => {
    const camille: Account = await account();
    const key: string = keyAt();
    await create(camille, key, { name: 'Atelier Nord Reuse' });

    const reused: Response = await create(camille, key, { name: 'Atelier Sud Reuse' });

    expect(reused.status).toBe(422);
    expect(reused.body).toMatchObject({ code: 'idempotency.key-reused' });
    expect(keyStatusOf(reused)).toBe('refused');
    expect(await ownedBy(camille)).toEqual(['Atelier Nord Reuse']);
    expect(await rowsOf(camille)).toHaveLength(1);
  });

  it('creates one organization for two parallel requests of one key, the other answered 409', async () => {
    const camille: Account = await account();
    const key: string = keyAt();
    const name = 'Atelier Nord Parallele';
    // Holds the creation in its transaction long enough for the second request to arrive.
    await stack.system(
      `create function slow_organization_creation() returns trigger language plpgsql as $$
       begin
         if new.name = '${name}' then perform pg_sleep(1.5); end if;
         return new;
       end; $$`,
    );
    await stack.system(
      `create trigger slow_organization_creation before insert on organizations
       for each row execute function slow_organization_creation()`,
    );
    try {
      const responses: Response[] = await Promise.all([
        create(camille, key, { name }),
        create(camille, key, { name }),
      ]);
      const answers = responses
        .map((response) => ({
          status: response.status,
          code: (response.body as { code?: string }).code ?? null,
          keyStatus: keyStatusOf(response),
        }))
        .sort((left, right) => left.status - right.status);

      expect(answers).toEqual([
        { status: 201, code: null, keyStatus: 'recorded' },
        { status: 409, code: 'idempotency.request-in-progress', keyStatus: 'refused' },
      ]);
      expect(await ownedBy(camille)).toEqual([name]);
    } finally {
      await stack.system('drop trigger slow_organization_creation on organizations');
      await stack.system('drop function slow_organization_creation()');
    }
  });

  it('answers 409 to a key whose creation still runs, whatever its body', async () => {
    const camille: Account = await account();
    const key: string = keyAt();
    await stack.system(
      `insert into organization_creation_replays
         (actor_user_id, key_digest, request_digest, state, lease_id, expires_at)
       values ($1, $2, $3, 'reserved', uuidv7(), clock_timestamp() + interval '30 seconds')`,
      [camille.id, digestOf(key), digestOf('another form')],
    );

    for (const name of ['Atelier Nord Running', 'Atelier Sud Running']) {
      const running: Response = await create(camille, key, { name });
      expect(running.status).toBe(409);
      expect(running.body).toMatchObject({ code: 'idempotency.request-in-progress' });
      expect(keyStatusOf(running)).toBe('refused');
    }
    expect(await ownedBy(camille)).toEqual([]);
  });

  it('accepts a fresh key within one hour before and five minutes after the request, and refuses it beyond', async () => {
    const camille: Account = await account();
    const now: number = Date.now();

    const hourAgo: Response = await create(camille, keyAt(now - 60 * MINUTE + 10_000), {
      name: 'Atelier Nord Hour',
    });
    const ahead: Response = await create(camille, keyAt(now + 5 * MINUTE - 10_000), {
      name: 'Atelier Nord Ahead',
    });
    const stale: Response = await create(camille, keyAt(now - 60 * MINUTE - 10_000), {
      name: 'Atelier Nord Stale',
    });
    const early: Response = await create(camille, keyAt(now + 5 * MINUTE + 10_000), {
      name: 'Atelier Nord Early',
    });

    expect([hourAgo.status, ahead.status]).toEqual([201, 201]);
    for (const refused of [stale, early]) {
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ code: 'idempotency.key-expired' });
      expect(keyStatusOf(refused)).toBe('refused');
    }
    expect(await ownedBy(camille)).toEqual(['Atelier Nord Ahead', 'Atelier Nord Hour']);
    expect(await rowsOf(camille)).toHaveLength(2);
  });

  it('refuses a fresh key once the budget is full, while recorded and reserved keys are still answered', async () => {
    const camille: Account = await account();
    const recorded: string = keyAt();
    const first: Response = await create(camille, recorded, { name: 'Atelier Nord Budget 1' });
    await create(camille, keyAt(), { name: 'Atelier Nord Budget 2' });
    const running: string = keyAt();
    await stack.system(
      `insert into organization_creation_replays
         (actor_user_id, key_digest, request_digest, state, lease_id, expires_at)
       values ($1, $2, $3, 'reserved', uuidv7(), clock_timestamp() + interval '30 seconds')`,
      [camille.id, digestOf(running), digestOf('running form')],
    );
    const [oldest] = await stack.system<{ epoch: number }>(
      `select ceil(extract(epoch from min(expires_at)) * 1000)::float8 as epoch
       from organization_creation_replays where actor_user_id = $1 and state = 'committed'`,
      [camille.id],
    );

    const full: Response = await create(camille, keyAt(), { name: 'Atelier Nord Budget 3' });
    const replayed: Response = await create(camille, recorded, { name: 'Atelier Nord Budget 1' });
    const inProgress: Response = await create(camille, running, { name: 'Atelier Nord Budget 4' });

    expect(full.status).toBe(429);
    expect(full.body).toMatchObject({ code: 'organization.keyed-creation-limit-reached' });
    expect(keyStatusOf(full)).toBe('refused');
    const nextAvailableAt: string = (full.body as { details: { nextAvailableAt: string } }).details
      .nextAvailableAt;
    // Two records and one running creation fill three places: the oldest record frees one.
    expect(nextAvailableAt).toBe(new Date(oldest?.epoch ?? 0).toISOString());
    const retryAfter = Number(full.headers['retry-after']);
    const expected: number = Math.ceil((Date.parse(nextAvailableAt) - Date.now()) / 1000);
    expect(retryAfter).toBeGreaterThanOrEqual(expected);
    expect(retryAfter).toBeLessThanOrEqual(expected + 2);
    expect(replayed.status).toBe(201);
    expect(replayed.body).toEqual(first.body);
    expect(keyStatusOf(replayed)).toBe('replayed');
    expect(inProgress.status).toBe(409);
    expect(await rowsOf(camille)).toHaveLength(3);
  });

  it('records a taken address and gives the delayed original the same refusal', async () => {
    const camille: Account = await account();
    const lucie: Account = await account();
    await create(lucie, keyAt(), { name: 'Atelier Nord Taken', slug: 'atelier-nord-taken' });
    const key: string = keyAt();
    const form = { name: 'Atelier Nord Taken', slug: 'atelier-nord-taken' };

    const retry: Response = await create(camille, key, form);
    // The address frees up before the original, delayed in the network, arrives.
    await stack.system(`update organizations set slug = 'atelier-nord-moved' where slug = $1`, [
      'atelier-nord-taken',
    ]);
    const original: Response = await create(camille, key, form);

    expect(retry.status).toBe(409);
    expect(retry.body).toMatchObject({
      code: 'organization.slug-taken',
    });
    expect(keyStatusOf(retry)).toBe('refused');
    expect(original.status).toBe(409);
    expect(original.body).toEqual(retry.body);
    expect(keyStatusOf(original)).toBe('replayed');
    expect(await ownedBy(camille)).toEqual([]);
    expect(await rowsOf(camille)).toMatchObject([{ state: 'committed' }]);
  });

  it('records and replays the refusals of an unknown account and of a reserved address', async () => {
    const stranger: Account = { id: newId(), email: 'inconnu@exemple.fr' };
    const camille: Account = await account();
    const unknownKey: string = keyAt();
    const reservedKey: string = keyAt();

    const unknown: Response[] = [
      await create(stranger, unknownKey, { name: 'Atelier Inconnu' }),
      await create(stranger, unknownKey, { name: 'Atelier Inconnu' }),
    ];
    const reserved: Response[] = [
      await create(camille, reservedKey, { name: 'Atelier Nord', slug: 'login' }),
      await create(camille, reservedKey, { name: 'Atelier Nord', slug: 'login' }),
    ];

    expect(unknown.map((response) => [response.status, keyStatusOf(response)])).toEqual([
      [404, 'refused'],
      [404, 'replayed'],
    ]);
    expect(unknown[1]?.body).toMatchObject({ code: 'user.not-synchronized' });
    expect(reserved.map((response) => [response.status, keyStatusOf(response)])).toEqual([
      [422, 'refused'],
      [422, 'replayed'],
    ]);
    expect(reserved[1]?.body).toMatchObject({ code: 'organization.slug-reserved' });
  });

  it('replays a daily limit with its next available instant and a Retry-After computed anew', async () => {
    const camille: Account = await account();
    await sent(camille, 100, 23);
    const key: string = keyAt();
    const form = { name: 'Atelier Nord Limit', inviteEmails: ['ines.robert@ateliernord.fr'] };

    const limited: Response = await create(camille, key, form);
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    const replayed: Response = await create(camille, key, form);

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'invitation.daily-limit-reached' });
    expect(keyStatusOf(limited)).toBe('refused');
    expect(replayed.status).toBe(429);
    expect(replayed.body).toEqual(limited.body);
    expect(keyStatusOf(replayed)).toBe('replayed');
    const nextAvailableAt: number = Date.parse(
      (replayed.body as { details: { nextAvailableAt: string } }).details.nextAvailableAt,
    );
    const expected: number = Math.ceil((nextAvailableAt - Date.now()) / 1000);
    const first = Number(limited.headers['retry-after']);
    const second = Number(replayed.headers['retry-after']);
    expect(second).toBeGreaterThanOrEqual(expected);
    expect(second).toBeLessThanOrEqual(expected + 2);
    expect(second).toBeLessThanOrEqual(first - 2);
    expect(await ownedBy(camille)).toEqual([]);
  });

  it('records nothing for a creation that fails, answering without a key status', async () => {
    const camille: Account = await account();
    const key: string = keyAt();
    await stack.system(
      `create function fail_organization_creation_record() returns trigger language plpgsql as $$
       begin
         if new.actor_user_id = '${camille.id}'::uuid then
           raise exception 'The record cannot be written.' using errcode = 'XX000';
         end if;
         return new;
       end; $$`,
    );
    await stack.system(
      `create trigger fail_organization_creation_record
       before update on organization_creation_replays
       for each row when (new.state = 'committed') execute function fail_organization_creation_record()`,
    );
    let failed: Response;
    try {
      failed = await create(camille, key, {
        name: 'Atelier Nord Failure',
        inviteEmails: ['ines.robert@ateliernord.fr'],
      });
    } finally {
      await stack.system(
        'drop trigger fail_organization_creation_record on organization_creation_replays',
      );
      await stack.system('drop function fail_organization_creation_record()');
    }

    expect(failed.status).toBe(500);
    expect(keyStatusOf(failed)).toBeUndefined();
    expect(await ownedBy(camille)).toEqual([]);
    expect(await rowsOf(camille)).toEqual([]);
    const [events] = await stack.system<{ count: number }>(
      `select count(*)::int as count from outbox_events
       where event_name = 'organization.created.v1' and payload->>'name' = 'Atelier Nord Failure'`,
    );
    expect(events?.count).toBe(0);
    // The key runs again at once.
    const retried: Response = await create(camille, key, {
      name: 'Atelier Nord Failure',
      inviteEmails: ['ines.robert@ateliernord.fr'],
    });
    expect(retried.status).toBe(201);
    expect(keyStatusOf(retried)).toBe('recorded');
  });

  it('sets no key status on the answers of the guard and of validation', async () => {
    const camille: Account = await account();
    const form = { name: 'Atelier Nord Guard' };

    const responses: Response[] = [
      await create(null, keyAt(), form),
      await create(null, keyAt(), form, await stack.anonymousBearer()),
      await create(camille, null, form),
      await create(camille, '0193b4f2-1c3a-4a3c-9e1f-4b5d6a7c8e90', form),
      await create(camille, keyAt(), { name: '' }),
      await create(camille, keyAt(), { name: 'Atelier Nord Guard', teamSize: 'huge' }),
    ];

    expect(responses.map((response) => response.status)).toEqual([401, 403, 400, 400, 400, 400]);
    for (const response of responses) {
      expect(keyStatusOf(response)).toBeUndefined();
    }
    expect(responses[3]?.body).toMatchObject({ code: 'request.invalid' });
    expect(await rowsOf(camille)).toEqual([]);
  });

  it('purges the records past their 24 hours and the reservations past their lease, nothing else', async () => {
    const camille: Account = await account();
    const live: string = keyAt();
    await create(camille, live, { name: 'Atelier Nord Purge' });
    const insert = (
      key: string,
      state: 'reserved' | 'committed',
      seconds: number,
    ): Promise<unknown[]> =>
      stack.system(
        `insert into organization_creation_replays
           (actor_user_id, key_digest, request_digest, state, lease_id, answer, expires_at)
         values ($1, $2, $3, $4, case when $4 = 'reserved' then uuidv7() end,
                 case when $4 = 'committed' then '{"kind":"refused","refusal":{"reason":"slug-taken","slug":"x"}}'::jsonb end,
                 clock_timestamp() + make_interval(secs => $5))`,
        [camille.id, digestOf(key), digestOf(key), state, seconds],
      );
    await insert('expired-record', 'committed', -1);
    await insert('expired-reservation', 'reserved', -1);
    await insert('running-reservation', 'reserved', 30);

    const deleted: number = await app
      .get(PurgeOrganizationCreationReplays)
      .execute(new AbortController().signal);

    expect(deleted).toBeGreaterThanOrEqual(2);
    expect((await rowsOf(camille)).map((row) => row.key_digest).sort()).toEqual(
      [digestOf(live), digestOf('running-reservation')].sort(),
    );
  });

  it('refuses at COMMIT a record written within the commit margin of its lease, only when enforced', async () => {
    const camille: Account = await account();
    const margin: number = KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS / 1000;
    /**
     * Records a reservation whose lease ends in `seconds`, enforced or not, and commits.
     *
     * @param key - The key.
     * @param seconds - Seconds left on the lease.
     * @param enforced - Whether the transaction opts into the check.
     * @returns The error of the COMMIT, or `null`.
     */
    const record = async (key: string, seconds: number, enforced: boolean): Promise<unknown> => {
      await stack.system(
        `insert into organization_creation_replays
           (actor_user_id, key_digest, request_digest, state, lease_id, expires_at)
         values ($1, $2, $2, 'reserved', uuidv7(), clock_timestamp() + make_interval(secs => $3))`,
        [camille.id, digestOf(key), seconds],
      );
      const client: pg.PoolClient = await stack.migrator.connect();
      try {
        await client.query('begin');
        // The forced policy admits only system transactions, as the keyed creation runs in.
        await client.query(`select set_config('app.system_access', 'on', true)`);
        await client.query(
          `select set_config('cadenway.organization_creation_lease_enforced', $1, true)`,
          [enforced ? 'on' : 'off'],
        );
        await client.query(
          `update organization_creation_replays
           set state = 'committed', lease_id = null, answer = '{"kind":"refused"}'::jsonb
           where actor_user_id = $1 and key_digest = $2`,
          [camille.id, digestOf(key)],
        );
        await client.query('commit');
        return null;
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        return error;
      } finally {
        client.release();
      }
    };

    expect(await record('late', margin - 1, true)).toMatchObject({
      code: 'P0001',
      constraint: 'organization_creation_replays_record_within_lease',
    });
    expect(await record('in-time', margin + 10, true)).toBeNull();
    expect(await record('not-enforced', margin - 1, false)).toBeNull();
    expect((await rowsOf(camille)).map((row) => [row.key_digest, row.state]).sort()).toEqual(
      [
        [digestOf('in-time'), 'committed'],
        [digestOf('late'), 'reserved'],
        [digestOf('not-enforced'), 'committed'],
      ].sort(),
    );
  });

  it('keeps every replay record out of a tenant transaction and of a session without system access', async () => {
    const camille: Account = await account();
    const key: string = keyAt();
    const created: Response = await create(camille, key, {
      name: 'Atelier Nord Isolation',
      inviteEmails: ['ines.robert@ateliernord.fr'],
    });
    const organizationId: string = (created.body as OrganizationCreated).organization.id;
    const context: OrganizationContext = {
      organizationId,
      actor: { type: 'user', id: camille.id },
      role: null,
      scopes: [],
    };

    const tenant = await runWithOrganizationContext(context, () =>
      app.get(TenantTransactionRunner).run(async (tx) => {
        const read = (
          await tx.client.query('select count(*)::int as count from organization_creation_replays')
        ).rows[0] as { readonly count: number } | undefined;
        const updated = await tx.client.query(
          `update organization_creation_replays set expires_at = now() where actor_user_id = $1
           returning 1`,
          [camille.id],
        );
        const deleted = await tx.client.query(
          'delete from organization_creation_replays where actor_user_id = $1 returning 1',
          [camille.id],
        );
        const inserted: unknown = await tx.client
          .query('savepoint attempt')
          .then(() =>
            tx.client.query(
              `insert into organization_creation_replays
                 (actor_user_id, key_digest, request_digest, state, lease_id, expires_at)
               values ($1, $2, $2, 'reserved', uuidv7(), now() + interval '30 seconds')`,
              [camille.id, digestOf('tenant-insert')],
            ),
          )
          .then(
            () => null,
            async (error: unknown) => {
              await tx.client.query('rollback to savepoint attempt');
              return error;
            },
          );
        return {
          read: read?.count,
          updated: updated.rows.length,
          deleted: deleted.rows.length,
          inserted,
        };
      }),
    );
    const bare: pg.Client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await bare.connect();
    let unscoped: number | undefined;
    try {
      const rows = await bare.query<{ count: number }>(
        'select count(*)::int as count from organization_creation_replays',
      );
      unscoped = rows.rows[0]?.count;
    } finally {
      await bare.end();
    }

    expect(tenant).toMatchObject({ read: 0, updated: 0, deleted: 0 });
    expect(tenant.inserted).toMatchObject({ code: '42501' });
    expect(unscoped).toBe(0);
    // The record is untouched and still replays.
    expect(await rowsOf(camille)).toMatchObject([
      { state: 'committed', key_digest: digestOf(key) },
    ]);
    const replayed: Response = await create(camille, key, {
      name: 'Atelier Nord Isolation',
      inviteEmails: ['ines.robert@ateliernord.fr'],
    });
    expect(keyStatusOf(replayed)).toBe('replayed');
  });

  it('gives up a purge stalled on the database at its abort, freeing its connection, then purges', async () => {
    const camille: Account = await account();
    await stack.system(
      `insert into organization_creation_replays
         (actor_user_id, key_digest, request_digest, state, lease_id, expires_at)
       values ($1, $2, $2, 'reserved', uuidv7(), clock_timestamp() - interval '1 second')`,
      [camille.id, digestOf('stalled-purge')],
    );
    // Holds the table so the delete of the purge waits, as a stalled database would.
    const holder: pg.PoolClient = await stack.migrator.connect();
    await holder.query('begin');
    await holder.query('lock table organization_creation_replays in access exclusive mode');
    const purge: PurgeOrganizationCreationReplays = app.get(PurgeOrganizationCreationReplays);
    const controller: AbortController = new AbortController();
    let outcome: unknown;
    let settledAfterAbortMs: number;
    try {
      const run: Promise<number> = purge.execute(controller.signal);
      await new Promise((resolve) => setTimeout(resolve, 500));
      const aborted: number = performance.now();
      controller.abort();
      outcome = await run.catch((error: unknown) => error);
      settledAfterAbortMs = performance.now() - aborted;
    } finally {
      await holder.query('rollback');
      holder.release();
    }

    expect(outcome).toMatchObject({
      name: 'OrganizationCreationReplayPurgeCutShortError',
      trigger: 'abort',
    });
    expect(settledAfterAbortMs).toBeLessThan(1_000);
    await vi.waitFor(
      async () => {
        await expect(
          app.get(PurgeOrganizationCreationReplays).execute(new AbortController().signal),
        ).resolves.toBeGreaterThanOrEqual(0);
        expect(await rowsOf(camille)).toEqual([]);
      },
      { timeout: 10_000, interval: 250 },
    );
  });
  it('answers only error codes the contract declares', () => {
    const declared: DeclaredErrors = DeclaredErrors.load();
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.filter((error) => !declared.declares(error))).toEqual([]);
  });
});
