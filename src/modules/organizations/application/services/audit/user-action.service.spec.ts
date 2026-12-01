import { describe, expect, it } from 'vitest';

import { FixedClock, InMemoryOrganizations } from '../../use-cases/organizations.fixture.js';
import { CAMILLE, INES } from '../../use-cases/organizations.scenario.fixture.js';
import { AcceptInvitation } from '../../use-cases/commands/invitations/accept-invitation/accept-invitation.use-case.js';
import { InviteMembers } from '../../use-cases/commands/invitations/invite-members/invite-members.use-case.js';
import { ResendInvitation } from '../../use-cases/commands/invitations/resend-invitation/resend-invitation.use-case.js';
import { RevokeInvitation } from '../../use-cases/commands/invitations/revoke-invitation/revoke-invitation.use-case.js';
import { CreateOrganization } from '../../use-cases/commands/organizations/create-organization/create-organization.use-case.js';
import { UpdateOrganization } from '../../use-cases/commands/organizations/update-organization/update-organization.use-case.js';

const CAMILLE_ADDRESS = '192.0.2.14';
const INES_ADDRESS = '198.51.100.23';

describe('userAction: the audit entries of the actions of organization-service', () => {
  it('records the creation, the invitations, the joins, a resend, a revocation and a patch', async () => {
    const store = new InMemoryOrganizations()
      .withAccount(CAMILLE.id, CAMILLE.name, CAMILLE.email)
      .withAccount(INES.id, INES.name, INES.email);
    const clock = new FixedClock('2026-11-08T09:00:00Z');
    store.databaseClock = clock;

    const created = await new CreateOrganization(store, clock).execute({
      actorUserId: CAMILLE.id,
      clientAddress: CAMILLE_ADDRESS,
      name: 'Atelier Nord',
      slug: null,
      teamSize: '6-20',
      primaryUse: 'product-engineering',
      inviteEmails: [INES.email, 'marc.roux@ateliernord.fr'],
    });
    const organizationId = created.organization.id;
    const [ines, marc] = created.invitations;
    const ownerId = [...store.tables.members.values()][0]?.id ?? '';
    await new AcceptInvitation(store, clock, store).execute({
      actorUserId: INES.id,
      userId: INES.id,
      invitationId: ines?.invitationId ?? '',
      clientAddress: INES_ADDRESS,
    });
    const inesMemberId =
      [...store.tables.members.values()].find((member) => member.userId === INES.id)?.id ?? '';
    clock.advance(3_600_000);
    await new ResendInvitation(store, clock).execute({
      actorUserId: CAMILLE.id,
      organizationId,
      invitationId: marc?.invitationId ?? '',
      clientAddress: CAMILLE_ADDRESS,
    });
    const revoke = new RevokeInvitation(store, clock);
    await revoke.execute({
      actorUserId: CAMILLE.id,
      organizationId,
      invitationId: marc?.invitationId ?? '',
      clientAddress: CAMILLE_ADDRESS,
    });
    // Revoking a revoked invitation changes nothing, so it records nothing.
    await revoke.execute({
      actorUserId: CAMILLE.id,
      organizationId,
      invitationId: marc?.invitationId ?? '',
    });
    const update = new UpdateOrganization(store);
    await update.execute({
      actorUserId: CAMILLE.id,
      organizationId,
      change: { name: 'Atelier Nord Studio' },
      expectedVersion: null,
      clientAddress: CAMILLE_ADDRESS,
    });
    // A patch that moves nothing records nothing.
    await update.execute({
      actorUserId: CAMILLE.id,
      organizationId,
      change: { name: 'Atelier Nord Studio' },
      expectedVersion: null,
    });
    // A batch whose address is already a member sends nothing and records nothing.
    await new InviteMembers(store, clock).execute({
      actorUserId: CAMILLE.id,
      organizationId,
      emails: [INES.email],
      role: 'member',
      clientAddress: CAMILLE_ADDRESS,
    });

    const camille = { type: 'user', id: CAMILLE.id } as const;
    const inesActor = { type: 'user', id: INES.id } as const;
    expect(store.tables.audit).toEqual([
      {
        organizationId,
        action: 'organization.created',
        actor: camille,
        target: { type: 'organization', id: organizationId },
        ipAddress: CAMILLE_ADDRESS,
        details: {},
      },
      {
        organizationId,
        action: 'member.joined',
        actor: camille,
        target: { type: 'member', id: ownerId },
        ipAddress: CAMILLE_ADDRESS,
        details: { role: 'owner' },
      },
      {
        organizationId,
        action: 'invitation.issued',
        actor: camille,
        target: { type: 'invitation', id: ines?.invitationId, email: INES.email },
        ipAddress: CAMILLE_ADDRESS,
        details: { role: 'member' },
      },
      {
        organizationId,
        action: 'invitation.issued',
        actor: camille,
        target: {
          type: 'invitation',
          id: marc?.invitationId,
          email: 'marc.roux@ateliernord.fr',
        },
        ipAddress: CAMILLE_ADDRESS,
        details: { role: 'member' },
      },
      {
        organizationId,
        action: 'member.joined',
        actor: inesActor,
        target: { type: 'member', id: inesMemberId },
        ipAddress: INES_ADDRESS,
        details: { role: 'member' },
      },
      {
        organizationId,
        action: 'invitation.issued',
        actor: camille,
        target: {
          type: 'invitation',
          id: marc?.invitationId,
          email: 'marc.roux@ateliernord.fr',
        },
        ipAddress: CAMILLE_ADDRESS,
        details: { role: 'member' },
      },
      {
        organizationId,
        action: 'invitation.revoked',
        actor: camille,
        target: {
          type: 'invitation',
          id: marc?.invitationId,
          email: 'marc.roux@ateliernord.fr',
        },
        ipAddress: CAMILLE_ADDRESS,
        details: {},
      },
      {
        organizationId,
        action: 'organization.updated',
        actor: camille,
        target: { type: 'organization', id: organizationId },
        ipAddress: CAMILLE_ADDRESS,
        details: { changed: ['name'] },
      },
    ]);
  });
});
