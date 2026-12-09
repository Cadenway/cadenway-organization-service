import { describe, expect, it } from 'vitest';

import type { AuditEntryView } from '../../../../application/projections/audit/audit-entry-view.projection.js';
import { buffer } from 'node:stream/consumers';

import { ENGLISH_AUDIT_CSV_CATALOG } from './audit-csv-catalog.mapper.js';
import { FRENCH_AUDIT_CSV_CATALOG } from './audit-csv-french-catalog.mapper.js';
import { auditCsvCatalogFor, toAuditCsvDisposition, toAuditCsvStream } from './audit-csv.mapper.js';

/**
 * The file of an export, read to its end from its stream.
 *
 * @param entries - The entries.
 * @param language - The language tag of the person who exports, 
ull without one.
 * @returns The file.
 */
async function toAuditCsv(
  entries: readonly AuditEntryView[],
  language: string | null = null,
): Promise<string> {
  // Decoded from its bytes: a TextDecoder would drop the byte order mark the file starts with.
  return (await buffer(toAuditCsvStream(entries, language))).toString('utf8');
}

const CAMILLE = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';
const INES = '019a5f3c-9e1f-7b2a-8c3d-4e5f6a7b8c31';

/** An entry of the Atelier Nord log, changed by `overrides`. */
function entry(overrides: Partial<AuditEntryView>): AuditEntryView {
  return {
    id: '019a6f20-7a1b-7c2d-8e3f-4a5b6c7d8e01',
    occurredAt: '2026-11-07T18:03:00Z',
    category: 'members',
    action: 'member.role-changed',
    actor: { type: 'user', id: CAMILLE, name: 'Camille Martin', deleted: false },
    target: {
      type: 'member',
      id: '019a5f3d-1a2b-7c3d-8e4f-5a6b7c8d9e41',
      label: 'Inès Robert',
      deleted: false,
    },
    ipAddress: '192.0.2.14',
    details: { role: 'admin', previousRole: 'member' },
    previousOwnerDeleted: false,
    ...overrides,
  };
}

/** The rows of a file, without its byte order mark and its last line end. */
function rowsOf(csv: string): string[] {
  return csv.slice(1).replace(/\r\n$/u, '').split('\r\n');
}

