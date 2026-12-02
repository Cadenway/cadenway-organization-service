import { generateKeyPairSync, randomBytes } from 'node:crypto';

import {
  SUBSCRIPTION_CHANGED_V1,
  subscriptionChangedV1Schema,
} from '@cadenway/contracts/events/billing-service';

import {
  GetOrganizationDeletionImpactInternalResponse,
  GetOrganizationDeletionStatesInternalResponse,
  ListPendingOrganizationDeletionsInternalResponse,
  GetSearchMembershipInternalResponse,
  ListDeletedOrganizationsInternalResponse,
  ListOwnedOrganizationDeletionsInternalResponse,
  ScheduleOrganizationDeletionInternalResponse,
} from '@cadenway/contracts/validators/internal/organization-service';
import type { Ed25519PublicJwk } from '@cadenway/nest-common';
import { InternalTokenSigner } from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import type { OrganizationsUnitOfWork } from '../src/modules/organizations/application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { UNIT_OF_WORK } from '../src/modules/organizations/composition/tokens/organizations/unit-of-work.token.js';
import { finishTombstoneDeletionSequences } from '../src/infrastructure/database/tombstone-deletion-sequences.js';
import { CompleteDueOrganizationDeletions } from '../src/modules/organizations/application/use-cases/commands/organization-deletions/complete-due-organization-deletions/complete-due-organization-deletions.use-case.js';
import { EraseDeletedOrganizations } from '../src/modules/organizations/application/use-cases/commands/organization-deletions/erase-deleted-organizations/erase-deleted-organizations.use-case.js';
import { DeclaredErrors } from './support/declared-errors.js';
import type { SeenError } from './support/declared-errors.js';
import { newId, ServiceStack } from './support/service-stack.js';

// The deletion of an organization end to end, on real PostgreSQL and NATS, with
// ORGANIZATION_DELETION_ENABLED on: the scheduling by the owner with its checks, replays and the
// transfer, link and invitations it ends; the access cut of every route and of the membership
// proof; the owner's pending deletions and the cancellation, with the API token generation; the
// final deletion with its tombstone, event and export; and the resumable erasure. Camille Martin
// owns Atelier Nord, Inès Robert is an admin, Hugo Dubois a member and Nadia Garnier a guest.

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
const leo: Person = { id: newId(), name: 'Léo Bernard', email: 'leo.bernard@ateliernord.fr' };

/**
 * Checks a body against the validator of the contract: parsing it must keep it whole.
 *
 * @param schema - The validator of the response.
 * @param response - The response.
 */
function conforms(schema: z.ZodType, response: Response): void {
  expect(schema.parse(response.body)).toEqual(response.body);
}

/**
 * Creates a disposable issuer whose public key the service trusts through its fallback variable.
 *
 * @param issuer - The issuer.
 * @param variable - The fallback variable of its public keys.
 * @returns The signer.
 */
async function addIssuer(issuer: string, variable: string): Promise<InternalTokenSigner> {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  if (x === undefined || d === undefined) throw new Error('Node returned no test signing key.');
  const publicJwk: Ed25519PublicJwk = { kty: 'OKP', crv: 'Ed25519', x, kid: `test-${issuer}` };
  vi.stubEnv(variable, JSON.stringify(publicJwk));
  return InternalTokenSigner.create({ issuer, privateJwk: { ...publicJwk, d } });
}

