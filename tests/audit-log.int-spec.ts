import { createServer } from 'node:http';
import type { Server } from 'node:http';

import {
  QUOTA_THRESHOLD_REACHED_V1,
  QUOTA_THRESHOLD_REACHED_V2,
  quotaThresholdReachedV1Schema,
  quotaThresholdReachedV2Schema,
  SUBSCRIPTION_CHANGED_V1,
  subscriptionChangedV1Schema,
} from '@cadenway/contracts/events/billing-service';
import { eventSchemas as identityEvents } from '@cadenway/contracts/events/identity-service';
import type {
  AuditEntry,
  AuditEntryPage,
  OrganizationCreated,
} from '@cadenway/contracts/types/internal/organization-service';
import { ListAuditLogInternalResponse } from '@cadenway/contracts/validators/internal/organization-service';
import { encodeCursor } from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ForgetDeletedAccounts } from '../src/modules/organizations/application/use-cases/commands/audit/forget-deleted-accounts/forget-deleted-accounts.use-case.js';
import { PurgeExpiredAuditEntries } from '../src/modules/organizations/application/use-cases/commands/audit/purge-expired-audit-entries/purge-expired-audit-entries.use-case.js';
import { DrizzleExpiredAuditEntries } from '../src/modules/organizations/infrastructure/persistence/drizzle/repositories/audit/expired-audit-entries.repository.js';
import { FRENCH_AUDIT_CSV_CATALOG } from '../src/modules/organizations/presentation/http/mappers/audit/audit-csv-french-catalog.mapper.js';
import { newId, ServiceStack } from './support/service-stack.js';

// The audit log of an organization end to end, on real PostgreSQL and NATS: the actions of
// organization-service recorded in their own transaction with the client address the gateway
// forwards, the pages and filters of `GET /internal/v1/audit-log`, the row-level security between
// organizations, the CSV export and its limit, the purge by the retention of the plan, the facts of
// billing-service recorded once per event, and the names forgotten on `user.deleted.v1`. The people
// of the mockup: Camille Martin owns Atelier Nord, Inès Robert and Hugo Dubois are admins or
// members, Léa Petit a member and Nadia Garnier a guest.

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
const lea: Person = { id: newId(), name: 'Léa Petit', email: 'lea.petit@ateliernord.fr' };
const nadia: Person = { id: newId(), name: 'Nadia Garnier', email: 'nadia@cabinet-garnier.fr' };
const theo: Person = { id: newId(), name: 'Théo Bernard', email: 'theo.bernard@ateliernord.fr' };
const lucas: Person = {
  id: newId(),
  name: 'Lucas Fontaine',
  email: 'lucas.fontaine@ateliernord.fr',
};

/** A stored entry, for the seeding of the log. */
interface SeededEntry {
  readonly occurredAt: string;
  readonly category: string;
  readonly action: string;
  readonly actorType?: string;
  readonly actorId: string;
  readonly actorName: string | null;
  readonly targetType?: string | null;
  readonly targetId?: string | null;
  readonly targetLabel?: string | null;
  readonly targetUserId?: string | null;
  readonly ipAddress?: string | null;
  readonly details?: Record<string, unknown>;
}

/**
 * Checks a body against the validator of the contract: parsing it must keep it whole.
 *
 * @param response - The response.
 */
function conforms(response: Response): void {
  expect(ListAuditLogInternalResponse.parse(response.body)).toEqual(response.body);
}

