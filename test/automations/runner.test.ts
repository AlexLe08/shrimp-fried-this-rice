import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RESTJSONErrorCodes, type MessageCreateOptions } from 'discord.js';
import { startScheduler, stopScheduler } from '../../src/core/scheduler.ts';
import { __resetForTests, db } from '../../src/core/database.ts';
import {
	RETRY_AFTER_MS,
	auditLogReason,
	automationRunCheck,
	fillMessage,
	type RunnerGuild,
} from '../../src/automations/runner.ts';
import type { AutomationMember } from '../../src/automations/discordMembers.ts';
import type { AutomationSpec, Step } from '../../src/automations/spec.ts';
import {
	createAutomation,
	getAutomation,
	getMemberRuns,
	pauseAutomation,
	setAutomationEnabled,
	startRun,
	updateAutomation,
} from '../../src/automations/storage.ts';
import { discordError } from '../mocks.ts';
import { BOT_CHANGE_TTL_MS, __resetBotChangesForTests, takeBotChange } from '../../src/automations/botChanges.ts';

const POLL_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
const GUEST = '111111111111111111';
const CHANNEL = '333333333333333333';
const OTHER_CHANNEL = '444444444444444444';

function spec(
	steps: Step[],
	trigger: AutomationSpec['trigger'] = { kind: 'role_gained', roleId: GUEST },
): AutomationSpec {
	return { version: 1, trigger, conditions: [], steps, botChangesTrigger: false };
}

const checkIn = spec([
	{ kind: 'wait', minutes: 30 * 24 * 60 },
	{ kind: 'check', condition: { kind: 'has_roles', roleIds: [GUEST], match: 'any' } },
	{ kind: 'post', channelId: CHANNEL, message: "{user}, it's been {days} days as {role} in {server}: still a guest?" },
]);

function created(s: AutomationSpec, name = 'automation'): number {
	const result = createAutomation('g1', { name, spec: s }, 'admin', 0);
	if (!result.ok) throw new Error(result.error);
	return result.value.id;
}

function fakeChannel(options: { sendable?: boolean | 'throws'; send?: () => Promise<unknown> } = {}) {
	return {
		isSendable(): this is { send(o: MessageCreateOptions): Promise<unknown> } {
			if (options.sendable === 'throws') throw new Error('unexpected');
			return options.sendable ?? true;
		},
		send: vi.fn<(message: MessageCreateOptions) => Promise<unknown>>(options.send ?? (() => Promise.resolve({}))),
	};
}

type FakeChannel = ReturnType<typeof fakeChannel>;

function fakeGuild(
	channels: Record<string, FakeChannel>,
	members: Record<string, string[] | Error> = {},
	roleFails: Record<string, Error> = {},
) {
	const changeRole = async ({ role }: { user: string; role: string; reason: string }) => {
		const refusal = roleFails[role];
		if (refusal) throw refusal;
		return {};
	};
	return {
		id: 'g1',
		name: 'Shrimp FC',
		available: true as boolean,
		channels: { cache: new Map(Object.entries(channels)) },
		members: {
			fetch: vi.fn(async ({ user }: { user: string }): Promise<AutomationMember> => {
				const roles = members[user];
				if (roles instanceof Error) throw roles;
				if (!roles) throw discordError(RESTJSONErrorCodes.UnknownMember, 404);
				return {
					id: user,
					guild: { id: 'g1' },
					user: { bot: false },
					pending: false,
					roles: { cache: new Map(roles.map((r) => [r, {}])) },
				};
			}),
			addRole: vi.fn(changeRole),
			removeRole: vi.fn(changeRole),
		},
	} satisfies RunnerGuild;
}

function clientWith(guild?: ReturnType<typeof fakeGuild>) {
	return { guilds: { cache: new Map(guild ? [['g1', guild]] : []) } };
}

async function poll(client: ReturnType<typeof clientWith>, polls = 1): Promise<void> {
	startScheduler([automationRunCheck(client)]);
	await vi.advanceTimersByTimeAsync(POLL_MS * polls);
	await stopScheduler();
}

function sent(channel: FakeChannel, call = 0): MessageCreateOptions {
	return channel.send.mock.calls[call]![0];
}

