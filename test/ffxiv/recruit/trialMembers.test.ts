import { beforeEach, describe, expect, it } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import {
	addRecruit,
	DAY_MS,
	getOpenRecruit,
	getOpenRecruits,
	markRecruitReminded,
	MAX_OPEN_RECRUITS_PER_GUILD,
	resolveRecruit,
	setRecruitSettings,
} from '../../../src/ffxiv/recruit/storage.ts';
import {
	addTrialMember,
	editTrialMember,
	followUpDaysOf,
	readNewTrialMember,
	readOutcome,
	readSnoozeDays,
	readTrialMemberEdit,
	readTrialMemberId,
	removeTrialMember,
	resolveTrialMember,
	snoozeTrialMember,
	trialMembersPage,
} from '../../../src/ffxiv/recruit/trialMembers.ts';

beforeEach(() => {
	__resetForTests();
});

const add = (name: string, addedBy: string, dueAt: number) =>
	addRecruit({ guildId: 'g1', name, note: name === 'Alex' ? 'invited by Sam' : '', addedBy, addedAt: 1_000, dueAt });

describe("the FFXIV page's trial members", () => {
	it('lists each with who added them, named now, or known to have left, or not named yet', () => {
		const alex = add('Alex', 'u-mod', 5_000);
		const sam = add('Sam', 'u-gone', 6_000);
		const kim = add('Kim', 'u-unknown', 7_000);
		markRecruitReminded(alex.id, alex.due_at);
		const names: Record<string, { displayName: string; user: { username: string } } | null> = {
			'u-mod': { displayName: 'Mod', user: { username: 'mod' } },
			'u-gone': null,
		};

		const page = trialMembersPage(getOpenRecruits('g1'), (id) => names[id], 9_000, 14);

		expect(page).toEqual({
			members: [
				{
					id: alex.id,
					name: 'Alex',
					note: 'invited by Sam',
					addedBy: 'Mod',
					addedByLeft: false,
					addedAt: 1_000,
					dueAt: 5_000,
					followedUp: true,
				},
				{
					id: sam.id,
					name: 'Sam',
					note: '',
					addedBy: null,
					addedByLeft: true,
					addedAt: 1_000,
					dueAt: 6_000,
					followedUp: false,
				},
				{
					id: kim.id,
					name: 'Kim',
					note: '',
					addedBy: null,
					addedByLeft: false,
					addedAt: 1_000,
					dueAt: 7_000,
					followedUp: false,
				},
			],
			maxOpen: MAX_OPEN_RECRUITS_PER_GUILD,
			now: 9_000,
			followUpDays: 14,
			minDays: 1,
			maxDays: 365,
			maxNameLength: 50,
			maxNoteLength: 300,
		});
	});
});

describe("adding a trial member, /recruit add's rules that the FFXIV page follows too", () => {
	it("adds them trimmed, due after the server's days, or 30 before any are set, or their own", () => {
		const first = addTrialMember('g1', { name: ' Alex Le ', note: ' met in Limsa ', days: null }, 'u-mod', 1_000);
		setRecruitSettings('g1', { channelId: 'c1', followUpDays: 14 });
		const second = addTrialMember('g1', { name: 'Sam', note: '', days: null }, 'u-mod', 1_000);
		const third = addTrialMember('g1', { name: 'Kim', note: '', days: 3 }, 'u-mod', 1_000);

		expect(first).toMatchObject({
			ok: true,
			recruit: {
				name: 'Alex Le',
				note: 'met in Limsa',
				added_by: 'u-mod',
				added_at: 1_000,
				due_at: 1_000 + 30 * DAY_MS,
			},
		});
		expect(second).toMatchObject({ ok: true, recruit: { due_at: 1_000 + 14 * DAY_MS } });
		expect(third).toMatchObject({ ok: true, recruit: { due_at: 1_000 + 3 * DAY_MS } });
		expect(followUpDaysOf('g1')).toBe(14);
		expect(followUpDaysOf('g2')).toBe(30);
	});

	it('refuses a blank name and one already open in any capitals, but not one closed or in another server', () => {
		add('Alex', 'u-mod', 5_000);
		resolveRecruit(add('Sam', 'u-mod', 5_000).id, 'left', 'u-mod', 2_000);

		expect(addTrialMember('g1', { name: '  ', note: '', days: null }, 'u-mod', 1_000)).toEqual({
			ok: false,
			refusal: 'no-name',
		});
		expect(addTrialMember('g1', { name: ' ALEX ', note: '', days: null }, 'u-mod', 1_000)).toEqual({
			ok: false,
			refusal: 'name-taken',
		});
		expect(addTrialMember('g1', { name: 'Sam', note: '', days: null }, 'u-mod', 1_000).ok).toBe(true);
		expect(addTrialMember('g2', { name: 'Alex', note: '', days: null }, 'u-mod', 1_000).ok).toBe(true);
	});

	it('refuses past the cap of open entries', () => {
		for (let i = 0; i < MAX_OPEN_RECRUITS_PER_GUILD; i++) add(`R${i}`, 'u-mod', 5_000);

		expect(addTrialMember('g1', { name: 'One more', note: '', days: null }, 'u-mod', 1_000)).toEqual({
			ok: false,
			refusal: 'full',
		});
		expect(getOpenRecruits('g1')).toHaveLength(MAX_OPEN_RECRUITS_PER_GUILD);
	});
});

