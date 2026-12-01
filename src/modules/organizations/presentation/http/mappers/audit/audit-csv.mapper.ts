import { Readable } from 'node:stream';

import { stringify } from 'csv-stringify';

import type { AuditEntryView } from '../../../../application/projections/audit/audit-entry-view.projection.js';

// The French copy below is the content of the file the contract defines
// (`openapi/public/organizations.yaml`, `exportAuditLog`): the headers of the mockup
// (Organisation › Journal d'audit, "Exporter (CSV)"), the French label of each action and of its
// target, "Cadenway" for the system and "—" without an address. The roles and plans are the labels
// of the web application ("Administrateur", "Équipe"); a former member is « Ancien membre », as in
// the member list.

/** The header row of the mockup. */
const HEADERS: readonly string[] = ['Date', 'Auteur', 'Action', 'Cible', 'Adresse IP'];

/** The author of a system entry. */
const SYSTEM_AUTHOR: string = 'Cadenway';

/** The name of an account deleted since (the mockup: "attribués à « Ancien membre »"). */
const FORMER_MEMBER: string = 'Ancien membre';

/** What the file shows without a value. */
const NONE: string = '—';

/** The labels of the roles. */
const ROLES: Readonly<Record<string, string>> = {
  owner: 'Propriétaire',
  admin: 'Administrateur',
  member: 'Membre',
  guest: 'Invité',
};

/** The labels of the plans (Facturation of the mockup). */
const PLANS: Readonly<Record<string, string>> = {
  free: 'Gratuit',
  team: 'Équipe',
  enterprise: 'Entreprise',
};

/** The labels of the quota metrics (Quotas et usage of the mockup). */
const METRICS: Readonly<Record<string, string>> = { seats: 'Sièges', storage: 'Stockage' };

/** The labels of the members of the organization profile. */
const FIELDS: Readonly<Record<string, string>> = {
  name: 'Nom',
  slug: 'Adresse',
  description: 'Description',
  website: 'Site web',
  defaultLanguage: 'Langue par défaut',
};

/** Why a transfer of ownership ended without happening. */
const REASONS: Readonly<Record<string, string>> = {
  cancelled: 'Annulé',
  replaced: 'Remplacé',
  declined: 'Refusé',
  'recipient-ineligible': 'Destinataire non éligible',
};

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
 * A seat quantity ("18 sièges"), or `—` without one.
 *
 * @param {unknown} quantity - `details.seatQuantity`.
 * @returns {string} The cell text.
 */
function seatsOf(quantity: unknown): string {
  return typeof quantity === 'number' ? `${String(quantity)} sièges` : NONE;
}

/**
 * When a scheduled change takes effect, its UTC day ("à partir du 2027-03-01"), or `—` without one.
 *
 * @param {unknown} effectiveAt - `details.effectiveAt`.
 * @returns {string} The cell text.
 */
function effectiveOf(effectiveAt: unknown): string {
  return typeof effectiveAt === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(effectiveAt)
    ? `à partir du ${effectiveAt.slice(0, 10)}`
    : NONE;
}

/**
 * The person an entry names: « Ancien membre » for an account the directory holds as deleted,
 * "—" for a name never known (an account never synchronized), the recorded name otherwise.
 *
 * @param {string | null} name - The recorded name.
 * @param {boolean} deleted - Whether the account is deleted.
 * @returns {string} The name to show.
 */
function personOf(name: string | null, deleted: boolean): string {
  return deleted ? FORMER_MEMBER : (name ?? NONE);
}

/**
 * The "Action" and "Cible" cells of an entry: what was done, with the person when the sentence
 * names one ("a changé le rôle de Inès Robert"), and the value it was done to or with ("Membre →
 * Administrateur"). An action this release does not know shows its code and the label of its
 * target.
 *
 * @param {AuditEntryView} entry - The entry.
 * @returns {readonly [string, string]} The action and the target.
 */