function runOf(userId: string) {
	return getMemberRuns('g1', userId)[0];
}

beforeEach(() => {
	__resetForTests();
	vi.useFakeTimers();
	vi.setSystemTime(1_000_000_000_000);
	vi.spyOn(console, 'error').mockImplementation(() => {});
	__resetBotChangesForTests();
});

afterEach(async () => {
	await stopScheduler();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('the automation runner', () => {
	it('posts a welcome due now, pinging only the member, and ends the run', async () => {
		const id = created(
			spec([{ kind: 'post', channelId: CHANNEL, message: 'Welcome {user} to {server}!' }], { kind: 'member_joined' }),
		);
		startRun(id, 'g1', 'u1', Date.now());
		const channel = fakeChannel();

		await poll(clientWith(fakeGuild({ [CHANNEL]: channel })));

		expect(channel.send).toHaveBeenCalledExactlyOnceWith({
			content: 'Welcome <@u1> to Shrimp FC!',
			allowedMentions: { parse: [], users: ['u1'] },
		});
		expect(runOf('u1')).toBeUndefined();
	});

	it('waits, then checks the member afresh and posts the check-in, 30 days on', async () => {
		const id = created(checkIn);
		startRun(id, 'g1', 'u1', Date.now());
		const channel = fakeChannel();
		const guild = fakeGuild({ [CHANNEL]: channel }, { u1: [GUEST] });
		const started = Date.now();

		await poll(clientWith(guild));
		expect(runOf('u1')).toMatchObject({ step: 1 });
		expect(runOf('u1')!.due_at).toBeGreaterThanOrEqual(started + 30 * DAY_MS);
		expect(channel.send).not.toHaveBeenCalled();

		vi.setSystemTime(started + 30 * DAY_MS + POLL_MS);
		await poll(clientWith(guild));

		expect(guild.members.fetch).toHaveBeenCalledWith({ user: 'u1', force: true, cache: false });
		expect(sent(channel).content).toBe(`<@u1>, it's been 30 days as <@&${GUEST}> in Shrimp FC: still a guest?`);
		expect(runOf('u1')).toBeUndefined();
	});

	it("ends the run quietly when the check doesn't hold, or the member has left", async () => {
		const id = created(checkIn);
		startRun(id, 'g1', 'joined-fc', Date.now() - 31 * DAY_MS);
		startRun(id, 'g1', 'left', Date.now() - 31 * DAY_MS);
		const channel = fakeChannel();
		// Started 31 days ago, the first poll takes the wait, the second the check.
		const guild = fakeGuild({ [CHANNEL]: channel }, { 'joined-fc': [] });

		await poll(clientWith(guild));
		vi.setSystemTime(Date.now() + 31 * DAY_MS);
		await poll(clientWith(guild));

		expect(channel.send).not.toHaveBeenCalled();
		expect(runOf('joined-fc')).toBeUndefined();
		expect(runOf('left')).toBeUndefined();
	});

	it('tries a check again next poll when Discord fails to answer', async () => {
		const id = created(spec([checkIn.steps[1]!, checkIn.steps[2]!]));
		startRun(id, 'g1', 'u1', Date.now());
		const channel = fakeChannel();

		await poll(clientWith(fakeGuild({ [CHANNEL]: channel }, { u1: new Error('socket hang up') })));

		expect(runOf('u1')).toMatchObject({ step: 0 });
		expect(getAutomation('g1', id)?.pausedReason).toBeNull();
	});

	it("pauses the automation when its channel is gone or can't be posted in, keeping the run there", async () => {
		const gone = created(spec([{ kind: 'post', channelId: OTHER_CHANNEL, message: 'hi' }]), 'gone');
		const closed = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'hi' }]), 'closed');
		startRun(gone, 'g1', 'u1', Date.now());
		startRun(closed, 'g1', 'u1', Date.now());

		await poll(clientWith(fakeGuild({ [CHANNEL]: fakeChannel({ sendable: false }) })));

		expect(getAutomation('g1', gone)?.pausedReason).toBe(
			`channel ${OTHER_CHANNEL} isn't one of this server's channels the bot can post in`,
		);
		expect(getAutomation('g1', closed)?.pausedReason).toBe(
			`channel ${CHANNEL} isn't one of this server's channels the bot can post in`,
		);
		expect(getMemberRuns('g1', 'u1')).toHaveLength(2);
	});

	it.each([
		[
			'Missing Permissions',
			discordError(RESTJSONErrorCodes.MissingPermissions, 403),
			`Discord refused a post in channel ${CHANNEL} (50013)`,
		],
		['a deleted channel', discordError(RESTJSONErrorCodes.UnknownChannel, 404), `channel ${CHANNEL} was deleted`],
	])('pauses on %s, which every run would meet', async (_name, error, reason) => {
		const id = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'hi' }]));
		startRun(id, 'g1', 'u1', Date.now());
		const channel = fakeChannel({ send: () => Promise.reject(error) });

		await poll(clientWith(fakeGuild({ [CHANNEL]: channel })), 3);

		expect(channel.send).toHaveBeenCalledTimes(1);
		expect(getAutomation('g1', id)?.pausedReason).toBe(reason);
		expect(runOf('u1')).toMatchObject({ step: 0 });
	});

	it('tries a post again next poll after a network failure, without pausing', async () => {
		const id = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'hi' }]));
		startRun(id, 'g1', 'u1', Date.now());
		const channel = fakeChannel({ send: () => Promise.reject(new Error('ECONNRESET')) });

		await poll(clientWith(fakeGuild({ [CHANNEL]: channel })), 2);

		expect(channel.send).toHaveBeenCalledTimes(2);
		expect(getAutomation('g1', id)?.pausedReason).toBeNull();
	});

	it('carries a paused run on once an admin resumes the automation', async () => {
		const id = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'hi' }]));
		startRun(id, 'g1', 'u1', Date.now());
		pauseAutomation(id, 'channel gone');
		const channel = fakeChannel();

		await poll(clientWith(fakeGuild({ [CHANNEL]: channel })));
		expect(channel.send).not.toHaveBeenCalled();

		setAutomationEnabled('g1', id, true, Date.now());
		await poll(clientWith(fakeGuild({ [CHANNEL]: channel })));
		expect(channel.send).toHaveBeenCalledTimes(1);
	});

	it("takes no run of an automation that's switched off", async () => {
		const id = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'hi' }]));
		startRun(id, 'g1', 'u1', Date.now());
		setAutomationEnabled('g1', id, false, Date.now());
		const channel = fakeChannel();

		await poll(clientWith(fakeGuild({ [CHANNEL]: channel })));

		expect(channel.send).not.toHaveBeenCalled();
		expect(runOf('u1')).toBeDefined();
	});

	it("doesn't post a step twice when a later one fails", async () => {
		const id = created(
			spec([
				{ kind: 'post', channelId: CHANNEL, message: 'first' },
				{ kind: 'post', channelId: OTHER_CHANNEL, message: 'second' },
			]),
		);
		startRun(id, 'g1', 'u1', Date.now());
		const first = fakeChannel();
		const second = fakeChannel({ send: () => Promise.reject(new Error('ECONNRESET')) });

		await poll(clientWith(fakeGuild({ [CHANNEL]: first, [OTHER_CHANNEL]: second })), 3);

		expect(first.send).toHaveBeenCalledTimes(1);
		expect(second.send).toHaveBeenCalledTimes(3);
		expect(runOf('u1')).toMatchObject({ step: 1 });
	});

	it("carries on with the other runs when one's server isn't there", async () => {
		const id = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'hi' }]));
		startRun(id, 'g1', 'u1', Date.now());

		await poll(clientWith());

		expect(runOf('u1')).toBeDefined();
	});

	it('ends a run whose steps were edited away', async () => {
		const id = created(checkIn);
		startRun(id, 'g1', 'u1', Date.now());
		const channel = fakeChannel();
		const guild = fakeGuild({ [CHANNEL]: channel }, { u1: [GUEST] });
		await poll(clientWith(guild));
		updateAutomation(
			'g1',
			id,
			{ name: 'automation', spec: spec([{ kind: 'post', channelId: CHANNEL, message: 'now' }]) },
			Date.now(),
		);

		vi.setSystemTime(Date.now() + 31 * DAY_MS);
		await poll(clientWith(guild));

		expect(channel.send).not.toHaveBeenCalled();
		expect(runOf('u1')).toBeUndefined();
	});

	it("doesn't let one run's failure stop the others", async () => {
		const failing = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'a' }]), 'failing');
		const working = created(spec([{ kind: 'post', channelId: OTHER_CHANNEL, message: 'b' }]), 'working');
		startRun(failing, 'g1', 'u1', Date.now());
		startRun(working, 'g1', 'u1', Date.now());
		const ok = fakeChannel();
		const throwing = fakeChannel({ sendable: 'throws' });

		await poll(clientWith(fakeGuild({ [CHANNEL]: throwing, [OTHER_CHANNEL]: ok })));

		expect(ok.send).toHaveBeenCalledTimes(1);
		expect(console.error).toHaveBeenCalledWith(
			expect.stringMatching(/^Automation run \d+ failed \(automation \d+\):$/),
			expect.any(Error),
		);
	});
});

