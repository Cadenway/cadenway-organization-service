import { createHash } from 'node:crypto';

import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { JobScheduler } from '@cadenway/nest-jobs/runtime';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type pg from 'pg';
import request from 'supertest';
import type { Response, Test } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { PURGE_INVITATION_BATCH_REPLAYS_QUEUE } from '../src/config/job-queues.js';
import { distinctAddresses } from '../src/modules/organizations/domain/policies/invitations/invitation-batch.policy.js';
import { InvitationBatchRequest } from '../src/modules/organizations/domain/value-objects/invitations/invitation-batch-request.value-object.js';
import {
  budgetLockKeyOf,
  DrizzleInvitationBatchReplayRepository,
  keyedBatchUsageOf,
  reclaimedReservationsOf,
} from '../src/modules/organizations/infrastructure/persistence/drizzle/repositories/invitations/drizzle-invitation-batch-replay.repository.js';
import { DeclaredErrors } from './support/declared-errors.js';
import type { SeenError } from './support/declared-errors.js';
import { newId, ServiceStack } from './support/service-stack.js';

// A replay record budget of 3 keyed batches per organization instead of 1,000, injected through the
// constant the composition passes to `InviteMembers`, so the budget is reached without 1,000 rows.
vi.mock(
  '../src/modules/organizations/domain/policies/invitations/keyed-invitation-batch-budget.policy.js',
  async (importOriginal: () => Promise<Record<string, unknown>>) => ({
    ...(await importOriginal()),
    KEYED_INVITATION_BATCH_BUDGET: 3,
  }),
);

// The replay record budget of keyed invitation batches (`429 invitation.keyed-batch-limit-reached`,
// `openapi/internal/organization-service.yaml` of `@cadenway/contracts` 0.47.0), on real PostgreSQL
// and NATS, with the people of the mockup: Inès Robert owns each organization of a test, Hugo Dubois
// is a member of it, so a batch of his address sends no email and uses no daily allowance.

/** The budget the tests inject. */
const BUDGET = 3;

