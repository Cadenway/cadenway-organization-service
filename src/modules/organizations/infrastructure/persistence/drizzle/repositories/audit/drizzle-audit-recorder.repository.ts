import { createHash } from 'node:crypto';

import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { eq, inArray, sql } from 'drizzle-orm';

import type { AuditDetails } from '../../../../../application/models/audit/audit-details.model.js';
import type { AuditEntryDraft } from '../../../../../application/models/audit/audit-entry-draft.model.js';
import type { AuditTargetReference } from '../../../../../application/models/audit/audit-target-reference.model.js';
import type { AuditRecorder } from '../../../../../application/ports/outbound/persistence/audit/audit-recorder.port.js';
import { categoryOf } from '../../../../../domain/value-objects/audit/audit-action.value-object.js';
import { auditEntries } from '../../schemas/audit/audit-entry.schema.js';
import { directoryUsers } from '../../schemas/directory/directory-user.schema.js';
import { members } from '../../schemas/members/member.schema.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';

/**
 * The key of one fact of an event that records several: a name-based UUID (version 5, SHA-1, RFC
 * 9562) of the fact in the namespace of the event id, so the same event and fact always give the
 * same key, and another fact or event another one.
 *
 * @param {string} eventId - The id of the event, a UUID.
 * @param {string} fact - The fact of the event.
 * @returns {string} The key, a lower-case UUID.
 */
