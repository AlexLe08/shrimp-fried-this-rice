import { beforeEach, describe, expect, it } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import {
	addRecruit,
	DAY_MS,
	getOpenRecruits,
	markRecruitReminded,
	MAX_OPEN_RECRUITS_PER_GUILD,
	resolveRecruit,
	setRecruitSettings,
} from '../../../src/ffxiv/recruit/storage.ts';
import {
	addTrialMember,
	followUpDaysOf,
	readNewTrialMember,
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
