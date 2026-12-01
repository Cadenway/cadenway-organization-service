import { createHash, randomBytes } from 'node:crypto';

import type {
  InvitationLink,
  InvitationLinkPreview,
} from '@cadenway/contracts/types/internal/organization-service';
import {
  AcceptInvitationLinkInternalResponse,
  CreateInvitationLinkInternalResponse,
  GetInvitationLinkInternalResponse,
  InspectInvitationLinkInternalResponse,
  RegenerateInvitationLinkInternalResponse,
} from '@cadenway/contracts/validators/internal/organization-service';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { PurgeRequestReplays } from '../src/modules/organizations/application/use-cases/commands/replays/purge-request-replays/purge-request-replays.use-case.js';
import { KeyedInvitationLinkSecrets } from '../src/modules/organizations/infrastructure/adapters/security/keyed-invitation-link-secrets.adapter.js';
import { DeclaredErrors } from './support/declared-errors.js';
import type { SeenError } from './support/declared-errors.js';
import { newId, ServiceStack } from './support/service-stack.js';

// The reusable invitation link end to end, on real PostgreSQL and NATS: its creation, regeneration
// and disabling by the owner and the admins with their replays, the inspection by the join page,
// the join with its checks in the order of the contract, the lock of its slot against a concurrent
// regeneration, `member.joined.v1` naming the link, the audit entries and the purge of the replay
// records. Camille Martin owns Atelier Nord, Inès Robert is an admin, Hugo Dubois a member; Marc
// Roux joins with the link; Léa Petit has an address at lumen.coop.

/** An account of the directory and of the fake Identity. */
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
const marc: Person = { id: newId(), name: 'Marc Roux', email: 'marc.roux@ateliernord.fr' };
const theo: Person = { id: newId(), name: 'Théo Bernard', email: 'theo.bernard@ateliernord.fr' };
const lea: Person = { id: newId(), name: 'Léa Petit', email: 'lea@lumen.coop' };
const paul: Person = { id: newId(), name: 'Paul Lefèvre', email: 'paul.lefevre@ateliernord.fr' };
const zoe: Person = { id: newId(), name: 'Zoé Garnier', email: 'zoe.garnier@ateliernord.fr' };
const extra: Person = { id: newId(), name: 'Jade Morel', email: 'jade.morel@ateliernord.fr' };
const noah: Person = { id: newId(), name: 'Noah Lambert', email: 'noah.lambert@ateliernord.fr' };
const iris: Person = { id: newId(), name: 'Iris Moreau', email: 'iris.moreau@ateliernord.fr' };

/** The key of the invitation link tokens of the run, shared with the service. */
const linkSecret: string = randomBytes(32).toString('base64url');

/** The secrets of the service, to seal a token as a rotation would. */
const secrets: KeyedInvitationLinkSecrets = new KeyedInvitationLinkSecrets(linkSecret);

/**
 * Checks a body against the validator of the contract: parsing it must keep it whole.
 *
 * @param schema - The validator of the response.
 * @param response - The response.
 */
function conforms(schema: z.ZodType, response: Response): void {
  expect(schema.parse(response.body)).toEqual(response.body);
}

