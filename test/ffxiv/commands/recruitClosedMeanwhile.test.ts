import { describe, it, expect, vi, beforeEach } from 'vitest';
import recruitCommand from '../../../src/ffxiv/commands/recruit.ts';
import { addRecruit, getOpenRecruits } from '../../../src/ffxiv/recruit/storage.ts';
import { __resetForTests } from '../../../src/core/database.ts';
import { createMockInteraction, replyContent, type MockOptionsConfig } from '../../mockInteraction.ts';
import { createMockGuild } from '../../mocks.ts';
import { setRoles } from '../../settings/roles.ts';

// Its own file: the shared rules answer `gone`, as when another moderator or
// the FFXIV page closed the entry between the lookup and the write, which
// can't be set up for real since nothing is awaited between them.
vi.mock('../../../src/ffxiv/recruit/trialMembers.ts', async (importOriginal) => {
	const gone = () => ({ ok: false, refusal: 'gone' });
	return {
		...(await importOriginal<object>()),
		editTrialMember: gone,
		snoozeTrialMember: gone,
		resolveTrialMember: gone,
		removeTrialMember: gone,
	};
});

beforeEach(() => {
	__resetForTests();
	setRoles('g1', { moderator: ['r-mod'] });
	addRecruit({ guildId: 'g1', name: 'Alex Le', note: '', addedBy: 'mod1', addedAt: 0, dueAt: 1 });
});

async function run(subcommand: string, options: Omit<MockOptionsConfig, 'subcommand'>) {
	const interaction = Object.assign(
		createMockInteraction({
			inCachedGuild: true,
			guild: createMockGuild(),
			user: { id: 'mod1', username: 'mod' },
			options: { subcommand, ...options },
		}),
		{
			member: {
				id: 'mod1',
				roles: { cache: new Set(['r-mod']) },
				permissions: { has: () => false },
				isCommunicationDisabled: () => false,
			},
		},
	);
	await recruitCommand.execute(interaction as never);
	return replyContent(interaction);
}

describe('/recruit, when the entry closes before the change is written', () => {
	it.each([
		['edit', { strings: { name: 'Alex Le', note: 'new note' } }],
		['snooze', { strings: { name: 'Alex Le' }, integers: { days: 7 } }],
		['resolve', { strings: { name: 'Alex Le', outcome: 'left' } }],
		['remove', { strings: { name: 'Alex Le' } }],
	] as const)("%s still answers, saying it's no longer open", async (subcommand, options) => {
		expect(await run(subcommand, options)).toBe(
			"No open trial member named **Alex Le**. `/recruit list` shows who's open.",
		);
		expect(getOpenRecruits('g1')).toHaveLength(1);
	});
});
