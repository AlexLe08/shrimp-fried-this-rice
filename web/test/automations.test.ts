import { describe, expect, it, vi } from 'vitest';
import {
	deleteAutomation,
	describeCondition,
	describeStep,
	describeTrigger,
	formatWait,
	isPage,
	saveAutomation,
	saveProblemText,
	botRoleWarning,
	setEnabled,
	type AutomationsPage,
	type Names,
} from '../src/automations.ts';

const GUILD = '123456789012345678';
const GUEST = '111111111111111111';
const FC = '222222222222222222';
const GENERAL = '333333333333333333';

const names: Names = {
	roles: [
		{ id: GUEST, name: 'Guest' },
		{ id: FC, name: 'Free Company' },
	],
	channels: [{ id: GENERAL, name: 'general' }],
};

const PAGE: AutomationsPage = { automations: [], roles: [], botManagesRoles: true, channels: [], limits: {} };

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

describe('formatWait', () => {
	it.each([
		[30 * 24 * 60, '30 days'],
		[24 * 60, '1 day'],
		[120, '2 hours'],
		[60, '1 hour'],
		[90, '90 minutes'],
		[1, '1 minute'],
	])('shows %i minutes as %s', (minutes, words) => {
		expect(formatWait(minutes)).toBe(words);
	});
});

describe('the words for an automation', () => {
	it('names its trigger, with the role by name, or says it was deleted', () => {
		expect(describeTrigger({ kind: 'member_joined' }, names)).toBe(
			'When a member joins (once past the server’s rules screening)',
		);
		expect(describeTrigger({ kind: 'role_gained', roleId: GUEST }, names)).toBe('When a member gets @Guest');
		expect(describeTrigger({ kind: 'role_lost', roleId: '999' }, names)).toBe('When a member loses a deleted role');
	});

	it('names its conditions, lists of roles joined with or and and', () => {
		expect(describeCondition({ kind: 'has_roles', roleIds: [GUEST], match: 'any' }, names)).toBe('they have @Guest');
		expect(describeCondition({ kind: 'has_roles', roleIds: [GUEST, FC], match: 'any' }, names)).toBe(
			'they have @Guest or @Free Company',
		);
		expect(describeCondition({ kind: 'has_roles', roleIds: [GUEST, FC], match: 'all' }, names)).toBe(
			'they have @Guest and @Free Company',
		);
		expect(describeCondition({ kind: 'lacks_roles', roleIds: [FC] }, names)).toBe("they don't have @Free Company");
		expect(describeCondition({ kind: 'is_bot', value: false }, names)).toBe("they're not a bot");
	});

	it('names each step, a hidden post without its channel or message', () => {
		expect(describeStep({ kind: 'wait', minutes: 43200 }, names)).toBe('Wait 30 days');
		expect(
			describeStep({ kind: 'check', condition: { kind: 'has_roles', roleIds: [GUEST], match: 'any' } }, names),
		).toBe('Stop unless they have @Guest');
		expect(describeStep({ kind: 'post', channelId: GENERAL, message: 'Still a guest?' }, names)).toBe(
			'Post in #general: “Still a guest?”',
		);
		expect(describeStep({ kind: 'post', channelId: '444', message: 'hi' }, names)).toBe(
			"Post in a channel you can't post in, or one since deleted: “hi”",
		);
		expect(describeStep({ kind: 'post', hidden: true }, names)).toBe("Post in a channel you can't see");
		expect(describeStep({ kind: 'add_roles', roleIds: [FC] }, names)).toBe('Give @Free Company');
		expect(describeStep({ kind: 'remove_roles', roleIds: [GUEST] }, names)).toBe('Take @Guest');
	});
});