/** An account of identity-service. */
interface Account {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

const ines: Account = {
  id: '019a5f3c-9e1f-7b2a-8c3d-4e5f6a7b8c31',
  name: 'Inès Robert',
  email: 'ines.robert@ateliernord.fr',
};
const hugo: Account = {
  id: '019a5f3c-a0b1-7c2d-9e3f-5a6b7c8d9e32',
  name: 'Hugo Dubois',
  email: 'hugo.dubois@ateliernord.fr',
};

const KEYED = '/internal/v1/invitation-batches';
const INVITATIONS = '/internal/v1/invitations';

describe('replay record budget of keyed invitation batches', () => {
  let stack: ServiceStack;
  let app: NestExpressApplication;
  let organizations = 0;

  /** Every client error a route answered, checked against the contract at the end. */
  const errors: SeenError[] = [];

  /**
   * Sends a batch of Inès as the gateway would.
   *
   * @param organizationId - The organization of the token.
   * @param options - The route, the key and the addresses.
   * @returns The response.
   */
  async function invite(
    organizationId: string,
    options: {
      readonly key?: string;
      readonly path?: string;
      readonly emails?: readonly string[];
    } = {},
  ): Promise<Response> {
    const path: string = options.path ?? (options.key === undefined ? INVITATIONS : KEYED);
    let pending: Test = request(app.getHttpServer())
      .post(path)
      .set('Authorization', await stack.bearer(ines.id, organizationId));
    if (options.key !== undefined) {
      pending = pending.set('Idempotency-Key', options.key);
    }
    const response: Response = await pending.send({
      emails: options.emails ?? [hugo.email],
      role: 'member',
    });
    const code: unknown = (response.body as { code?: unknown } | undefined)?.code;
    if (response.status >= 400 && response.status < 500 && typeof code === 'string') {
      errors.push({ method: 'post', path, status: response.status, code });
    }
    return response;
  }

  /**
   * Creates an organization of its own for a test: Inès owns it, Hugo is a member.
   *
   * @returns Its id.
   */
  async function organization(): Promise<string> {
    organizations += 1;
    const id: string = newId();
    await stack.system(
      `insert into organizations
       (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, $2, $3, $4, 'fr', '6-20', 'other', $5)`,
      [
        id,
        `Atelier Nord ${String(organizations)}`,
        `atelier nord ${String(organizations)}`,
        `atelier-nord-${String(organizations)}`,
        ines.id,
      ],
    );
    await stack.system(
      `insert into members (organization_id, user_id, role, joined_at)
       values ($1, $2, 'owner', now()), ($1, $3, 'member', now())`,
      [id, ines.id, hugo.id],
    );
    return id;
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

  /**
   * Writes keyed batches of Inès directly, as a running batch (or a release that predates the
   * budget) leaves them: reservations under a lease, or records stored some time ago.
   *
   * @param organizationId - The organization.
   * @param state - `reserved` or `committed`.
   * @param secondsLeft - For each row, the seconds until its lease or its 24 hours end.
   */
  async function held(
    organizationId: string,
    state: 'reserved' | 'committed',
    secondsLeft: readonly number[],
  ): Promise<void> {
    for (const seconds of secondsLeft) {
      await stack.system(
        `insert into invitation_batch_replays
           (organization_id, actor_user_id, key_digest, request_digest, state, lease_id, outcome,
            expires_at)
         values ($1, $2, $3, $4, $5, case when $5 = 'reserved' then uuidv7() end,
                 case when $5 = 'committed' then '[]'::jsonb end,
                 clock_timestamp() + make_interval(secs => $6))`,
        [organizationId, ines.id, digestOf(newId()), digestOf(newId()), state, seconds],
      );
    }
  }

  /**
   * The rows a batch could write in an organization, to compare before and after a request.
   *
   * @param organizationId - The organization.
   * @returns The counts.
   */
  async function effects(organizationId: string): Promise<Record<string, number>> {
    const [row] = await stack.system<Record<string, number>>(
      `select
         (select count(*)::int from invitations where organization_id = $1) as invitations,
         (select count(*)::int from invitation_emails where organization_id = $1) as emails,
         (select count(*)::int from outbox_events
          where organization_id = $1 and event_name = 'invitation.issued.v1') as events,
         (select count(*)::int from invitation_batch_replays where organization_id = $1)
           as replays`,
      [organizationId],
    );
    return row ?? {};
  }

  /**
   * The expiry of the `rank`-th oldest stored outcome of an organization, in whole milliseconds
   * rounded up, as `details.nextAvailableAt` reports it.
   *
   * @param organizationId - The organization.
   * @param rank - One-based rank, oldest first.
   * @returns The ISO 8601 instant.
   */
  async function storedExpiry(organizationId: string, rank: number): Promise<string> {
    const [row] = await stack.system<{ epoch: number }>(
      `select ceil(extract(epoch from expires_at) * 1000)::float8 as epoch
       from invitation_batch_replays
       where organization_id = $1 and state = 'committed'
       order by expires_at offset $2 limit 1`,
      [organizationId, rank - 1],
    );
    return new Date(row?.epoch ?? 0).toISOString();
  }

  /**
   * Checks a refusal of the budget: the problem of the contract and a `Retry-After` of the seconds
   * until `details.nextAvailableAt`, rounded up and 1 at least.
   *
   * @param response - The response.
   * @returns `details.nextAvailableAt`.
   */
  function limited(response: Response): Date {
    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({
      title: 'Too Many Requests',
      status: 429,
      code: 'invitation.keyed-batch-limit-reached',
    });
    const details = (response.body as { details?: Record<string, unknown> }).details ?? {};
    expect(Object.keys(details)).toEqual(['nextAvailableAt']);
    const next: Date = new Date(String(details.nextAvailableAt));
    const expected: number = Math.max(1, Math.ceil((next.getTime() - Date.now()) / 1000));
    const retryAfter = Number(response.headers['retry-after']);
    // The header was computed a moment before `expected`, so it may be a little larger.
    expect(retryAfter).toBeGreaterThanOrEqual(expected);
    expect(retryAfter).toBeLessThanOrEqual(expected + 2);
    return next;
  }

  /**
   * Leaves a batch of Inès (her address-of-a-member batch) past its lease while a transaction
   * still holds its row, as a batch about to roll back, or a takeover, would: its reservation was
   * committed with a lease that ran out, and an open transaction updates the row, which nobody
   * else sees.
   *
   * @param organizationId - The organization.
   * @param key - The key of the batch.
   * @returns The connection of the batch, in its open transaction: commit or roll it back.
   */
  async function runningPastItsLease(organizationId: string, key: string): Promise<pg.PoolClient> {
    const canonical: string = InvitationBatchRequest.of(
      distinctAddresses([hugo.email]),
      'member',
    ).canonical;
    await stack.system(
      `insert into invitation_batch_replays
         (organization_id, actor_user_id, key_digest, request_digest, state, lease_id, expires_at)
       values ($1, $2, $3, $4, 'reserved', uuidv7(), clock_timestamp() - interval '1 second')`,
      [organizationId, ines.id, digestOf(key), digestOf(canonical)],
    );
    const holder: pg.PoolClient = await stack.migrator.connect();
    await holder.query('begin');
    await holder.query(`select set_config('app.system_access', 'on', true)`);
    await holder.query(
      `update invitation_batch_replays set expires_at = clock_timestamp() + interval '30 seconds'
       where organization_id = $1 and key_digest = $2 and state = 'reserved'`,
      [organizationId, digestOf(key)],
    );
    return holder;
  }

  /**
   * The index scans of the plan of a statement, sequential scans disabled.
   *
   * @param statement - The statement.
   * @returns Each index scan with its index, condition and direction.
   */
  async function indexScansOf(
    statement: SQL,
  ): Promise<{ readonly index: string; readonly condition: string; readonly direction: string }[]> {
    const plan: unknown = await app.get(SystemTransactionRunner).run(async ({ db }) => {
      await db.execute(sql`set local enable_seqscan = off`);
      const result = await db.execute<{ 'QUERY PLAN': unknown }>(
        sql`explain (format json) ${statement}`,
      );
      return result.rows[0]?.['QUERY PLAN'];
    });
    const scans: {
      readonly index: string;
      readonly condition: string;
      readonly direction: string;
    }[] = [];
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      if (typeof node !== 'object' || node === null) return;
      const fields = node as Record<string, unknown>;
      if (typeof fields['Index Name'] === 'string') {
        scans.push({
          index: fields['Index Name'],
          condition: typeof fields['Index Cond'] === 'string' ? fields['Index Cond'] : '',
          direction: typeof fields['Scan Direction'] === 'string' ? fields['Scan Direction'] : '',
        });
      }
      Object.values(fields).forEach(visit);
    };
    visit(plan);
    return scans;
  }

  beforeAll(async () => {
    stack = await ServiceStack.start('keyed-batch-budget');
    // The budget is enforced only with the switch on (`stack.stop()` unstubs it).
    vi.stubEnv('INVITATION_BATCH_BUDGET_ENFORCED', 'true');
    app = await stack.startApplication();
    // The purge runs on no schedule here: the tests read the rows they wrote.
    await app
      .get(JobScheduler)
      .unschedule(PURGE_INVITATION_BATCH_REPLAYS_QUEUE, { key: 'minutely' });
    await stack.system(
      `insert into directory_users (user_id, name, email, email_verified, email_version)
       values ($1, 'Inès Robert', $2, true, 1), ($3, 'Hugo Dubois', $4, true, 1)`,
      [ines.id, ines.email, hugo.id, hugo.email],
    );
    for (const account of [ines, hugo]) {
      stack.verifiedEmails.set(account.id, 1, account.email);
    }
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('refuses a new key once both routes stored the budget of batches that send no email', async () => {
    const organizationId: string = await organization();
    for (const [index, path] of [KEYED, INVITATIONS, KEYED].entries()) {
      const stored: Response = await invite(organizationId, {
        key: `members-page-${String(index)}`,
        path,
      });
      expect(stored.status).toBe(200);
      expect(stored.body).toMatchObject({ invitations: [{ outcome: 'already-member' }] });
    }
    const before: Record<string, number> = await effects(organizationId);
    expect(before).toMatchObject({ invitations: 0, emails: 0, events: 0, replays: BUDGET });

    for (const path of [KEYED, INVITATIONS]) {
      const refused: Response = await invite(organizationId, {
        key: 'members-page-new',
        path,
        emails: ['lucie.bernard@exemple.fr'],
      });
      // Three stored for three places: the oldest one's expiry frees a place.
      expect(limited(refused).toISOString()).toBe(await storedExpiry(organizationId, 1));
    }
    expect(await effects(organizationId)).toEqual(before);
    const reserved = await stack.system(
      `select 1 from invitation_batch_replays where organization_id = $1 and key_digest = $2`,
      [organizationId, digestOf('members-page-new')],
    );
    expect(reserved).toEqual([]);
  });

  it('still replays, answers 422 and 409, and runs unkeyed batches when the budget is used up', async () => {
    const organizationId: string = await organization();
    const first: Response = await invite(organizationId, { key: 'members-page-replayed' });
    expect(first.status).toBe(200);
    await held(organizationId, 'committed', [3_600]);
    // A batch still running under its lease, as a request in flight leaves it.
    await stack.system(
      `insert into invitation_batch_replays
         (organization_id, actor_user_id, key_digest, request_digest, state, lease_id, expires_at)
       select $1, $2, $3, request_digest, 'reserved', uuidv7(), clock_timestamp() + interval '30 seconds'
       from invitation_batch_replays where organization_id = $1 and key_digest = $4`,
      [
        organizationId,
        ines.id,
        digestOf('members-page-running'),
        digestOf('members-page-replayed'),
      ],
    );
    limited(await invite(organizationId, { key: 'members-page-new' }));

    const replayed: Response = await invite(organizationId, {
      key: 'members-page-replayed',
      path: INVITATIONS,
    });
    const reused: Response = await invite(organizationId, {
      key: 'members-page-replayed',
      emails: ['lucie.bernard@exemple.fr'],
    });
    const running: Response = await invite(organizationId, { key: 'members-page-running' });
    const unkeyed: Response = await invite(organizationId, {
      emails: ['lucie.bernard@exemple.fr'],
    });

    expect(replayed.status).toBe(200);
    expect(replayed.body).toEqual(first.body);
    expect(reused.status).toBe(422);
    expect(reused.body).toMatchObject({ code: 'idempotency.key-reused' });
    expect(running.status).toBe(409);
    expect(running.body).toMatchObject({ code: 'idempotency.request-in-progress' });
    expect(unkeyed.status).toBe(200);
    expect(unkeyed.body).toMatchObject({ invitations: [{ outcome: 'invited' }] });
    expect(await effects(organizationId)).toMatchObject({ invitations: 1, replays: BUDGET });
  });

  it('admits exactly one of concurrent new keys at one place from the budget', async () => {
    const organizationId: string = await organization();
    await held(organizationId, 'committed', [600, 1_200]);

    const responses: Response[] = await Promise.all(
      Array.from({ length: 6 }, (_: unknown, index: number) =>
        invite(organizationId, { key: `members-page-concurrent-${String(index)}` }),
      ),
    );

    const statuses: number[] = responses.map((response: Response) => response.status).sort();
    expect(statuses).toEqual([200, 429, 429, 429, 429, 429]);
    for (const response of responses.filter((answer: Response) => answer.status === 429)) {
      // Three stored for three places: the oldest one frees a place.
      expect(limited(response).toISOString()).toBe(await storedExpiry(organizationId, 1));
    }
    expect(await effects(organizationId)).toMatchObject({ replays: BUDGET });
  });

  it('answers a lease away while running batches alone fill the budget, and frees an expired lease', async () => {
    const organizationId: string = await organization();
    await held(organizationId, 'reserved', [30, 30, 30]);
    await held(organizationId, 'committed', [60]);

    const refused: Response = await invite(organizationId, { key: 'members-page-new' });
    const next: Date = limited(refused);
    // 30 seconds from the read, on the clock of the database.
    expect(next.getTime() - Date.now()).toBeGreaterThan(25_000);
    expect(next.getTime() - Date.now()).toBeLessThanOrEqual(30_000);

    // A running batch that crashed: its lease runs out, so it no longer counts.
    await stack.system(
      `update invitation_batch_replays set expires_at = clock_timestamp() - interval '1 second'
       where ctid = (select ctid from invitation_batch_replays
                     where organization_id = $1 and state = 'reserved' limit 1)`,
      [organizationId],
    );
    const stillFull: Response = await invite(organizationId, { key: 'members-page-new' });
    // Two running and one stored fill the three places: the stored one frees one.
    expect(limited(stillFull).toISOString()).toBe(await storedExpiry(organizationId, 1));
    await stack.system(
      `update invitation_batch_replays set expires_at = clock_timestamp() - interval '1 second'
       where ctid = (select ctid from invitation_batch_replays
                     where organization_id = $1 and state = 'reserved'
                       and expires_at > clock_timestamp() limit 1)`,
      [organizationId],
    );

    const admitted: Response = await invite(organizationId, { key: 'members-page-new' });
    expect(admitted.status).toBe(200);
  });

  it('answers the (count - budget + 1)-th oldest expiry when a former release left more than the budget', async () => {
    const organizationId: string = await organization();
    await held(organizationId, 'committed', [500, 100, 400, 200, 300]);
    await held(organizationId, 'reserved', [30]);

    const refused: Response = await invite(organizationId, { key: 'members-page-new' });

    // Six counted for three places: four must expire, the fourth oldest frees a place.
    expect(limited(refused).toISOString()).toBe(await storedExpiry(organizationId, 4));
  });

  it('rolls back a batch that would store its record past its lease, then runs its key again', async () => {
    const organizationId: string = await organization();
    // Barrier: right before the batch stores its record, its lease, as committed, comes within
    // a second of its end, as for a batch that took most of its 30 seconds.
    const prototype = DrizzleInvitationBatchReplayRepository.prototype as unknown as {
      complete: (...args: unknown[]) => Promise<unknown>;
    };
    const complete = prototype.complete;
    let shortened = false;
    const barrier = vi.spyOn(prototype, 'complete').mockImplementation(async function (
      this: unknown,
      ...args: unknown[]
    ) {
      if (!shortened) {
        shortened = true;
        await stack.system(
          `update invitation_batch_replays
             set expires_at = clock_timestamp() + interval '1 second'
             where organization_id = $1 and key_digest = $2`,
          [organizationId, digestOf('members-page-late')],
        );
      }
      return complete.apply(this, args);
    });
    let late: Response;
    try {
      late = await invite(organizationId, {
        key: 'members-page-late',
        emails: ['lucie.bernard@exemple.fr'],
      });
    } finally {
      barrier.mockRestore();
    }

    // Nothing of the batch committed, its outbox row included, and the key is free again.
    expect(shortened).toBe(true);
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'idempotency.request-in-progress' });
    expect(await effects(organizationId)).toEqual({
      invitations: 0,
      emails: 0,
      events: 0,
      replays: 0,
    });

    const retried: Response = await invite(organizationId, {
      key: 'members-page-late',
      emails: ['lucie.bernard@exemple.fr'],
    });
    expect(retried.status).toBe(200);
    expect(retried.body).toMatchObject({ invitations: [{ outcome: 'invited' }] });
    expect(await effects(organizationId)).toEqual({
      invitations: 1,
      emails: 1,
      events: 1,
      replays: 1,
    });
  });

  it('answers 409 when the deadline of its lease cancels a statement of the batch, then runs its key again', async () => {
    const organizationId: string = await organization();
    // Barrier: before the batch bounds its transaction, its lease, as committed, comes within
    // 6.5 s of its end, so the batch may run for about 1.5 s before the margin.
    const prototype = DrizzleInvitationBatchReplayRepository.prototype as unknown as {
      bound: (...args: unknown[]) => Promise<unknown>;
    };
    const bound = prototype.bound;
    const barrier = vi.spyOn(prototype, 'bound').mockImplementation(async function (
      this: unknown,
      ...args: unknown[]
    ) {
      await stack.system(
        `update invitation_batch_replays
           set expires_at = clock_timestamp() + interval '6.5 seconds'
           where organization_id = $1 and key_digest = $2`,
        [organizationId, digestOf('members-page-waiting')],
      );
      return bound.apply(this, args);
    });
    // The sender allowance lock stays taken, so the batch waits on it past its deadline.
    const sender: pg.PoolClient = await stack.migrator.connect();
    let waited: Response;
    let elapsed: number;
    try {
      await sender.query('begin');
      await sender.query(
        `select pg_advisory_xact_lock(hashtextextended('invitation-sender:' || $1::uuid::text, 0))`,
        [ines.id],
      );
      const started: number = performance.now();
      waited = await invite(organizationId, {
        key: 'members-page-waiting',
        emails: ['lucie.bernard@exemple.fr'],
      });
      elapsed = performance.now() - started;
    } finally {
      barrier.mockRestore();
      await sender.query('rollback');
      sender.release();
    }

    // The server cancelled the wait on the deadline the batch set: a retryable 409, not a 500,
    // within about the time the lease left, and nothing of the batch is stored.
    expect(waited.status).toBe(409);
    expect(waited.body).toMatchObject({ code: 'idempotency.request-in-progress' });
    expect(elapsed).toBeGreaterThan(1_000);
    expect(elapsed).toBeLessThan(4_000);
    expect(await effects(organizationId)).toEqual({
      invitations: 0,
      emails: 0,
      events: 0,
      replays: 0,
    });

    const retried: Response = await invite(organizationId, {
      key: 'members-page-waiting',
      emails: ['lucie.bernard@exemple.fr'],
    });
    expect(retried.status).toBe(200);
    expect(retried.body).toMatchObject({ invitations: [{ outcome: 'invited' }] });
  });

  it('keeps a timeout of the role that is shorter than the lease an internal error, never a 409', async () => {
    const organizationId: string = await organization();
    // Barrier: the session's own statement_timeout is 1 s when the batch bounds its transaction,
    // far below the 25 s its fresh lease allows, so the role governs.
    const prototype = DrizzleInvitationBatchReplayRepository.prototype as unknown as {
      bound: (...args: unknown[]) => Promise<unknown>;
    };
    const bound = prototype.bound;
    let governed: unknown;
    let settings: Record<string, string> | undefined;
    const barrier = vi.spyOn(prototype, 'bound').mockImplementation(async function (
      this: unknown,
      ...args: unknown[]
    ) {
      const { db } = this as {
        db: { execute: (query: SQL) => Promise<{ rows: Record<string, string>[] }> };
      };
      await db.execute(sql`set local statement_timeout = '1s'`);
      governed = await bound.apply(this, args);
      const read = await db.execute(
        sql`select current_setting('statement_timeout') as statement,
          current_setting('idle_in_transaction_session_timeout') as idle`,
      );
      settings = read.rows[0];
      return governed;
    });
    const sender: pg.PoolClient = await stack.migrator.connect();
    let waited: Response;
    try {
      await sender.query('begin');
      await sender.query(
        `select pg_advisory_xact_lock(hashtextextended('invitation-sender:' || $1::uuid::text, 0))`,
        [ines.id],
      );
      waited = await invite(organizationId, {
        key: 'members-page-role-timeout',
        emails: ['lucie.bernard@exemple.fr'],
      });
    } finally {
      barrier.mockRestore();
      await sender.query('rollback');
      sender.release();
    }

    // The role's shorter statement timeout is kept, and caps the idle timeout as well.
    expect(governed).toEqual({ governsStatements: false, governsIdle: false });
    expect(settings).toEqual({ statement: '1s', idle: '1s' });
    // The statement timeout of the role cancelled the wait: the database error stays visible.
    expect(waited.status).toBe(500);
    expect(await effects(organizationId)).toEqual({
      invitations: 0,
      emails: 0,
      events: 0,
      replays: 0,
    });
    const retried: Response = await invite(organizationId, {
      key: 'members-page-role-timeout',
      emails: ['lucie.bernard@exemple.fr'],
    });
    expect(retried.status).toBe(200);
  });

  it('aborts at COMMIT a batch that waits past its lease, so it never commits over budget', async () => {
    const organizationId: string = await organization();
    await held(organizationId, 'committed', [600, 1_200]);
    // Barrier: the record is written 5.5 s before the end of the lease, within the margin, then
    // the service waits past the lease before COMMIT, while another key takes the last place.
    const prototype = DrizzleInvitationBatchReplayRepository.prototype as unknown as {
      complete: (...args: unknown[]) => Promise<unknown>;
    };
    const complete = prototype.complete;
    let pending: Promise<Response> | undefined;
    let recorded: unknown;
    const barrier = vi.spyOn(prototype, 'complete').mockImplementationOnce(async function (
      this: unknown,
      ...args: unknown[]
    ) {
      await stack.system(
        `update invitation_batch_replays
           set expires_at = clock_timestamp() + interval '5.5 seconds'
           where organization_id = $1 and key_digest = $2`,
        [organizationId, digestOf('members-page-late')],
      );
      const done: unknown = await complete.apply(this, args);
      recorded = done;
      await new Promise<void>((resolve) => setTimeout(resolve, 6_000));
      // Past the lease, the other key is admitted (its batch then waits for the allowance lock
      // of the organization); only then does the late batch send its COMMIT.
      pending = invite(organizationId, { key: 'members-page-other' });
      for (let poll = 0; poll < 100; poll += 1) {
        const reserved = await stack.system(
          `select 1 from invitation_batch_replays where organization_id = $1 and key_digest = $2`,
          [organizationId, digestOf('members-page-other')],
        );
        if (reserved.length > 0) break;
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
      }
      return done;
    });
    let late: Response;
    let other: Response | undefined;
    try {
      late = await invite(organizationId, {
        key: 'members-page-late',
        emails: ['lucie.bernard@exemple.fr'],
      });
      other = await pending;
    } finally {
      barrier.mockRestore();
    }

    // The deferred trigger refused the COMMIT: the whole batch rolled back, its invitation and
    // outbox row included, and the request answers the retryable 409.
    // The record statement itself succeeded: the 409 is the refusal at COMMIT, not the early one.
    expect(recorded).toBe(true);
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'idempotency.request-in-progress' });
    expect(other?.status).toBe(200);
    expect(await effects(organizationId)).toEqual({
      invitations: 0,
      emails: 0,
      events: 0,
      replays: BUDGET,
    });
    const records = await stack.system<{ key_digest: string }>(
      `select key_digest from invitation_batch_replays
       where organization_id = $1 and state = 'committed'`,
      [organizationId],
    );
    expect(records.map((record) => record.key_digest)).not.toContain(digestOf('members-page-late'));
    expect(records.map((record) => record.key_digest)).toContain(digestOf('members-page-other'));

    // Once a record expires and frees a place, the same key runs.
    await stack.system(
      `update invitation_batch_replays set expires_at = clock_timestamp() - interval '1 second'
       where organization_id = $1 and key_digest <> $2 and key_digest <> $3`,
      [organizationId, digestOf('members-page-other'), digestOf('members-page-late')],
    );
    const retried: Response = await invite(organizationId, {
      key: 'members-page-late',
      emails: ['lucie.bernard@exemple.fr'],
    });
    expect(retried.status).toBe(200);
    expect(retried.body).toMatchObject({ invitations: [{ outcome: 'invited' }] });
  });