describe('organization deletion', () => {
  let stack: ServiceStack;
  let app: NestExpressApplication;
  let identity: InternalTokenSigner;
  let billing: InternalTokenSigner;
  const atelierNord: string = newId();
  const studioPivot: string = newId();
  const memberIds: Map<string, string> = new Map<string, string>();
  const errors: SeenError[] = [];

  /** Adds a membership and remembers its id. */
  async function addMember(organizationId: string, person: Person, role: string): Promise<void> {
    const rows = await stack.system<{ id: string }>(
      `insert into members (id, organization_id, user_id, role, joined_at)
       values (uuidv7(), $1, $2, $3, now()) returning id`,
      [organizationId, person.id, role],
    );
    memberIds.set(`${organizationId}:${person.id}`, rows[0]?.id ?? '');
  }

  /** Remembers an error answer for the check of the declared codes. */
  function seen(method: string, path: string, response: Response): Response {
    if (response.status >= 400 && response.status !== 404) {
      errors.push({
        method,
        path,
        status: response.status,
        code: (response.body as { code: string }).code,
      });
    }
    return response;
  }

  /** `POST /internal/v1/organization/deletion`. */
  async function schedule(
    actor: Person,
    confirmationName: string,
    key: string | null,
    ifMatch?: string,
    organizationId: string = atelierNord,
  ): Promise<Response> {
    let call = request(app.getHttpServer())
      .post('/internal/v1/organization/deletion')
      .set('Authorization', await stack.bearer(actor.id, organizationId))
      .set('X-Forwarded-For', '198.51.100.4')
      .send({ confirmationName });
    if (key !== null) call = call.set('Idempotency-Key', key);
    if (ifMatch !== undefined) call = call.set('If-Match', ifMatch);
    return seen('post', '/internal/v1/organization/deletion', await call);
  }

  /** A `GET` of the gateway for a user. */
  async function get(
    actor: Person,
    path: string,
    organizationId: string | null = atelierNord,
  ): Promise<Response> {
    return request(app.getHttpServer())
      .get(path)
      .set('Authorization', await stack.bearer(actor.id, organizationId));
  }

  /** `POST /internal/v1/users/{userId}/organization-deletions/{deletionId}/cancellation`. */
  async function cancel(actor: Person, deletionId: string): Promise<Response> {
    const path = `/internal/v1/users/${actor.id}/organization-deletions/${deletionId}/cancellation`;
    return request(app.getHttpServer())
      .post(path)
      .set('Authorization', await stack.bearer(actor.id, null))
      .send({});
  }

  /** The membership proof of identity-service. */
  async function proof(actor: Person, organizationId: string = atelierNord): Promise<Response> {
    return request(app.getHttpServer())
      .get('/internal/v1/search-membership')
      .set(
        'Authorization',
        `Bearer ${await identity.sign('organization-service', {
          actor: { type: 'user', id: actor.id },
          organizationId,
        })}`,
      );
  }

  /** `GET /internal/v1/deleted-organizations` as billing-service. */
  async function deletedOrganizations(cursor?: string, limit?: number): Promise<Response> {
    return request(app.getHttpServer())
      .get('/internal/v1/deleted-organizations')
      .query({
        ...(cursor === undefined ? {} : { cursor }),
        ...(limit === undefined ? {} : { limit }),
      })
      .set(
        'Authorization',
        `Bearer ${await billing.sign('organization-service', {
          actor: { type: 'system', id: 'billing-service' },
          organizationId: null,
        })}`,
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

  /** Moves a pending deletion past its `deleteAt`, as 30 days would. */
  async function makeDue(deletionId: string): Promise<void> {
    await stack.system(
      `update organization_deletions
       set scheduled_at = now() - interval '30 days 1 second', delete_at = now() - interval '1 second'
       where id = $1`,
      [deletionId],
    );
  }

  /** A signal that never aborts. */
  const signal: AbortSignal = new AbortController().signal;

  beforeAll(async () => {
    vi.stubEnv('ORGANIZATION_DELETION_ENABLED', 'true');
    vi.stubEnv('OWNERSHIP_TRANSFERS_ENABLED', 'true');
    vi.stubEnv('AUDIT_LOG_BILLING_EVENTS_ENABLED', 'true');
    vi.stubEnv('INVITATION_LINK_SECRET', randomBytes(32).toString('base64url'));
    vi.stubEnv('SEARCH_PROJECTION_CURSOR_SECRET', Buffer.alloc(32, 9).toString('base64url'));
    identity = await addIssuer('identity-service', 'IDENTITY_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS');
    billing = await addIssuer('billing-service', 'BILLING_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS');
    stack = await ServiceStack.start('organization-deletion');
    await stack.system(
      `insert into directory_users (user_id, name, name_key, email, email_verified)
       select (p->>'id')::uuid, p->>'name', lower(p->>'name'), p->>'email', true
       from jsonb_array_elements($1::jsonb) as p`,
      [JSON.stringify([camille, ines, hugo, nadia, leo])],
    );
    await stack.system(
      `insert into organizations
        (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, 'Atelier Nord', 'atelier nord', 'atelier-nord', 'fr', '6-20', 'other', $3),
              ($2, 'Studio Pivot', 'studio pivot', 'studio-pivot', 'fr', '1-5', 'other', $3)`,
      [atelierNord, studioPivot, camille.id],
    );
    await addMember(atelierNord, camille, 'owner');
    await addMember(atelierNord, ines, 'admin');
    await addMember(atelierNord, hugo, 'member');
    await addMember(atelierNord, nadia, 'guest');
    await addMember(studioPivot, camille, 'owner');
    app = await stack.startApplication();
  }, 240_000);

  afterAll(async () => {
    await stack.stop();
  });

  let deletionId: string;
  let invitationId: string;

  it('counts the people who lose access, for the owner only', async () => {
    const counts = await get(camille, '/internal/v1/organization/deletion-impact');
    expect(counts.status).toBe(200);
    expect(counts.headers['cache-control']).toBe('private, no-store');
    expect(counts.body).toEqual({ members: 3, guests: 1 });
    conforms(GetOrganizationDeletionImpactInternalResponse, counts);
    const refused = await get(ines, '/internal/v1/organization/deletion-impact');
    expect(refused.body).toMatchObject({ status: 403, code: 'organization.role-forbidden' });
    seen('get', '/internal/v1/organization/deletion-impact', refused);
  });

  it('refuses another role, then a missing key, a stale version and another name', async () => {
    expect((await schedule(ines, 'Atelier Nord', 'ines-key')).body).toMatchObject({
      status: 403,
      code: 'organization.role-forbidden',
    });
    expect((await schedule(camille, 'Atelier Nord', null)).body).toMatchObject({
      status: 400,
      code: 'request.invalid',
      details: { issues: [expect.objectContaining({ in: 'header', path: 'Idempotency-Key' })] },
    });
    expect((await schedule(camille, 'Atelier Nord', 'stale-key', '"9"')).body).toMatchObject({
      status: 412,
      code: 'request.version-mismatch',
    });
    expect((await schedule(camille, 'atelier nord', 'mismatch-key')).body).toMatchObject({
      status: 422,
      code: 'organization.deletion-confirmation-mismatch',
    });
    const rows = await stack.system<{ lifecycle: string }>(
      'select lifecycle from organizations where id = $1',
      [atelierNord],
    );
    expect(rows[0]?.lifecycle).toBe('active');
  });

  it('schedules the deletion in one transaction with the transfer, the link and the invitations it ends', async () => {
    const transfers = await stack.system<{ id: string }>(
      `insert into ownership_transfers
        (organization_id, from_member_id, from_user_id, from_member_version, to_member_id,
         to_user_id, to_member_version, status, requested_at, expires_at)
       values ($1, $2, $3, 1, $4, $5, 1, 'pending', now(), now() + interval '7 days')
       returning id`,
      [
        atelierNord,
        memberIds.get(`${atelierNord}:${camille.id}`),
        camille.id,
        memberIds.get(`${atelierNord}:${ines.id}`),
        ines.id,
      ],
    );
    await stack.system(
      `insert into invitation_links
        (organization_id, link_id, token_digest, sealed_token, role, validity_days,
         created_by_user_id, link_created_at, expires_at)
       values ($1, uuidv7(), repeat('a', 64), 'sealed', 'member', 7, $2, now(), now() + interval '7 days')`,
      [atelierNord, camille.id],
    );
    const invitations = await stack.system<{ id: string }>(
      `insert into invitations (organization_id, email, role, invited_by_user_id, sent_at, expires_at)
       values ($1, $2, 'member', $3, now(), now() + interval '7 days') returning id`,
      [atelierNord, leo.email, camille.id],
    );
    invitationId = invitations[0]?.id ?? '';

    const scheduled = await schedule(camille, '  Atelier Nord ', 'delete-key', '"1"');
    expect(scheduled.status).toBe(202);
    conforms(ScheduleOrganizationDeletionInternalResponse, scheduled);
    const body = scheduled.body as { id: string; deleteAt: string };
    deletionId = body.id;
    expect(new Date(body.deleteAt).getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);

    const organization = await stack.system<{
      lifecycle: string;
      version: number;
      deletion_sequence: number;
    }>('select lifecycle, version, deletion_sequence from organizations where id = $1', [
      atelierNord,
    ]);
    expect(organization[0]).toEqual({
      lifecycle: 'deletion-scheduled',
      version: 2,
      deletion_sequence: 1,
    });
    const transfer = await stack.system<{ status: string; reason: string }>(
      'select status, reason from ownership_transfers where id = $1',
      [transfers[0]?.id],
    );
    expect(transfer[0]).toEqual({ status: 'cancelled', reason: 'organization-deletion-scheduled' });
    const link = await stack.system<{ link_id: string | null }>(
      'select link_id from invitation_links where organization_id = $1',
      [atelierNord],
    );
    expect(link[0]?.link_id).toBeNull();
    const audit = await stack.system<{ action: string; details: Record<string, unknown> }>(
      `select action, details from audit_entries
       where organization_id = $1 and action in ('organization.deletion-scheduled', 'ownership-transfer.cancelled')
       order by occurred_at, id`,
      [atelierNord],
    );
    expect(audit).toEqual([
      {
        action: 'ownership-transfer.cancelled',
        details: { reason: 'organization-deletion-scheduled' },
      },
      { action: 'organization.deletion-scheduled', details: { deleteAt: body.deleteAt } },
    ]);
    await lastEventMatches('organization.deletion-scheduled.v1', {
      organizationId: atelierNord,
      actor: { type: 'user', id: camille.id },
      version: 2,
      deletionId,
      deletionSequence: 1,
      deleteAt: body.deleteAt,
      organization: { name: 'Atelier Nord' },
    });
    await lastEventMatches('organization.ownership-transfer-cancelled.v1', {
      organizationId: atelierNord,
      transferId: transfers[0]?.id,
      reason: 'organization-deletion-scheduled',
    });
  });

  it('replays the key while the deletion is pending and refuses a second deletion', async () => {
    const replayed = await schedule(camille, 'Atelier Nord', 'delete-key');
    expect(replayed.status).toBe(202);
    expect((replayed.body as { id: string }).id).toBe(deletionId);
    expect((await schedule(camille, 'Atelier Nor', 'delete-key')).body).toMatchObject({
      status: 422,
      code: 'idempotency.key-reused',
    });
    const again = await schedule(camille, 'Atelier Nord', 'other-key');
    expect(again.body).toMatchObject({
      status: 409,
      code: 'organization.deletion-scheduled',
      details: { deleteAt: expect.any(String) as string },
    });
  });

  it('cuts every access to the organization at once, the proof included', async () => {
    for (const person of [camille, ines, hugo]) {
      expect((await get(person, '/internal/v1/organization')).body).toMatchObject({
        status: 404,
        code: 'organization.not-found',
      });
    }
    expect((await get(ines, '/internal/v1/members')).body).toMatchObject({
      code: 'organization.not-found',
    });
    expect((await get(camille, '/internal/v1/organization/deletion-impact')).body).toMatchObject({
      code: 'organization.not-found',
    });
    expect((await proof(ines)).body).toMatchObject({ status: 404, code: 'organization.not-found' });
    const studio = await proof(camille, studioPivot);
    expect(studio.status).toBe(200);
    conforms(GetSearchMembershipInternalResponse, studio);
    expect(studio.body).toMatchObject({ apiTokenGeneration: 0 });

    const camilleList = await get(camille, '/internal/v1/organizations', null);
    expect(camilleList.body).toMatchObject({
      items: [
        { id: atelierNord, deletion: { id: deletionId, deleteAt: expect.any(String) as string } },
        { id: studioPivot, deletion: null },
      ],
    });
    const inesList = await get(ines, '/internal/v1/organizations', null);
    expect(inesList.body).toMatchObject({ items: [] });

    stack.verifiedEmails.set(leo.id, 1, leo.email);
    const accepted = await request(app.getHttpServer())
      .post(`/internal/v1/users/${leo.id}/invitations/${invitationId}/accept`)
      .set('Authorization', await stack.bearer(leo.id, null))
      .send({});
    expect(accepted.body).toMatchObject({ status: 404, code: 'invitation.not-found' });
  });

  it('keeps the owner of a pending deletion an owner for the deletion of their account', async () => {
    const reserved = await request(app.getHttpServer())
      .put(
        `/internal/v1/users/${camille.id}/account-deletion-reservations/019a6c30-7a8b-7c9d-8e0f-1a2b3c4d8e91`,
      )
      .set(
        'Authorization',
        `Bearer ${await identity.sign('organization-service', {
          actor: { type: 'system', id: 'identity-service' },
          organizationId: null,
        })}`,
      );
    expect(reserved.status).toBe(409);
    expect(reserved.body).toMatchObject({ code: 'account.organization-owner' });
  });

  it('lists the pending deletion to its owner only', async () => {
    const owned = await get(
      camille,
      `/internal/v1/users/${camille.id}/organization-deletions`,
      null,
    );
    expect(owned.status).toBe(200);
    conforms(ListOwnedOrganizationDeletionsInternalResponse, owned);
    expect(owned.body).toMatchObject({
      items: [
        { id: deletionId, organizationId: atelierNord, name: 'Atelier Nord', slug: 'atelier-nord' },
      ],
      nextCursor: null,
    });
    expect(
      (await get(ines, `/internal/v1/users/${ines.id}/organization-deletions`, null)).body,
    ).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(
      (await get(ines, `/internal/v1/users/${camille.id}/organization-deletions`, null)).body,
    ).toMatchObject({ status: 404, code: 'user.not-found' });
  });

  it('lets the owner alone cancel it, and moves the API token generation', async () => {
    expect((await cancel(ines, deletionId)).body).toMatchObject({
      status: 404,
      code: 'organization-deletion.not-found',
    });
    expect((await cancel(camille, deletionId)).status).toBe(204);
    expect((await cancel(camille, deletionId)).body).toMatchObject({
      code: 'organization-deletion.not-found',
    });
    await lastEventMatches('organization.deletion-cancelled.v1', {
      organizationId: atelierNord,
      actor: { type: 'user', id: camille.id },
      version: 3,
      deletionId,
      deletionSequence: 2,
    });
    const restored = await proof(ines);
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({ role: 'admin', apiTokenGeneration: 1 });
    expect((await get(ines, '/internal/v1/organization')).status).toBe(200);
    const accepted = await request(app.getHttpServer())
      .post(`/internal/v1/users/${leo.id}/invitations/${invitationId}/accept`)
      .set('Authorization', await stack.bearer(leo.id, null))
      .send({});
    expect(accepted.status).toBe(200);
    expect((await schedule(camille, 'Atelier Nord', 'delete-key')).body).toMatchObject({
      status: 409,
      code: 'organization.deletion-replay-superseded',
      details: { deletionId },
    });
    const link = await stack.system<{ link_id: string | null }>(
      'select link_id from invitation_links where organization_id = $1',
      [atelierNord],
    );
    expect(link[0]?.link_id).toBeNull();
  });

  it('deletes the organization for good at deleteAt, with its tombstone, event and export', async () => {
    const scheduled = await schedule(camille, 'Atelier Nord', 'final-key');
    expect(scheduled.status).toBe(202);
    const finalId = (scheduled.body as { id: string }).id;
    // A logo upload left pending and expired: its expiry must emit nothing after the deletion.
    await stack.system(
      `insert into organization_logo_reservations
        (organization_id, upload_id, uploader_user_id, generation, content_type, size_bytes, state,
         expires_at)
       values ($1, uuidv7(), $2, 0, 'image/png', 100, 'pending', now() - interval '1 second')`,
      [atelierNord, camille.id],
    );
    await makeDue(finalId);
    const unitOfWork = app.get<OrganizationsUnitOfWork>(UNIT_OF_WORK);
    const pending = await unitOfWork.runAcrossOrganizations(
      (store) => store.organizationDeletions.listPending(null, 100),
      { readOnly: true },
    );
    expect(pending.items).toContainEqual(
      expect.objectContaining({
        organizationId: atelierNord,
        deletionId: finalId,
        deletionSequence: 3,
      }),
    );
    const pendingState = await unitOfWork.runAcrossOrganizations(
      (store) => store.organizationDeletions.lookupStates([atelierNord]),
      { readOnly: true, isolationLevel: 'repeatable read' },
    );
    expect(pendingState.items).toMatchObject([
      {
        organizationId: atelierNord,
        status: 'pending-deletion',
        deletionSequence: 3,
        pendingDeletion: { deletionId: finalId },
      },
    ]);
    await app.get(CompleteDueOrganizationDeletions).execute(signal);
    const deletedState = await unitOfWork.runAcrossOrganizations(
      (store) => store.organizationDeletions.lookupStates([atelierNord]),
      { readOnly: true, isolationLevel: 'repeatable read' },
    );
    expect(deletedState.items).toEqual([
      {
        organizationId: atelierNord,
        status: 'deleted',
        deletionSequence: 4,
        pendingDeletion: null,
      },
    ]);
    const afterFinal = await unitOfWork.runAcrossOrganizations(
      (store) => store.organizationDeletions.listPending(null, 100),
      { readOnly: true },
    );
    expect(afterFinal.items.some((item) => item.organizationId === atelierNord)).toBe(false);
    expect(
      await stack.system(
        'select 1 from organization_logo_reservations where organization_id = $1',
        [atelierNord],
      ),
    ).toHaveLength(0);

    await lastEventMatches('organization.deleted.v1', {
      organizationId: atelierNord,
      actor: { type: 'system', id: 'organization-service' },
      version: 5,
      deletionId: finalId,
      deletionSequence: 4,
      ownerUserId: camille.id,
      organization: { name: 'Atelier Nord' },
    });
    const event = stack.lastEvent('organization.deleted.v1') ?? {};
    expect((await cancel(camille, finalId)).body).toMatchObject({
      code: 'organization-deletion.not-found',
    });
    const page = await deletedOrganizations();
    expect(page.status).toBe(200);
    expect(page.headers['cache-control']).toBe('private, no-store');
    conforms(ListDeletedOrganizationsInternalResponse, page);
    expect(page.body).toEqual({
      items: [
        {
          organizationId: atelierNord,
          deletedAt: event.occurredAt,
          ownerUserId: camille.id,
          organization: { name: 'Atelier Nord' },
        },
      ],
      nextCursor: null,
    });

    await app.get(EraseDeletedOrganizations).execute(signal);
    const erasedState = await unitOfWork.runAcrossOrganizations(
      (store) => store.organizationDeletions.lookupStates([atelierNord]),
      { readOnly: true, isolationLevel: 'repeatable read' },
    );
    expect(erasedState).toEqual(deletedState);
    const left = await stack.system<{ count: number }>(
      `select (select count(*) from organizations where id = $1)
            + (select count(*) from members where organization_id = $1)
            + (select count(*) from audit_entries where organization_id = $1)
            + (select count(*) from invitations where organization_id = $1)
            + (select count(*) from ownership_transfers where organization_id = $1)
            + (select count(*) from organization_deletions where organization_id = $1)
            + (select count(*) from request_replays where organization_id = $1) as count`,
      [atelierNord],
    );
    expect(Number(left[0]?.count)).toBe(0);
    const erasure = await stack.system<{ completed: boolean }>(
      'select completed_at is not null as completed from organization_erasures where organization_id = $1',
      [atelierNord],
    );
    expect(erasure[0]?.completed).toBe(true);
    expect((await deletedOrganizations()).body).toMatchObject({
      items: [{ organizationId: atelierNord }],
    });
    // The address is free again.
    await stack.system(
      `insert into organizations
        (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, 'Atelier Nord', 'atelier nord', 'atelier-nord', 'fr', '6-20', 'other', $2)`,
      [newId(), ines.id],
    );
  });

  it('resumes an erasure whose lease lapsed, and pages the tombstones with a signed cursor', async () => {
    const scheduled = await schedule(camille, 'Studio Pivot', 'pivot-key', undefined, studioPivot);
    expect(scheduled.status).toBe(202);
    await makeDue((scheduled.body as { id: string }).id);
    await app.get(CompleteDueOrganizationDeletions).execute(signal);
    // A run that crashed after its first batch: the memberships are gone, the rest is left.
    await stack.system('delete from members where organization_id = $1', [studioPivot]);
    await stack.system(
      `update organization_erasures set claimed_until = now() + interval '1 hour', attempts = 1
       where organization_id = $1`,
      [studioPivot],
    );
    await app.get(EraseDeletedOrganizations).execute(signal);
    expect(
      await stack.system('select id from organizations where id = $1', [studioPivot]),
    ).toHaveLength(1);
    await stack.system(
      `update organization_erasures set claimed_until = now() - interval '1 second'
       where organization_id = $1`,
      [studioPivot],
    );
    await app.get(EraseDeletedOrganizations).execute(signal);
    expect(
      await stack.system('select id from organizations where id = $1', [studioPivot]),
    ).toHaveLength(0);

    const first = await deletedOrganizations(undefined, 1);
    expect(first.body).toMatchObject({ items: [{ organizationId: atelierNord }] });
    const cursor = (first.body as { nextCursor: string }).nextCursor;
    expect(typeof cursor).toBe('string');
    const second = await deletedOrganizations(cursor, 1);
    expect(second.body).toMatchObject({
      items: [{ organizationId: studioPivot }],
      nextCursor: null,
    });
    expect((await deletedOrganizations(`${cursor}x`)).body).toMatchObject({
      status: 400,
      code: 'request.invalid',
    });
  });

  it('accepts only the unscoped system actors of the erasing services on the tombstones', async () => {
    const scoped = await request(app.getHttpServer())
      .get('/internal/v1/deleted-organizations')
      .set(
        'Authorization',
        `Bearer ${await billing.sign('organization-service', {
          actor: { type: 'system', id: 'billing-service' },
          organizationId: studioPivot,
        })}`,
      );
    expect(scoped.status).toBe(403);
    expect(scoped.headers['cache-control']).toBe('private, no-store');
    expect(scoped.body).toMatchObject({ code: 'auth.organization-not-allowed' });
    const gateway = await request(app.getHttpServer())
      .get('/internal/v1/deleted-organizations')
      .set('Authorization', await stack.bearer(camille.id, null));
    expect(gateway.status).toBe(403);
  });

  it('acknowledges and drops a Billing fact of an organization deleted for good', async () => {
    const fact = subscriptionChangedV1Schema.parse({
      id: newId(),
      occurredAt: new Date().toISOString(),
      organizationId: atelierNord,
      actor: { type: 'system', id: 'billing-service' },
      version: 1,
      plan: 'team',
      seatLimit: 18,
      storageByteLimit: 100_000_000_000,
    });
    stack.publish(SUBSCRIPTION_CHANGED_V1, fact);
    await vi.waitFor(
      async () => {
        const state = stack.consumer('organization-service__record-subscription-change');
        expect(state.num_pending).toBe(0);
        expect(state.num_ack_pending).toBe(0);
        expect(state.delivered.consumer_seq).toBe(1);
        const processed = await stack.system('select 1 from processed_events where event_id = $1', [
          fact.id,
        ]);
        expect(processed).toHaveLength(1);
      },
      { timeout: 20_000, interval: 250 },
    );
    expect(
      await stack.system('select 1 from audit_entries where organization_id = $1', [atelierNord]),
    ).toHaveLength(0);
  });

  /** Inserts an organization owned by Hugo Dubois with Nadia Garnier as an admin. */
  async function hugoOrganization(name: string, slug: string): Promise<string> {
    const organizationId: string = newId();
    await stack.system(
      `insert into organizations
        (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, $2, lower($2), $3, 'fr', '1-5', 'other', $4)`,
      [organizationId, name, slug, hugo.id],
    );
    await addMember(organizationId, hugo, 'owner');
    await addMember(organizationId, nadia, 'admin');
    return organizationId;
  }

  /** Waits until at least `count` lock requests of the database are waiting. */
  async function waitingLocks(count: number): Promise<void> {
    await vi.waitFor(
      async () => {
        const waiting = await stack.system<{ count: string }>(
          'select count(*) as count from pg_locks where not granted',
        );
        expect(Number(waiting[0]?.count)).toBeGreaterThanOrEqual(count);
      },
      { timeout: 10_000, interval: 50 },
    );
  }

  /** `POST /internal/v1/organization/invitation-link` by Nadia, not awaited. */
  async function nadiaLink(organizationId: string, key: string): Promise<Response> {
    return request(app.getHttpServer())
      .post('/internal/v1/organization/invitation-link')
      .set('Authorization', await stack.bearer(nadia.id, organizationId))
      .set('Idempotency-Key', key)
      .send({ validityDays: 7 })
      .then((response: Response) => response);
  }

  it('makes the member writes that start during a scheduling wait for it, then refuses them', async () => {
    const lumen: string = await hugoOrganization('Coopérative Lumen', 'lumen');
    const transfers = await stack.system<{ id: string }>(
      `insert into ownership_transfers
        (organization_id, from_member_id, from_user_id, from_member_version, to_member_id,
         to_user_id, to_member_version, status, requested_at, expires_at)
       values ($1, $2, $3, 1, $4, $5, 1, 'pending', now(), now() + interval '7 days')
       returning id`,
      [
        lumen,
        memberIds.get(`${lumen}:${hugo.id}`),
        hugo.id,
        memberIds.get(`${lumen}:${nadia.id}`),
        nadia.id,
      ],
    );
    const transferId: string = transfers[0]?.id ?? '';
    // Another transition holds the lifecycle lock of Lumen: the scheduling queues first, then the
    // acceptance of the transfer, the creation of the link and the removal of Nadia queue behind it.
    const holder = await stack.migrator.connect();
    try {
      await holder.query('begin');
      await holder.query(
        `select pg_advisory_xact_lock(hashtextextended('organization-lifecycle:' || $1, 0))`,
        [lumen],
      );
      const scheduling = schedule(hugo, 'Coopérative Lumen', 'lumen-key', undefined, lumen);
      await waitingLocks(1);
      const acceptance = request(app.getHttpServer())
        .post(`/internal/v1/users/${nadia.id}/ownership-transfers/${transferId}/accept`)
        .set('Authorization', await stack.bearer(nadia.id, null))
        .send({})
        .then((response: Response) => response);
      const rotation = nadiaLink(lumen, 'lumen-link');
      const removal = request(app.getHttpServer())
        .delete(`/internal/v1/members/${memberIds.get(`${lumen}:${nadia.id}`) ?? ''}`)
        .set('Authorization', await stack.bearer(hugo.id, lumen))
        .then((response: Response) => response);
      await waitingLocks(4);
      await holder.query('commit');
      expect((await scheduling).status).toBe(202);
      expect((await acceptance).body).toMatchObject({
        status: 404,
        code: 'ownership-transfer.not-found',
      });
      expect((await rotation).body).toMatchObject({ status: 404, code: 'organization.not-found' });
      expect((await removal).body).toMatchObject({ status: 404, code: 'organization.not-found' });
    } finally {
      holder.release();
    }
    const organization = await stack.system<{ owner_user_id: string; lifecycle: string }>(
      'select owner_user_id, lifecycle from organizations where id = $1',
      [lumen],
    );
    expect(organization[0]).toEqual({ owner_user_id: hugo.id, lifecycle: 'deletion-scheduled' });
    const nadiaMembership = await stack.system<{ removed: boolean }>(
      'select removed_at is not null as removed from members where id = $1',
      [memberIds.get(`${lumen}:${nadia.id}`)],
    );
    expect(nadiaMembership[0]?.removed).toBe(false);
    const link = await stack.system<{ link_id: string | null }>(
      'select link_id from invitation_links where organization_id = $1',
      [lumen],
    );
    expect(link.map(({ link_id }) => link_id)).toEqual([null]);
    const transfer = await stack.system<{ status: string; reason: string }>(
      'select status, reason from ownership_transfers where id = $1',
      [transferId],
    );
    expect(transfer[0]).toEqual({ status: 'cancelled', reason: 'organization-deletion-scheduled' });
  });

  it('makes the scheduling wait for a link write in flight, then disables its link', async () => {
    const nova: string = await hugoOrganization('Studio Nova', 'studio-nova');
    // Nadia's membership held: her creation of the link holds the lifecycle lock shared, then waits.
    const holder = await stack.migrator.connect();
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.system_access', 'on', true)`);
      await holder.query('select id from members where id = $1 for update', [
        memberIds.get(`${nova}:${nadia.id}`),
      ]);
      const rotation = nadiaLink(nova, 'nova-link');
      await waitingLocks(1);
      const scheduling = schedule(hugo, 'Studio Nova', 'nova-key', undefined, nova);
      await waitingLocks(2);
      await holder.query('commit');
      expect((await rotation).status).toBe(201);
      expect((await scheduling).status).toBe(202);
    } finally {
      holder.release();
    }
    const link = await stack.system<{ link_id: string | null }>(
      'select link_id from invitation_links where organization_id = $1',
      [nova],
    );
    expect(link.map(({ link_id }) => link_id)).toEqual([null]);
  });

  it('pages pending deletions and resolves current and historical states through both recovery routes', async () => {
    const token = `Bearer ${await billing.sign('organization-service', { actor: { type: 'system', id: 'billing-service' }, organizationId: null })}`;
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await request(app.getHttpServer())
        .get('/internal/v1/pending-organization-deletions')
        .set('Authorization', token)
        .query({ limit: 1, ...(cursor === null ? {} : { cursor }) });
      expect(page.status).toBe(200);
      expect(page.headers['cache-control']).toBe('private, no-store');
      conforms(ListPendingOrganizationDeletionsInternalResponse, page);
      const parsed = ListPendingOrganizationDeletionsInternalResponse.parse(page.body);
      ids.push(...parsed.items.map((item) => item.organizationId));
      cursor = parsed.nextCursor;
    } while (cursor !== null);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toEqual([...ids].sort());
    const activeRows = await stack.system<{ id: string }>(
      "select id from organizations where slug = 'atelier-nord'",
    );
    const active = activeRows[0]?.id ?? '';
    expect(active).not.toBe('');
    const historical = newId();
    const unknown = newId();
    await stack.system(
      `insert into deleted_organizations (organization_id, deletion_id, deleted_at, owner_user_id, name) values ($1, uuidv7(), now(), $2, 'Historical')`,
      [historical, camille.id],
    );
    const lookup = await request(app.getHttpServer())
      .post('/internal/v1/organization-deletion-states/lookup')
      .set('Authorization', token)
      .send({
        organizationIds: [
          ids[0],
          active,
          atelierNord,
          historical,
          unknown,
          historical.toUpperCase(),
        ],
      });
    expect(lookup.status).toBe(200);
    expect(lookup.headers['cache-control']).toBe('private, no-store');
    conforms(GetOrganizationDeletionStatesInternalResponse, lookup);
    const result = GetOrganizationDeletionStatesInternalResponse.parse(lookup.body);
    expect(result.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ organizationId: ids[0], status: 'pending-deletion' }),
        expect.objectContaining({ organizationId: active, status: 'active', deletionSequence: 0 }),
        expect.objectContaining({
          organizationId: atelierNord,
          status: 'deleted',
          deletionSequence: 4,
        }),
        expect.objectContaining({
          organizationId: historical,
          status: 'deleted',
          deletionSequence: null,
        }),
      ]),
    );
    expect(result.unknown).toEqual([unknown]);
    expect(result.items.filter((item) => item.organizationId === historical)).toHaveLength(1);
    const badBody = await request(app.getHttpServer())
      .post('/internal/v1/organization-deletion-states/lookup')
      .set('Authorization', token)
      .send({ organizationIds: [historical], extra: true });
    expect(badBody.status).toBe(400);
    expect(badBody.headers['cache-control']).toBe('private, no-store');
    const scopedToken = `Bearer ${await billing.sign('organization-service', { actor: { type: 'system', id: 'billing-service' }, organizationId: atelierNord })}`;
    for (const response of [
      await request(app.getHttpServer())
        .get('/internal/v1/pending-organization-deletions')
        .set('Authorization', scopedToken),
      await request(app.getHttpServer())
        .post('/internal/v1/organization-deletion-states/lookup')
        .set('Authorization', scopedToken)
        .send({ organizationIds: [historical] }),
    ]) {
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'auth.organization-not-allowed' });
      expect(response.headers['cache-control']).toBe('private, no-store');
    }
  });

  it('backfills historical tombstones from surviving organizations and leaves erased ones null on rerun', async () => {
    const retained = newId();
    const erased = newId();
    const known = newId();
    await stack.system(
      `insert into organizations (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id, lifecycle, deletion_sequence)
       values ($1, 'Backfill Atelier', 'backfill atelier', 'backfill-atelier', 'fr', '1-5', 'other', $3, 'deleted', 4),
              ($2, 'Backfill Studio', 'backfill studio', 'backfill-studio', 'fr', '1-5', 'other', $3, 'deleted', 8)`,
      [retained, known, camille.id],
    );
    await stack.system(
      `insert into deleted_organizations (organization_id, deletion_id, deleted_at, owner_user_id, name, deletion_sequence)
       values ($1, uuidv7(), now(), $4, 'Backfill Atelier', null),
              ($2, uuidv7(), now(), $4, 'Erased Atelier', null),
              ($3, uuidv7(), now(), $4, 'Backfill Studio', 6)`,
      [retained, erased, known, camille.id],
    );
    const lock = await stack.migrator.connect();
    try {
      await lock.query(
        "select pg_advisory_lock(hashtextextended('organization-service:migrations', 0))",
      );
      const runner = new SystemTransactionRunner(stack.migrator);
      await finishTombstoneDeletionSequences(runner);
      await finishTombstoneDeletionSequences(runner);
    } finally {
      await lock.query(
        "select pg_advisory_unlock(hashtextextended('organization-service:migrations', 0))",
      );
      lock.release();
    }
    const rows = await stack.system<{ organization_id: string; deletion_sequence: number | null }>(
      'select organization_id, deletion_sequence from deleted_organizations where organization_id = any($1::uuid[])',
      [[retained, erased, known]],
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        { organization_id: retained, deletion_sequence: 4 },
        { organization_id: erased, deletion_sequence: null },
        { organization_id: known, deletion_sequence: 6 },
      ]),
    );
    expect(rows).toHaveLength(3);
  });

  it('answers only the error codes the contract declares', () => {
    const declared: DeclaredErrors = DeclaredErrors.load();
    expect(errors.length).toBeGreaterThan(5);
    expect(errors.filter((error) => !declared.declares(error))).toEqual([]);
  });
});
