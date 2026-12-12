import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { getRecruitSettings, pauseRecruitFollowUps, setRecruitSettings } from '../../src/ffxiv/recruit/storage.ts';
import { setRoles } from '../settings/roles.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';

const auth: AuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', origin: 'https://dash.example' };
const NOW = 1_000_000;

beforeEach(() => {
	__resetForTests();
	// Requests here come without CF-Connecting-IP, which the app warns of once.
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	setRoles('g1', { admin: ['r-admin'], moderator: ['r-mod'] });
});

afterEach(() => {
	vi.restoreAllMocks();
});

function signedIn(userId: string): { Cookie: string } {
	return { Cookie: `__Host-session=${startSession({ id: userId, username: 'Alex' }, NOW).token}` };
}

function post(userId: string, body: unknown, headers: Record<string, string> = {}): RequestInit {
	return {
		method: 'POST',
		headers: { ...signedIn(userId), origin: auth.origin, 'content-type': 'application/json', ...headers },
		body: typeof body === 'string' ? body : JSON.stringify(body),
	};
}

describe('trial member follow-ups, /api/servers/:guildId/ffxiv/follow-ups (decision 0030)', () => {
	const followUpsPath = '/api/servers/g1/ffxiv/follow-ups';
	const view = PermissionFlagsBits.ViewChannel;
	const send = PermissionFlagsBits.SendMessages;
	const mentionEveryone = PermissionFlagsBits.MentionEveryone;
	const RECRUITS = '200000000000000001';
	const MOD_ONLY = '200000000000000002';
	const NEWS = '200000000000000003';
	const STAFF = '200000000000000004';
	const SECRET = '200000000000000005';
	const OFFICERS = '300000000000000001';
	const QUIET = '300000000000000002';

	// u-mod has the moderator role, u-admin the admin role, u-manager Manage
	// Server alone, u-plain nothing. u-mod and u-manager can post in #recruits
	// and #news (an announcement channel), only view #mod-only, and post with
	// Mention Everyone in #staff. Officers allow anyone to mention them; Quiet
	// doesn't. The bot can post in #recruits only.
	function followUpsApp(
		roles: Record<string, string[]> = { 'u-mod': ['r-mod'], 'u-admin': ['r-admin'] },
	): ReturnType<typeof createApp> {
		const channelsOf = {
			[RECRUITS]: [view, send],
			[MOD_ONLY]: [view],
			[NEWS]: [view, send],
			[STAFF]: [view, send, mentionEveryone],
		};
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ 'u-owner': false, 'u-mod': false, 'u-admin': false, 'u-manager': 'manage server', 'u-plain': false },
			{ [RECRUITS]: 'recruits', [MOD_ONLY]: 'mod-only', [NEWS]: 'news', [STAFF]: 'staff', [SECRET]: 'secret' },
			{
				ownerId: 'u-owner',
				roles,
				serverRoles: {
					[OFFICERS]: { name: 'Officers', mentionable: true },
					[QUIET]: 'Quiet',
					g1: '@everyone',
				},
				channelTypes: { [NEWS]: ChannelType.GuildAnnouncement },
				botCan: { [RECRUITS]: [view, send] },
				memberCan: { 'u-mod': channelsOf, 'u-manager': channelsOf, 'u-admin': { [RECRUITS]: [view, send] } },
			},
		);
		return createApp({ auth, client: fakeClient([guild]), now: () => NOW });
	}

	const change = (channelId: string, pingRoleId: string | null = null, followUpDays = 30) => ({
		channelId,
		pingRoleId,
		followUpDays,
	});

	it("gives a moderator the follow-ups unset, the text channels they can post in, and the server's roles", async () => {
		const response = await followUpsApp().request(followUpsPath, { headers: signedIn('u-mod') });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			channel: null,
			pingRoleId: null,
			pingRoleExists: false,
			botCanPing: false,
			followUpDays: 30,
			paused: false,
			channels: [
				{ id: RECRUITS, name: 'recruits', botCanPost: true },
				{ id: STAFF, name: 'staff', botCanPost: false },
			],
			roles: [
				{ id: OFFICERS, name: 'Officers', mentionable: true },
				{ id: QUIET, name: 'Quiet', mentionable: false },
			],
			minDays: 1,
			maxDays: 365,
		});
	});

	it('lets an admin in too, with the channels they can post in', async () => {
		const app = followUpsApp();

		const response = await app.request(followUpsPath, { headers: signedIn('u-admin') });
		expect(await response.json()).toMatchObject({ channels: [{ id: RECRUITS, name: 'recruits', botCanPost: true }] });
		expect((await app.request(followUpsPath, post('u-admin', change(RECRUITS)))).status).toBe(200);
		expect(getRecruitSettings('g1')?.channel_id).toBe(RECRUITS);
	});

	it.each(['u-manager', 'u-plain'])('answers 404 to %s, who is no moderator, on either route', async (userId) => {
		const app = followUpsApp();

		expect((await app.request(followUpsPath, { headers: signedIn(userId) })).status).toBe(404);
		expect((await app.request(followUpsPath, post(userId, change(RECRUITS)))).status).toBe(404);
		expect(getRecruitSettings('g1')).toBeUndefined();
	});

	it('lets Manage Server in once the server counts it as an admin', async () => {
		setRoles('g1', { manageServerIsAdmin: true });

		const response = await followUpsApp().request(followUpsPath, post('u-manager', change(RECRUITS)));

		expect(response.status).toBe(200);
		expect(getRecruitSettings('g1')?.channel_id).toBe(RECRUITS);
	});

	it('saves the channel, role and days, as /recruit config does, answering as GET', async () => {
		const response = await followUpsApp().request(followUpsPath, post('u-mod', change(RECRUITS, OFFICERS, 14)));

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			channel: { state: 'set', id: RECRUITS, name: 'recruits', botCanPost: true },
			pingRoleId: OFFICERS,
			pingRoleExists: true,
			botCanPing: true,
			followUpDays: 14,
			paused: false,
		});
		expect(getRecruitSettings('g1')).toMatchObject({
			channel_id: RECRUITS,
			ping_role_id: OFFICERS,
			follow_up_days: 14,
			enabled: 1,
		});
	});

	it('resumes follow-ups a refused post paused, as choosing the channel again with the command does', async () => {
		setRecruitSettings('g1', { channelId: RECRUITS });
		pauseRecruitFollowUps('g1', RECRUITS);
		const app = followUpsApp();
		expect(await (await app.request(followUpsPath, { headers: signedIn('u-mod') })).json()).toMatchObject({
			paused: true,
		});

		const response = await app.request(followUpsPath, post('u-mod', change(RECRUITS)));

		expect(await response.json()).toMatchObject({ paused: false });
		expect(getRecruitSettings('g1')?.enabled).toBe(1);
	});

	it('takes a role no one may mention from a moderator with Mention Everyone in the channel, and none', async () => {
		const app = followUpsApp();

		expect((await app.request(followUpsPath, post('u-mod', change(STAFF, QUIET)))).status).toBe(200);
		expect(getRecruitSettings('g1')?.ping_role_id).toBe(QUIET);
		expect((await app.request(followUpsPath, post('u-mod', change(STAFF, null)))).status).toBe(200);
		expect(getRecruitSettings('g1')?.ping_role_id).toBeNull();
	});

	it('lets a moderator without Mention Everyone change the days under a role someone with it chose, not move it', async () => {
		setRecruitSettings('g1', { channelId: RECRUITS, pingRoleId: QUIET });
		const app = followUpsApp();

		const days = await app.request(followUpsPath, post('u-mod', change(RECRUITS, QUIET, 14)));
		expect(days.status).toBe(200);
		expect(getRecruitSettings('g1')).toMatchObject({ ping_role_id: QUIET, follow_up_days: 14 });

		// Moving to #recruits from #staff is checked again; the moderator can't ping Quiet there.
		setRecruitSettings('g1', { channelId: STAFF });
		const moved = await app.request(followUpsPath, post('u-mod', change(RECRUITS, QUIET, 14)));
		expect(moved.status).toBe(400);
		expect(await moved.json()).toEqual({ error: 'role-not-pingable' });
	});

	it("says the bot's pings may not reach a role no one may mention, as it lacks Mention Everyone", async () => {
		setRecruitSettings('g1', { channelId: RECRUITS, pingRoleId: QUIET });

		const response = await followUpsApp().request(followUpsPath, { headers: signedIn('u-mod') });

		expect(await response.json()).toMatchObject({ pingRoleId: QUIET, pingRoleExists: true, botCanPing: false });
	});

	it.each([
		["a channel they can't send in", change(MOD_ONLY), 'unusable-channel'],
		["an announcement channel, which the command doesn't take", change(NEWS), 'unusable-channel'],
		["a channel the server doesn't have", change('200000000000000099'), 'unusable-channel'],
		["a role the server doesn't have", change(RECRUITS, '300000000000000099'), 'unknown-role'],
		['a role no one may mention, without Mention Everyone there', change(RECRUITS, QUIET), 'role-not-pingable'],
	])('refuses %s, saving nothing', async (_, sent, error) => {
		const response = await followUpsApp().request(followUpsPath, post('u-mod', sent));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error });
		expect(getRecruitSettings('g1')).toBeUndefined();
	});

	it('refuses a body that is not the setting whole, and one that is not JSON', async () => {
		const app = followUpsApp();

		for (const body of [
			{},
			{ channelId: RECRUITS, pingRoleId: null },
			change('recruits'),
			change(RECRUITS, 'officers'),
			change(RECRUITS, null, 0),
			change(RECRUITS, null, 366),
			change(RECRUITS, null, 1.5),
			'not json',
		]) {
			const response = await app.request(followUpsPath, post('u-mod', body));
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'invalid' });
		}
		const form = await app.request(
			followUpsPath,
			post('u-mod', `channelId=${RECRUITS}`, { 'content-type': 'application/x-www-form-urlencoded' }),
		);
		expect(form.status).toBe(415);
		expect(getRecruitSettings('g1')).toBeUndefined();
	});

	it("doesn't name a channel set that the moderator can't see, says a deleted one is missing, and a deleted role", async () => {
		const app = followUpsApp();
		setRecruitSettings('g1', { channelId: SECRET, pingRoleId: '300000000000000099' });

		const hidden = await app.request(followUpsPath, { headers: signedIn('u-mod') });
		expect(await hidden.json()).toMatchObject({ channel: { state: 'hidden' } });

		setRecruitSettings('g1', { channelId: '200000000000000099' });
		const gone = await app.request(followUpsPath, { headers: signedIn('u-mod') });

		expect(await gone.json()).toMatchObject({
			channel: { state: 'missing' },
			pingRoleId: '300000000000000099',
			pingRoleExists: false,
			botCanPing: false,
		});
	});

	it('asks Discord afresh before saving, so a moderator who lost the role within the 30 s answer is refused', async () => {
		const roles: Record<string, string[]> = { 'u-mod': ['r-mod'] };
		const app = followUpsApp(roles);
		expect((await app.request(followUpsPath, { headers: signedIn('u-mod') })).status).toBe(200);

		roles['u-mod'] = [];
		const response = await app.request(followUpsPath, post('u-mod', change(RECRUITS)));

		expect(response.status).toBe(404);
		expect(getRecruitSettings('g1')).toBeUndefined();
	});
});