describe('the page’s changes', () => {
	it('switches one, sending JSON, and gives the page the bot answers with', async () => {
		const fetchFn = answering(200, PAGE);

		const answer = await setEnabled(GUILD, 7, false, fetchFn as unknown as typeof fetch);

		expect(answer).toEqual({ ok: true, page: PAGE });
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/automations/7/enabled`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"enabled":false}',
		});
	});

	it('deletes one', async () => {
		const fetchFn = answering(200, { deleted: true, ...PAGE });

		expect(await deleteAutomation(GUILD, 7, fetchFn as unknown as typeof fetch)).toMatchObject({ ok: true });
		expect(fetchFn).toHaveBeenCalledWith(`/api/servers/${GUILD}/automations/7/delete`, expect.anything());
	});

	it.each([
		[401, { error: 'signed-out' }, 'signed-out'],
		[404, { error: 'not-found' }, 'not-found'],
		[429, { error: 'too-many-requests' }, 'too-many-requests'],
		[400, { error: 'role-not-yours', roleId: GUEST }, 'role-not-yours'],
		[400, { error: 'invalid' }, 'failed'],
		[200, { not: 'a page' }, 'failed'],
	])('answers %i %j as %s', async (status, body, problem) => {
		const answer = await setEnabled(GUILD, 7, true, answering(status, body) as unknown as typeof fetch);

		expect(answer).toEqual({ ok: false, problem });
	});

	it('says the bot is unreachable when what answers isn’t its JSON', async () => {
		const fetchFn = vi.fn(() => Promise.resolve(new Response('<html>', { status: 502 })));

		expect(await setEnabled(GUILD, 7, true, fetchFn as unknown as typeof fetch)).toEqual({
			ok: false,
			problem: 'unreachable',
		});
	});

	it('takes the page by its lists', () => {
		expect(isPage(PAGE)).toBe(true);
		expect(isPage({ automations: [] })).toBe(false);
	});
});

describe('saving', () => {
	const spec = {
		version: 1 as const,
		trigger: { kind: 'member_joined' as const },
		conditions: [],
		steps: [{ kind: 'post' as const, channelId: GENERAL, message: 'hi' }],
		botChangesTrigger: false,
	};

	it('creates at the list, edits at the automation, sending the name and spec', async () => {
		const fetchFn = answering(200, PAGE);

		await saveAutomation(GUILD, null, 'Welcome', spec, fetchFn as unknown as typeof fetch);
		await saveAutomation(GUILD, 7, 'Welcome', spec, fetchFn as unknown as typeof fetch);

		expect(fetchFn.mock.calls.map((call) => (call as unknown as [string, RequestInit])[0])).toEqual([
			`/api/servers/${GUILD}/automations`,
			`/api/servers/${GUILD}/automations/7`,
		]);
		expect(JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({
			name: 'Welcome',
			spec,
		});
	});

	it.each([
		[
			400,
			{ error: 'invalid-spec', path: 'spec.steps[0].message', problem: 'must be 1 to 2000 characters' },
			"The bot refused it: step 1's message must be 1 to 2000 characters.",
		],
		[
			400,
			{ error: 'unknown-role', roleId: GUEST },
			"@Guest isn't one of this server's roles any more. Choose another.",
		],
		[
			400,
			{ error: 'role-not-yours', roleId: FC },
			"It gives or takes @Free Company, which you can't give in Discord yourself.",
		],
		[
			400,
			{ error: 'unusable-channel', channelId: GENERAL },
			"It posts in #general, where you can't post yourself. Choose another channel.",
		],
		[409, { error: 'duplicate' }, 'Another automation has that name. Choose another.'],
		[409, { error: 'limit' }, 'This server has 25 automations already. Delete one first.'],
		[
			400,
			{ error: 'loop', names: ['Take it', 'Give it back'] },
			"Its roles could start “Take it”, then “Give it back”, and back again, forever. Untick “This bot's own changes can start it” on one of them, or change their roles.",
		],
	])('says a %i %j in words', async (status, body, words) => {
		const answer = await saveAutomation(GUILD, null, 'x', spec, answering(status, body) as unknown as typeof fetch);

		expect(answer.ok).toBe(false);
		expect(!answer.ok && saveProblemText(answer.problem, names, 25)).toBe(words);
	});
});

describe('botRoleWarning', () => {
	const roles = [
		{ id: GUEST, name: 'Guest', canGive: true, botCanGive: true },
		{ id: FC, name: 'Free Company', canGive: true, botCanGive: false },
	];

	it('is null when the bot can give every role, or there are none', () => {
		expect(botRoleWarning([GUEST], { roles, botManagesRoles: true })).toBeNull();
		expect(botRoleWarning([], { roles, botManagesRoles: false })).toBeNull();
	});

	it('asks for Manage Roles first, then names the roles above the bot', () => {
		expect(botRoleWarning([GUEST], { roles, botManagesRoles: false })).toBe(
			'The bot needs the Manage Roles permission to give or take roles.',
		);
		expect(botRoleWarning([GUEST, FC], { roles, botManagesRoles: true })).toBe(
			"The bot can't give or take @Free Company: in Server Settings → Roles, drag the bot's role above it.",
		);
	});
});
