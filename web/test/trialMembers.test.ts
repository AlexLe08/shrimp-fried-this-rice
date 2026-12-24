import { describe, expect, it } from 'vitest';
import { isTrialMembers } from '../src/trialMembers.ts';

describe('isTrialMembers', () => {
	const list = {
		members: [
			{
				id: 1,
				name: 'Alex Le',
				note: '',
				addedBy: null,
				addedByLeft: false,
				addedAt: 0,
				dueAt: 10,
				followedUp: false,
			},
		],
		maxOpen: 200,
		now: 5,
		followUpDays: 30,
		minDays: 1,
		maxDays: 365,
		maxNameLength: 40,
		maxNoteLength: 200,
	};

	it('takes the trial members as the bot sends them, and an empty list', () => {
		expect(isTrialMembers(list)).toBe(true);
		expect(isTrialMembers({ ...list, members: [] })).toBe(true);
	});

	it.each([
		['not an object', null],
		['members that are not a list', { ...list, members: {} }],
		['a member without a due date', { ...list, members: [{ ...list.members[0], dueAt: undefined }] }],
		['no limit on names', { ...list, maxNameLength: undefined }],
		['a clock that is not a number', { ...list, now: '5' }],
	])('refuses %s', (_, body) => {
		expect(isTrialMembers(body)).toBe(false);
	});
});
