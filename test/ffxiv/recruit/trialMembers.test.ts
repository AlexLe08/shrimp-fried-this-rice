import { beforeEach, describe, expect, it } from 'vitest';
import { __resetForTests } from '../../../src/core/database.ts';
import {
	addRecruit,
	getOpenRecruits,
	markRecruitReminded,
	MAX_OPEN_RECRUITS_PER_GUILD,
} from '../../../src/ffxiv/recruit/storage.ts';
import { trialMembersPage } from '../../../src/ffxiv/recruit/trialMembers.ts';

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

		const page = trialMembersPage(getOpenRecruits('g1'), (id) => names[id], 9_000);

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
		});
	});
});