describe('audit log CSV', () => {
  it('writes the English headers even without entries, as UTF-8 with a byte order mark', async () => {
    const csv: string = await toAuditCsv([]);

    expect(csv.startsWith('﻿')).toBe(true);
    expect(rowsOf(csv)).toEqual(['"Date";"Author";"Action";"Target";"IP address"']);
  });

  it('keeps the fractional seconds of the recorded instant', async () => {
    const csv: string = await toAuditCsv([entry({ occurredAt: '2026-11-07T18:03:00.000123Z' })]);

    expect(rowsOf(csv)[1]).toMatch(/^"2026-11-07T18:03:00\.000123Z";/u);
  });

  it('writes the lines of the mockup with quoted fields, CRLF and UTC instants', async () => {
    const csv: string = await toAuditCsv([
      entry({}),
      entry({
        occurredAt: '2026-11-07T11:47:00Z',
        category: 'billing',
        action: 'quota.threshold-reached',
        actor: { type: 'system', id: 'billing-service', name: null, deleted: false },
        target: { type: 'quota', id: 'storage', label: null, deleted: false },
        ipAddress: null,
        details: { metric: 'storage', thresholdPercent: 80 },
      }),
      entry({
        occurredAt: '2026-11-06T16:20:00Z',
        category: 'invitations',
        action: 'invitation.issued',
        actor: { type: 'user', id: INES, name: 'Inès Robert', deleted: false },
        target: { type: 'invitation', id: 'x', label: 'marc.roux@ateliernord.fr', deleted: false },
        ipAddress: '198.51.100.23',
        details: { role: 'member' },
      }),
    ]);

    expect(rowsOf(csv)).toEqual([
      '"Date";"Author";"Action";"Target";"IP address"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"changed the role of Inès Robert";"Member → Administrator";"192.0.2.14"',
      '"2026-11-07T11:47:00Z";"Cadenway";"sent a quota alert";"Storage at 80%";"—"',
      '"2026-11-06T16:20:00Z";"Inès Robert";"invited";"marc.roux@ateliernord.fr";"198.51.100.23"',
    ]);
  });

  it('renders formula-like text literally and doubles embedded quotes', async () => {
    const csv: string = await toAuditCsv([
      entry({
        actor: { type: 'user', id: CAMILLE, name: '=HYPERLINK("http://x")', deleted: false },
        target: { type: 'member', id: 'x', label: '+33 "Ines"', deleted: false },
        action: 'member.removed',
        details: { role: 'member' },
      }),
      entry({
        action: 'invitation.revoked',
        target: { type: 'invitation', id: 'y', label: '@evil', deleted: false },
        actor: { type: 'user', id: CAMILLE, name: '-1', deleted: false },
      }),
    ]);

    expect(rowsOf(csv).slice(1)).toEqual([
      '"2026-11-07T18:03:00Z";"\'=HYPERLINK(""http://x"")";"removed +33 ""Ines""";"Member";"192.0.2.14"',
      '"2026-11-07T18:03:00Z";"\'-1";"revoked the invitation";"\'@evil";"192.0.2.14"',
    ]);
  });

  it('names a deleted account a former member and shows an unknown later action by its code', async () => {
    const csv: string = await toAuditCsv([
      entry({
        actor: { type: 'user', id: CAMILLE, name: null, deleted: true },
        target: { type: 'member', id: 'm', label: null, deleted: true },
      }),
      entry({
        action: 'api-token.created',
        target: { type: 'api-token', id: null, label: 'CI', deleted: false },
      }),
    ]);

    expect(rowsOf(csv).slice(1)).toEqual([
      '"2026-11-07T18:03:00Z";"Former member";"changed the role of Former member";"Member → Administrator";"192.0.2.14"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"api-token.created";"CI";"192.0.2.14"',
    ]);
  });

  it('shows a dash for a name never known, a former member only for a deleted account', async () => {
    const csv: string = await toAuditCsv([
      entry({
        actor: { type: 'user', id: CAMILLE, name: null, deleted: false },
        target: { type: 'member', id: 'm', label: null, deleted: false },
      }),
      entry({
        action: 'organization.ownership-transferred',
        target: { type: 'member', id: 'm', label: 'Inès Robert', deleted: false },
        details: { previousOwnerUserId: CAMILLE, previousOwnerName: null },
        previousOwnerDeleted: false,
      }),
    ]);

    expect(rowsOf(csv).slice(1)).toEqual([
      '"2026-11-07T18:03:00Z";"—";"changed the role of —";"Member → Administrator";"192.0.2.14"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"transferred ownership of the organization";"— → Inès Robert";"192.0.2.14"',
    ]);
  });

  it('labels the profile fields, the plans and the transfers of ownership', async () => {
    const csv: string = await toAuditCsv([
      entry({
        action: 'organization.updated',
        target: { type: 'organization', id: 'o', label: 'Atelier Nord', deleted: false },
        details: { changed: ['name', 'slug'] },
      }),
      entry({
        action: 'subscription.changed',
        actor: { type: 'system', id: 'billing-service', name: null, deleted: false },
        target: null,
        ipAddress: null,
        details: { plan: 'team' },
      }),
      entry({
        action: 'organization.ownership-transferred',
        target: { type: 'member', id: 'm', label: 'Inès Robert', deleted: false },
        details: { previousOwnerUserId: CAMILLE, previousOwnerName: null },
        previousOwnerDeleted: true,
      }),
    ]);

    expect(rowsOf(csv).slice(1)).toEqual([
      '"2026-11-07T18:03:00Z";"Camille Martin";"updated the organization profile";"Name, Address";"192.0.2.14"',
      '"2026-11-07T18:03:00Z";"Cadenway";"changed plan";"Team";"—"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"transferred ownership of the organization";"Former member → Inès Robert";"192.0.2.14"',
    ]);
  });

  it('labels the monthly allowance alerts, and shows an unknown later metric by its code', async () => {
    const alert = (metric: string): AuditEntryView =>
      entry({
        category: 'billing',
        action: 'quota.threshold-reached',
        actor: { type: 'system', id: 'billing-service', name: null, deleted: false },
        target: { type: 'quota', id: metric, label: null, deleted: false },
        ipAddress: null,
        details: { metric, thresholdPercent: 80, periodStart: '2026-12-01T00:00:00Z' },
      });
    const csv: string = await toAuditCsv([
      alert('api-calls'),
      alert('automation-runs'),
      alert('webhook-deliveries'),
    ]);

    expect(rowsOf(csv).slice(1)).toEqual([
      '"2026-11-07T18:03:00Z";"Cadenway";"sent a quota alert";"API calls (month) at 80%";"—"',
      '"2026-11-07T18:03:00Z";"Cadenway";"sent a quota alert";"Automation runs (month) at 80%";"—"',
      '"2026-11-07T18:03:00Z";"Cadenway";"sent a quota alert";"webhook-deliveries at 80%";"—"',
    ]);
  });

  it('encodes a large export chunk by chunk as it is read, never as one string', async () => {
    const stream = toAuditCsvStream(
      Array.from({ length: 10_000 }, () => entry({})),
      null,
    );
    let chunks = 0;
    let rows = 0;
    for await (const chunk of stream) {
      chunks += 1;
      rows += String(chunk).split('\r\n').length - 1;
    }

    expect(chunks).toBeGreaterThan(1);
    expect(rows).toBe(10_001);
  });

  it('names the file after the slug and the UTC day of the export, without unsafe characters', () => {
    expect(toAuditCsvDisposition('atelier-nord', new Date('2026-11-08T23:30:00-02:00'))).toBe(
      'attachment; filename="atelier-nord-audit-log-2026-11-09.csv"',
    );
    expect(toAuditCsvDisposition('a"b/../c', new Date('2026-11-08T10:00:00Z'))).toBe(
      'attachment; filename="abc-audit-log-2026-11-08.csv"',
    );
  });
});

