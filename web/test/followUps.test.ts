import { describe, expect, it, vi } from 'vitest';
import { loadFollowUps, saveFollowUps, type FollowUps } from '../src/followUps.ts';

const GUILD = '123456789012345678';
const URL = `/api/servers/${GUILD}/settings/follow-ups`;

const SETTING: FollowUps = {
	channel: { state: 'set', id: '1', name: 'recruits', botCanPost: true },
	pingRoleId: '9',
	pingRoleExists: true,
	botCanPing: true,
	followUpDays: 30,
	paused: false,
	channels: [{ id: '1', name: 'recruits', botCanPost: true }],
	roles: [{ id: '9', name: 'Officers', mentionable: true }],
	minDays: 1,
	maxDays: 365,
};

const answering = (status: number, body: unknown) =>
	vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

describe('loadFollowUps', () => {
	it('asks the follow-ups route, uncached, and gives the setting', async () => {
		const fetchFn = answering(200, SETTING);

		expect(await loadFollowUps(GUILD, fetchFn as unknown as typeof fetch)).toEqual({ ok: true, setting: SETTING });
		expect(fetchFn).toHaveBeenCalledWith(URL, { cache: 'no-store' });
	});

	it.each([{ state: 'missing' }, { state: 'hidden' }, null])('reads a channel of %j', async (channel) => {
		const answer = await loadFollowUps(GUILD, answering(200, { ...SETTING, channel }) as unknown as typeof fetch);

		expect(answer).toEqual({ ok: true, setting: { ...SETTING, channel } });
	});

	it('fails an answer it cannot read', async () => {
		const answer = await loadFollowUps(GUILD, answering(200, { ...SETTING, roles: 'x' }) as unknown as typeof fetch);

		expect(answer).toEqual({ ok: false, problem: 'failed' });
	});
});

describe('saveFollowUps', () => {
	it('posts the setting whole as JSON', async () => {
		const fetchFn = answering(200, SETTING);

		await saveFollowUps(
			GUILD,
			{ channelId: '1', pingRoleId: null, followUpDays: 14 },
			fetchFn as unknown as typeof fetch,
		);

		expect(fetchFn).toHaveBeenCalledWith(URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"channelId":"1","pingRoleId":null,"followUpDays":14}',
		});
	});

	it.each([
		[400, 'unusable-channel', 'unusable-channel'],
		[400, 'unknown-role', 'unknown-role'],
		[400, 'role-not-pingable', 'role-not-pingable'],
		[400, 'invalid', 'failed'],
		[404, 'not-found', 'not-found'],
	])('reads %i %s as %s', async (status, error, problem) => {
		const answer = await saveFollowUps(
			GUILD,
			{ channelId: '1', pingRoleId: null, followUpDays: 14 },
			answering(status, { error }) as unknown as typeof fetch,
		);

		expect(answer).toEqual({ ok: false, problem });
	});
});