describe('auditLogReason', () => {
	it('names the automation, cut to 512 characters URL-encoded, never mid-character', () => {
		expect(auditLogReason('Join role')).toBe('Automation: Join role');
		const japanese = auditLogReason('役'.repeat(100));
		expect(encodeURIComponent(japanese).length).toBeLessThanOrEqual(512);
		expect(japanese).toBe(`Automation: ${'役'.repeat(55)}`);
	});
});

describe('fillMessage', () => {
	it('fills every placeholder, each as often as it appears', () => {
		expect(
			fillMessage('{user} {user} {role} {server} {days}', {
				userId: 'u1',
				serverName: 'FC',
				roleId: 'r1',
				minutesWaited: 2 * 24 * 60 + 5,
			}),
		).toBe('<@u1> <@u1> <@&r1> FC 2');
	});

	it('leaves {role} empty for a join, and cuts to 2000 characters', () => {
		const filled = fillMessage(`{role}${'{user}'.repeat(300)}`, {
			userId: '123456789012345678',
			serverName: 'FC',
			roleId: null,
			minutesWaited: 0,
		});
		expect(filled.length).toBe(2000);
		expect(filled.endsWith('…')).toBe(true);
		expect(filled.startsWith('<@123456789012345678>')).toBe(true);
	});
});