describe('audit log CSV language', () => {
  it.each([null, '', 'en', 'en-GB', 'de', 'frr', 'fra'])(
    'writes English for the language %j',
    (language: string | null) => {
      expect(auditCsvCatalogFor(language)).toBe(ENGLISH_AUDIT_CSV_CATALOG);
    },
  );

  it.each(['fr', 'FR', 'fr-FR', 'fr-ca', 'Fr-BE'])(
    'writes French for the language %j, compared without regard to case',
    (language: string) => {
      expect(auditCsvCatalogFor(language)).toBe(FRENCH_AUDIT_CSV_CATALOG);
    },
  );

  it('writes the French catalog headers and labels for a French account, names as recorded', async () => {
    const fr = FRENCH_AUDIT_CSV_CATALOG;
    const csv: string = await toAuditCsv(
      [
        entry({}),
        entry({
          actor: { type: 'system', id: 'billing-service', name: null, deleted: false },
          action: 'quota.threshold-reached',
          target: { type: 'quota', id: 'storage', label: null, deleted: false },
          ipAddress: null,
          details: { metric: 'storage', thresholdPercent: 80 },
        }),
        entry({
          actor: { type: 'user', id: CAMILLE, name: null, deleted: true },
          action: 'invitation-link.created',
          target: null,
          details: { validityDays: 7 },
        }),
      ],
      'fr-FR',
    );

    expect(rowsOf(csv)).toEqual([
      fr.headers.map((header: string) => `"${header}"`).join(';'),
      `"2026-11-07T18:03:00Z";"Camille Martin";"${fr.actions.roleChanged('Inès Robert')}";"${fr.roles.member ?? ''} → ${fr.roles.admin ?? ''}";"192.0.2.14"`,
      `"2026-11-07T18:03:00Z";"Cadenway";"${fr.actions.quotaAlert}";"${fr.threshold(fr.metrics.storage ?? '', '80')}";"—"`,
      `"2026-11-07T18:03:00Z";"${fr.formerMember}";"${fr.actions.invitationLinkCreated}";"${fr.validityDays('7')}";"192.0.2.14"`,
    ]);
  });

  it('writes the same entries in English for an English account', async () => {
    const csv: string = await toAuditCsv(
      [
        entry({
          actor: { type: 'user', id: CAMILLE, name: null, deleted: true },
          action: 'invitation-link.created',
          target: null,
          details: { validityDays: 7 },
        }),
      ],
      'en',
    );

    expect(rowsOf(csv)).toEqual([
      '"Date";"Author";"Action";"Target";"IP address"',
      '"2026-11-07T18:03:00Z";"Former member";"created the invitation link";"7 days";"192.0.2.14"',
    ]);
  });

  it('gives every label of the English catalog a French counterpart', () => {
    const keysOf = (catalog: typeof ENGLISH_AUDIT_CSV_CATALOG): string[] =>
      [
        catalog.roles,
        catalog.plans,
        catalog.metrics,
        catalog.fields,
        catalog.reasons,
        catalog.actions,
      ].map((labels: object) => Object.keys(labels).sort().join(','));

    expect(keysOf(FRENCH_AUDIT_CSV_CATALOG)).toEqual(keysOf(ENGLISH_AUDIT_CSV_CATALOG));
  });
});