describe("the page's new trial member, as its body reads", () => {
	it('takes a name, a note and whole days in range or none, trimmed', () => {
		expect(readNewTrialMember({ name: ' Alex ', note: ' hi ', days: 7 })).toEqual({
			name: 'Alex',
			note: 'hi',
			days: 7,
		});
		expect(readNewTrialMember({ name: 'A'.repeat(50), note: 'n'.repeat(300), days: null })).toEqual({
			name: 'A'.repeat(50),
			note: 'n'.repeat(300),
			days: null,
		});
		expect(readNewTrialMember({ name: 'Alex', note: '', days: 1 })?.days).toBe(1);
		expect(readNewTrialMember({ name: 'Alex', note: '', days: 365 })?.days).toBe(365);
	});

	it.each([
		['a blank name', { name: '  ', note: '', days: null }],
		['a name too long', { name: 'A'.repeat(51), note: '', days: null }],
		['a note too long', { name: 'Alex', note: 'n'.repeat(301), days: null }],
		['no note', { name: 'Alex', days: null }],
		['no days', { name: 'Alex', note: '' }],
		['days out of range', { name: 'Alex', note: '', days: 0 }],
		['days past the most', { name: 'Alex', note: '', days: 366 }],
		['part of a day', { name: 'Alex', note: '', days: 1.5 }],
		['days as text', { name: 'Alex', note: '', days: '7' }],
		['a name not text', { name: 7, note: '', days: null }],
	])('refuses %s', (_, body) => {
		expect(readNewTrialMember(body)).toBeNull();
	});
});