  /**
   * Runs a keyed batch that pauses longer than its idle timeout, before or after it writes its
   * record, with a barrier before `bound` to set the scene and note the backend of the batch.
   *
   * @param organizationId - The organization.
   * @param key - The key of the batch.
   * @param pause - Whether the batch pauses right before its record or right after it.
   * @param beforeBound - What the barrier does on the batch's connection before `bound`.
   * @returns The answer of the batch, what `bound` reported and the backend of the batch.
   */
  async function pausedPastIdle(
    organizationId: string,
    key: string,
    pause: 'before-record' | 'after-record',
    beforeBound: (db: { execute: (query: SQL) => Promise<unknown> }) => Promise<void>,
  ): Promise<{ readonly response: Response; readonly governed: unknown; readonly pid: number }> {
    const prototype = DrizzleInvitationBatchReplayRepository.prototype as unknown as {
      bound: (...args: unknown[]) => Promise<unknown>;
      complete: (...args: unknown[]) => Promise<unknown>;
    };
    const bound = prototype.bound;
    const complete = prototype.complete;
    let governed: unknown;
    let pid = 0;
    const bounding = vi.spyOn(prototype, 'bound').mockImplementationOnce(async function (
      this: unknown,
      ...args: unknown[]
    ) {
      const { db } = this as {
        db: { execute: (query: SQL) => Promise<{ rows: { pid: number }[] }> };
      };
      const backend = await db.execute(sql`select pg_backend_pid() as pid`);
      pid = backend.rows[0]?.pid ?? 0;
      await beforeBound(db);
      governed = await bound.apply(this, args);
      return governed;
    });
    // The pause outlives the idle timeout (1.5 s at most here) but stays well under the lease's
    // end (6.5 s), so the server ends the session on its idle timeout.
    const waitPastIdle = (): Promise<void> =>
      new Promise<void>((resolve) => setTimeout(resolve, 2_500));
    const pausing = vi.spyOn(prototype, 'complete').mockImplementationOnce(async function (
      this: unknown,
      ...args: unknown[]
    ) {
      if (pause === 'before-record') {
        await waitPastIdle();
        // The record statement then meets the session the server ended.
        return complete.apply(this, args);
      }
      const recorded: unknown = await complete.apply(this, args);
      expect(recorded).toBe(true);
      // COMMIT then meets the session the server ended.
      await waitPastIdle();
      return recorded;
    });
    try {
      const response: Response = await invite(organizationId, {
        key,
        emails: ['lucie.bernard@exemple.fr'],
      });
      return { response, governed, pid };
    } finally {
      bounding.mockRestore();
      pausing.mockRestore();
    }
  }

