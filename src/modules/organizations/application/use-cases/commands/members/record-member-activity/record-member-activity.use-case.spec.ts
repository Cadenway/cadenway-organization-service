import { beforeEach, describe, expect, it } from 'vitest';

import type { MemberActivity } from '../../../../models/members/member-activity.model.js';
import type { MemberView } from '../../../../projections/members/member-view.projection.js';
import { atelierNord, CAMILLE, HUGO, INES } from '../../../organizations.scenario.fixture.js';
import type { AtelierNord } from '../../../organizations.scenario.fixture.js';
import { GetMember } from '../../../queries/members/get-member/get-member.use-case.js';
import { ListMembers } from '../../../queries/members/list-members/list-members.use-case.js';
import { RemoveMember } from '../remove-member/remove-member.use-case.js';
import { RecordMemberActivity } from './record-member-activity.use-case.js';

describe('RecordMemberActivity', () => {
  let scenario: AtelierNord;
  let record: RecordMemberActivity;
  let hugoMemberId: string;

  /**
   * A window of activity of Hugo Dubois in Atelier Nord.
   *
   * @param at - Start of the window.
   * @param version - Version of the activity record.
   * @returns The activity.
   */
  function hugoAt(at: string, version: number): MemberActivity {
    return { memberId: hugoMemberId, userId: HUGO.id, lastActiveAt: new Date(at), version };
  }

  /**
   * Reads Hugo Dubois as Camille Martin, the owner, who sees the activity.
   *
   * @returns The member.
   */
  async function hugoAsOwner(): Promise<MemberView> {
    return new GetMember(scenario.store).execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
      memberId: hugoMemberId,
    });
  }

  beforeEach(async () => {
    scenario = await atelierNord();
    record = new RecordMemberActivity(scenario.store);
    hugoMemberId = scenario.memberIds.get(HUGO.id) ?? '';
  });

  it('starts every membership without activity', async () => {
    await expect(hugoAsOwner()).resolves.toMatchObject({ lastActiveAt: null });
  });

  it('keeps the greatest window and version whatever the order of arrival', async () => {
    const organizationId: string = scenario.organizationId;
    const before: MemberView = await hugoAsOwner();

    await expect(
      record.execute({ organizationId, activity: hugoAt('2026-11-24T08:10:00Z', 214) }),
    ).resolves.toBe(true);
    await expect(
      record.execute({ organizationId, activity: hugoAt('2026-11-24T08:20:00Z', 216) }),
    ).resolves.toBe(true);
    // Version 215 arrives last, and the window 216 again, as a redelivery would.
    await expect(
      record.execute({ organizationId, activity: hugoAt('2026-11-24T08:15:00Z', 215) }),
    ).resolves.toBe(false);
    await expect(
      record.execute({ organizationId, activity: hugoAt('2026-11-24T08:20:00Z', 216) }),
    ).resolves.toBe(false);

    const after: MemberView = await hugoAsOwner();
    expect(after.lastActiveAt).toEqual(new Date('2026-11-24T08:20:00Z'));
    expect(scenario.store.tables.activities.get(hugoMemberId)?.version).toBe(216);
    // Neither the membership's version (its ETag) nor any fact or audit entry moves.
    expect(after.version).toBe(before.version);
    expect(scenario.store.tables.events).toEqual([]);
    expect(scenario.store.tables.audit).toEqual([]);
  });

  it('reaches the organization whatever its lifecycle, as every event handler does', async () => {
    await record.execute({
      organizationId: scenario.organizationId,
      activity: hugoAt('2026-11-24T08:10:00Z', 1),
    });

    expect(scenario.store.requestOptions.at(-1)).toEqual({ reachInactive: true });
  });

  it('changes nothing for another account, another organization or an unknown membership', async () => {
    const organizationId: string = scenario.organizationId;

    await expect(
      record.execute({
        organizationId,
        activity: { ...hugoAt('2026-11-24T08:10:00Z', 1), userId: INES.id },
      }),
    ).resolves.toBe(false);
    await expect(
      record.execute({
        organizationId: '019a5f3c-0000-7000-8000-000000000999',
        activity: hugoAt('2026-11-24T08:10:00Z', 1),
      }),
    ).resolves.toBe(false);
    await expect(
      record.execute({
        organizationId,
        activity: { ...hugoAt('2026-11-24T08:10:00Z', 1), memberId: 'unknown' },
      }),
    ).resolves.toBe(false);

    await expect(hugoAsOwner()).resolves.toMatchObject({ lastActiveAt: null });
  });

  it('forgets the activity of a removed membership and ignores its later windows', async () => {
    const organizationId: string = scenario.organizationId;
    await record.execute({ organizationId, activity: hugoAt('2026-11-24T08:10:00Z', 1) });

    await new RemoveMember(scenario.store, scenario.clock).execute({
      actorUserId: CAMILLE.id,
      organizationId,
      memberId: hugoMemberId,
    });
    await expect(
      record.execute({ organizationId, activity: hugoAt('2026-11-24T08:15:00Z', 2) }),
    ).resolves.toBe(false);

    expect(scenario.store.tables.activities.has(hugoMemberId)).toBe(false);
  });

  it('answers the activity to the owner and the admins only', async () => {
    await record.execute({
      organizationId: scenario.organizationId,
      activity: hugoAt('2026-11-24T08:10:00Z', 1),
    });
    const list: ListMembers = new ListMembers(scenario.store);
    const request = {
      organizationId: scenario.organizationId,
      search: null,
      roles: null,
      after: null,
      limit: 50,
    };
    const activities = async (actorUserId: string): Promise<(Date | null | undefined)[]> =>
      (await list.execute({ ...request, actorUserId })).page.items.map(
        (member: MemberView) => member.lastActiveAt,
      );
    const hugoWindow: Date = new Date('2026-11-24T08:10:00Z');

    // Camille Martin, Hugo Dubois, Inès Robert, Nadia Garnier.
    expect(await activities(CAMILLE.id)).toEqual([null, hugoWindow, null, null]);
    expect(await activities(INES.id)).toEqual([null, hugoWindow, null, null]);
    expect(await activities(HUGO.id)).toEqual([undefined, undefined, undefined, undefined]);
    await expect(
      new GetMember(scenario.store).execute({
        actorUserId: HUGO.id,
        organizationId: scenario.organizationId,
        memberId: hugoMemberId,
      }),
    ).resolves.toMatchObject({ lastActiveAt: undefined });
  });
});