describe('what the review found', () => {
	it('sends once when the first of many runs is refused, the rest waiting on the pause', async () => {
		const id = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'hi' }]));
		for (const user of ['u1', 'u2', 'u3', 'u4']) startRun(id, 'g1', user, Date.now());
		const channel = fakeChannel({
			send: () => Promise.reject(discordError(RESTJSONErrorCodes.MissingPermissions, 403)),
		});

		await poll(clientWith(fakeGuild({ [CHANNEL]: channel })));

		expect(channel.send).toHaveBeenCalledTimes(1);
		expect(getMemberRuns('g1', 'u4')).toHaveLength(1);
	});

	it('pauses, not retries every poll, when Discord refuses to look up a member', async () => {
		const id = created(spec([checkIn.steps[1]!, checkIn.steps[2]!]));
		startRun(id, 'g1', 'u1', Date.now());
		const guild = fakeGuild({ [CHANNEL]: fakeChannel() }, { u1: discordError(RESTJSONErrorCodes.MissingAccess, 403) });

		await poll(clientWith(guild), 3);

		expect(guild.members.fetch).toHaveBeenCalledTimes(1);
		expect(getAutomation('g1', id)?.pausedReason).toBe('Discord refused to look up a member (50001)');
		expect(runOf('u1')).toMatchObject({ step: 0 });
	});

	it("waits out a server's outage instead of pausing as if its channel were gone", async () => {
		const id = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'hi' }]));
		startRun(id, 'g1', 'u1', Date.now());
		const guild = { ...fakeGuild({}), available: false };

		await poll(clientWith(guild));

		expect(getAutomation('g1', id)?.pausedReason).toBeNull();
		expect(runOf('u1')!.due_at).toBeGreaterThan(Date.now() - POLL_MS);
	});

	it("puts a run it couldn't carry on behind the others, due a minute later", async () => {
		const id = created(spec([{ kind: 'post', channelId: CHANNEL, message: 'hi' }]));
		startRun(id, 'g1', 'u1', Date.now());

		await poll(clientWith());

		expect(runOf('u1')!.due_at).toBe(Date.now() + RETRY_AFTER_MS);
	});

	it('stops between steps once the scheduler is stopping, the next step kept for after the restart', async () => {
		const id = created(
			spec([
				{ kind: 'post', channelId: CHANNEL, message: 'first' },
				{ kind: 'post', channelId: OTHER_CHANNEL, message: 'second' },
			]),
		);
		startRun(id, 'g1', 'u1', Date.now());
		let stopping: Promise<void> | undefined;
		const first = fakeChannel({
			send: () => {
				stopping = stopScheduler();
				return Promise.resolve({});
			},
		});
		const second = fakeChannel();

		startScheduler([automationRunCheck(clientWith(fakeGuild({ [CHANNEL]: first, [OTHER_CHANNEL]: second })))]);
		await vi.advanceTimersByTimeAsync(POLL_MS);
		await stopping;

		expect(first.send).toHaveBeenCalledTimes(1);
		expect(second.send).not.toHaveBeenCalled();
		expect(runOf('u1')).toMatchObject({ step: 1 });
	});

	it('pauses an automation whose saved spec fails its check, keeping its runs', async () => {
		const id = created(checkIn);
		startRun(id, 'g1', 'u1', Date.now());
		db.prepare('UPDATE automations SET spec = ? WHERE id = ?').run(JSON.stringify({ ...checkIn, version: 0 }), id);

		await poll(clientWith(fakeGuild({})));

		expect(runOf('u1')).toBeDefined();
		const row = db.prepare('SELECT paused_reason FROM automations WHERE id = ?').get(id);
		expect(row).toEqual({ paused_reason: 'its saved settings no longer pass their check' });
	});

	it("keeps a server's name as written: $ patterns, placeholders and markdown in it", () => {
		const values = { userId: 'u1', roleId: 'r1', minutesWaited: 0 };
		expect(fillMessage('in {server}!', { ...values, serverName: "x$&y$$z$'{role}" })).toBe("in x$&y$$z$'{role}!");
		expect(fillMessage('in {server}', { ...values, serverName: '*Shrimp* _FC_' })).toBe('in \\*Shrimp\\* \\_FC\\_');
	});
});