function describe(entry: AuditEntryView): readonly [string, string] {
  const { details } = entry;
  const label: string | null = entry.target?.label ?? null;
  const targetDeleted: boolean = entry.target?.deleted ?? false;
  switch (entry.action) {
    case 'organization.created':
      return ['a créé l’organisation', label ?? NONE];
    case 'organization.updated': {
      const changed: unknown = details.changed;
      return [
        'a modifié le profil de l’organisation',
        Array.isArray(changed) && changed.length > 0
          ? changed.map((field: unknown) => labelOf(FIELDS, field)).join(', ')
          : (label ?? NONE),
      ];
    }
    case 'organization.logo-changed':
      return ['a changé le logo de l’organisation', label ?? NONE];
    case 'ownership-transfer.requested':
      return [`a proposé la propriété de l’organisation à ${personOf(label, targetDeleted)}`, NONE];
    case 'ownership-transfer.cancelled':
      return ['a annulé le transfert de propriété', labelOf(REASONS, details.reason)];
    case 'organization.ownership-transferred': {
      const previous: unknown = details.previousOwnerName;
      return [
        'a transféré la propriété de l’organisation',
        `${personOf(typeof previous === 'string' ? previous : null, entry.previousOwnerDeleted)} → ${personOf(label, targetDeleted)}`,
      ];
    }
    case 'member.joined':
      return ['a rejoint l’organisation', labelOf(ROLES, details.role)];
    case 'member.role-changed':
      return [
        `a changé le rôle de ${personOf(label, targetDeleted)}`,
        `${labelOf(ROLES, details.previousRole)} → ${labelOf(ROLES, details.role)}`,
      ];
    case 'member.removed':
      return [`a retiré ${personOf(label, targetDeleted)}`, labelOf(ROLES, details.role)];
    case 'invitation.issued':
      return ['a invité', label ?? NONE];
    case 'invitation.revoked':
      return ['a révoqué l’invitation', label ?? NONE];
    case 'invitation-link.created': {
      const days: unknown = details.validityDays;
      return [
        'a créé le lien d’invitation',
        typeof days === 'number' ? `${String(days)} jours` : NONE,
      ];
    }
    case 'invitation-link.regenerated':
      return ['a régénéré le lien d’invitation', NONE];
    case 'invitation-link.disabled':
      return ['a désactivé le lien d’invitation', NONE];
    case 'subscription.changed':
      return ['a changé de plan', labelOf(PLANS, details.plan)];
    case 'subscription.seats-changed':
      return ['a changé le nombre de sièges', seatsOf(details.seatQuantity)];
    case 'subscription.seat-change-scheduled':
      return [
        'a programmé une baisse des sièges',
        `${seatsOf(details.seatQuantity)}, ${effectiveOf(details.effectiveAt)}`,
      ];
    case 'subscription.seat-change-cancelled':
      return ['a annulé la baisse des sièges programmée', NONE];
    case 'subscription.plan-change-scheduled':
      return [
        'a programmé un changement de plan',
        `${labelOf(PLANS, details.plan)}, ${effectiveOf(details.effectiveAt)}`,
      ];
    case 'subscription.plan-change-cancelled':
      return ['a annulé le changement de plan programmé', NONE];
    case 'quota.threshold-reached': {
      const percent: unknown = details.thresholdPercent;
      return [
        'a envoyé une alerte de quota',
        `${labelOf(METRICS, details.metric)} à ${typeof percent === 'number' ? String(percent) : NONE} %`,
      ];
    }
    default:
      return [entry.action, label ?? NONE];
  }
}

/**
 * The "Auteur" cell: the recorded name of a person, « Ancien membre » for a deleted account, "—"
 * for a name never known, "Cadenway" for the system.
 *
 * @param {AuditEntryView} entry - The entry.
 * @returns {string} The author.
 */
function authorOf(entry: AuditEntryView): string {
  if (entry.actor.type === 'system') {
    return SYSTEM_AUTHOR;
  }
  return personOf(entry.actor.name, entry.actor.deleted);
}

/**
 * The rows of an export, the header row first, each built only when the stream asks for it.
 *
 * @param {readonly AuditEntryView[]} entries - The entries, in the order of the list.
 * @yields {string[]} One row at a time.
 */
function* rowsOf(entries: readonly AuditEntryView[]): Generator<string[]> {
  yield [...HEADERS];
  for (const entry of entries) {
    const [action, target] = describe(entry);
    yield [entry.occurredAt, authorOf(entry), action, target, entry.ipAddress ?? NONE];
  }
}

/**
 * The CSV file of an export (`exportAuditLogInternal`) as a stream, encoded row by row as the
 * response drains, never as one string: UTF-8 with a byte order mark, so that a spreadsheet reads
 * the accents, semicolon-delimited, every field quoted with embedded quotes doubled, CRLF line
 * ends, the header row first even without entries. "Date" is the recorded UTC instant with `Z`,
 * its fractional seconds included when it has some. A field starting with `=`, `+`, `-`, `@`, a
 * tab or a carriage return is prefixed with `'`, so a spreadsheet shows it as text rather than
 * running it as a formula.
 *
 * @param {readonly AuditEntryView[]} entries - The entries, in the order of the list.
 * @returns {Readable} The file.
 */
export function toAuditCsvStream(entries: readonly AuditEntryView[]): Readable {
  return Readable.from(rowsOf(entries)).pipe(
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
