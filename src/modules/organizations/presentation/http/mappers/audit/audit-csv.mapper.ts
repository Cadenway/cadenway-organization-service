import { Readable } from 'node:stream';

import { stringify } from 'csv-stringify';

import type { AuditEntryView } from '../../../../application/projections/audit/audit-entry-view.projection.js';
import { ENGLISH_AUDIT_CSV_CATALOG } from './audit-csv-catalog.mapper.js';
import type { AuditCsvCatalog } from './audit-csv-catalog.mapper.js';
import { FRENCH_AUDIT_CSV_CATALOG } from './audit-csv-french-catalog.mapper.js';

/** The author of a system entry, in every language. */
const SYSTEM_AUTHOR: string = 'Cadenway';

/** What the file shows without a value, in every language. */
const NONE: string = '—';

/**
 * The copy of an export in the language of the person who exports: French when the BCP 47 tag,
 * compared without regard to case, is `fr` or starts with `fr-`; English otherwise, without a tag
 * included (`openapi/public/organizations.yaml`, `exportAuditLog`).
 *
 * @param {string | null} language - The language tag, or `null` without one.
 * @returns {AuditCsvCatalog} The copy of the file.
 */
export function auditCsvCatalogFor(language: string | null): AuditCsvCatalog {
  const tag: string = language?.toLowerCase() ?? '';
  return tag === 'fr' || tag.startsWith('fr-')
    ? FRENCH_AUDIT_CSV_CATALOG
    : ENGLISH_AUDIT_CSV_CATALOG;
}

/**
 * The label of a value from a table, or the value itself when a later version recorded one this
 * release does not know.
 *
 * @param {Readonly<Record<string, string>>} labels - The table.
 * @param {unknown} value - The value.
 * @returns {string} Its label, or `—` without a value.
 */
function labelOf(labels: Readonly<Record<string, string>>, value: unknown): string {
  return typeof value === 'string' ? (labels[value] ?? value) : NONE;
}

/**
 * The person an entry names: the former member label for an account the directory holds as
 * deleted, "—" for a name never known (an account never synchronized), the recorded name otherwise.
 *
 * @param {AuditCsvCatalog} catalog - The copy of the file.
 * @param {string | null} name - The recorded name.
 * @param {boolean} deleted - Whether the account is deleted.
 * @returns {string} The name to show.
 */
function personOf(catalog: AuditCsvCatalog, name: string | null, deleted: boolean): string {
  return deleted ? catalog.formerMember : (name ?? NONE);
}

/**
 * The "Action" and "Target" cells of an entry: what was done, with the person when the sentence
 * names one ("changed the role of Inès Robert"), and the value it was done to or with ("Member →
 * Administrator"). An action this release does not know shows its code and the label of its
 * target.
 *
 * @param {AuditCsvCatalog} catalog - The copy of the file.
 * @param {AuditEntryView} entry - The entry.
 * @returns {readonly [string, string]} The action and the target.
 */
function describe(catalog: AuditCsvCatalog, entry: AuditEntryView): readonly [string, string] {
  const { details } = entry;
  const { actions } = catalog;
  const label: string | null = entry.target?.label ?? null;
  const targetDeleted: boolean = entry.target?.deleted ?? false;
  switch (entry.action) {
    case 'organization.created':
      return [actions.organizationCreated, label ?? NONE];
    case 'organization.updated': {
      const changed: unknown = details.changed;
      return [
        actions.organizationUpdated,
        Array.isArray(changed) && changed.length > 0
          ? changed.map((field: unknown) => labelOf(catalog.fields, field)).join(', ')
          : (label ?? NONE),
      ];
    }
    case 'organization.logo-changed':
      return [actions.logoChanged, label ?? NONE];
    case 'ownership-transfer.requested':
      return [actions.ownershipOffered(personOf(catalog, label, targetDeleted)), NONE];
    case 'ownership-transfer.cancelled':
      return [actions.ownershipTransferCancelled, labelOf(catalog.reasons, details.reason)];
    case 'organization.ownership-transferred': {
      const previous: unknown = details.previousOwnerName;
      return [
        actions.ownershipTransferred,
        `${personOf(catalog, typeof previous === 'string' ? previous : null, entry.previousOwnerDeleted)} → ${personOf(catalog, label, targetDeleted)}`,
      ];
    }
    case 'organization.deletion-scheduled': {
      const deleteAt: unknown = details.deleteAt;
      return [actions.deletionScheduled, typeof deleteAt === 'string' ? deleteAt : NONE];
    }
    case 'organization.deletion-cancelled':
      return [actions.deletionCancelled, label ?? NONE];
    case 'member.joined':
      return [actions.memberJoined, labelOf(catalog.roles, details.role)];
    case 'member.role-changed':
      return [
        actions.roleChanged(personOf(catalog, label, targetDeleted)),
        `${labelOf(catalog.roles, details.previousRole)} → ${labelOf(catalog.roles, details.role)}`,
      ];
    case 'member.removed':
      return [
        actions.memberRemoved(personOf(catalog, label, targetDeleted)),
        labelOf(catalog.roles, details.role),
      ];
    case 'invitation.issued':
      return [actions.invited, label ?? NONE];
    case 'invitation.revoked':
      return [actions.invitationRevoked, label ?? NONE];
    case 'invitation-link.created': {
      const days: unknown = details.validityDays;
      return [
        actions.invitationLinkCreated,
        typeof days === 'number' ? catalog.validityDays(String(days)) : NONE,
      ];
    }
    case 'invitation-link.regenerated':
      return [actions.invitationLinkRegenerated, NONE];
    case 'invitation-link.disabled':
      return [actions.invitationLinkDisabled, NONE];
    case 'subscription.changed':
      return [actions.planChanged, labelOf(catalog.plans, details.plan)];
    case 'quota.threshold-reached': {
      const percent: unknown = details.thresholdPercent;
      return [
        actions.quotaAlert,
        catalog.threshold(
          labelOf(catalog.metrics, details.metric),
          typeof percent === 'number' ? String(percent) : NONE,
        ),
      ];
    }
    default:
      return [entry.action, label ?? NONE];
  }
}