describe('an edit while a step waits on Discord', () => {
	it("stops the run there: the old spec's next steps aren't taken", async () => {
		const id = created(
			spec([
				{ kind: 'post', channelId: CHANNEL, message: 'first' },
				{ kind: 'post', channelId: OTHER_CHANNEL, message: 'second' },
			]),
		);
		startRun(id, 'g1', 'u1', Date.now());
		const first = fakeChannel({
			send: () => {
				// The admin saves new steps while the post is on its way.
				updateAutomation(
					'g1',
					id,
					{ name: 'automation', spec: spec([{ kind: 'post', channelId: CHANNEL, message: 'new' }]) },
					Date.now(),
				);
				return Promise.resolve({});
			},
		});
		const second = fakeChannel();

		await poll(clientWith(fakeGuild({ [CHANNEL]: first, [OTHER_CHANNEL]: second })));

		expect(second.send).not.toHaveBeenCalled();
		expect(runOf('u1')).toBeUndefined();
	});
});

describe('role steps', () => {
	const MEMBER = '555555555555555555';
	const FC = '666666666666666666';
	const joinRole = spec(
		[
			{ kind: 'add_roles', roleIds: [GUEST, FC] },
			{ kind: 'remove_roles', roleIds: [MEMBER] },
		],
		{ kind: 'member_joined' },
	);

	it("gives and takes each role, with the automation's name in the audit log, and ends the run", async () => {
		const id = created(joinRole, 'Join role');
		startRun(id, 'g1', 'u1', Date.now());
		const guild = fakeGuild({});

		await poll(clientWith(guild));

		const reason = 'Automation: Join role';
		expect(guild.members.addRole.mock.calls.map(([o]) => o)).toEqual([
			{ user: 'u1', role: GUEST, reason },
			{ user: 'u1', role: FC, reason },
		]);
		expect(guild.members.removeRole).toHaveBeenCalledExactlyOnceWith({ user: 'u1', role: MEMBER, reason });
		expect(runOf('u1')).toBeUndefined();
	});

	it("notes each change as the bot's, with the run's depth, for the member update that follows", async () => {
		const id = created(joinRole);
		startRun(id, 'g1', 'u1', Date.now(), 2);

		await poll(clientWith(fakeGuild({})));

		const now = Date.now();
		expect(takeBotChange('g1', 'u1', GUEST, true, now)).toBe(2);
		expect(takeBotChange('g1', 'u1', MEMBER, false, now)).toBe(2);
		// Taken once, and only the way it went.
		expect(takeBotChange('g1', 'u1', GUEST, true, now)).toBeNull();
		expect(takeBotChange('g1', 'u1', FC, false, now)).toBeNull();
	});

	it('ends the run quietly when the member has left', async () => {
		const id = created(joinRole);
		startRun(id, 'g1', 'u1', Date.now());
		const guild = fakeGuild({}, {}, { [GUEST]: discordError(RESTJSONErrorCodes.UnknownMember, 404) });

		await poll(clientWith(guild));

		expect(runOf('u1')).toBeUndefined();
		expect(getAutomation('g1', id)?.pausedReason).toBeNull();
		expect(guild.members.addRole).toHaveBeenCalledOnce();
		expect(takeBotChange('g1', 'u1', GUEST, true, Date.now())).toBeNull();
	});

	it("pauses when Discord refuses (no Manage Roles, or a role above the bot's), the run kept at its step", async () => {
		const id = created(joinRole);
		startRun(id, 'g1', 'u1', Date.now());
		const guild = fakeGuild({}, {}, { [FC]: discordError(RESTJSONErrorCodes.MissingPermissions, 403) });

		await poll(clientWith(guild), 2);

		expect(getAutomation('g1', id)?.pausedReason).toBe(`Discord refused to give role ${FC} (50013)`);
		expect(runOf('u1')?.step).toBe(0);
		// Once: the pause holds its runs.
		expect(guild.members.addRole).toHaveBeenCalledTimes(2);
		expect(takeBotChange('g1', 'u1', FC, true, Date.now())).toBeNull();
	});

	it('pauses when the role was deleted', async () => {
		const id = created(joinRole);
		startRun(id, 'g1', 'u1', Date.now());
		const guild = fakeGuild({}, {}, { [MEMBER]: discordError(RESTJSONErrorCodes.UnknownRole, 404) });

		await poll(clientWith(guild));

		expect(getAutomation('g1', id)?.pausedReason).toBe(`role ${MEMBER} was deleted`);
		expect(runOf('u1')?.step).toBe(1);
	});

	it('tries the step again a minute later after a network failure, without pausing', async () => {
		const id = created(joinRole);
		startRun(id, 'g1', 'u1', Date.now());
		const guild = fakeGuild({}, {}, { [GUEST]: new Error('ECONNRESET') });

		await poll(clientWith(guild));

		expect(getAutomation('g1', id)?.pausedReason).toBeNull();
		expect(runOf('u1')).toMatchObject({ step: 0, due_at: Date.now() + RETRY_AFTER_MS });
		// Discord may have given it anyway: its update still counts as the bot's.
		expect(takeBotChange('g1', 'u1', GUEST, true, Date.now())).toBe(0);
	});

	it("counts the note's 30 s from Discord's answer, however long it took", async () => {
		const id = created(joinRole);
		startRun(id, 'g1', 'u1', Date.now());
		const guild = fakeGuild({});
		// discord.js waiting out a rate limit before Discord answers.
		guild.members.addRole.mockImplementationOnce(
			() => new Promise((resolve) => setTimeout(() => resolve({}), BOT_CHANGE_TTL_MS + 5_000)),
		);

		startScheduler([automationRunCheck(clientWith(guild))]);
		await vi.advanceTimersByTimeAsync(POLL_MS + BOT_CHANGE_TTL_MS + 5_000);
		await stopScheduler();

		expect(takeBotChange('g1', 'u1', GUEST, true, Date.now() + BOT_CHANGE_TTL_MS - 1)).toBe(0);
	});
});