describe('audit log', () => {
  let stack: ServiceStack;
  let app: NestExpressApplication;
  let atelierNord: string;
  const atelierSud: string = newId();
  const lumen: string = newId();
  const enterprise: string = newId();
  const west: string = newId();
  const teamPlan: string = newId();
  const memberIds: Map<string, string> = new Map<string, string>();

  /** Adds an organization owned by Camille, without going through the creation. */
  async function addOrganization(id: string, name: string, slug: string): Promise<void> {
    await stack.system(
      `insert into organizations
        (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, $2, lower($2), $3, 'fr', '1-5', 'other', $4)`,
      [id, name, slug, camille.id],
    );
    await stack.system(
      `insert into members (id, organization_id, user_id, role, joined_at)
       values (uuidv7(), $1, $2, 'owner', now())`,
      [id, camille.id],
    );
  }

  /** Adds a membership and remembers its id by account. */
  async function addMember(organizationId: string, person: Person, role: string): Promise<void> {
    const rows = await stack.system<{ id: string }>(
      `insert into members (id, organization_id, user_id, role, joined_at)
       values (uuidv7(), $1, $2, $3, now()) returning id`,
      [organizationId, person.id, role],
    );
    memberIds.set(person.id, rows[0]?.id ?? '');
  }

  /** Seeds an entry of a log, as a release would have recorded it. */
  async function seed(organizationId: string, entry: SeededEntry): Promise<string> {
    const rows = await stack.system<{ id: string }>(
      `insert into audit_entries
        (organization_id, occurred_at, category, action, actor_type, actor_id, actor_name,
         target_type, target_id, target_label, target_user_id, ip_address, details)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
      [
        organizationId,
        entry.occurredAt,
        entry.category,
        entry.action,
        entry.actorType ?? 'user',
        entry.actorId,
        entry.actorName,
        entry.targetType ?? null,
        entry.targetId ?? null,
        entry.targetLabel ?? null,
        entry.targetUserId ?? null,
        entry.ipAddress ?? null,
        JSON.stringify(entry.details ?? {}),
      ],
    );
    return rows[0]?.id ?? '';
  }

  /** `GET /internal/v1/audit-log` for an actor in an organization. */
  async function list(
    actor: Person,
    organizationId: string,
    query: Record<string, string | number> = {},
  ): Promise<Response> {
    return request(app.getHttpServer())
      .get('/internal/v1/audit-log')
      .query(query)
      .set('Authorization', await stack.bearer(actor.id, organizationId));
  }

  /** The entries of the log of an organization, as the application role reads them. */
  async function entriesOf(organizationId: string): Promise<AuditEntry[]> {
    const response = await list(camille, organizationId, { limit: 100 });
    expect(response.status).toBe(200);
    return (response.body as AuditEntryPage).items;
  }

  /** Waits until a consumer has handled everything the stream holds for it. */
  async function drained(handler: string, delivered: number): Promise<void> {
    await vi.waitFor(
      () => {
        const state = stack.consumer(`organization-service__${handler}`);
        expect(state.num_pending).toBe(0);
        expect(state.num_ack_pending).toBe(0);
        expect(state.delivered.consumer_seq).toBeGreaterThanOrEqual(delivered);
      },
      { timeout: 20_000, interval: 500 },
    );
  }

  /** How many messages a consumer was delivered so far, redeliveries included. */
  function deliveredOf(handler: string): number {
    return stack.consumer(`organization-service__${handler}`).delivered.consumer_seq;
  }

  const freePlan: string = newId();
  const offline: string = newId();
  const billingAnswers = new Map<string, Record<string, unknown>>();
  const billingCalls: string[] = [];
  // Billing's `getBillingEntitlementInternal`: the entitlement of the organization the signed token
  // names, if the scenario gives one.
  const billing: Server = createServer((incoming, outgoing) => {
    const token = (incoming.headers.authorization ?? '').replace(/^Bearer /u, '');
    const claims = Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8');
    const organizationId = [...billingAnswers.keys(), offline].find((id) => claims.includes(id));
    billingCalls.push(organizationId ?? 'unknown');
    const answer = organizationId === undefined ? undefined : billingAnswers.get(organizationId);
    outgoing.setHeader('Cache-Control', 'private, no-store');
    if (incoming.url !== '/internal/v1/billing/entitlement' || answer === undefined) {
      // Only Atelier Hors Ligne meets an unavailable Billing; the other organizations of the file
      // get an answer that confirms nothing, so the breaker of the client stays closed.
      const unavailable = organizationId === offline;
      outgoing.writeHead(unavailable ? 503 : 409, { 'Content-Type': 'application/problem+json' });
      outgoing.end(
        JSON.stringify(
          unavailable
            ? { status: 503, code: 'billing.unavailable' }
            : { status: 409, code: 'test.unconfirmed' },
        ),
      );
      return;
    }
    outgoing.writeHead(200, { 'Content-Type': 'application/json' });
    outgoing.end(JSON.stringify(answer));
  });

  beforeAll(async () => {
    await new Promise<void>((resolve) => billing.listen(0, '127.0.0.1', resolve));
    const address = billing.address();
    if (address === null || typeof address === 'string') throw new Error('No Billing address.');
    vi.stubEnv('BILLING_SERVICE_URL', `http://127.0.0.1:${String(address.port)}`);
    stack = await ServiceStack.start('audit-log');
    await stack.system(
      `insert into directory_users (user_id, name, name_key, email, email_verified)
       select (p->>'id')::uuid, p->>'name', lower(p->>'name'), p->>'email', true
       from jsonb_array_elements($1::jsonb) as p`,
      [JSON.stringify([camille, ines, hugo, lea, nadia, theo, lucas])],
    );
    await addOrganization(atelierSud, 'Atelier Sud', 'atelier-sud');
    await addOrganization(lumen, 'Coopérative Lumen', 'cooperative-lumen');
    await addOrganization(enterprise, 'Atelier Grand Compte', 'atelier-grand-compte');
    await addOrganization(west, 'Atelier Ouest', 'atelier-ouest');
    await addOrganization(teamPlan, 'Atelier Team', 'atelier-team');
    await addOrganization(freePlan, 'Atelier Gratuit', 'atelier-gratuit');
    await addOrganization(offline, 'Atelier Hors Ligne', 'atelier-hors-ligne');
    vi.stubEnv('AUDIT_LOG_BILLING_EVENTS_ENABLED', 'true');
    vi.stubEnv('AUDIT_LOG_QUOTA_V2_ENABLED', 'true');
    app = await stack.startApplication();

    const created = await request(app.getHttpServer())
      .post('/internal/v1/organizations')
      .set('Authorization', await stack.bearer(camille.id, null))
      .set('X-Forwarded-For', '192.0.2.14')
      .send({ name: 'Atelier Nord', teamSize: '6-20', primaryUse: 'product-engineering' });
    expect(created.status).toBe(201);
    atelierNord = (created.body as OrganizationCreated).organization.id;
    await addMember(atelierNord, ines, 'admin');
    await addMember(atelierNord, hugo, 'member');
    await addMember(atelierNord, lea, 'member');
    await addMember(atelierNord, nadia, 'guest');
    await addMember(atelierNord, theo, 'admin');
    await addMember(atelierNord, lucas, 'admin');
    await addMember(atelierSud, lucas, 'admin');
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      billing.close(() => {
        resolve();
      });
    });
    await stack.stop();
  });

  it('records the creation with the names and the client address the gateway forwarded', async () => {
    const response = await list(camille, atelierNord);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    conforms(response);
    const page = response.body as AuditEntryPage;
    // No plan applied yet: the legacy Free baseline, 90 days.
    expect(page.retentionDays).toBe(90);
    expect(page.nextCursor).toBeNull();
    expect(page.items).toMatchObject([
      {
        category: 'members',
        action: 'member.joined',
        actor: { type: 'user', id: camille.id, name: 'Camille Martin' },
        target: { type: 'member', label: 'Camille Martin' },
        ipAddress: '192.0.2.14',
        details: { role: 'owner' },
      },
      {
        category: 'organization',
        action: 'organization.created',
        actor: { type: 'user', id: camille.id, name: 'Camille Martin' },
        target: { type: 'organization', id: atelierNord, label: 'Atelier Nord' },
        ipAddress: '192.0.2.14',
        details: {},
      },
    ]);
  });

  it('records a change of role in its transaction, which a failed recording rolls back', async () => {
    const changed = await request(app.getHttpServer())
      .patch(`/internal/v1/members/${memberIds.get(hugo.id) ?? ''}`)
      .set('Authorization', await stack.bearer(camille.id, atelierNord))
      .set('X-Forwarded-For', '2001:db8::14')
      .send({ role: 'admin' });
    expect(changed.status).toBe(200);
    expect((await entriesOf(atelierNord))[0]).toMatchObject({
      action: 'member.role-changed',
      actor: { id: camille.id, name: 'Camille Martin' },
      target: { type: 'member', id: memberIds.get(hugo.id), label: 'Hugo Dubois' },
      ipAddress: '2001:db8::14',
      details: { role: 'admin', previousRole: 'member' },
    });

    // The entry of Inès cannot be written: her change of role must roll back with it.
    await stack.system(
      `create function refuse_audit_entry() returns trigger language plpgsql as $$
       begin
         if new.actor_id = '${ines.id}' then raise exception 'audit entry refused'; end if;
         return new;
       end $$`,
    );
    await stack.system(
      `create trigger refuse_audit_entry before insert on audit_entries
       for each row execute function refuse_audit_entry()`,
    );
    const outbox = async (): Promise<number> =>
      (await stack.system<{ count: number }>('select count(*)::int as count from outbox_events'))[0]
        ?.count ?? 0;
    const before = await outbox();
    try {
      const refused = await request(app.getHttpServer())
        .patch(`/internal/v1/members/${memberIds.get(lea.id) ?? ''}`)
        .set('Authorization', await stack.bearer(ines.id, atelierNord))
        .send({ role: 'guest' });
      expect(refused.status).toBe(500);
    } finally {
      await stack.system('drop trigger refuse_audit_entry on audit_entries');
      await stack.system('drop function refuse_audit_entry()');
    }
    expect(
      await stack.system<{ role: string; version: number }>(
        'select role, version from members where id = $1',
        [memberIds.get(lea.id)],
      ),
    ).toEqual([{ role: 'member', version: 1 }]);
    expect(await outbox()).toBe(before);
    expect((await entriesOf(atelierNord)).filter((entry) => entry.actor.id === ines.id)).toEqual(
      [],
    );
  });

  it('records no address for a caller that sends something else than one address', async () => {
    const changed = await request(app.getHttpServer())
      .patch('/internal/v1/organization')
      .set('Authorization', await stack.bearer(camille.id, atelierNord))
      .set('X-Forwarded-For', '192.0.2.14, 198.51.100.1')
      .send({ description: 'Design studio' });
    expect(changed.status).toBe(200);

    expect((await entriesOf(atelierNord))[0]).toMatchObject({
      action: 'organization.updated',
      target: { type: 'organization', label: 'Atelier Nord' },
      ipAddress: null,
      details: { changed: ['description'] },
    });
  });

  it('answers the log to the owner and the admins only', async () => {
    expect((await list(ines, atelierNord)).status).toBe(200);
    const member = await list(lea, atelierNord);
    expect(member.status).toBe(403);
    expect(member.body).toMatchObject({ code: 'organization.role-forbidden' });
    expect(member.headers['cache-control']).toBe('private, no-store');
    expect((await list(nadia, atelierNord)).status).toBe(403);
    const stranger = await list(ines, lumen);
    expect(stranger.status).toBe(404);
    expect(stranger.body).toMatchObject({ code: 'organization.not-found' });
  });

  describe('pages and filters', () => {
    const now = Date.now();
    const daysAgo = (days: number, minutes = 0): string =>
      new Date(now - days * 86_400_000 - minutes * 60_000).toISOString();
    const seeded: string[] = [];

    beforeAll(async () => {
      // Newest first: the order the list answers. Two entries share one instant.
      const entries: SeededEntry[] = [
        {
          occurredAt: daysAgo(1),
          category: 'members',
          action: 'member.role-changed',
          actorId: camille.id,
          actorName: 'Camille Martin',
          targetType: 'member',
          targetId: newId(),
          targetLabel: 'Inès Robert',
          ipAddress: '192.0.2.14',
          details: { role: 'admin', previousRole: 'member' },
        },
        {
          occurredAt: daysAgo(2),
          category: 'billing',
          action: 'quota.threshold-reached',
          actorType: 'system',
          actorId: 'billing-service',
          actorName: null,
          targetType: 'quota',
          targetId: 'storage',
          details: { metric: 'storage', thresholdPercent: 80 },
        },
        {
          occurredAt: daysAgo(3),
          category: 'invitations',
          action: 'invitation.issued',
          actorId: ines.id,
          actorName: 'Inès Robert',
          targetType: 'invitation',
          targetId: newId(),
          targetLabel: 'marc.roux@ateliernord.fr',
          ipAddress: '198.51.100.23',
          details: { role: 'member' },
        },
        {
          occurredAt: daysAgo(3),
          category: 'invitations',
          action: 'invitation.revoked',
          actorId: ines.id,
          actorName: 'Inès Robert',
          targetType: 'invitation',
          targetId: newId(),
          targetLabel: 'paul@ateliernord.fr',
          ipAddress: '198.51.100.23',
        },
        {
          occurredAt: daysAgo(5),
          category: 'organization',
          action: 'organization.updated',
          actorId: camille.id,
          actorName: '=SUM(1+1)',
          targetType: 'organization',
          targetId: atelierSud,
          targetLabel: 'Atelier Sud',
          ipAddress: '192.0.2.14',
          details: { changed: ['name'] },
        },
        {
          occurredAt: daysAgo(8),
          category: 'billing',
          action: 'subscription.changed',
          actorType: 'system',
          actorId: 'billing-service',
          actorName: null,
          details: { plan: 'team' },
        },
        {
          occurredAt: daysAgo(89),
          category: 'members',
          action: 'member.joined',
          actorId: hugo.id,
          actorName: 'Hugo Dubois',
          targetType: 'member',
          targetId: newId(),
          targetLabel: 'Hugo Dubois',
          targetUserId: hugo.id,
          details: { role: 'member' },
        },
      ];
      // Inserted in a shuffled order, so the ids do not follow the instants.
      for (const index of [3, 0, 6, 2, 5, 1, 4]) {
        const entry = entries[index];
        if (entry !== undefined) seeded[index] = await seed(atelierSud, entry);
      }
      // Atelier Sud's projected plan is Free: beyond its 90 days, never listed, even before the purge
      // deletes it.
      await stack.system(
        `insert into organization_seat_entitlements (organization_id, plan, seat_limit, version)
         values ($1, 'free', 5, 1)`,
        [atelierSud],
      );
      await seed(atelierSud, {
        occurredAt: daysAgo(91),
        category: 'members',
        action: 'member.removed',
        actorId: camille.id,
        actorName: 'Camille Martin',
        details: { role: 'member' },
      });
      await seed(lumen, {
        occurredAt: daysAgo(1),
        category: 'members',
        action: 'member.joined',
        actorId: ines.id,
        actorName: 'Inès Robert',
      });
    });

    it('pages newest first, then by id, each page within the contract', async () => {
      // Within one instant, the larger id comes first.
      const tied = [seeded[2], seeded[3]].toSorted().reverse();
      const expected = [seeded[0], seeded[1], ...tied, seeded[4], seeded[5], seeded[6]];
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const response = await list(camille, atelierSud, {
          limit: 3,
          ...(cursor === null ? {} : { cursor }),
        });
        expect(response.status).toBe(200);
        conforms(response);
        const page = response.body as AuditEntryPage;
        ids.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
      } while (cursor !== null);

      expect(ids).toEqual(expected);
    });

    it('combines the category, actor and period filters, and keeps each log in its organization', async () => {
      const byCategory = await list(camille, atelierSud, { category: 'billing,members' });
      expect((byCategory.body as AuditEntryPage).items.map((item) => item.id)).toEqual([
        seeded[0],
        seeded[1],
        seeded[5],
        seeded[6],
      ]);
      const byActor = await list(camille, atelierSud, { actorId: 'billing-service' });
      expect((byActor.body as AuditEntryPage).items.map((item) => item.id)).toEqual([
        seeded[1],
        seeded[5],
      ]);
      const byPeriod = await list(camille, atelierSud, {
        occurredFrom: daysAgo(5),
        occurredTo: daysAgo(2),
        category: 'invitations,organization',
      });
      expect((byPeriod.body as AuditEntryPage).items).toHaveLength(3);
      const all = await entriesOf(atelierSud);
      expect(all).toHaveLength(7);
      expect(all.map((item) => item.action)).not.toContain('member.removed');
      expect((await entriesOf(lumen)).map((item) => item.actor.id)).toEqual([ines.id]);
    });

    it('refuses a cursor sent with other filters, an inverted period and an unknown category', async () => {
      const first = await list(camille, atelierSud, { limit: 2, category: 'members' });
      const cursor = (first.body as AuditEntryPage).nextCursor ?? '';

      const moved = await list(camille, atelierSud, { cursor, category: 'billing' });
      expect(moved.status).toBe(400);
      expect(moved.body).toMatchObject({ code: 'request.invalid' });
      const inverted = await list(camille, atelierSud, {
        occurredFrom: daysAgo(1),
        occurredTo: daysAgo(2),
      });
      expect(inverted.status).toBe(400);
      expect(inverted.body).toMatchObject({ code: 'request.invalid' });
      expect((await list(camille, atelierSud, { category: 'security' })).status).toBe(400);
    });

    it('keeps sub-millisecond bounds and instants in the filters, the cursor and the export', async () => {
      const micro = newId();
      await addOrganization(micro, 'Atelier Micro', 'atelier-micro');
      const second = new Date(Math.floor(now / 1000) * 1000 - 86_400_000)
        .toISOString()
        .slice(0, 19);
      const instant = (micros: string): string => `${second}.${micros}Z`;
      for (const micros of ['000100', '000200', '000300']) {
        await seed(micro, {
          occurredAt: instant(micros),
          category: 'members',
          action: 'member.joined',
          actorId: camille.id,
          actorName: 'Camille Martin',
          details: { role: 'member' },
        });
      }
      const times = (response: Response): string[] =>
        (response.body as AuditEntryPage).items.map((item) => item.occurredAt);

      // A bound rounded to the millisecond would let in the entry of 100 microseconds.
      const bounded = await list(camille, micro, {
        occurredFrom: instant('000200'),
        occurredTo: instant('000300'),
      });
      expect(bounded.status).toBe(200);
      conforms(bounded);
      expect(times(bounded)).toEqual([instant('0002')]);
      const inverted = await list(camille, micro, {
        occurredFrom: instant('000201'),
        occurredTo: instant('000200'),
      });
      expect(inverted.status).toBe(400);
      expect(inverted.body).toMatchObject({ code: 'request.invalid' });

      // Bounds with more digits keep their meaning: at or after .0001004 starts at .000101, before
      // .0003001 ends after .0003.
      const finer = await list(camille, micro, {
        occurredFrom: instant('0001004'),
        occurredTo: instant('0003001'),
      });
      expect(times(finer)).toEqual([instant('0003'), instant('0002')]);
      const before = await list(camille, micro, { occurredTo: instant('0001004') });
      expect(times(before)).toEqual([instant('0001')]);
      // Two bounds of one microsecond compare by every digit: .0000016 before .0000014 is inverted.
      const invertedFiner = await list(camille, micro, {
        occurredFrom: instant('0000016'),
        occurredTo: instant('0000014'),
      });
      expect(invertedFiner.status).toBe(400);
      // A year is read as written, and one the database cannot take as written is refused.
      const ancient = await list(camille, micro, {
        occurredFrom: '0001-01-01T00:00:00Z',
        occurredTo: '1800-01-01T00:00:00Z',
      });
      expect(ancient.status).toBe(200);
      expect(times(ancient)).toEqual([]);
      const beyond = await list(camille, micro, { occurredTo: '9999-12-31T23:30:00-01:00' });
      expect(beyond.status).toBe(400);

      // A cursor of the same millisecond resumes at the next microsecond, nothing skipped or repeated.
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await list(camille, micro, {
          limit: 1,
          occurredFrom: instant('000100'),
          ...(cursor === null ? {} : { cursor }),
        });
        expect(page.status).toBe(200);
        seen.push(...times(page));
        cursor = (page.body as AuditEntryPage).nextCursor;
      } while (cursor !== null);
      expect(seen).toEqual([instant('0003'), instant('0002'), instant('0001')]);

      const exported = await request(app.getHttpServer())
        .get('/internal/v1/audit-log/export')
        .query({ occurredFrom: instant('000200') })
        .set('Authorization', await stack.bearer(camille.id, micro));
      expect(exported.status).toBe(200);
      expect(
        exported.text
          .split('\r\n')
          .slice(1, 3)
          .map((line) => line.split(';')[0]),
      ).toEqual([`"${instant('0003')}"`, `"${instant('0002')}"`]);
      const invertedExport = await request(app.getHttpServer())
        .get('/internal/v1/audit-log/export')
        .query({ occurredFrom: instant('000201'), occurredTo: instant('000200') })
        .set('Authorization', await stack.bearer(camille.id, micro));
      expect(invertedExport.status).toBe(400);
    });

    it('refuses a cursor whose instant is not a real one, and resumes after a real one', async () => {
      const unfiltered = { category: null, actorId: null, occurredFrom: null, occurredTo: null };
      const cursor = (key: string): string =>
        encodeCursor({ sort: [key], id: newId() }, unfiltered);

      for (const key of [
        '2026-02-30T18:03:00.000000Z',
        '2026-11-07T24:00:00.000000Z',
        '0000-01-01T00:00:00.000000Z',
        '2026-11-07T18:03:00.123Z',
      ]) {
        const refused = await list(camille, atelierSud, { cursor: cursor(key) });
        expect(refused.status).toBe(400);
        expect(refused.body).toMatchObject({ code: 'request.invalid' });
      }
      const resumed = await list(camille, atelierSud, {
        cursor: cursor(new Date(now - 86_400_000 * 2.5).toISOString().replace('Z', '000Z')),
      });
      expect(resumed.status).toBe(200);
      const ids = (resumed.body as AuditEntryPage).items.map((item) => item.id);
      // Every entry older than the key, none of the two newer ones.
      expect(ids.toSorted()).toEqual(
        [seeded[2], seeded[3], seeded[4], seeded[5], seeded[6]].toSorted(),
      );
    });

    it('answers the retention of the projected plan, and refuses an actor id with a NUL', async () => {
      expect(((await list(camille, atelierSud)).body as AuditEntryPage).retentionDays).toBe(90);
      const nul = await list(camille, atelierSud, { actorId: 'camille\u0000' });
      expect(nul.status).toBe(400);
      expect(nul.body).toMatchObject({ code: 'request.invalid' });
    });

    it('refuses a category given twice in the list and the export', async () => {
      const listed = await list(camille, atelierSud, { category: 'members,members' });
      expect(listed.status).toBe(400);
      expect(listed.body).toMatchObject({ code: 'request.invalid' });
      const exported = await request(app.getHttpServer())
        .get('/internal/v1/audit-log/export')
        .query({ category: 'billing,billing' })
        .set('Authorization', await stack.bearer(camille.id, atelierSud));
      expect(exported.status).toBe(400);
    });

    it('lets the application role read and write the log of its organization only', async () => {
      const pool = new pg.Pool({
        connectionString: (process.env.MIGRATION_DATABASE_URL ?? '').replaceAll(
          'organization_migrator',
          'organization_app',
        ),
        max: 1,
      });
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(`select set_config('app.organization_id', $1, true)`, [atelierSud]);
        const visible = await client.query<{ organization_id: string }>(
          'select distinct organization_id from audit_entries',
        );
        expect(visible.rows).toEqual([{ organization_id: atelierSud }]);
        await expect(
          client.query(
            `insert into audit_entries (organization_id, category, action, actor_type, actor_id)
             values ($1, 'members', 'member.joined', 'user', $2)`,
            [lumen, ines.id],
          ),
        ).rejects.toThrow(/row-level security/u);
      } finally {
        await client.query('rollback');
        client.release();
        await pool.end();
      }
    });

    it('exports the English CSV by default with formula protection, its file name and no cache', async () => {
      const response = await request(app.getHttpServer())
        .get('/internal/v1/audit-log/export')
        .query({ category: 'organization,billing' })
        .set('Authorization', await stack.bearer(camille.id, atelierSud));

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(response.headers.etag).toBeUndefined();
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="atelier-sud-audit-log-${new Date().toISOString().slice(0, 10)}.csv"`,
      );
      const lines = response.text.replace(/^\uFEFF/u, '').split('\r\n');
      expect(lines[0]).toBe('"Date";"Author";"Action";"Target";"IP address"');
      expect(lines.slice(1, 4)).toEqual([
        expect.stringMatching(
          /^"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z";"Cadenway";"sent a quota alert";"Storage at 80%";"—"$/u,
        ),
        expect.stringMatching(
          /;"'=SUM\(1\+1\)";"updated the organization profile";"Name";"192\.0\.2\.14"$/u,
        ),
        expect.stringMatching(/;"Cadenway";"changed plan";"Team";"—"$/u),
      ]);
      expect(lines.slice(4)).toEqual(['']);
    });

    it.each([
      { language: 'en', french: false },
      { language: 'en-GB', french: false },
      { language: 'fr', french: true },
      { language: 'fr-CA', french: true },
    ])(
      'exports the CSV in the language $language the gateway forwards',
      async ({ language, french }: { language: string; french: boolean }) => {
        const response = await request(app.getHttpServer())
          .get('/internal/v1/audit-log/export')
          .query({ category: 'billing', language })
          .set('Authorization', await stack.bearer(camille.id, atelierSud));

        expect(response.status).toBe(200);
        const lines = response.text.replace(/^\uFEFF/u, '').split('\r\n');
        const fr = FRENCH_AUDIT_CSV_CATALOG;
        const expected: readonly string[] = french
          ? [
              fr.headers.map((header: string) => `"${header}"`).join(';'),
              `;"Cadenway";"${fr.actions.quotaAlert}";"${fr.threshold(fr.metrics.storage ?? '', '80')}";"—"`,
              `;"Cadenway";"${fr.actions.planChanged}";"${fr.plans.team ?? ''}";"—"`,
            ]
          : [
              '"Date";"Author";"Action";"Target";"IP address"',
              ';"Cadenway";"sent a quota alert";"Storage at 80%";"—"',
              ';"Cadenway";"changed plan";"Team";"—"',
            ];
        expect(lines[0]).toBe(expected[0]);
        expect(lines.slice(1, 3).map((line: string) => line.slice(line.indexOf(';')))).toEqual(
          expected.slice(1),
        );
        expect(lines.slice(3)).toEqual(['']);
      },
    );
    it('refuses an export of more than 10,000 entries before any byte, and answers a narrower one', async () => {
      await stack.system(
        `insert into audit_entries (organization_id, occurred_at, category, action, actor_type, actor_id)
         select $1, now() - make_interval(secs => n), 'members', 'member.joined', 'user', $2
         from generate_series(1, 10001) as n`,
        [west, camille.id],
      );
      const authorization = await stack.bearer(camille.id, west);

      const refused = await request(app.getHttpServer())
        .get('/internal/v1/audit-log/export')
        .set('Authorization', authorization);
      expect(refused.status).toBe(422);
      expect(refused.headers['content-type']).toMatch(/^application\/problem\+json/u);
      expect(refused.headers['content-disposition']).toBeUndefined();
      expect(refused.body).toMatchObject({
        code: 'audit-log.export-row-limit-reached',
        details: { maxRows: 10_000 },
      });
      const narrower = await request(app.getHttpServer())
        .get('/internal/v1/audit-log/export')
        .query({ occurredFrom: new Date(Date.now() - 600_000).toISOString() })
        .set('Authorization', authorization);
      expect(narrower.status).toBe(200);
    });

    it('reads the pages and the actor filter of a log by index, in the tenant transaction', async () => {
      // Atelier Ouest holds 10,001 entries, the other organizations a few each.
      await stack.system('analyze audit_entries');
      const pool = new pg.Pool({
        connectionString: (process.env.MIGRATION_DATABASE_URL ?? '').replaceAll(
          'organization_migrator',
          'organization_app',
        ),
        max: 1,
      });
      const plan = async (organizationId: string, filter: string): Promise<string> => {
        const client = await pool.connect();
        try {
          await client.query('begin read only');
          await client.query(`select set_config('app.organization_id', $1, true)`, [
            organizationId,
          ]);
          const result = await client.query<{ 'QUERY PLAN': unknown }>(
            `explain (format json)
             select id from audit_entries
             where organization_id = '${organizationId}'
               and occurred_at >= now() - interval '90 days' ${filter}
             order by occurred_at desc, id desc limit 51`,
          );
          return JSON.stringify(result.rows[0]?.['QUERY PLAN']);
        } finally {
          await client.query('rollback');
          client.release();
        }
      };

      try {
        for (const organizationId of [west, lumen]) {
          const page = await plan(organizationId, '');
          expect(page).toContain('audit_entries_organization_occurred_index');
          expect(page).not.toContain('Seq Scan');
          expect(page).not.toContain('"Node Type":"Sort"');
          // Every entry of Atelier Ouest is Camille's: either index then reads in order.
          const byActor = await plan(organizationId, `and actor_id = '${camille.id}'`);
          expect(byActor).toMatch(/audit_entries_organization_(?:actor|occurred)_index/u);
          expect(byActor).not.toContain('Seq Scan');
          expect(byActor).not.toContain('"Node Type":"Sort"');
        }
        // No billing entry in Atelier Ouest: the category index finds none at once.
        const byCategory = await plan(west, `and category = 'billing'`);
        expect(byCategory).toContain('audit_entries_organization_category_index');
        expect(byCategory).not.toContain('Seq Scan');
        expect(byCategory).not.toContain('"Node Type":"Sort"');
      } finally {
        await pool.end();
      }
    });
  });
  describe('purge', () => {
    const at = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();
    const entry = (days: number): SeededEntry => ({
      occurredAt: at(days),
      category: 'members',
      action: 'member.joined',
      actorId: camille.id,
      actorName: 'Camille Martin',
    });
    const answer = (plan: string): Record<string, unknown> => ({
      plan,
      seatLimit: plan === 'free' ? 5 : 50,
      storageByteLimit: plan === 'free' ? 2_000_000_000 : 100_000_000_000,
      version: plan === 'free' ? 0 : 1,
    });
    const apply = async (organizationId: string, plan: string, version = 1): Promise<void> => {
      await stack.system(
        `insert into organization_seat_entitlements (organization_id, plan, seat_limit, version)
         values ($1, $2, 50, $3)
         on conflict (organization_id) do update set plan = $2, version = $3`,
        [organizationId, plan, version],
      );
    };
    const remaining = async (ids: readonly string[]): Promise<string[]> =>
      (
        await stack.system<{ id: string }>(
          'select id from audit_entries where id = any($1::uuid[])',
          [ids],
        )
      )
        .map((row) => row.id)
        .toSorted();
    const projections = async (): Promise<unknown[]> =>
      stack.system(
        'select organization_id, plan, version::text from organization_seat_entitlements order by 1',
      );

    it('applies the applied plan, Free without one, and lets Billing only keep entries longer', async () => {
      // Applied Enterprise: never shortened, whatever Billing says.
      await apply(enterprise, 'enterprise');
      billingAnswers.set(enterprise, answer('team'));
      // Applied Team, Billing says Enterprise: vetoed.
      await apply(teamPlan, 'team');
      billingAnswers.set(teamPlan, answer('enterprise'));
      // No projection: the legacy Free baseline, 90 days, which Billing confirms.
      billingAnswers.set(freePlan, answer('free'));
      const enterpriseKept = await seed(enterprise, entry(120));
      const enterpriseOld = await seed(enterprise, entry(731));
      const vetoedKept = await seed(teamPlan, entry(120));
      const freeOld = await seed(freePlan, entry(91));
      const freeKept = await seed(freePlan, entry(89));
      // No projection and Billing down: kept.
      const downKept = await seed(offline, entry(91));
      const before = await projections();
      billingCalls.length = 0;

      await app.get(PurgeExpiredAuditEntries).execute(new AbortController().signal);

      expect(
        await remaining([enterpriseKept, enterpriseOld, vetoedKept, freeOld, freeKept, downKept]),
      ).toEqual([enterpriseKept, vetoedKept, freeKept, downKept].toSorted());
      // An applied Enterprise is not even asked; the entry past 730 days goes without asking.
      expect(billingCalls).not.toContain(enterprise);
      expect(billingCalls).toEqual(expect.arrayContaining([teamPlan, freePlan, offline]));
      // The purge writes nothing to the projection.
      expect(await projections()).toEqual(before);
      // The list answers the applied plan: Free without a projection.
      expect(((await list(camille, freePlan)).body as AuditEntryPage).retentionDays).toBe(90);
      expect(((await list(camille, enterprise)).body as AuditEntryPage).retentionDays).toBe(730);
    });

    it('skips a batch when the applied plan changed between the window and the batch', async () => {
      const changing = newId();
      await addOrganization(changing, 'Atelier Changeant', 'atelier-changeant');
      await apply(changing, 'team');
      billingAnswers.set(changing, answer('team'));
      const old = await seed(changing, entry(120));
      const client = await stack.migrator.connect();
      let purge: Promise<unknown> | undefined;
      try {
        await client.query('begin');
        await client.query(`select set_config('app.system_access', 'on', true)`);
        // The lock ApplySeatEntitlement holds while it applies a Billing snapshot.
        await client.query(
          `select pg_advisory_xact_lock(hashtextextended('organization-seat-admission:' || $1::uuid::text, 0))`,
          [changing],
        );
        await stack.system('update audit_log_states set purge_after_organization_id = null');
        purge = app.get(PurgeExpiredAuditEntries).execute(new AbortController().signal);
        await vi.waitFor(
          async () => {
            const waiting = await stack.system(
              `select 1 from pg_locks where locktype = 'advisory' and not granted`,
            );
            expect(waiting).toHaveLength(1);
          },
          { timeout: 4_000, interval: 50 },
        );
        // A newer snapshot of the same plan is applied meanwhile.
        await client.query(
          `update organization_seat_entitlements set version = 2 where organization_id = $1`,
          [changing],
        );
        await client.query('commit');
      } finally {
        client.release();
      }

      await purge;
      expect(await remaining([old])).toEqual([old]);
      // The next run reads the new version and deletes it.
      await stack.system('update audit_log_states set purge_after_organization_id = null');
      await app.get(PurgeExpiredAuditEntries).execute(new AbortController().signal);
      expect(await remaining([old])).toEqual([]);
    });

    it('reads an applied version above 2^31 exactly, so the window never fails on it', async () => {
      const renewed = newId();
      await addOrganization(renewed, 'Atelier Renewed', 'atelier-renewed');
      // A version past the range of a 32-bit integer, which the projection's bigint holds.
      await apply(renewed, 'team', 3_000_000_001);
      billingAnswers.set(renewed, answer('team'));
      const old = await seed(renewed, entry(91));
      const kept = await seed(renewed, entry(89));
      await stack.system('update audit_log_states set purge_after_organization_id = null');

      await app.get(PurgeExpiredAuditEntries).execute(new AbortController().signal);

      expect(await remaining([old, kept])).toEqual([kept]);
    });

    it('reaches every organization in turn, whatever the backlog of the first', async () => {
      const large = '00000000-0000-7000-8000-000000000001';
      const small = 'ffffffff-ffff-7fff-bfff-fffffffffffe';
      await addOrganization(large, 'Atelier Volumineux', 'atelier-volumineux');
      await addOrganization(small, 'Atelier Discret', 'atelier-discret');
      billingAnswers.set(large, answer('team'));
      billingAnswers.set(small, answer('team'));
      await stack.system(
        `insert into audit_entries (organization_id, occurred_at, category, action, actor_type, actor_id)
         select $1, now() - interval '100 days' - make_interval(secs => n), 'members', 'member.joined',
                'user', $2
         from generate_series(1, 6000) as n`,
        [large, camille.id],
      );
      const smallOld = await seed(small, entry(91));
      await stack.system('update audit_log_states set purge_after_organization_id = null');
      const left = async (): Promise<number> =>
        (
          await stack.system<{ count: number }>(
            'select count(*)::int as count from audit_entries where organization_id = $1',
            [large],
          )
        )[0]?.count ?? 0;

      await app.get(PurgeExpiredAuditEntries).execute(new AbortController().signal);

      // Five batches for the first organization, then the others in the same run.
      expect(await left()).toBe(1_000);
      expect(await remaining([smallOld])).toEqual([]);
      await app.get(PurgeExpiredAuditEntries).execute(new AbortController().signal);
      expect(await left()).toBe(0);
    });
  });

  it('records each fact of billing-service once, without address, at the instant of the fact', async () => {
    const start = (
      await stack.system<{ started_at: Date }>('select started_at from audit_log_states')
    )[0]?.started_at;
    if (start === undefined) throw new Error('The audit log has no start.');
    // Whole seconds after the start of the log, whenever the stack started.
    const quotaInstant = new Date(
      Math.max(
        Math.floor(Date.now() / 1000) * 1000 - 1_000,
        Math.ceil(start.getTime() / 1000) * 1000 + 1_000,
      ),
    );
    const quotaAt = quotaInstant.toISOString();
    const subscriptionAt = new Date(quotaInstant.getTime() + 1_000).toISOString();
    // A fact committed before the log started is outside it, even delivered after.
    const beforeStart = subscriptionChangedV1Schema.parse({
      id: newId(),
      occurredAt: new Date(start.getTime() - 86_400_000).toISOString(),
      organizationId: atelierNord,
      actor: { type: 'system', id: 'billing-service' },
      version: 1,
      plan: 'enterprise',
      seatLimit: 18,
      storageByteLimit: 100_000_000_000,
    });
    const subscription = subscriptionChangedV1Schema.parse({
      id: newId(),
      occurredAt: subscriptionAt,
      organizationId: atelierNord,
      actor: { type: 'system', id: 'billing-service' },
      version: 1,
      plan: 'team',
      seatLimit: 18,
      storageByteLimit: 100_000_000_000,
    });
    const quota = quotaThresholdReachedV1Schema.parse({
      id: newId(),
      occurredAt: quotaAt,
      organizationId: atelierNord,
      actor: { type: 'system', id: 'billing-service' },
      version: 2,
      metric: 'storage',
      thresholdPercent: 80,
      used: 1_600_000_000,
      limit: 2_000_000_000,
    });
    stack.publish(SUBSCRIPTION_CHANGED_V1, beforeStart);
    stack.publish(SUBSCRIPTION_CHANGED_V1, subscription);
    // A redelivery under another message id, which the broker does not deduplicate.
    stack.publish(SUBSCRIPTION_CHANGED_V1, subscription, newId());
    stack.publish(QUOTA_THRESHOLD_REACHED_V1, quota);
    stack.publish(QUOTA_THRESHOLD_REACHED_V1, quota, newId());

    await drained('record-subscription-change', 3);
    await drained('record-quota-threshold', 2);

    const billing = (await entriesOf(atelierNord)).filter((item) => item.category === 'billing');
    expect(billing).toEqual([
      {
        id: expect.any(String) as unknown,
        occurredAt: subscriptionAt.replace('.000Z', 'Z'),
        category: 'billing',
        action: 'subscription.changed',
        actor: { type: 'system', id: 'billing-service', name: null },
        target: null,
        ipAddress: null,
        details: { plan: 'team' },
      },
      {
        id: expect.any(String) as unknown,
        occurredAt: quotaAt.replace('.000Z', 'Z'),
        category: 'billing',
        action: 'quota.threshold-reached',
        actor: { type: 'system', id: 'billing-service', name: null },
        target: { type: 'quota', id: 'storage', label: null },
        ipAddress: null,
        details: { metric: 'storage', thresholdPercent: 80 },
      },
    ]);
  });

  it('records a monthly allowance crossing of quota.threshold-reached.v2 once, and leaves its seats twin to v1', async () => {
    const mensuel: string = newId();
    await addOrganization(mensuel, 'Atelier Mensuel', 'atelier-mensuel');
    const start = (
      await stack.system<{ started_at: Date }>('select started_at from audit_log_states')
    )[0]?.started_at;
    if (start === undefined) throw new Error('The audit log has no start.');
    const seatsInstant = new Date(
      Math.max(
        Math.floor(Date.now() / 1000) * 1000 - 2_000,
        Math.ceil(start.getTime() / 1000) * 1000 + 1_000,
      ),
    );
    const seatsAt = seatsInstant.toISOString();
    const apiCallsAt = new Date(seatsInstant.getTime() + 1_000).toISOString();
    const billingActor = { type: 'system', id: 'billing-service' } as const;
    // Billing publishes v1 and v2 of the same seats crossing, same version and instant.
    const seatsV1 = quotaThresholdReachedV1Schema.parse({
      id: newId(),
      occurredAt: seatsAt,
      organizationId: mensuel,
      actor: billingActor,
      version: 3,
      metric: 'seats',
      thresholdPercent: 80,
      used: 8,
      limit: 10,
    });
    const seatsV2 = quotaThresholdReachedV2Schema.parse({
      ...seatsV1,
      id: newId(),
      periodStart: null,
    });
    const apiCalls = quotaThresholdReachedV2Schema.parse({
      id: newId(),
      occurredAt: apiCallsAt,
      organizationId: mensuel,
      actor: billingActor,
      version: 1,
      metric: 'api-calls',
      thresholdPercent: 80,
      used: 8_000,
      limit: 10_000,
      periodStart: '2026-12-01T00:00:00Z',
    });
    const unknown = quotaThresholdReachedV2Schema.parse({
      ...apiCalls,
      id: newId(),
      metric: 'webhook-deliveries',
    });
    // Each consumer must have handled what this test publishes, whatever earlier tests delivered.
    const v1Before: number = deliveredOf('record-quota-threshold');
    const v2Before: number = deliveredOf('record-quota-threshold-v2');
    stack.publish(QUOTA_THRESHOLD_REACHED_V1, seatsV1);
    stack.publish(QUOTA_THRESHOLD_REACHED_V2, seatsV2);
    stack.publish(QUOTA_THRESHOLD_REACHED_V2, apiCalls);
    // A redelivery under another message id, which the broker does not deduplicate.
    stack.publish(QUOTA_THRESHOLD_REACHED_V2, apiCalls, newId());
    stack.publish(QUOTA_THRESHOLD_REACHED_V2, unknown);

    await drained('record-quota-threshold-v2', v2Before + 4);
    await drained('record-quota-threshold', v1Before + 1);

    const response = await list(camille, mensuel, { limit: 100 });
    expect(response.status).toBe(200);
    conforms(response);
    expect((response.body as AuditEntryPage).items).toEqual([
      {
        id: expect.any(String) as unknown,
        occurredAt: apiCallsAt.replace('.000Z', 'Z'),
        category: 'billing',
        action: 'quota.threshold-reached',
        actor: { type: 'system', id: 'billing-service', name: null },
        target: { type: 'quota', id: 'api-calls', label: null },
        ipAddress: null,
        details: { metric: 'api-calls', thresholdPercent: 80, periodStart: '2026-12-01T00:00:00Z' },
      },
      {
        id: expect.any(String) as unknown,
        occurredAt: seatsAt.replace('.000Z', 'Z'),
        category: 'billing',
        action: 'quota.threshold-reached',
        actor: { type: 'system', id: 'billing-service', name: null },
        target: { type: 'quota', id: 'seats', label: null },
        ipAddress: null,
        details: { metric: 'seats', thresholdPercent: 80 },
      },
    ]);
    // The seats entry is keyed by its v1 event id, the monthly one by a UUID v5 of its v2 event id.
    const keys = await stack.system<{ metric: string; key: string }>(
      `select target_id as metric, source_event_id::text as key from audit_entries
       where organization_id = $1 order by target_id`,
      [mensuel],
    );
    expect(keys).toEqual([
      {
        metric: 'api-calls',
        key: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab]/u) as unknown,
      },
      { metric: 'seats', key: seatsV1.id },
    ]);
    expect(keys[0]?.key).not.toBe(apiCalls.id);
  });

  it('terminates a monthly crossing without the first instant of its month, recording nothing', async () => {
    const sansMois: string = newId();
    await addOrganization(sansMois, 'Atelier Sans Mois', 'atelier-sans-mois');
    const crossing = {
      occurredAt: new Date(Math.floor(Date.now() / 1000) * 1000 - 1_000).toISOString(),
      organizationId: sansMois,
      actor: { type: 'system', id: 'billing-service' },
      version: 1,
      metric: 'api-calls',
      thresholdPercent: 80,
      used: 8_000,
      limit: 10_000,
    } as const;
    // Both are valid for the schema of the contract, not for the meaning of `periodStart`.
    const withoutMonth = quotaThresholdReachedV2Schema.parse({
      ...crossing,
      id: newId(),
      periodStart: null,
    });
    const midMonth = quotaThresholdReachedV2Schema.parse({
      ...crossing,
      id: newId(),
      metric: 'automation-runs',
      periodStart: '2026-12-15T00:00:00Z',
    });
    const before: number = deliveredOf('record-quota-threshold-v2');

    stack.publish(QUOTA_THRESHOLD_REACHED_V2, withoutMonth);
    stack.publish(QUOTA_THRESHOLD_REACHED_V2, midMonth);
    await drained('record-quota-threshold-v2', before + 2);
    // Terminated as invalid payloads: delivered once each, never again after the first
    // redelivery delay (1 s) that a failing handler would get.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 2_500);
    });

    const state = stack.consumer('organization-service__record-quota-threshold-v2');
    expect(state.delivered.consumer_seq).toBe(before + 2);
    expect(state.num_ack_pending).toBe(0);
    expect(await entriesOf(sansMois)).toEqual([]);
    // Refused before the handler: the deduplicator recorded neither event.
    const processed = await stack.system(
      'select 1 from processed_events where event_id = any($1)',
      [[withoutMonth.id, midMonth.id]],
    );
    expect(processed).toHaveLength(0);
  });

  it('forgets the name of a deleted account as actor, target and previous owner, keeping the ids', async () => {
    // Hugo, admin since the change of role, makes Léa a guest.
    const changed = await request(app.getHttpServer())
      .patch(`/internal/v1/members/${memberIds.get(lea.id) ?? ''}`)
      .set('Authorization', await stack.bearer(hugo.id, atelierNord))
      .set('X-Forwarded-For', '203.0.113.9')
      .send({ role: 'guest' });
    expect(changed.status).toBe(200);
    const transfer = await seed(atelierSud, {
      occurredAt: new Date().toISOString(),
      category: 'organization',
      action: 'organization.ownership-transferred',
      actorId: camille.id,
      actorName: 'Camille Martin',
      targetType: 'member',
      targetId: newId(),
      targetLabel: 'Camille Martin',
      details: { previousOwnerUserId: hugo.id, previousOwnerName: 'Hugo Dubois' },
    });
    const deletion = identityEvents['user.deleted.v1'].parse({
      id: newId(),
      occurredAt: new Date().toISOString(),
      organizationId: null,
      actor: { type: 'system', id: 'identity-service' },
      version: 5,
      userId: hugo.id,
    });

    stack.publish('user.deleted.v1', deletion);
    await vi.waitFor(
      async () => {
        expect(
          await stack.system('select 1 from processed_events where event_id = $1', [deletion.id]),
        ).toHaveLength(1);
      },
      { timeout: 20_000, interval: 500 },
    );

    const nord = await entriesOf(atelierNord);
    expect(nord[0]).toMatchObject({
      action: 'member.removed',
      actor: { type: 'system', id: 'organization-service', name: null },
      target: { type: 'member', id: memberIds.get(hugo.id), label: null },
      ipAddress: null,
      details: { role: 'admin' },
    });
    expect(nord.find((item) => item.ipAddress === '203.0.113.9')).toMatchObject({
      action: 'member.role-changed',
      actor: { id: hugo.id, name: null },
      target: { label: 'Léa Petit' },
    });
    expect(
      nord.find(
        (item) => item.action === 'member.role-changed' && item.ipAddress === '2001:db8::14',
      ),
    ).toMatchObject({
      actor: { name: 'Camille Martin' },
      target: { id: memberIds.get(hugo.id), label: null },
    });
    const sud = await entriesOf(atelierSud);
    expect(sud.find((item) => item.id === transfer)?.details).toEqual({
      previousOwnerUserId: hugo.id,
      previousOwnerName: null,
    });
    expect(sud.find((item) => item.action === 'member.joined')).toMatchObject({
      actor: { id: hugo.id, name: null },
      target: { label: null },
    });
  });
  describe('a deletion overlapping an action that names the account', () => {
    /** Waits until at least `count` sessions wait for a lock. */
    async function waiting(count: number): Promise<void> {
      await vi.waitFor(
        async () => {
          const rows = await stack.system('select 1 from pg_locks where not granted');
          expect(rows.length).toBeGreaterThanOrEqual(count);
        },
        { timeout: 3_000, interval: 25 },
      );
    }

    it('dates an action when it takes effect, not when its transaction started', async () => {
      // Camille's request starts first and waits for her directory entry, as behind an update of
      // her profile; Lucas's change of the same profile commits meanwhile.
      const client = await stack.migrator.connect();
      let first: Promise<Response> | undefined;
      try {
        await client.query('begin');
        await client.query('select 1 from directory_users where user_id = $1 for update', [
          camille.id,
        ]);
        const authorization = await stack.bearer(camille.id, atelierSud);
        first = request(app.getHttpServer())
          .patch('/internal/v1/organization')
          .set('Authorization', authorization)
          .send({ description: 'Studio Sud, latest version' })
          .then((response) => response);
        await waiting(1);
        const second = await request(app.getHttpServer())
          .patch('/internal/v1/organization')
          .set('Authorization', await stack.bearer(lucas.id, atelierSud))
          .send({ description: 'Studio Sud' });
        expect(second.status).toBe(200);
        await client.query('commit');
      } finally {
        client.release();
      }
      expect((await first).status).toBe(200);

      const updates = (await entriesOf(atelierSud)).filter(
        (item) =>
          item.action === 'organization.updated' &&
          (item.actor.id === camille.id || item.actor.id === lucas.id) &&
          item.ipAddress === null,
      );
      // The newest first: Camille's change, which took effect last, then Lucas's.
      expect(updates.slice(0, 2).map((item) => item.actor.id)).toEqual([camille.id, lucas.id]);
      expect(
        (
          await request(app.getHttpServer())
            .get('/internal/v1/organization')
            .set('Authorization', await stack.bearer(camille.id, atelierSud))
        ).body,
      ).toMatchObject({ description: 'Studio Sud, latest version' });
    });

    it('forgets an actor whatever the spelling of the account id in the token', async () => {
      const changed = await request(app.getHttpServer())
        .patch('/internal/v1/organization')
        .set('Authorization', await stack.bearer(lucas.id.toUpperCase(), atelierNord))
        .send({ description: 'Atelier de Lucas' })
        .then((response) => response);
      expect(changed.status).toBe(200);
      const recorded = (await entriesOf(atelierNord))[0];
      expect(recorded).toMatchObject({
        action: 'organization.updated',
        actor: { id: lucas.id, name: 'Lucas Fontaine' },
      });
      const deletion = identityEvents['user.deleted.v1'].parse({
        id: newId(),
        occurredAt: new Date().toISOString(),
        organizationId: null,
        actor: { type: 'system', id: 'identity-service' },
        version: 5,
        userId: lucas.id,
      });

      stack.publish('user.deleted.v1', deletion);
      await vi.waitFor(
        async () => {
          expect(
            await stack.system('select 1 from processed_events where event_id = $1', [deletion.id]),
          ).toHaveLength(1);
        },
        { timeout: 20_000, interval: 250 },
      );

      // Hidden at once, then cleared by the reconciliation, which finds the lower-cased id.
      const listed = (await entriesOf(atelierNord)).find((item) => item.id === recorded?.id);
      expect(listed).toMatchObject({ actor: { id: lucas.id, name: null } });
      await app.get(ForgetDeletedAccounts).execute(new AbortController().signal);
      expect(
        await stack.system('select actor_id, actor_name from audit_entries where id = $1', [
          recorded?.id,
        ]),
      ).toEqual([{ actor_id: lucas.id, actor_name: null }]);
    });

    it('deletes an account without clearing its entries in the same transaction', async () => {
      const manon = newId();
      await stack.system(
        `insert into directory_users (user_id, name, name_key, email, email_verified)
         values ($1, 'Manon Leroy', 'manon leroy', 'manon.leroy@ateliernord.fr', true)`,
        [manon],
      );
      await stack.system(
        `insert into audit_entries
           (organization_id, occurred_at, category, action, actor_type, actor_id, actor_name)
         select $1, now() - make_interval(secs => n), 'invitations', 'invitation.revoked', 'user',
                $2, 'Manon Leroy'
         from generate_series(1, 2500) as n`,
        [atelierSud, manon],
      );
      const named = async (): Promise<number> =>
        (
          await stack.system<{ count: number }>(
            `select count(*)::int as count from audit_entries
             where actor_id = $1 and actor_name is not null`,
            [manon],
          )
        )[0]?.count ?? 0;
      const deletion = identityEvents['user.deleted.v1'].parse({
        id: newId(),
        occurredAt: new Date().toISOString(),
        organizationId: null,
        actor: { type: 'system', id: 'identity-service' },
        version: 3,
        userId: manon,
      });

      stack.publish('user.deleted.v1', deletion);
      await vi.waitFor(
        async () => {
          expect(
            await stack.system('select 1 from processed_events where event_id = $1', [deletion.id]),
          ).toHaveLength(1);
        },
        { timeout: 20_000, interval: 250 },
      );

      // The deletion committed the tombstone alone: the 2,500 names stay stored, hidden when read.
      expect(await named()).toBe(2_500);
      const page = await list(camille, atelierSud, { actorId: manon, limit: 100 });
      expect((page.body as AuditEntryPage).items.every((item) => item.actor.name === null)).toBe(
        true,
      );
      // The reconciliation clears them in batches of 1,000.
      expect(
        await app.get(ForgetDeletedAccounts).execute(new AbortController().signal),
      ).toBeGreaterThanOrEqual(2_500);
      expect(await named()).toBe(0);
    });

    it('hides at once the names of an account the directory holds as deleted', async () => {
      const zoe = newId();
      const entry = await seed(atelierSud, {
        occurredAt: new Date().toISOString(),
        category: 'members',
        action: 'member.removed',
        actorId: zoe,
        actorName: 'Zoé Lambert',
        targetType: 'member',
        targetId: newId(),
        targetLabel: 'Zoé Lambert',
        targetUserId: zoe,
        details: { role: 'member' },
      });
      // A deletion applied by a release without the audit log: the directory forgets the account,
      // the log is not reconciled yet.
      await stack.system(`insert into directory_users (user_id, deleted) values ($1, true)`, [zoe]);

      const listed = (await entriesOf(atelierSud)).find((item) => item.id === entry);
      expect(listed).toMatchObject({ actor: { id: zoe, name: null }, target: { label: null } });
      const exported = await request(app.getHttpServer())
        .get('/internal/v1/audit-log/export')
        .query({ actorId: zoe.toUpperCase() })
        .set('Authorization', await stack.bearer(camille.id, atelierSud));
      expect(exported.text.split('\r\n')[1]).toMatch(
        /;"Former member";"removed Former member";"Member";"—"$/u,
      );
      expect(
        await stack.system('select actor_name from audit_entries where id = $1', [entry]),
      ).toEqual([{ actor_name: 'Zoé Lambert' }]);
    });

    it('records no name when the deletion commits while the action waits for it', async () => {
      const client = await stack.migrator.connect();
      let pending: Promise<Response> | undefined;
      try {
        await client.query('begin');
        await client.query('select 1 from directory_users where user_id = $1 for update', [
          theo.id,
        ]);
        const authorization = await stack.bearer(theo.id, atelierNord);
        pending = request(app.getHttpServer())
          .patch('/internal/v1/organization')
          .set('Authorization', authorization)
          .set('X-Forwarded-For', '203.0.113.77')
          .send({ description: 'Atelier de design' })
          .then((response) => response);
        await waiting(1);
        await client.query(
          `update directory_users
              set name = null, name_key = null, email = null, email_verified = false, deleted = true
            where user_id = $1`,
          [theo.id],
        );
        await client.query('commit');
      } finally {
        client.release();
      }

      const response = await pending;
      expect(response.status).toBe(200);
      expect((await entriesOf(atelierNord))[0]).toMatchObject({
        action: 'organization.updated',
        actor: { type: 'user', id: theo.id, name: null },
        ipAddress: '203.0.113.77',
      });
    });

    it('forgets the name of an action that committed while the deletion waited for it', async () => {
      // Inès revokes an invitation, which locks no row the deletion of her account needs but her
      // directory entry. Her entry waits on an advisory lock the test holds, so her deletion arrives
      // while the action runs, after it held that entry.
      const invited = await request(app.getHttpServer())
        .post('/internal/v1/invitations')
        .set('Authorization', await stack.bearer(camille.id, atelierNord))
        .send({ emails: ['marc.roux@ateliernord.fr'], role: 'member' });
      expect(invited.status).toBe(200);
      const invitationId = (invited.body as { invitations: { invitationId: string }[] })
        .invitations[0]?.invitationId;
      await stack.system(
        `create function delay_audit_entry() returns trigger language plpgsql as $$
         begin
           if new.actor_id = '${ines.id}' then perform pg_advisory_xact_lock(4242); end if;
           return new;
         end $$`,
      );
      await stack.system(
        `create trigger delay_audit_entry before insert on audit_entries
         for each row execute function delay_audit_entry()`,
      );
      const deletion = identityEvents['user.deleted.v1'].parse({
        id: newId(),
        occurredAt: new Date().toISOString(),
        organizationId: null,
        actor: { type: 'system', id: 'identity-service' },
        version: 5,
        userId: ines.id,
      });
      const gate = await stack.migrator.connect();
      try {
        await gate.query('select pg_advisory_lock(4242)');
        const pending = request(app.getHttpServer())
          .delete(`/internal/v1/invitations/${invitationId ?? ''}`)
          .set('Authorization', await stack.bearer(ines.id, atelierNord))
          .then((response) => response);
        await waiting(1);
        stack.publish('user.deleted.v1', deletion);
        // The deletion now waits for the directory entry the action holds.
        await waiting(2);
        await gate.query('select pg_advisory_unlock(4242)');

        expect((await pending).status).toBe(204);
        await vi.waitFor(
          async () => {
            expect(
              await stack.system('select 1 from processed_events where event_id = $1', [
                deletion.id,
              ]),
            ).toHaveLength(1);
          },
          { timeout: 20_000, interval: 250 },
        );
      } finally {
        gate.release();
        await stack.system('drop trigger delay_audit_entry on audit_entries');
        await stack.system('drop function delay_audit_entry()');
      }

      const revoked = (await entriesOf(atelierNord)).find(
        (item) => item.action === 'invitation.revoked' && item.actor.id === ines.id,
      );
      expect(revoked).toMatchObject({
        actor: { id: ines.id, name: null },
        target: { type: 'invitation', id: invitationId, label: 'marc.roux@ateliernord.fr' },
      });
    });

    it('reconciles the names that a deletion applied without the audit log left', async () => {
      const paul = newId();
      const other = newId();
      await stack.system(`insert into directory_users (user_id, deleted) values ($1, true)`, [
        paul,
      ]);
      const recent = new Date().toISOString();
      const asActor = await seed(atelierSud, {
        occurredAt: recent,
        category: 'invitations',
        action: 'invitation.revoked',
        actorId: paul,
        actorName: 'Paul Martin',
      });
      const asTarget = await seed(atelierSud, {
        occurredAt: recent,
        category: 'members',
        action: 'member.removed',
        actorId: camille.id,
        actorName: 'Camille Martin',
        targetType: 'member',
        targetId: newId(),
        targetLabel: 'Paul Martin',
        targetUserId: paul,
        details: { role: 'member' },
      });
      const asPreviousOwner = await seed(atelierSud, {
        occurredAt: recent,
        category: 'organization',
        action: 'organization.ownership-transferred',
        actorId: camille.id,
        actorName: 'Camille Martin',
        targetType: 'member',
        targetId: newId(),
        targetLabel: 'Camille Martin',
        targetUserId: camille.id,
        details: { previousOwnerUserId: paul, previousOwnerName: 'Paul Martin' },
      });
      const unrelated = await seed(atelierSud, {
        occurredAt: recent,
        category: 'members',
        action: 'member.joined',
        actorId: other,
        actorName: 'Marc Roux',
      });

      const changed = await app.get(ForgetDeletedAccounts).execute(new AbortController().signal);

      expect(changed).toBeGreaterThanOrEqual(3);
      const rows = await stack.system<{
        id: string;
        actor_name: string | null;
        target_label: string | null;
        details: Record<string, unknown>;
      }>(
        `select id, actor_name, target_label, details from audit_entries
         where id = any($1::uuid[]) order by id`,
        [[asActor, asTarget, asPreviousOwner, unrelated]],
      );
      expect(Object.fromEntries(rows.map((row) => [row.id, row]))).toEqual({
        [asActor]: { id: asActor, actor_name: null, target_label: null, details: {} },
        [asTarget]: {
          id: asTarget,
          actor_name: 'Camille Martin',
          target_label: null,
          details: { role: 'member' },
        },
        [asPreviousOwner]: {
          id: asPreviousOwner,
          actor_name: 'Camille Martin',
          target_label: 'Camille Martin',
          details: { previousOwnerUserId: paul, previousOwnerName: null },
        },
        [unrelated]: { id: unrelated, actor_name: 'Marc Roux', target_label: null, details: {} },
      });
      expect(await app.get(ForgetDeletedAccounts).execute(new AbortController().signal)).toBe(0);
    });
  });

  it('keeps the erasure cursor when a purge deletes part of a full batch under it', async () => {
    const erasure = new DrizzleExpiredAuditEntries(app.get(SystemTransactionRunner));
    // Every other name of a deleted account is already gone, from the start of the directory.
    await stack.system('update audit_log_states set forget_after_user_id = null');
    await app.get(ForgetDeletedAccounts).execute(new AbortController().signal);
    await stack.system('update audit_log_states set forget_after_user_id = null');
    const jade = newId();
    await stack.system(`insert into directory_users (user_id, deleted) values ($1, true)`, [jade]);
    const named = (): SeededEntry => ({
      occurredAt: new Date().toISOString(),
      category: 'members',
      action: 'member.joined',
      actorId: jade,
      actorName: 'Jade Lambert',
    });
    const ids = [
      await seed(atelierSud, named()),
      await seed(atelierSud, named()),
      await seed(atelierSud, named()),
    ].toSorted();
    // A batch of two selects the first two entries, which a purge deletes meanwhile.
    const purged = ids.slice(0, 2);
    const left = ids[2] ?? '';
    const client = await stack.migrator.connect();
    let step: Promise<unknown> | undefined;
    try {
      await client.query('begin');
      await client.query(`select set_config('app.system_access', 'on', true)`);
      await client.query('delete from audit_entries where id = any($1::uuid[])', [purged]);
      step = erasure.forgetDeletedAccounts(2);
      await vi.waitFor(
        async () => {
          expect(await stack.system('select 1 from pg_locks where not granted')).toHaveLength(1);
        },
        { timeout: 4_000, interval: 50 },
      );
      await client.query('commit');
    } finally {
      client.release();
    }

    // Nothing left to change in the batch, but a full selection keeps the window.
    expect(await step).toEqual({ changed: 0, wrapped: false });
    const actorName = async (): Promise<string | null | undefined> =>
      (
        await stack.system<{ actor_name: string | null }>(
          'select actor_name from audit_entries where id = $1',
          [left],
        )
      )[0]?.actor_name;
    expect(await actorName()).toBe('Jade Lambert');
    expect(await erasure.forgetDeletedAccounts(2)).toEqual({ changed: 1, wrapped: true });
    expect(await actorName()).toBeNull();
  });
});
