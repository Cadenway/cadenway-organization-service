import { eventSchemas as identityEvents } from '@cadenway/contracts/events/identity-service';
import {
  ChangeMemberRoleInternalResponse,
  GetMemberInternalResponse,
  ListMembersInternalResponse,
} from '@cadenway/contracts/validators/internal/organization-service';
import type {
  InvitationBatchResult,
  Member,
  MemberPage,
  OrganizationCreated,
} from '@cadenway/contracts/types/internal/organization-service';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ClearRemovedMemberActivityHandler } from '../src/modules/organizations/presentation/jobs/handlers/members/clear-removed-member-activity.handler.js';
import { newId, ServiceStack } from './support/service-stack.js';

// The last activity of the members end to end, on real PostgreSQL and NATS:
// `user.activity-recorded.v1` of identity-service sets the last five-minute window of an active
// membership, the greatest one whatever the order of arrival and however often it arrives, without
// moving the membership's version, its ETag, the audit log or the outbox; the member list and the
// member reads answer it to the owner and the admins only. The people of the mockup: Camille Martin
// owns Atelier Nord, Inès Robert is an admin, Hugo Dubois a member, Nadia Garnier a guest, and Léa
// Fontaine a member who leaves.

/** An account of identity-service, as its events describe it. */
interface Account {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

const camille: Account = { id: newId(), name: 'Camille Martin', email: 'camille@ateliernord.fr' };
const ines: Account = { id: newId(), name: 'Inès Robert', email: 'ines.robert@ateliernord.fr' };
const hugo: Account = { id: newId(), name: 'Hugo Dubois', email: 'hugo.dubois@ateliernord.fr' };
const nadia: Account = { id: newId(), name: 'Nadia Garnier', email: 'nadia@cabinet-garnier.fr' };
const lea: Account = { id: newId(), name: 'Léa Fontaine', email: 'lea.fontaine@ateliernord.fr' };

/** The name of the handler of the event, as cadenway-ops grants its consumer. */
const CONSUMER = 'organization-service__project-member-activity';

/** The activity part of a membership row, with what must not move. */
interface ActivityRow {
  readonly last_active_at: Date | null;
  readonly activity_version: number | null;
  readonly version: number;
  readonly updated_at: Date;
}

/** The payload envelope every event of identity-service about an account carries. */
function envelope(account: Account, version: number): Record<string, unknown> {
  return {
    id: newId(),
    occurredAt: new Date().toISOString(),
    organizationId: null,
    actor: { type: 'user', id: account.id },
    version,
    userId: account.id,
  };
}

/**
 * Checks a body against the validator of the contract: parsing it must keep it whole.
 *
 * @param schema - The generated validator of the response.
 * @param response - The response.
 */
function conforms(schema: { parse(value: unknown): unknown }, response: Response): void {
  expect(schema.parse(response.body)).toEqual(response.body);
}

describe('last activity of the members', () => {
  let stack: ServiceStack;
  let app: NestExpressApplication;

  let atelierNordId = '';
  const memberIds = new Map<string, string>();

  /**
   * `user.activity-recorded.v1` of a membership of Atelier Nord, validated against the contract.
   *
   * @param account - The account of the session.
   * @param window - Start of the five-minute window, in the hour of 08:00 on 24 November.
   * @param version - Version of the activity record of the membership.
   * @param overrides - Fields to replace, such as another organization.
   * @returns The payload.
   */
  function recorded(
    account: Account,
    window: string,
    version: number,
    overrides: Readonly<Record<string, unknown>> = {},
  ) {
    return identityEvents['user.activity-recorded.v1'].parse({
      id: newId(),
      occurredAt: `2026-11-24T08:${window}:31Z`,
      organizationId: atelierNordId,
      actor: { type: 'user', id: account.id },
      version,
      userId: account.id,
      memberId: memberIds.get(account.id) ?? '',
      lastActiveAt: `2026-11-24T08:${window}:00Z`,
      ...overrides,
    });
  }

  /**
   * Sends a request as the gateway would, for a user and the organization of their session.
   *
   * @param method - HTTP method.
   * @param path - Path of the route.
   * @param account - The user.
   * @param organizationId - The organization of the token, or `null`.
   * @param body - JSON body, when there is one.
   * @returns The response.
   */
  async function call(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    account: Account,
    organizationId: string | null,
    body?: object,
  ): Promise<Response> {
    const pending = request(app.getHttpServer())
      [method](path)
      .set('Authorization', await stack.bearer(account.id, organizationId));
    return body === undefined ? pending : pending.send(body);
  }

  /**
   * Reads the activity of the membership of an account, whatever its state.
   *
   * @param account - The account.
   * @returns The row.
   */
  async function activityOf(account: Account): Promise<ActivityRow | undefined> {
    const rows = await stack.system<ActivityRow>(
      `select last_active_at, activity_version, version, updated_at from members where id = $1`,
      [memberIds.get(account.id) ?? ''],
    );
    return rows[0];
  }

  /**
   * Counts the rows of a table of Atelier Nord, to show the consumer adds none.
   *
   * @param table - `audit_entries` or `outbox_events`.
   * @returns The count.
   */
  async function countOf(table: 'audit_entries' | 'outbox_events'): Promise<number> {
    const rows = await stack.system<{ count: number }>(
      `select count(*)::int as count from ${table} where organization_id = $1`,
      [atelierNordId],
    );
    return rows[0]?.count ?? 0;
  }

  /**
   * Counts the deliveries the deduplicator recorded for an event of the consumer.
   *
   * @param eventId - The id of the event.
   * @returns The count, 1 once handled.
   */
  async function processed(eventId: string): Promise<number> {
    const rows = await stack.system<{ count: number }>(
      `select count(*)::int as count from processed_events where consumer = $1 and event_id = $2`,
      [CONSUMER, eventId],
    );
    return rows[0]?.count ?? 0;
  }

  /** The deliveries of the consumer so far. */
  function deliveries(): number {
    return stack.consumer(CONSUMER).delivered.consumer_seq;
  }

  /**
   * Waits until the consumer has acknowledged everything the stream holds for it.
   *
   * @param delivered - The deliveries it must have reached at least.
   */
  async function drained(delivered: number): Promise<void> {
    await vi.waitFor(
      () => {
        const state = stack.consumer(CONSUMER);
        expect(state.num_pending).toBe(0);
        expect(state.num_ack_pending).toBe(0);
        expect(state.delivered.consumer_seq).toBeGreaterThanOrEqual(delivered);
      },
      { timeout: 20_000, interval: 500 },
    );
  }

  /**
   * Invites an address and lets its account accept, as the gateway would.
   *
   * @param invitee - The account invited.
   * @param role - The role of the invitation.
   */
  async function join(invitee: Account, role: 'admin' | 'member' | 'guest'): Promise<void> {
    const invited = await call('post', '/internal/v1/invitations', camille, atelierNordId, {
      emails: [invitee.email],
      role,
    });
    expect(invited.status).toBe(200);
    const invitationId: string =
      (invited.body as InvitationBatchResult).invitations[0]?.invitationId ?? '';
    const accepted = await call(
      'post',
      `/internal/v1/users/${invitee.id}/invitations/${invitationId}/accept`,
      invitee,
      null,
      {},
    );
    expect(accepted.status).toBe(200);
  }

  /**
   * Lists the members of Atelier Nord as an account.
   *
   * @param account - The reader.
   * @returns The response.
   */
  async function listAs(account: Account): Promise<Response> {
    return call('get', '/internal/v1/members', account, atelierNordId);
  }

  /**
   * The activity of the member list by account, `undefined` where the answer leaves it out.
   *
   * @param response - A member list.
   * @returns The activity of each account.
   */
  function activitiesOf(response: Response): Record<string, string | null | undefined> {
    return Object.fromEntries(
      (response.body as MemberPage).items.map((member: Member) => [
        member.userId,
        member.lastActiveAt,
      ]),
    );
  }

  beforeAll(async () => {
    stack = await ServiceStack.start('member-activity');
    for (const account of [camille, ines, hugo, nadia, lea]) {
      stack.publish(
        'user.signed-up.v1',
        identityEvents['user.signed-up.v1'].parse({
          ...envelope(account, 1),
          email: account.email,
          name: account.name,
          language: 'fr',
        }),
      );
      stack.publish(
        'user.email-verified.v1',
        identityEvents['user.email-verified.v1'].parse({
          ...envelope(account, 2),
          email: account.email,
        }),
      );
    }
    vi.stubEnv('ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED', 'true');
    app = await stack.startApplication();
    await vi.waitFor(
      async () => {
        for (const account of [camille, ines, hugo, nadia, lea]) {
          const verified = await stack.migrator.query<{ email_verified: boolean }>(
            'select email_verified from directory_users where user_id = $1',
            [account.id],
          );
          expect(verified.rows[0]?.email_verified).toBe(true);
        }
      },
      { timeout: 30_000, interval: 250 },
    );

    const created = await call('post', '/internal/v1/organizations', camille, null, {
      name: 'Atelier Nord',
      teamSize: '6-20',
      primaryUse: 'product-engineering',
      inviteEmails: [],
    });
    expect(created.status).toBe(201);
    atelierNordId = (created.body as OrganizationCreated).organization.id;
    await join(ines, 'admin');
    await join(hugo, 'member');
    await join(nadia, 'guest');
    await join(lea, 'member');
    const listed = await listAs(camille);
    for (const member of (listed.body as MemberPage).items) {
      memberIds.set(member.userId, member.id);
    }
  });

  afterAll(async () => {
    await stack.stop();
  });

  describe('the consumer', () => {
    it('is the durable organization-service__project-member-activity on its own schedule', () => {
      expect(stack.consumer(CONSUMER).config).toMatchObject({
        max_deliver: 8,
        ack_wait: 30_000_000_000,
      });
    });

    it('keeps the greatest window whatever the order of arrival, without moving the membership', async () => {
      const before: ActivityRow | undefined = await activityOf(hugo);
      expect(before).toMatchObject({ last_active_at: null, activity_version: null });
      const audited: number = await countOf('audit_entries');
      const appended: number = await countOf('outbox_events');
      const delivered: number = deliveries();

      // Windows 08:10 (214) and 08:20 (216), then 08:15 (215) arrives last.
      stack.publish('user.activity-recorded.v1', recorded(hugo, '10', 214));
      stack.publish('user.activity-recorded.v1', recorded(hugo, '20', 216));
      stack.publish('user.activity-recorded.v1', recorded(hugo, '15', 215));
      await drained(delivered + 3);

      const after: ActivityRow | undefined = await activityOf(hugo);
      expect(after?.last_active_at).toEqual(new Date('2026-11-24T08:20:00Z'));
      expect(after?.activity_version).toBe(216);
      expect(after?.version).toBe(before?.version);
      expect(after?.updated_at).toEqual(before?.updated_at);
      expect(await countOf('audit_entries')).toBe(audited);
      expect(await countOf('outbox_events')).toBe(appended);
    });

    it('applies a redelivered event once and ignores an older version emitted again', async () => {
      const delivered: number = deliveries();
      const window = recorded(ines, '30', 3);
      stack.publish('user.activity-recorded.v1', window);
      await drained(delivered + 1);

      // The same event stored again, as a requeue past the duplicate window of the stream would,
      // then an older window under another id.
      stack.publish('user.activity-recorded.v1', window, newId());
      stack.publish('user.activity-recorded.v1', recorded(ines, '25', 2));
      await drained(delivered + 3);

      expect(await processed(window.id)).toBe(1);
      expect(await activityOf(ines)).toMatchObject({
        last_active_at: new Date('2026-11-24T08:30:00Z'),
        activity_version: 3,
      });
    });

    it('changes nothing for another account, another organization or an unknown membership', async () => {
      const delivered: number = deliveries();
      const events = [
        recorded(nadia, '35', 1, { userId: hugo.id }),
        recorded(nadia, '35', 1, { organizationId: newId() }),
        recorded(nadia, '35', 1, { memberId: newId() }),
      ];

      for (const event of events) {
        stack.publish('user.activity-recorded.v1', event);
      }
      await drained(delivered + 3);

      // Each one is acknowledged as handled, never retried toward a dead letter.
      for (const event of events) {
        expect(await processed(event.id)).toBe(1);
      }
      expect(deliveries()).toBe(delivered + 3);
      expect(await activityOf(nadia)).toMatchObject({
        last_active_at: null,
        activity_version: null,
      });
    });

    it('forgets the activity of a removed membership and ignores its later windows', async () => {
      const delivered: number = deliveries();
      stack.publish('user.activity-recorded.v1', recorded(lea, '40', 1));
      await drained(delivered + 1);
      expect(await activityOf(lea)).toMatchObject({ activity_version: 1 });

      const removed = await call(
        'delete',
        `/internal/v1/members/${memberIds.get(lea.id) ?? ''}`,
        camille,
        atelierNordId,
      );
      expect(removed.status).toBe(204);
      expect(await activityOf(lea)).toMatchObject({ last_active_at: null, activity_version: null });

      stack.publish('user.activity-recorded.v1', recorded(lea, '45', 2));
      await drained(delivered + 2);

      expect(await activityOf(lea)).toMatchObject({ last_active_at: null, activity_version: null });
    });
  });

  describe('the member list and the member reads', () => {
    it('answer the last activity to the owner and the admins, null while none is recorded', async () => {
      for (const reader of [camille, ines]) {
        const listed = await listAs(reader);

        expect(listed.status).toBe(200);
        conforms(ListMembersInternalResponse, listed);
        expect(activitiesOf(listed)).toEqual({
          [camille.id]: null,
          [ines.id]: '2026-11-24T08:30:00.000Z',
          [hugo.id]: '2026-11-24T08:20:00.000Z',
          [nadia.id]: null,
        });
      }

      const read = await call(
        'get',
        `/internal/v1/members/${memberIds.get(hugo.id) ?? ''}`,
        ines,
        atelierNordId,
      );
      expect(read.status).toBe(200);
      conforms(GetMemberInternalResponse, read);
      expect(read.body).toMatchObject({ lastActiveAt: '2026-11-24T08:20:00.000Z' });
      const etag: string | undefined = read.headers.etag;

      // The answer of a change of role carries it too; the window never moved the ETag.
      const changed = await call(
        'patch',
        `/internal/v1/members/${memberIds.get(hugo.id) ?? ''}`,
        ines,
        atelierNordId,
        { role: 'member' },
      );
      expect(changed.status).toBe(200);
      conforms(ChangeMemberRoleInternalResponse, changed);
      expect(changed.body).toMatchObject({ lastActiveAt: '2026-11-24T08:20:00.000Z' });
      expect(changed.headers.etag).toBe(etag);
    });

    it('never answer 304 over a newer window, while If-Match still compares the membership version', async () => {
      const path = `/internal/v1/members/${memberIds.get(hugo.id) ?? ''}`;
      const before = await call('get', path, camille, atelierNordId);
      expect(before.status).toBe(200);
      expect(before.headers['cache-control']).toBe('private, no-store');
      const etag = String(before.headers.etag);
      const version: number = (before.body as Member).version;
      expect(etag).toBe(`"${String(version)}"`);

      const delivered: number = deliveries();
      stack.publish('user.activity-recorded.v1', recorded(hugo, '25', 217));
      await drained(delivered + 1);

      // The ETag is the concurrency token of the membership: the window leaves it as it was, and a
      // conditional read with it answers the whole current member, never a 304.
      const after = await request(app.getHttpServer())
        .get(path)
        .set('Authorization', await stack.bearer(camille.id, atelierNordId))
        .set('If-None-Match', etag);
      expect(after.status).toBe(200);
      expect(after.headers['cache-control']).toBe('private, no-store');
      expect(after.headers.etag).toBe(etag);
      expect(after.body).toMatchObject({ lastActiveAt: '2026-11-24T08:25:00.000Z', version });

      // A write made from that ETag still applies: If-Match compares the membership version only.
      const stale = await request(app.getHttpServer())
        .patch(path)
        .set('Authorization', await stack.bearer(camille.id, atelierNordId))
        .set('If-Match', `"${String(version + 1)}"`)
        .send({ role: 'admin' });
      expect(stale.status).toBe(412);
      expect(stale.body).toMatchObject({
        code: 'request.version-mismatch',
        details: { version },
      });
      const changed = await request(app.getHttpServer())
        .patch(path)
        .set('Authorization', await stack.bearer(camille.id, atelierNordId))
        .set('If-Match', etag)
        .send({ role: 'admin' });
      expect(changed.status).toBe(200);
      expect(changed.headers['cache-control']).toBe('private, no-store');
      expect(changed.headers.etag).toBe(`"${String(version + 1)}"`);
      expect(changed.body).toMatchObject({
        role: 'admin',
        lastActiveAt: '2026-11-24T08:25:00.000Z',
      });

      // Back to member, from the version the change answered, for the next tests.
      const restored = await request(app.getHttpServer())
        .patch(path)
        .set('Authorization', await stack.bearer(camille.id, atelierNordId))
        .set('If-Match', String(changed.headers.etag))
        .send({ role: 'member' });
      expect(restored.status).toBe(200);
    });

    it('leave it out for a member, and a guest reads no member at all', async () => {
      const listed = await listAs(hugo);
      expect(listed.status).toBe(200);
      conforms(ListMembersInternalResponse, listed);
      for (const member of (listed.body as MemberPage).items) {
        expect(member).not.toHaveProperty('lastActiveAt');
      }

      const read = await call(
        'get',
        `/internal/v1/members/${memberIds.get(ines.id) ?? ''}`,
        hugo,
        atelierNordId,
      );
      expect(read.status).toBe(200);
      conforms(GetMemberInternalResponse, read);
      expect(read.body).not.toHaveProperty('lastActiveAt');

      const guestList = await listAs(nadia);
      expect(guestList.status).toBe(403);
      expect(JSON.stringify(guestList.body)).not.toContain('lastActiveAt');
    });
  });

  describe('the migrator', () => {
    it('clears at every start the activity a previous release left on a removed membership', async () => {
      // A release before this one removes a membership without clearing its activity: write it as
      // such a release would leave it.
      await stack.system(
        `update members set last_active_at = '2026-11-24T08:50:00Z', activity_version = 3
          where id = $1 and removed_at is not null`,
        [memberIds.get(lea.id) ?? ''],
      );
      expect(await activityOf(lea)).toMatchObject({ activity_version: 3 });
      const hugoBefore: ActivityRow | undefined = await activityOf(hugo);

      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        vi.resetModules();
        await import('../src/migrate.js');
      } finally {
        log.mockRestore();
      }

      expect(await activityOf(lea)).toMatchObject({ last_active_at: null, activity_version: null });
      // An active membership keeps its window, and its version and updated_at stay as they were.
      expect(await activityOf(hugo)).toEqual(hugoBefore);
    });
  });

  describe('the hourly cleanup', () => {
    it('is scheduled every hour, whatever the consumer switch', async () => {
      const schedules = await stack.migrator.query<{ cron: string; key: string }>(
        `select cron, coalesce(key, '') as key from pgboss.schedule where name = $1`,
        ['organization.clear-removed-member-activity'],
      );
      expect(schedules.rows).toEqual([{ cron: '23 * * * *', key: 'hourly' }]);
    });

    it('clears the activity an older replica leaves on a removal made after the migrator ran', async () => {
      // An older replica still serving removes a membership the old way: the row keeps its window.
      await stack.system(
        `update members set last_active_at = '2026-11-24T09:05:00Z', activity_version = 4
          where id = $1 and removed_at is not null`,
        [memberIds.get(lea.id) ?? ''],
      );
      expect(await activityOf(lea)).toMatchObject({ activity_version: 4 });
      const hugoBefore: ActivityRow | undefined = await activityOf(hugo);

      await app
        .get(ClearRemovedMemberActivityHandler)
        .handle({ organizationId: null, signal: new AbortController().signal });

      expect(await activityOf(lea)).toMatchObject({ last_active_at: null, activity_version: null });
      expect(await activityOf(hugo)).toEqual(hugoBefore);
    });
  });
});