export function factKeyOf(eventId: string, fact: string): string {
  const namespace: Buffer = Buffer.from(eventId.replaceAll('-', ''), 'hex');
  const bytes: Buffer = createHash('sha1')
    .update(namespace)
    .update(fact, 'utf8')
    .digest()
    .subarray(0, 16);
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x50, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex: string = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The columns of the target of a row. */
interface TargetColumns {
  // #region Properties
  /** `target_type`. */
  readonly targetType: string | null;

  /** `target_id`. */
  readonly targetId: string | null;

  /** `target_label`. */
  readonly targetLabel: string | null;

  /** `target_user_id`, the account of a member target. */
  readonly targetUserId: string | null;
  // #endregion
}

/**
 * `AuditRecorder` on the transaction of a unit of work. The names come from the user directory
 * (no row-level security: an account belongs to no organization), each read under a share lock on
 * the entry of its account, held until the commit: `RemoveDeletedUser` locks that entry for update
 * before it forgets the account, so a deletion either commits first, and the entry records `null`
 * (a deleted entry has no name, and `deleted` is checked as well), or waits for this transaction,
 * and its forgetting sees the entry. The organization label comes from the organization. The entry
 * is written under the row-level security of the transaction: a tenant transaction writes its own
 * organization only.
 */
export class DrizzleAuditRecorder implements AuditRecorder {
  // #region Constructor
  /** Takes the database of the transaction. */
  public constructor(private readonly db: TransactionDatabase) {}
  // #endregion

  // #region Methods
  /**
   * Holds the directory entries of accounts in share mode until the commit, in account id order,
   * in one statement; an unknown account holds nothing.
   *
   * @param {readonly string[]} userIds - The accounts.
   * @returns {Promise<void>} Resolves once held.
   */
  public async holdNames(userIds: readonly string[]): Promise<void> {
    const distinct: string[] = [...new Set(userIds.map((id: string) => id.toLowerCase()))];
    if (distinct.length === 0) {
      return;
    }
    await this.db
      .select({ userId: directoryUsers.userId })
      .from(directoryUsers)
      .where(inArray(directoryUsers.userId, distinct))
      .orderBy(directoryUsers.userId)
      .for('share');
  }

  /**
   * Records one entry; a fact already recorded under its `sourceEventId` in the organization is
   * ignored by the unique index (`on conflict do nothing`). The entry of one of several facts of an
   * event (`sourceFact`) is keyed by a UUID derived from the event id and the fact (`factKeyOf`).
   * Every account id is stored lower-cased, the spelling PostgreSQL gives a `uuid`, so the forgetting of an account finds it whatever the
   * spelling of the token or the event (checked by the table). An action of this service is dated by
   * `clock_timestamp()` at the insert, after the locks of its change, so serialized changes keep the
   * order in which they took effect; a fact of another service keeps its own `occurredAt`.
   *
   * @param {AuditEntryDraft} entry - The entry.
   * @returns {Promise<void>} Resolves once written.
   */
  public async record(entry: AuditEntryDraft): Promise<void> {
    const actorName: string | null =
      entry.actor.type === 'user' ? await this.nameOf(entry.actor.id) : null;
    const target: TargetColumns = await this.targetOf(entry.target);
    await this.db
      .insert(auditEntries)
      .values({
        organizationId: entry.organizationId,
        occurredAt:
          entry.occurredAt === undefined
            ? sql<Date>`clock_timestamp()`
            : sql<Date>`${entry.occurredAt}::timestamptz`,
        category: categoryOf(entry.action),
        action: entry.action,
        actorType: entry.actor.type,
        actorId: entry.actor.type === 'user' ? entry.actor.id.toLowerCase() : entry.actor.id,
        actorName,
        ...target,
        ipAddress: entry.ipAddress,
        details: await this.detailsOf(entry.details),
        sourceEventId:
          entry.sourceEventId === undefined
            ? null
            : entry.sourceFact === undefined
              ? entry.sourceEventId
              : factKeyOf(entry.sourceEventId, entry.sourceFact),
        subscriptionEntitlementVersion: entry.subscriptionEntitlementVersion ?? null,
      })
      .onConflictDoNothing();
  }

  /**
   * The name of an account in the directory, `null` for an unknown or deleted one, read under a
   * share lock on its entry that the transaction keeps until it ends.
   *
   * @param {string} userId - The account.
   * @returns {Promise<string | null>} Its name.
   */
  private async nameOf(userId: string): Promise<string | null> {
    const rows: { readonly name: string | null; readonly deleted: boolean }[] = await this.db
      .select({ name: directoryUsers.name, deleted: directoryUsers.deleted })
      .from(directoryUsers)
      .where(eq(directoryUsers.userId, userId))
      .limit(1)
      .for('share');
    const entry: { readonly name: string | null; readonly deleted: boolean } | undefined = rows[0];
    return entry === undefined || entry.deleted ? null : entry.name;
  }

  /**
   * The target columns, with the label the web application shows of it.
   *
   * @param {AuditTargetReference | null} target - The target.
   * @returns {Promise<TargetColumns>} Its columns.
   */
  private async targetOf(target: AuditTargetReference | null): Promise<TargetColumns> {
    switch (target?.type) {
      case undefined:
        return { targetType: null, targetId: null, targetLabel: null, targetUserId: null };
      case 'organization': {
        const rows: { readonly name: string }[] = await this.db
          .select({ name: organizations.name })
          .from(organizations)
          .where(eq(organizations.id, target.id))
          .limit(1);
        return {
          targetType: 'organization',
          targetId: target.id.toLowerCase(),
          targetLabel: rows[0]?.name ?? null,
          targetUserId: null,
        };
      }
      case 'member': {
        const rows: { readonly userId: string }[] = await this.db
          .select({ userId: members.userId })
          .from(members)
          .where(eq(members.id, target.id))
          .limit(1);
        const userId: string | null = rows[0]?.userId ?? null;
        return {
          targetType: 'member',
          targetId: target.id.toLowerCase(),
          targetLabel: userId === null ? null : await this.nameOf(userId),
          targetUserId: userId,
        };
      }
      case 'invitation':
        return {
          targetType: 'invitation',
          targetId: target.id.toLowerCase(),
          targetLabel: target.email,
          targetUserId: null,
        };
      case 'invitation-link':
        return {
          targetType: 'invitation-link',
          targetId: target.id.toLowerCase(),
          targetLabel: null,
          targetUserId: null,
        };
      case 'quota':
        return {
          targetType: 'quota',
          targetId: target.metric,
          targetLabel: null,
          targetUserId: null,
        };
    }
  }

  /**
   * The stored details, with `previousOwnerName` read from the directory when the details name a
   * previous owner.
   *
   * @param {AuditDetails} details - The details of the draft.
   * @returns {Promise<Record<string, unknown>>} The details to store.
   */
  private async detailsOf(details: AuditDetails): Promise<Record<string, unknown>> {
    if (details.previousOwnerUserId === undefined) {
      return { ...details };
    }
    return {
      ...details,
      previousOwnerUserId: details.previousOwnerUserId.toLowerCase(),
      previousOwnerName: await this.nameOf(details.previousOwnerUserId),
    };
  }
  // #endregion
}
