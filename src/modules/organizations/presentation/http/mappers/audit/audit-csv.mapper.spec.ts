import { describe, expect, it } from 'vitest';

import type { AuditEntryView } from '../../../../application/projections/audit/audit-entry-view.projection.js';
import { buffer } from 'node:stream/consumers';

import { toAuditCsvDisposition, toAuditCsvStream } from './audit-csv.mapper.js';

/**
 * The file of an export, read to its end from its stream.
 *
 * @param entries - The entries.
 * @returns The file.
 */
async function toAuditCsv(entries: readonly AuditEntryView[]): Promise<string> {
  // Decoded from its bytes: a TextDecoder would drop the byte order mark the file starts with.
  return (await buffer(toAuditCsvStream(entries))).toString('utf8');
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
  it('writes the headers of the mockup even without entries, as UTF-8 with a byte order mark', async () => {
    const csv: string = await toAuditCsv([]);

    expect(csv.startsWith('﻿')).toBe(true);
    expect(rowsOf(csv)).toEqual(['"Date";"Auteur";"Action";"Cible";"Adresse IP"']);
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
      '"Date";"Auteur";"Action";"Cible";"Adresse IP"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"a changé le rôle de Inès Robert";"Membre → Administrateur";"192.0.2.14"',
      '"2026-11-07T11:47:00Z";"Cadenway";"a envoyé une alerte de quota";"Stockage à 80 %";"—"',
      '"2026-11-06T16:20:00Z";"Inès Robert";"a invité";"marc.roux@ateliernord.fr";"198.51.100.23"',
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
      '"2026-11-07T18:03:00Z";"\'=HYPERLINK(""http://x"")";"a retiré +33 ""Ines""";"Membre";"192.0.2.14"',
      '"2026-11-07T18:03:00Z";"\'-1";"a révoqué l’invitation";"\'@evil";"192.0.2.14"',
    ]);
  });

  it('names a deleted account « Ancien membre » and shows an unknown later action by its code', async () => {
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
      '"2026-11-07T18:03:00Z";"Ancien membre";"a changé le rôle de Ancien membre";"Membre → Administrateur";"192.0.2.14"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"api-token.created";"CI";"192.0.2.14"',
    ]);
  });

  it('shows a dash for a name never known, « Ancien membre » only for a deleted account', async () => {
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
      '"2026-11-07T18:03:00Z";"—";"a changé le rôle de —";"Membre → Administrateur";"192.0.2.14"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"a transféré la propriété de l’organisation";"— → Inès Robert";"192.0.2.14"',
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
      '"2026-11-07T18:03:00Z";"Camille Martin";"a modifié le profil de l’organisation";"Nom, Adresse";"192.0.2.14"',
      '"2026-11-07T18:03:00Z";"Cadenway";"a changé de plan";"Équipe";"—"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"a transféré la propriété de l’organisation";"Ancien membre → Inès Robert";"192.0.2.14"',
    ]);
  });

  it('labels the seat and scheduled plan changes of subscription.changed.v2 with their author', async () => {
    const billing = {
      category: 'billing',
      target: null,
      ipAddress: null,
    } as const;
    const csv: string = await toAuditCsv([
      entry({ ...billing, action: 'subscription.seats-changed', details: { seatQuantity: 25 } }),
      entry({
        ...billing,
        action: 'subscription.seat-change-scheduled',
        details: { seatQuantity: 20, effectiveAt: '2027-03-01T00:00:00Z' },
      }),
      entry({ ...billing, action: 'subscription.seat-change-cancelled', details: {} }),
      entry({
        ...billing,
        action: 'subscription.plan-change-scheduled',
        details: { plan: 'free', effectiveAt: '2027-03-01T00:00:00Z' },
      }),
      entry({
        ...billing,
        action: 'subscription.plan-change-cancelled',
        actor: { type: 'system', id: 'billing-service', name: null, deleted: false },
        details: {},
      }),
      entry({ ...billing, action: 'subscription.seats-changed', details: {} }),
    ]);

    expect(rowsOf(csv).slice(1)).toEqual([
      '"2026-11-07T18:03:00Z";"Camille Martin";"a changé le nombre de sièges";"25 sièges";"—"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"a programmé une baisse des sièges";"20 sièges, à partir du 2027-03-01";"—"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"a annulé la baisse des sièges programmée";"—";"—"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"a programmé un changement de plan";"Gratuit, à partir du 2027-03-01";"—"',
      '"2026-11-07T18:03:00Z";"Cadenway";"a annulé le changement de plan programmé";"—";"—"',
      '"2026-11-07T18:03:00Z";"Camille Martin";"a changé le nombre de sièges";"—";"—"',
    ]);
  });

  it('encodes a large export chunk by chunk as it is read, never as one string', async () => {
    const stream = toAuditCsvStream(Array.from({ length: 10_000 }, () => entry({})));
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