/**
 * The "Author" cell: the recorded name of a person, the former member label for a deleted
 * account, "—" for a name never known, "Cadenway" for the system.
 *
 * @param {AuditCsvCatalog} catalog - The copy of the file.
 * @param {AuditEntryView} entry - The entry.
 * @returns {string} The author.
 */
function authorOf(catalog: AuditCsvCatalog, entry: AuditEntryView): string {
  if (entry.actor.type === 'system') {
    return SYSTEM_AUTHOR;
  }
  return personOf(catalog, entry.actor.name, entry.actor.deleted);
}

/**
 * The rows of an export, the header row first, each built only when the stream asks for it.
 *
 * @param {readonly AuditEntryView[]} entries - The entries, in the order of the list.
 * @param {AuditCsvCatalog} catalog - The copy of the file.
 * @yields {string[]} One row at a time.
 */
function* rowsOf(
  entries: readonly AuditEntryView[],
  catalog: AuditCsvCatalog,
): Generator<string[]> {
  yield [...catalog.headers];
  for (const entry of entries) {
    const [action, target] = describe(catalog, entry);
    yield [entry.occurredAt, authorOf(catalog, entry), action, target, entry.ipAddress ?? NONE];
  }
}

/**
 * The CSV file of an export (`exportAuditLogInternal`) as a stream, encoded row by row as the
 * response drains, never as one string: UTF-8 with a byte order mark, so that a spreadsheet reads
 * the accents, semicolon-delimited, every field quoted with embedded quotes doubled, CRLF line
 * ends, the header row first even without entries. The headers and the labels of the actions and
 * targets are in the language of the person who exports (`auditCsvCatalogFor`); recorded names and
 * addresses stay as recorded. "Date" is the recorded UTC instant with `Z`, its fractional seconds
 * included when it has some. A field starting with `=`, `+`, `-`, `@`, a tab or a carriage return
 * is prefixed with `'`, so a spreadsheet shows it as text rather than running it as a formula.
 *
 * @param {readonly AuditEntryView[]} entries - The entries, in the order of the list.
 * @param {string | null} language - The BCP 47 language tag of the person who exports, or `null`.
 * @returns {Readable} The file.
 */
export function toAuditCsvStream(
  entries: readonly AuditEntryView[],
  language: string | null,
): Readable {
  return Readable.from(rowsOf(entries, auditCsvCatalogFor(language))).pipe(
    stringify({
      bom: true,
      delimiter: ';',
      quoted: true,
      quoted_empty: true,
      record_delimiter: 'windows',
      escape_formulas: true,
    }),
  );
}

/**
 * The `Content-Disposition` of an export: `<slug>-audit-log-<YYYY-MM-DD>.csv` with the UTC day of
 * the export. A slug holds lowercase letters, digits and dashes only; anything else is dropped
 * all the same, so the basename never carries a quote, a path segment or a control character.
 *
 * @param {string} slug - The address slug of the organization.
 * @param {Date} exportedAt - The instant of the export.
 * @returns {string} The header value.
 */
export function toAuditCsvDisposition(slug: string, exportedAt: Date): string {
  const safe: string = slug.replace(/[^a-z0-9-]/gu, '');
  return `attachment; filename="${safe}-audit-log-${exportedAt.toISOString().slice(0, 10)}.csv"`;
}
