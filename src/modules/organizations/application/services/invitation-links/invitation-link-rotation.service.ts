import type { InvitationLinkDraft } from '../../../domain/value-objects/invitation-links/invitation-link-draft.value-object.js';
import type { IssuedInvitationLinkToken } from '../../models/invitation-links/issued-invitation-link-token.model.js';
import type { LinkRotation } from '../../models/invitation-links/link-rotation.model.js';
import type { StoredInvitationLink } from '../../models/invitation-links/stored-invitation-link.model.js';
import { OrganizationRefusal } from '../../models/refusals/organization-refusal.model.js';
import type { ReplayRecord } from '../../models/replays/replay-record.model.js';
import type { ReplayScope } from '../../models/replays/replay-scope.model.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';
import type { InvitationLinkSecrets } from '../../ports/outbound/security/invitation-links/invitation-link-secrets.port.js';
import type { Clock } from '../../ports/outbound/time/organizations/clock.port.js';
import type { InvitationLinkView } from '../../projections/invitation-links/invitation-link-view.projection.js';
import { userAction } from '../audit/user-action.service.js';
import { assertFreshKeyedWriteAvailable } from '../replays/fresh-keyed-write.service.js';
import { invitationLinkViewOf, requireLinkManager } from './invitation-link-view.service.js';

/**
 * Function rotateInvitationLink
 *
 * @description
 * The rotation of the token of the link, in the order of "Invitation link retries"
 * (`openapi/public/members.yaml`): the actor's owner or admin role first, so a request whose
 * authorization no longer holds answers as a fresh one would; then the lock of the invitation link
 * slot, under which a live record of the key replays its answer while its link is still the
 * current one (`409 invitation-link.replay-superseded` otherwise), a different request answers
 * `422 idempotency.key-reused`; a fresh request rotates the token, records the audit entry and the
 * replay record, the answer sealed since it holds the token, all in the same transaction.
 *
 * The scoped key is tried first, without waiting: a retry while the original still runs answers
 * `409 idempotency.request-in-progress` at once, without holding a pooled connection, and replays
 * on a later try. Any other contention (another rotation, a disabling, a join holding the slot) is
 * waited for under the lock timeout of the role, never answered as in progress. The time of the
 * rotation is read once the slot is held.
 *
 * @param {OrganizationsStore} store - The store of the tenant transaction.
 * @param {InvitationLinkSecrets} secrets - The tokens and the encryption at rest.
 * @param {LinkRotation} rotation - The rotation.
 * @param {Clock} clock - The time of the rotation.
 * @returns {Promise<InvitationLinkView>} The new link, or the replayed one.
 * @throws {OrganizationRefusal} `organization-not-found`, `idempotency-request-in-progress`,
 * `idempotency-key-reused`, `invitation-link-replay-superseded`, or the refusal of `next`.
 */
export async function rotateInvitationLink(
  store: OrganizationsStore,
  secrets: InvitationLinkSecrets,
  rotation: LinkRotation,
  clock: Clock,
): Promise<InvitationLinkView> {
  const scope: ReplayScope = {
    organizationId: rotation.organizationId,
    actorUserId: rotation.actorUserId,
    operation: rotation.operation,
    key: rotation.idempotencyKey,
  };
  if (!(await store.requestReplays.lockKey(scope))) {
    throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
  }
  await store.audit.holdNames([rotation.actorUserId]);
  await requireLinkManager(store, rotation.organizationId, rotation.actorUserId);
  const current: StoredInvitationLink | null = await store.invitationLinks.lockSlot(
    rotation.organizationId,
  );
  // Read under the slot, which the scheduling of a deletion locks too: a rotation that waited for
  // a scheduling to commit sees the organization gone and leaves no link behind; one that commits
  // first has its link disabled by the scheduling.
  const organization = await store.organizations.find(rotation.organizationId);
  if (organization?.isActive() !== true) {
    throw new OrganizationRefusal({ reason: 'organization-not-found' });
  }
  const now: Date = clock.now();
  const replay: ReplayRecord | null = await store.requestReplays.findLive(scope, rotation.request);
  if (replay !== null) {
    if (!replay.sameRequest) {
      throw new OrganizationRefusal({ reason: 'idempotency-key-reused' });
    }
    // A record sealed with a retired key can no longer be answered: its token is unreadable, and
    // the link it named is no longer one a token of the current key can reach.
    const answer: string | null =
      current?.link.id === replay.resourceId ? secrets.open(replay.response) : null;
    if (answer === null) {
      throw new OrganizationRefusal({
        reason: 'invitation-link-replay-superseded',
        invitationLinkId: replay.resourceId,
      });
    }
    return JSON.parse(answer) as InvitationLinkView;
  }
  const draft: InvitationLinkDraft = rotation.next(current?.link ?? null, now);
  await assertFreshKeyedWriteAvailable(store, scope);
  const issued: IssuedInvitationLinkToken = secrets.issue();
  const stored: StoredInvitationLink = await store.invitationLinks.replace(draft, issued);
  await store.audit.record(
    userAction({
      organizationId: rotation.organizationId,
      actorUserId: rotation.actorUserId,
      clientAddress: rotation.clientAddress,
      action: rotation.action,
      target: { type: 'invitation-link', id: stored.link.id },
      details:
        rotation.action === 'invitation-link.created'
          ? {
              role: draft.role,
              validityDays: draft.validityDays,
              allowedEmailDomain: draft.allowedEmailDomain,
            }
          : {},
    }),
  );
  const view: InvitationLinkView = await invitationLinkViewOf(store, stored, issued.token, now);
  await store.requestReplays.record(
    scope,
    rotation.request,
    stored.link.id,
    secrets.seal(JSON.stringify(view)),
  );
  return view;
}