describe("a row's actions, /recruit edit, snooze, resolve and remove's rules, by the entry's id", () => {
	it('edits the name and note, keeping the date and a posted follow-up as they are', () => {
		const alex = add('Alex', 'u-mod', 5_000);
		markRecruitReminded(alex.id, 5_000);

		const edited = editTrialMember('g1', alex.id, { name: 'Alex Le', note: 'met in Limsa' });

		expect(edited).toMatchObject({
			ok: true,
			recruit: { name: 'Alex Le', note: 'met in Limsa', due_at: 5_000, status: 'reminded' },
		});
	});

	it('counts days from when they were added, and a new date posts the follow-up again', () => {
		const alex = add('Alex', 'u-mod', 5_000);
		markRecruitReminded(alex.id, 5_000);

		const edited = editTrialMember('g1', alex.id, { days: 3 });

		expect(edited).toMatchObject({
			ok: true,
			recruit: { name: 'Alex', due_at: 1_000 + 3 * DAY_MS, status: 'pending' },
		});
	});

	it('refuses a name another open entry has, in any capitals, but takes its own in other capitals', () => {
		const alex = add('Alex', 'u-mod', 5_000);
		add('Sam', 'u-mod', 5_000);

		expect(editTrialMember('g1', alex.id, { name: 'SAM' })).toEqual({ ok: false, refusal: 'name-taken' });
		expect(getOpenRecruit('g1', alex.id)?.name).toBe('Alex');
		expect(editTrialMember('g1', alex.id, { name: 'ALEX' })).toMatchObject({ ok: true, recruit: { name: 'ALEX' } });
	});

	it('snoozes from now, posting the follow-up again when it comes', () => {
		const alex = add('Alex', 'u-mod', 5_000);
		markRecruitReminded(alex.id, 5_000);

		expect(snoozeTrialMember('g1', alex.id, 7, 9_000)).toMatchObject({
			ok: true,
			recruit: { due_at: 9_000 + 7 * DAY_MS, status: 'pending' },
		});
	});

	it('resolves one as promoted or left, by whom and when, taking it off the list', () => {
		const alex = add('Alex', 'u-mod', 5_000);

		expect(resolveTrialMember('g1', alex.id, 'promoted', 'u-admin', 9_000)).toMatchObject({
			ok: true,
			recruit: { name: 'Alex' },
		});
		expect(getOpenRecruits('g1')).toEqual([]);
	});

	it('removes one, taking it off the list', () => {
		const alex = add('Alex', 'u-mod', 5_000);

		expect(removeTrialMember('g1', alex.id)).toMatchObject({ ok: true, recruit: { name: 'Alex' } });
		expect(getOpenRecruits('g1')).toEqual([]);
	});

	it("answers gone for an entry closed already, or another server's, changing nothing", () => {
		const closed = add('Alex', 'u-mod', 5_000);
		resolveRecruit(closed.id, 'left', 'u-mod', 2_000);
		const elsewhere = addRecruit({
			guildId: 'g2',
			name: 'Sam',
			note: '',
			addedBy: 'u-mod',
			addedAt: 1_000,
			dueAt: 5_000,
		});
		const gone = { ok: false, refusal: 'gone' };

		for (const id of [closed.id, elsewhere.id, 9_999]) {
			expect(editTrialMember('g1', id, { note: 'x' })).toEqual(gone);
			expect(snoozeTrialMember('g1', id, 3, 9_000)).toEqual(gone);
			expect(resolveTrialMember('g1', id, 'promoted', 'u-mod', 9_000)).toEqual(gone);
			expect(removeTrialMember('g1', id)).toEqual(gone);
		}
		expect(getOpenRecruit('g2', elsewhere.id)).toMatchObject({ note: '', due_at: 5_000 });
	});
});

describe("a row's actions, as their bodies read", () => {
	it("reads only what an edit changes, by the new trial member's limits, and at least one thing", () => {
		expect(readTrialMemberEdit({ name: ' Alex ', note: ' hi ', days: 7 })).toEqual({
			name: 'Alex',
			note: 'hi',
			days: 7,
		});
		expect(readTrialMemberEdit({ note: '' })).toEqual({ note: '' });
		expect(readTrialMemberEdit({ days: 3 })).toEqual({ days: 3 });
		for (const body of [
			{},
			{ name: '  ' },
			{ name: 'A'.repeat(51) },
			{ note: 'n'.repeat(301) },
			{ name: 7 },
			{ days: 0 },
			{ days: null },
		]) {
			expect(readTrialMemberEdit(body)).toBeNull();
		}
	});

	it('reads whole days from now in range for a snooze, and nothing else', () => {
		expect(readSnoozeDays({ days: 1 })).toBe(1);
		expect(readSnoozeDays({ days: 365 })).toBe(365);
		for (const days of [0, 366, 1.5, '7', null, undefined]) expect(readSnoozeDays({ days })).toBeNull();
	});

	it('reads promoted or left as an outcome, and nothing else', () => {
		expect(readOutcome({ outcome: 'promoted' })).toBe('promoted');
		expect(readOutcome({ outcome: 'left' })).toBe('left');
		for (const outcome of ['pending', 'reminded', '', null]) expect(readOutcome({ outcome })).toBeNull();
	});

	it("reads an entry's id from the path, and nothing else", () => {
		expect(readTrialMemberId('1')).toBe(1);
		expect(readTrialMemberId('123456')).toBe(123456);
		for (const param of ['0', '01', '-1', '1.5', 'abc', '', '1e3', '9'.repeat(16)]) {
			expect(readTrialMemberId(param)).toBeNull();
		}
	});
});