describe('invitation link', () => {
  let stack: ServiceStack;
  let app: NestExpressApplication;
  const atelierNord: string = newId();
  const atelierSud: string = newId();
  const errors: SeenError[] = [];

  /** Adds an organization owned by Camille. */
  async function addOrganization(id: string, name: string, slug: string): Promise<void> {
    await stack.system(
      `insert into organizations
        (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, $2, lower($2), $3, 'fr', '1-5', 'other', $4)`,
      [id, name, slug, camille.id],
    );
    await addMember(id, camille, 'owner');
  }

  /** Adds a membership. */
  async function addMember(organizationId: string, person: Person, role: string): Promise<void> {
    await stack.system(
      `insert into members (id, organization_id, user_id, role, joined_at)
       values (uuidv7(), $1, $2, $3, now())`,
      [organizationId, person.id, role],
    );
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

  /** `POST /internal/v1/organization/invitation-link` with a key. */
  async function create(
    actor: Person,
    key: string | null,
    body: Record<string, unknown> = {
      role: 'member',
      validityDays: 7,
      allowedEmailDomain: 'ateliernord.fr',
    },
    organizationId: string = atelierNord,
  ): Promise<Response> {
    const call = request(app.getHttpServer())
      .post('/internal/v1/organization/invitation-link')
      .set('Authorization', await stack.bearer(actor.id, organizationId))
      .set('X-Forwarded-For', '203.0.113.7')
      .send(body);
    return seen(
      'post',
      '/internal/v1/organization/invitation-link',
      await (key === null ? call : call.set('Idempotency-Key', key)),
    );
  }

  /** `POST /internal/v1/organization/invitation-link/regenerate` with a key. */
  async function regenerate(
    actor: Person,
    key: string,
    organizationId: string = atelierNord,
  ): Promise<Response> {
    return seen(
      'post',
      '/internal/v1/organization/invitation-link/regenerate',
      await request(app.getHttpServer())
        .post('/internal/v1/organization/invitation-link/regenerate')
        .set('Authorization', await stack.bearer(actor.id, organizationId))
        .set('Idempotency-Key', key)
        .send({}),
    );
  }

  /** `GET /internal/v1/organization/invitation-link`. */
  async function read(actor: Person): Promise<Response> {
    return seen(
      'get',
      '/internal/v1/organization/invitation-link',
      await request(app.getHttpServer())
        .get('/internal/v1/organization/invitation-link')
        .set('Authorization', await stack.bearer(actor.id, atelierNord)),
    );
  }

  /** `POST /internal/v1/invitation-links/inspection` without a session. */
  async function inspect(token: string): Promise<Response> {
    return seen(
      'post',
      '/internal/v1/invitation-links/inspection',
      await request(app.getHttpServer())
        .post('/internal/v1/invitation-links/inspection')
        .set('Authorization', await stack.anonymousBearer())
        .send({ token }),
    );
  }

  /** `POST /internal/v1/users/{userId}/invitation-links/acceptance`. */
  async function accept(actor: Person, token: string): Promise<Response> {
    const path = `/internal/v1/users/${actor.id}/invitation-links/acceptance`;
    return seen(
      'post',
      path,
      await request(app.getHttpServer())
        .post(path)
        .set('Authorization', await stack.bearer(actor.id, null))
        .send({ token }),
    );
  }

  /** The audit actions of an organization, oldest first. */
  async function auditActions(organizationId: string): Promise<
    {
      action: string;
      target_id: string | null;
      details: Record<string, unknown>;
      ip_address: string | null;
    }[]
  > {
    return stack.system(
      `select action, target_id, details, ip_address from audit_entries
       where organization_id = $1 order by occurred_at, id`,
      [organizationId],
    );
  }

  /** A connection of the migrator role, outside the service, to hold locks while it waits. */
  async function holderClient(): Promise<pg.Client> {
    const holder = new pg.Client({
      connectionString: (stack.migrator.options as { connectionString: string }).connectionString,
    });
    await holder.connect();
    return holder;
  }

  /** How many statements wait on a lock in the database. */
  async function lockWaits(): Promise<number> {
    // `pg_locks` shows every backend to any role, unlike the wait events of `pg_stat_activity`.
    const rows = await stack.system<{ count: string }>(
      `select count(distinct pid) from pg_locks where not granted`,
    );
    return Number(rows[0]?.count ?? 0);
  }

  beforeAll(async () => {
    vi.stubEnv('INVITATION_LINK_SECRET', linkSecret);
    vi.stubEnv('ORGANIZATION_SEAT_QUOTA_ENABLED', 'true');
    stack = await ServiceStack.start('invitation-link');
    const synchronized = [camille, ines, hugo, marc, theo, lea, paul, extra, noah, iris];
    await stack.system(
      `insert into directory_users (user_id, name, name_key, email, email_verified)
       select (p->>'id')::uuid, p->>'name', lower(p->>'name'), p->>'email', true
       from jsonb_array_elements($1::jsonb) as p`,
      [JSON.stringify(synchronized)],
    );
    await stack.system(`update directory_users set deletion_attempt_id = $2 where user_id = $1`, [
      paul.id,
      newId(),
    ]);
    for (const person of [...synchronized, zoe]) {
      stack.verifiedEmails.set(person.id, 1, person.email);
    }
    await addOrganization(atelierNord, 'Atelier Nord', 'atelier-nord');
    await addMember(atelierNord, ines, 'admin');
    await addMember(atelierNord, hugo, 'member');
    await addOrganization(atelierSud, 'Atelier Sud', 'atelier-sud');
    app = await stack.startApplication();
  }, 240_000);

  afterAll(async () => {
    await stack.stop();
  });

  let link: InvitationLink;

  it('creates the link for the owner, with its token, and replays it to the same key', async () => {
    expect((await create(camille, null)).status).toBe(400);
    expect((await create(hugo, 'hugo-key')).body).toMatchObject({
      status: 403,
      code: 'organization.role-forbidden',
    });
    expect((await read(camille)).body).toMatchObject({ code: 'invitation-link.not-found' });

    const created = await create(camille, 'create-key-1');

    expect(created.status).toBe(201);
    expect(created.headers.location).toBe('/internal/v1/organization/invitation-link');
    expect(created.headers['cache-control']).toBe('private, no-store');
    conforms(CreateInvitationLinkInternalResponse, created);
    link = created.body as InvitationLink;
    expect(link).toMatchObject({
      role: 'member',
      validityDays: 7,
      allowedEmailDomain: 'ateliernord.fr',
      status: 'active',
      createdBy: { userId: camille.id, name: 'Camille Martin' },
    });
    expect(Date.parse(link.expiresAt) - Date.parse(link.createdAt)).toBe(7 * 86_400_000);

    const replayed = await create(camille, 'create-key-1');
    expect(replayed.status).toBe(201);
    expect(replayed.body).toEqual(link);
    const current = await read(ines);
    expect(current.status).toBe(200);
    expect(current.headers['cache-control']).toBe('private, no-store');
    conforms(GetInvitationLinkInternalResponse, current);
    expect(current.body).toEqual(link);
    expect((await create(camille, 'create-key-1', { validityDays: 30 })).body).toMatchObject({
      status: 422,
      code: 'idempotency.key-reused',
    });
    expect((await auditActions(atelierNord)).map(({ action }) => action)).toEqual([
      'invitation-link.created',
    ]);
  });

  it('keeps the token sealed at rest and out of the audit log', async () => {
    const stored = await stack.system<{ sealed_token: string; token_digest: string }>(
      `select sealed_token, token_digest from invitation_links where organization_id = $1`,
      [atelierNord],
    );
    const replays = await stack.system<{ response: string }>(
      `select response from request_replays where organization_id = $1`,
      [atelierNord],
    );
    const audit = await auditActions(atelierNord);

    expect(stored[0]?.sealed_token).not.toContain(link.token);
    expect(stored[0]?.token_digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(replays.every(({ response }) => !response.includes(link.token))).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(link.token);
    expect(audit[0]).toMatchObject({
      target_id: link.id,
      details: { role: 'member', validityDays: 7, allowedEmailDomain: 'ateliernord.fr' },
      ip_address: '203.0.113.7',
    });
  });

  it('shows the join page a working link, and nothing for another token', async () => {
    const preview = await inspect(link.token);

    expect(preview.status).toBe(200);
    conforms(InspectInvitationLinkInternalResponse, preview);
    expect(preview.body as InvitationLinkPreview).toEqual({
      organization: {
        id: atelierNord,
        name: 'Atelier Nord',
        slug: 'atelier-nord',
        description: null,
        memberCount: 3,
      },
      role: 'member',
      allowedEmailDomain: 'ateliernord.fr',
      expiresAt: link.expiresAt,
    });
    for (const token of ['', 'short', 'x'.repeat(65), 'ExampleOnlyInvitationLinkToken0000']) {
      expect((await inspect(token)).body).toMatchObject({
        status: 404,
        code: 'invitation-link.not-found',
      });
    }
  });

  it('joins with the link once, naming the link in member.joined.v1', async () => {
    const joined = await accept(marc, link.token);

    expect(joined.status).toBe(200);
    conforms(AcceptInvitationLinkInternalResponse, joined);
    expect(joined.body).toMatchObject({
      id: atelierNord,
      name: 'Atelier Nord',
      role: 'member',
      memberCount: 4,
      plan: 'free',
    });
    await vi.waitFor(
      () => {
        expect(stack.lastEvent('member.joined.v1')).toMatchObject({
          organizationId: atelierNord,
          actor: { type: 'user', id: marc.id },
          version: 1,
          userId: marc.id,
          role: 'member',
          invitationId: null,
          invitationLinkId: link.id,
        });
      },
      { timeout: 15_000, interval: 250 },
    );
    const joinedEvent = stack.lastEvent('member.joined.v1');
    expect(JSON.stringify(joinedEvent)).not.toContain(link.token);

    const again = await accept(marc, link.token);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ role: 'member', memberCount: 4 });
    expect(stack.lastEvent('member.joined.v1')).toEqual(joinedEvent);
    expect((await auditActions(atelierNord)).map(({ action }) => action)).toEqual([
      'invitation-link.created',
      'member.joined',
    ]);
  });

  it('refuses another domain, an unknown account, a reserved account and another path', async () => {
    expect((await accept(lea, link.token)).body).toMatchObject({
      status: 403,
      code: 'invitation-link.email-domain-mismatch',
      details: { allowedEmailDomain: 'ateliernord.fr' },
    });
    expect((await accept(zoe, link.token)).body).toMatchObject({
      status: 404,
      code: 'user.not-synchronized',
    });
    expect((await accept(paul, link.token)).body).toMatchObject({
      status: 404,
      code: 'invitation-link.not-found',
    });
    const elsewhere = await request(app.getHttpServer())
      .post(`/internal/v1/users/${lea.id}/invitation-links/acceptance`)
      .set('Authorization', await stack.bearer(theo.id, null))
      .send({ token: link.token });
    expect(elsewhere.body).toMatchObject({ status: 404, code: 'user.not-found' });
  });

  it('refuses a join beyond the seat limit of the plan', async () => {
    await addMember(atelierNord, extra, 'member');

    expect((await accept(theo, link.token)).body).toMatchObject({
      status: 409,
      code: 'organization.seat-quota-exceeded',
    });
    await stack.system(
      `update members set removed_at = now(), version = version + 1
       where organization_id = $1 and user_id = $2`,
      [atelierNord, extra.id],
    );
  });

  it('answers a replay of a replaced link as superseded, and stops the previous token', async () => {
    const regenerated = await regenerate(ines, 'regenerate-key-1');

    expect(regenerated.status).toBe(200);
    conforms(RegenerateInvitationLinkInternalResponse, regenerated);
    expect(regenerated.body).toMatchObject({
      validityDays: 7,
      allowedEmailDomain: 'ateliernord.fr',
      createdBy: { userId: ines.id, name: 'Inès Robert' },
    });
    expect((regenerated.body as InvitationLink).id).not.toBe(link.id);
    expect((regenerated.body as InvitationLink).token).not.toBe(link.token);
    expect((await create(camille, 'create-key-1')).body).toMatchObject({
      status: 409,
      code: 'invitation-link.replay-superseded',
      details: { invitationLinkId: link.id },
    });
    expect((await regenerate(ines, 'regenerate-key-1')).body).toEqual(regenerated.body);
    expect((await accept(theo, link.token)).body).toMatchObject({
      code: 'invitation-link.not-found',
    });
    expect((await inspect(link.token)).body).toMatchObject({ code: 'invitation-link.not-found' });
    link = regenerated.body as InvitationLink;
    expect((await regenerate(camille, 'regenerate-key-2', atelierSud)).body).toMatchObject({
      status: 404,
      code: 'invitation-link.not-found',
    });
  });

  it('refuses a join that waited on the slot behind a regeneration', async () => {
    const holder = new pg.Client({
      connectionString: (stack.migrator.options as { connectionString: string }).connectionString,
    });
    await holder.connect();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.system_access', 'on', true)`);
      await holder.query(
        `select organization_id from invitation_links where organization_id = $1 for update`,
        [atelierNord],
      );
      const regeneration = regenerate(camille, 'regenerate-key-3');
      await vi.waitFor(async () => {
        expect(await lockWaits()).toBe(1);
      });
      const join = accept(theo, link.token);
      await vi.waitFor(async () => {
        expect(await lockWaits()).toBe(2);
      });
      await holder.query('rollback');

      expect((await regeneration).status).toBe(200);
      expect((await join).body).toMatchObject({ status: 404, code: 'invitation-link.not-found' });
      link = (await read(camille)).body as InvitationLink;
    } finally {
      await holder.end();
    }
  });

  it('answers in progress only while the request of the same key holds it', async () => {
    const holder = await holderClient();
    const keyLock: string = [
      'request-replay',
      atelierNord,
      camille.id,
      'invitation-link.regenerate',
      createHash('sha256').update('regenerate-key-4', 'utf8').digest('hex'),
    ].join(':');
    try {
      await holder.query(`select pg_advisory_lock(hashtextextended($1, 0))`, [keyLock]);

      expect((await regenerate(camille, 'regenerate-key-4')).body).toMatchObject({
        status: 409,
        code: 'idempotency.request-in-progress',
      });
    } finally {
      await holder.query(`select pg_advisory_unlock(hashtextextended($1, 0))`, [keyLock]);
      await holder.end();
    }
    expect((await regenerate(camille, 'regenerate-key-4')).status).toBe(200);
    link = (await read(camille)).body as InvitationLink;
  }, 30_000);

  it('makes a rotation wait for a disabling that holds the slot, never in progress', async () => {
    const holder = await holderClient();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.system_access', 'on', true)`);
      await holder.query(
        `select organization_id from invitation_links where organization_id = $1 for update`,
        [atelierNord],
      );
      const rotation = regenerate(camille, 'regenerate-key-5');
      await vi.waitFor(async () => {
        expect(await lockWaits()).toBe(1);
      });
      await holder.query('rollback');

      expect((await rotation).status).toBe(200);
    } finally {
      await holder.end();
    }
    link = (await read(camille)).body as InvitationLink;
  });

  it('never answers a token rotated after the reader lost the admin role', async () => {
    const holder = await holderClient();
    const replacement = secrets.issue();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.system_access', 'on', true)`);
      await holder.query('lock table invitation_links in access exclusive mode');
      const reading = read(ines);
      await vi.waitFor(async () => {
        expect(await lockWaits()).toBe(1);
      });
      await holder.query(
        `update members set role = 'member', version = version + 1
         where organization_id = $1 and user_id = $2`,
        [atelierNord, ines.id],
      );
      await holder.query(
        `update invitation_links set link_id = uuidv7(), token_digest = $2, sealed_token = $3
         where organization_id = $1`,
        [atelierNord, replacement.digest, replacement.sealedToken],
      );
      await holder.query('commit');

      const answer = await reading;
      expect(answer.status).toBe(200);
      expect((answer.body as InvitationLink).token).toBe(link.token);
      expect((await read(ines)).body).toMatchObject({
        status: 403,
        code: 'organization.role-forbidden',
      });
    } finally {
      await holder.end();
    }
    await stack.system(
      `update members set role = 'admin', version = version + 1
       where organization_id = $1 and user_id = $2`,
      [atelierNord, ines.id],
    );
    link = (await read(camille)).body as InvitationLink;
    expect(link.token).toBe(replacement.token);
  });

  it('refuses a join that waited on the slot until the link expired', async () => {
    const holder = await holderClient();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.system_access', 'on', true)`);
      await holder.query(
        `select organization_id from invitation_links where organization_id = $1 for update`,
        [atelierNord],
      );
      await holder.query(
        `update invitation_links set expires_at = clock_timestamp() + interval '1 second'
         where organization_id = $1`,
        [atelierNord],
      );
      const join = accept(theo, link.token);
      await vi.waitFor(async () => {
        expect(await lockWaits()).toBe(1);
      });
      await holder.query('select pg_sleep(1.5)');
      await holder.query('commit');

      expect((await join).body).toMatchObject({ status: 409, code: 'invitation-link.expired' });
    } finally {
      await holder.end();
    }
    await stack.system(
      `update invitation_links set expires_at = now() + interval '7 days' where organization_id = $1`,
      [atelierNord],
    );
    link = (await read(camille)).body as InvitationLink;
  });

  it('creates one membership when an account joins by link and by invitation at once', async () => {
    const invited = await request(app.getHttpServer())
      .post('/internal/v1/invitations')
      .set('Authorization', await stack.bearer(camille.id, atelierNord))
      .send({ emails: [noah.email], role: 'member' });
    const invitationId: string =
      (invited.body as { invitations: { invitationId: string }[] }).invitations[0]?.invitationId ??
      '';
    const holder = await holderClient();
    const admission = `organization-account-admission:${atelierNord}:${noah.id}`;
    try {
      await holder.query(`select pg_advisory_lock(hashtextextended($1, 0))`, [admission]);
      const byLink = accept(noah, link.token);
      const byInvitation = request(app.getHttpServer())
        .post(`/internal/v1/users/${noah.id}/invitations/${invitationId}/accept`)
        .set('Authorization', await stack.bearer(noah.id, null))
        .send({});
      const answers = Promise.all([byLink, byInvitation.then((response) => response)]);
      await vi.waitFor(async () => {
        expect(await lockWaits()).toBe(2);
      });
      await holder.query(`select pg_advisory_unlock(hashtextextended($1, 0))`, [admission]);

      expect((await answers).map(({ status }) => status)).toEqual([200, 200]);
    } finally {
      await holder.end();
    }
    const memberships = await stack.system<{ count: number }>(
      `select count(*)::int as count from members
       where organization_id = $1 and user_id = $2 and removed_at is null`,
      [atelierNord, noah.id],
    );
    const joined = await stack.system<{ count: number }>(
      `select count(*)::int as count from outbox_events
       where event_name = 'member.joined.v1' and payload ->> 'userId' = $1`,
      [noah.id],
    );
    expect(memberships[0]?.count).toBe(1);
    expect(joined[0]?.count).toBe(1);
  });

  it('refuses a join that waited on the admission lock until the link expired', async () => {
    await stack.system(
      `update invitation_links set expires_at = clock_timestamp() + interval '1 second'
       where organization_id = $1`,
      [atelierNord],
    );
    const holder = await holderClient();
    const admission = `organization-account-admission:${atelierNord}:${theo.id}`;
    try {
      await holder.query(`select pg_advisory_lock(hashtextextended($1, 0))`, [admission]);
      const join = accept(theo, link.token);
      await vi.waitFor(async () => {
        expect(await lockWaits()).toBe(1);
      });
      await holder.query('select pg_sleep(1.5)');
      await holder.query(`select pg_advisory_unlock(hashtextextended($1, 0))`, [admission]);

      expect((await join).body).toMatchObject({ status: 409, code: 'invitation-link.expired' });
    } finally {
      await holder.end();
    }
    await stack.system(
      `update invitation_links set expires_at = now() + interval '7 days' where organization_id = $1`,
      [atelierNord],
    );
    link = (await read(camille)).body as InvitationLink;
  });

  it('judges the domain on an email change the directory applied during the join', async () => {
    const holder = await holderClient();
    try {
      // An email change of identity-service being applied to the directory entry of Iris.
      await holder.query('begin');
      await holder.query(`select user_id from directory_users where user_id = $1 for update`, [
        iris.id,
      ]);
      const join = accept(iris, link.token);
      await vi.waitFor(async () => {
        expect(await lockWaits()).toBe(1);
      });
      await holder.query(
        `update directory_users set email = 'iris@lumen.coop', email_version = email_version + 1
         where user_id = $1`,
        [iris.id],
      );
      stack.verifiedEmails.set(iris.id, 2, 'iris@lumen.coop');
      await holder.query('commit');

      expect((await join).body).toMatchObject({
        status: 403,
        code: 'invitation-link.email-domain-mismatch',
      });
    } finally {
      await holder.end();
    }
    const memberships = await stack.system(
      `select id from members where organization_id = $1 and user_id = $2`,
      [atelierNord, iris.id],
    );
    expect(memberships).toEqual([]);
  });

  it('answers a non-member of the organization as if the link did not exist', async () => {
    expect((await read(zoe)).body).toMatchObject({
      status: 404,
      code: 'invitation-link.not-found',
    });
    expect((await regenerate(zoe, 'zoe-key')).body).toMatchObject({
      status: 404,
      code: 'invitation-link.not-found',
    });
  });

  it('reads a link sealed with a retired key as no link, until the next regeneration', async () => {
    const rows = await stack.system<{ sealed_token: string }>(
      `select sealed_token from invitation_links where organization_id = $1`,
      [atelierNord],
    );
    const sealed: string = rows[0]?.sealed_token ?? '';
    await stack.system(`update invitation_links set sealed_token = $2 where organization_id = $1`, [
      atelierNord,
      new KeyedInvitationLinkSecrets(randomBytes(32).toString('base64url')).seal(link.token),
    ]);
    try {
      expect((await read(camille)).body).toMatchObject({
        status: 404,
        code: 'invitation-link.not-found',
      });
      expect((await inspect(link.token)).status).toBe(200);
    } finally {
      await stack.system(
        `update invitation_links set sealed_token = $2 where organization_id = $1`,
        [atelierNord, sealed],
      );
    }
    expect((await read(camille)).body).toMatchObject({ token: link.token });
  });

  it('refuses a fresh keyed write beyond the hourly allowance of the organization', async () => {
    const flood: string = newId();
    await stack.system(
      `insert into request_replays (organization_id, actor_user_id, operation, key_digest,
         request_digest, resource_id, response, expires_at)
       select $1, $2, 'invitation-link.regenerate', encode(sha256(('flood-' || n)::bytea), 'hex'),
         encode(sha256(('flood-' || n)::bytea), 'hex'), uuidv7(), 'sealed', now() + interval '1 day'
       from generate_series(1, 60) as n`,
      [atelierNord, flood],
    );
    try {
      const refused = await request(app.getHttpServer())
        .post('/internal/v1/organization/invitation-link/regenerate')
        .set('Authorization', await stack.bearer(camille.id, atelierNord))
        .set('Idempotency-Key', 'regenerate-flooded')
        .send({});

      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ code: 'rate-limit.exceeded' });
      expect(refused.headers['retry-after']).toBeDefined();
      expect((await read(camille)).body).toMatchObject({ token: link.token });
    } finally {
      await stack.system(`delete from request_replays where actor_user_id = $1`, [flood]);
    }
  });

  it('expires the link with its days, then disables it once', async () => {
    await stack.system(
      `update invitation_links set expires_at = now() - interval '1 second' where organization_id = $1`,
      [atelierNord],
    );
    expect((await inspect(link.token)).body).toMatchObject({
      status: 409,
      code: 'invitation-link.expired',
    });
    expect((await accept(theo, link.token)).body).toMatchObject({
      status: 409,
      code: 'invitation-link.expired',
    });
    expect((await read(camille)).body).toMatchObject({ status: 'expired' });

    const disabled = await request(app.getHttpServer())
      .delete('/internal/v1/organization/invitation-link')
      .set('Authorization', await stack.bearer(ines.id, atelierNord));
    const again = await request(app.getHttpServer())
      .delete('/internal/v1/organization/invitation-link')
      .set('Authorization', await stack.bearer(ines.id, atelierNord));

    expect(disabled.status).toBe(204);
    expect(again.status).toBe(204);
    expect((await read(camille)).body).toMatchObject({ code: 'invitation-link.not-found' });
    expect((await inspect(link.token)).body).toMatchObject({ code: 'invitation-link.not-found' });
    const actions = (await auditActions(atelierNord)).map(({ action }) => action);
    expect(actions.filter((action) => action === 'invitation-link.disabled')).toHaveLength(1);
    expect(actions.filter((action) => action === 'invitation-link.regenerated')).toHaveLength(4);
  });

  it('purges the replay records past their 24 hours only, beyond one batch', async () => {
    await stack.system(
      `update request_replays set expires_at = now() - interval '1 minute'
       where organization_id = $1 and operation = 'invitation-link.create'`,
      [atelierNord],
    );
    // More expired records than one batch of the purge, in another organization.
    await stack.system(
      `insert into request_replays (organization_id, actor_user_id, operation, key_digest,
         request_digest, resource_id, response, expires_at)
       select $1, $2, 'invitation-link.regenerate', encode(sha256(('old-' || n)::bytea), 'hex'),
         encode(sha256(('old-' || n)::bytea), 'hex'), uuidv7(), 'sealed', now() - interval '1 hour'
       from generate_series(1, 2500) as n`,
      [atelierSud, newId()],
    );
    const before = await stack.system<{ operation: string }>(
      `select operation from request_replays where organization_id = $1`,
      [atelierNord],
    );

    const deleted: number = await app
      .get(PurgeRequestReplays)
      .execute(new AbortController().signal);

    const after = await stack.system<{ operation: string }>(
      `select operation from request_replays where organization_id = $1`,
      [atelierNord],
    );
    expect(deleted).toBe(2501);
    expect(after).toHaveLength(before.length - 1);
    expect(
      await stack.system(`select 1 from request_replays where organization_id = $1`, [atelierSud]),
    ).toEqual([]);
    expect(after.every(({ operation }) => operation === 'invitation-link.regenerate')).toBe(true);
  });

  it('does not serve the transfer routes while OWNERSHIP_TRANSFERS_ENABLED is off', async () => {
    const owner = await request(app.getHttpServer())
      .post('/internal/v1/organization/ownership-transfer')
      .set('Authorization', await stack.bearer(camille.id, atelierNord))
      .set('Idempotency-Key', 'transfer-key')
      .send({ memberId: newId() });
    const recipient = await request(app.getHttpServer())
      .get(`/internal/v1/users/${ines.id}/ownership-transfers`)
      .set('Authorization', await stack.bearer(ines.id, null));

    for (const response of [owner, recipient]) {
      expect(response.body).toMatchObject({ status: 404, code: 'http.not-found' });
    }
    expect(await stack.system(`select id from ownership_transfers`)).toEqual([]);
  });

  it('answers only the codes the contract declares', () => {
    const declared: DeclaredErrors = DeclaredErrors.load();

    expect(errors.length).toBeGreaterThan(10);
    expect(errors.filter((error) => !declared.declares(error))).toEqual([]);
  });
});