  /**
   * Waits until a backend is gone from `pg_stat_activity`: PostgreSQL ended its session.
   *
   * @param pid - The backend.
   * @returns Whether it is gone within two seconds.
   */
  async function backendGone(pid: number): Promise<boolean> {
    for (let poll = 0; poll < 40; poll += 1) {
      const rows = await stack.system<{ alive: number }>(
        'select count(*)::int as alive from pg_stat_activity where pid = $1',
        [pid],
      );
      if ((rows[0]?.alive ?? 1) === 0) return true;
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
    return false;
  }

  /**
   * Brings the committed lease of a key within 6.5 s of its end: about 1.5 s left before the
   * margin, shorter than the role's limits, so the lease governs the idle timeout.
   *
   * @param organizationId - The organization.
   * @param key - The key.
   */
  async function shortenLease(organizationId: string, key: string): Promise<void> {
    await stack.system(
      `update invitation_batch_replays
       set expires_at = clock_timestamp() + interval '6.5 seconds'
       where organization_id = $1 and key_digest = $2`,
      [organizationId, digestOf(key)],
    );
  }

  for (const pause of ['before-record', 'after-record'] as const) {
    it(`answers 409 when the idle timeout its lease set ends the session ${pause}`, async () => {
      const organizationId: string = await organization();
      const key = `members-page-idle-${pause}`;
      const paused = await pausedPastIdle(organizationId, key, pause, () =>
        shortenLease(organizationId, key),
      );

      // PostgreSQL ended the backend of the batch: neither the early refusal of the record nor
      // the trigger at COMMIT answered.
      expect(await backendGone(paused.pid)).toBe(true);
      expect(paused.governed).toMatchObject({ governsIdle: true });
      expect(paused.response.status).toBe(409);
      expect(paused.response.body).toMatchObject({ code: 'idempotency.request-in-progress' });
      expect(await effects(organizationId)).toEqual({
        invitations: 0,
        emails: 0,
        events: 0,
        replays: 0,
      });
      const retried: Response = await invite(organizationId, {
        key,
        emails: ['lucie.bernard@exemple.fr'],
      });
      expect(retried.status).toBe(200);
    });
  }

  it('keeps an idle timeout of the role that ends the session between two statements a 500', async () => {
    const organizationId: string = await organization();
    // A fresh lease, but the session's own idle timeout is 1 s: the role governs it.
    const paused = await pausedPastIdle(
      organizationId,
      'members-page-role-idle',
      'before-record',
      async (db) => {
        await db.execute(sql`set local idle_in_transaction_session_timeout = '1s'`);
      },
    );

    expect(await backendGone(paused.pid)).toBe(true);
    expect(paused.governed).toMatchObject({ governsIdle: false });
    expect(paused.response.status).toBe(500);
    expect(await effects(organizationId)).toMatchObject({ invitations: 0, replays: 0 });
  });

  it('never counts a reservation past its lease, even while a transaction still holds its row', async () => {
    const organizationId: string = await organization();
    await held(organizationId, 'committed', [600, 1_200]);
    // A batch about to roll back past its lease holds its row; a purge holds another.
    const holder: pg.PoolClient = await runningPastItsLease(organizationId, 'members-page-late');
    await held(organizationId, 'reserved', [-5]);
    const purge: pg.PoolClient = await stack.migrator.connect();
    let admitted: Response;
    let elapsed: number;
    try {
      await purge.query('begin');
      await purge.query(`select set_config('app.system_access', 'on', true)`);
      await purge.query(
        `delete from invitation_batch_replays
         where organization_id = $1 and state = 'reserved' and key_digest <> $2`,
        [organizationId, digestOf('members-page-late')],
      );
      const started: number = performance.now();
      admitted = await invite(organizationId, { key: 'members-page-new' });
      elapsed = performance.now() - started;
    } finally {
      await purge.query('rollback');
      purge.release();
      await holder.query('rollback');
      holder.release();
    }

    // Two records and a free place: admitted at once, with no wait.
    expect(admitted.status).toBe(200);
    expect(elapsed).toBeLessThan(500);
  });

  it('keeps waiting for the budget lock behind an abandoned reservation of its own key', async () => {
    const organizationId: string = await organization();
    // The key's reservation was abandoned: past its lease, held by nobody.
    const holder: pg.PoolClient = await runningPastItsLease(organizationId, 'members-page-left');
    await holder.query('rollback');
    holder.release();
    const stalled: pg.PoolClient = await stack.migrator.connect();
    let retry: Response;
    try {
      await stalled.query('begin');
      await stalled.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
        budgetLockKeyOf(organizationId),
      ]);
      retry = await invite(organizationId, { key: 'members-page-left' });
    } finally {
      await stalled.query('rollback');
      stalled.release();
    }

    // No 409 for a batch that no longer runs: the key waited for the lock, which stayed taken.
    expect(retry.status).toBe(500);

    // Once the lock frees, the admission reclaims the abandoned reservation and runs the key.
    const admitted: Response = await invite(organizationId, { key: 'members-page-left' });
    expect(admitted.status).toBe(200);
  });

  it('answers 409 only for a live lease while the budget lock is taken, never for an expired one', async () => {
    const organizationId: string = await organization();
    // A batch running under its live lease, and one about to roll back past its lease.
    await held(organizationId, 'reserved', [30]);
    await stack.system(
      `update invitation_batch_replays set key_digest = $2, request_digest = $3
       where organization_id = $1 and state = 'reserved'`,
      [
        organizationId,
        digestOf('members-page-running'),
        digestOf(InvitationBatchRequest.of(distinctAddresses([hugo.email]), 'member').canonical),
      ],
    );
    const late: pg.PoolClient = await runningPastItsLease(organizationId, 'members-page-late');
    const stalled: pg.PoolClient = await stack.migrator.connect();
    let running: Response;
    let runningElapsed: number;
    let expired: Response;
    try {
      await stalled.query('begin');
      await stalled.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
        budgetLockKeyOf(organizationId),
      ]);
      const started: number = performance.now();
      running = await invite(organizationId, { key: 'members-page-running' });
      runningElapsed = performance.now() - started;
      expired = await invite(organizationId, { key: 'members-page-late' });
    } finally {
      await stalled.query('rollback');
      stalled.release();
      await late.query('rollback');
      late.release();
    }

    expect(running.status).toBe(409);
    expect(running.body).toMatchObject({ code: 'idempotency.request-in-progress' });
    // Answered from the key's live row, without the bounded wait for the lock.
    expect(runningElapsed).toBeLessThan(500);
    // Past its lease the row decides nothing: the key waited for the lock, which stayed taken.
    expect(expired.status).toBe(500);
  });

  it('gives its connection back while another admission holds the lock, and fails within the bound', async () => {
    const stalledIn: string = await organization();
    const otherTenant: string = await organization();
    // A stalled admission of one organization: its transaction holds the budget lock.
    const stalled: pg.PoolClient = await stack.migrator.connect();
    let contended: { readonly response: Response; readonly elapsed: number };
    let other: { readonly response: Response; readonly elapsed: number };
    let ready: { readonly response: Response; readonly elapsed: number };
    try {
      await stalled.query('begin');
      await stalled.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
        budgetLockKeyOf(stalledIn),
      ]);
      const timed = async (
        pending: PromiseLike<Response>,
      ): Promise<{ readonly response: Response; readonly elapsed: number }> => {
        const started: number = performance.now();
        const response: Response = await pending;
        return { response, elapsed: performance.now() - started };
      };
      const waiting = Array.from({ length: 6 }, (_: unknown, index: number) =>
        timed(invite(stalledIn, { key: `members-page-contended-${String(index)}` })),
      );
      // More waiting requests than pooled connections: the other tenant and the probe still pass.
      other = await timed(invite(otherTenant, { key: 'members-page-other' }));
      ready = await timed(request(app.getHttpServer()).get('/health/ready'));
      const answered = await Promise.all(waiting);
      contended = answered[0] ?? answered[answered.length - 1] ?? other;
      for (const answer of answered) {
        expect(answer.response.status).toBeGreaterThanOrEqual(500);
        expect(answer.elapsed).toBeLessThan(3_000);
      }
    } finally {
      await stalled.query('rollback');
      stalled.release();
    }

    expect(other.response.status).toBe(200);
    expect(other.elapsed).toBeLessThan(1_000);
    expect(ready.response.status).toBe(200);
    expect(ready.elapsed).toBeLessThan(1_000);
    expect(contended.response.status).toBe(500);
    // It gave up after its bounded wait, not at once.
    expect(contended.elapsed).toBeGreaterThan(300);
    expect(await effects(stalledIn)).toMatchObject({ replays: 0, invitations: 0, events: 0 });

    // Once the stalled admission ends, the same key runs.
    const admitted: Response = await invite(stalledIn, { key: 'members-page-contended-0' });
    expect(admitted.status).toBe(200);
  });

  it('never counts abandoned reservations, however many past one budget, and keeps their cleanup', async () => {
    const abandonedRows = async (organizationId: string): Promise<number> => {
      const [row] = await stack.system<{ count: number }>(
        `select count(*)::int as count from invitation_batch_replays
         where organization_id = $1 and state = 'reserved' and expires_at <= clock_timestamp()`,
        [organizationId],
      );
      return row?.count ?? -1;
    };
    // More than three budgets of reservations left by crashed batches, one place left.
    const admittedIn: string = await organization();
    await held(
      admittedIn,
      'reserved',
      Array.from({ length: 10 }, () => -5),
    );
    await held(admittedIn, 'committed', [600, 1_200]);

    const admitted: Response = await invite(admittedIn, { key: 'members-page-new' });

    expect(admitted.status).toBe(200);
    expect(await abandonedRows(admittedIn)).toBe(0);

    // The same backlog with the budget filled by records: the refusal keeps the cleanup.
    const refusedIn: string = await organization();
    await held(
      refusedIn,
      'reserved',
      Array.from({ length: 10 }, () => -5),
    );
    await held(refusedIn, 'committed', [600, 1_200, 1_800]);

    const refused: Response = await invite(refusedIn, { key: 'members-page-new' });

    expect(limited(refused).toISOString()).toBe(await storedExpiry(refusedIn, 1));
    expect(await abandonedRows(refusedIn)).toBe(0);
  });

  it('counts the reservations by their own index, whatever records expire meanwhile', async () => {
    const organizationId: string = await organization();
    // A burst of records expiring within the lease window, older records and two reservations,
    // among the records of other organizations, as in a shared table.
    const others: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      others.push(await organization());
    }
    for (const [index, owner] of [organizationId, ...others].entries()) {
      await stack.system(
        `insert into invitation_batch_replays
           (organization_id, actor_user_id, key_digest, request_digest, state, outcome, expires_at)
         select $1, $2, encode(sha256(convert_to($3 || '-key-' || n, 'UTF8')), 'hex'),
                encode(sha256(convert_to($3 || '-batch-' || n, 'UTF8')), 'hex'), 'committed',
                '[]'::jsonb,
                clock_timestamp() + make_interval(secs => case when n <= 400 then 20 else 40000 end)
         from generate_series(1, 800) as n`,
        [owner, ines.id, String(index)],
      );
    }
    await held(organizationId, 'reserved', [30, -5]);
    await stack.system('analyze invitation_batch_replays');

    const cutoff: SQL = sql`${new Date().toISOString()}::timestamptz`;
    const reclaim = await indexScansOf(reclaimedReservationsOf(organizationId, BUDGET, cutoff));
    const usage = await indexScansOf(keyedBatchUsageOf(organizationId, BUDGET, cutoff));

    expect(reclaim).toContainEqual(
      expect.objectContaining({
        index: 'invitation_batch_replays_reservation_index',
        condition: expect.stringMatching(
          /organization_id = .*expires_at <= .*timestamp with time zone/u,
        ) as string,
      }),
    );
    expect(usage).toContainEqual(
      expect.objectContaining({
        index: 'invitation_batch_replays_reservation_index',
        condition: expect.stringMatching(/organization_id = /u) as string,
      }),
    );
    expect(usage).toContainEqual(
      expect.objectContaining({
        index: 'invitation_batch_replays_organization_expiry_index',
        condition: expect.stringMatching(
          /organization_id = .*expires_at > .*timestamp with time zone/u,
        ) as string,
        direction: 'Backward',
      }),
    );
    // No part reads the records of the organization forward through the lease window.
    expect(
      usage.filter(
        (scan) =>
          scan.index === 'invitation_batch_replays_organization_expiry_index' &&
          scan.direction !== 'Backward',
      ),
    ).toEqual([]);
  });

  it('answers only error codes the contract declares', () => {
    const declared: DeclaredErrors = DeclaredErrors.load();
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.filter((error) => !declared.declares(error))).toEqual([]);
  });
});
