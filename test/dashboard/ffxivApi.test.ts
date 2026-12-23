import { ChannelType, PermissionFlagsBits, RESTJSONErrorCodes, type MessageCreateOptions } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { endSession, startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests, db } from '../../src/core/database.ts';
import { LiveStreams, RECHECK_MS, SEND_DELAY_MS } from '../../src/dashboard/liveStreams.ts';
import { ACCESS_CACHE_MS } from '../../src/dashboard/access.ts';
import type { lodestonePage } from '../../src/ffxiv/lodestone/lodestoneSettings.ts';
import type { LatestNews } from '../../src/ffxiv/lodestone/source.ts';
import {
	correctNewsEvent,
	getNewsSettings,
	getNewsSubscriptions,
	pauseNewsSubscription,
	recordNewsEvent,
	setNewsGeneral,
	setNewsLocale,
	setNewsSubscription,
} from '../../src/ffxiv/lodestone/storage.ts';
import {
	addRecruit,
	getOpenRecruitByName,
	getRecruitSettings,
	pauseRecruitFollowUps,
	resolveRecruit,
	setRecruitSettings,
} from '../../src/ffxiv/recruit/storage.ts';
import { setRoles } from '../settings/roles.ts';
import { discordError } from '../mocks.ts';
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

	it('saves the channel, role and days, answering as GET', async () => {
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

	it('resumes follow-ups a refused post paused, when the channel is saved again', async () => {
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
		["an announcement channel, which follow-ups don't take", change(NEWS), 'unusable-channel'],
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

describe('trial members, /api/servers/:guildId/ffxiv/trial-members', () => {
	const trialMembersPath = '/api/servers/g1/ffxiv/trial-members';

	// u-mod has the moderator role, u-admin the admin role, u-manager Manage
	// Server alone, u-plain nothing; u-gone added a trial member and left.
	let clock = NOW;
	let roles: Record<string, string[]> = {};
	beforeEach(() => {
		clock = NOW;
		roles = { 'u-mod': ['r-mod'], 'u-admin': ['r-admin'] };
	});

	function trialMembersApp() {
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ 'u-mod': false, 'u-admin': false, 'u-manager': 'manage server', 'u-plain': false },
			{},
			{ roles, names: { 'u-mod': { displayName: 'Mo', username: 'mo' } } },
		);
		return createApp({ auth, client: fakeClient([guild]), now: () => clock, streams: new LiveStreams(() => 0.5) });
	}

	const add = (name: string, addedBy: string, dueAt: number, guildId = 'g1') =>
		addRecruit({ guildId, name, note: name === 'Alex' ? 'invited by Sam' : '', addedBy, addedAt: 500, dueAt });

	it('gives a moderator the open trial members, soonest follow-up first, with who added them', async () => {
		const sam = add('Sam', 'u-gone', NOW + 2_000);
		const alex = add('Alex', 'u-mod', NOW + 1_000);
		resolveRecruit(add('Kim', 'u-mod', NOW).id, 'promoted', 'u-mod', NOW);
		add('Lee', 'u-mod', NOW, 'g2');

		const response = await trialMembersApp().request(trialMembersPath, { headers: signedIn('u-mod') });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			members: [
				{
					id: alex.id,
					name: 'Alex',
					note: 'invited by Sam',
					addedBy: 'Mo',
					addedByLeft: false,
					addedAt: 500,
					dueAt: NOW + 1_000,
					followedUp: false,
				},
				{
					id: sam.id,
					name: 'Sam',
					note: '',
					addedBy: null,
					addedByLeft: true,
					addedAt: 500,
					dueAt: NOW + 2_000,
					followedUp: false,
				},
			],
			maxOpen: 100,
			now: NOW,
			followUpDays: 30,
			minDays: 1,
			maxDays: 365,
			maxNameLength: 50,
			maxNoteLength: 300,
		});
	});

	it('lets an admin in too', async () => {
		const response = await trialMembersApp().request(trialMembersPath, { headers: signedIn('u-admin') });
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ members: [] });
	});

	it.each(['u-manager', 'u-plain'])('answers 404 to %s, who is no moderator, on either route', async (userId) => {
		const app = trialMembersApp();
		expect((await app.request(trialMembersPath, { headers: signedIn(userId) })).status).toBe(404);
		expect((await app.request(`${trialMembersPath}/events`, { headers: signedIn(userId) })).status).toBe(404);
	});

	it('answers 401 when signed out', async () => {
		expect((await trialMembersApp().request(trialMembersPath)).status).toBe(401);
	});

	describe('adding one from the page, /recruit add', () => {
		const DAY = 24 * 60 * 60 * 1000;
		const newMember = (name: string, days: number | null = null, note = '') => ({ name, note, days });

		it("adds one by /recruit add's rules, as the moderator, and answers with the list and the one added", async () => {
			setRecruitSettings('g1', { channelId: 'c1', followUpDays: 14 });
			add('Sam', 'u-mod', NOW + 1_000);

			const response = await trialMembersApp().request(
				trialMembersPath,
				post('u-mod', newMember(' Alex Le ', null, ' met in Limsa ')),
			);

			expect(response.status).toBe(200);
			const body = (await response.json()) as { added: unknown; members: { name: string }[]; followUpDays: number };
			expect(body.added).toEqual({ name: 'Alex Le', dueAt: NOW + 14 * DAY });
			expect(body.members.map((member) => member.name)).toEqual(['Sam', 'Alex Le']);
			expect(body.followUpDays).toBe(14);
			expect(getOpenRecruitByName('g1', 'alex le')).toMatchObject({
				note: 'met in Limsa',
				added_by: 'u-mod',
				added_at: NOW,
				due_at: NOW + 14 * DAY,
			});
		});

		it('takes its own days, and lets an admin add too', async () => {
			const response = await trialMembersApp().request(trialMembersPath, post('u-admin', newMember('Alex', 3)));

			expect(response.status).toBe(200);
			expect(getOpenRecruitByName('g1', 'Alex')).toMatchObject({ added_by: 'u-admin', due_at: NOW + 3 * DAY });
		});

		it('refuses a name already open, in any capitals, and past the cap, adding nothing', async () => {
			add('Alex', 'u-mod', NOW);
			const app = trialMembersApp();

			const taken = await app.request(trialMembersPath, post('u-mod', newMember('ALEX')));
			expect(taken.status).toBe(409);
			expect(await taken.json()).toEqual({ error: 'name-taken' });

			for (let i = 1; i < 100; i++) add(`R${i}`, 'u-mod', NOW);
			const full = await app.request(trialMembersPath, post('u-mod', newMember('One more')));
			expect(full.status).toBe(409);
			expect(await full.json()).toEqual({ error: 'full' });
			expect(getOpenRecruitByName('g1', 'One more')).toBeUndefined();
		});

		it.each([
			['a blank name', newMember('  ')],
			['a name too long', newMember('A'.repeat(51))],
			['days out of range', newMember('Alex', 0)],
			['not an object', 'null'],
		])('refuses %s as invalid', async (_, body) => {
			const response = await trialMembersApp().request(trialMembersPath, post('u-mod', body));

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'invalid' });
		});

		it('refuses a body not sent as JSON', async () => {
			const response = await trialMembersApp().request(
				trialMembersPath,
				post('u-mod', newMember('Alex'), { 'content-type': 'text/plain' }),
			);
			expect(response.status).toBe(415);
		});

		it('asks Discord afresh, so a moderator whose role was taken within the 30 s answer adds nothing', async () => {
			const app = trialMembersApp();
			expect((await app.request(trialMembersPath, { headers: signedIn('u-mod') })).status).toBe(200);

			roles['u-mod'] = [];
			const response = await app.request(trialMembersPath, post('u-mod', newMember('Alex')));

			expect(response.status).toBe(404);
			expect(getOpenRecruitByName('g1', 'Alex')).toBeUndefined();
		});

		it.each(['u-manager', 'u-plain'])('answers 404 to %s, who is no moderator', async (userId) => {
			const response = await trialMembersApp().request(trialMembersPath, post(userId, newMember('Alex')));
			expect(response.status).toBe(404);
			expect(getOpenRecruitByName('g1', 'Alex')).toBeUndefined();
		});
	});

	describe("a row's actions, /recruit edit, snooze, resolve and remove, by the entry's id", () => {
		const DAY = 24 * 60 * 60 * 1000;
		const rowPath = (id: number | string, action = '') => `${trialMembersPath}/${id}${action}`;
		const changedOf = async (response: Response) => {
			const body = (await response.json()) as { changed: unknown; members: { name: string }[] };
			return { changed: body.changed, names: body.members.map((member) => member.name) };
		};

		it('edits the name, note and days after they were added, and answers with the list and the entry', async () => {
			const alex = add('Alex', 'u-mod', NOW + 1_000);

			const response = await trialMembersApp().request(
				rowPath(alex.id),
				post('u-mod', { name: ' Alex Le ', note: ' met in Limsa ', days: 3 }),
			);

			expect(response.status).toBe(200);
			expect(await changedOf(response)).toEqual({
				changed: { name: 'Alex Le', dueAt: 500 + 3 * DAY },
				names: ['Alex Le'],
			});
			expect(getOpenRecruitByName('g1', 'alex le')).toMatchObject({ note: 'met in Limsa', due_at: 500 + 3 * DAY });
		});

		it('keeps the follow-up date when the edit gives no days', async () => {
			const alex = add('Alex', 'u-mod', NOW + 1_000);

			const response = await trialMembersApp().request(
				rowPath(alex.id),
				post('u-mod', { name: 'Alex', note: '', days: null }),
			);

			expect(response.status).toBe(200);
			expect(getOpenRecruitByName('g1', 'Alex')).toMatchObject({ note: '', due_at: NOW + 1_000 });
		});

		it('refuses a name another open entry has', async () => {
			const alex = add('Alex', 'u-mod', NOW);
			add('Sam', 'u-mod', NOW);

			const response = await trialMembersApp().request(
				rowPath(alex.id),
				post('u-mod', { name: 'sam', note: '', days: null }),
			);

			expect(response.status).toBe(409);
			expect(await response.json()).toEqual({ error: 'name-taken' });
			expect(getOpenRecruitByName('g1', 'Alex')).toBeDefined();
		});

		it('snoozes from now, as an admin too', async () => {
			const alex = add('Alex', 'u-mod', NOW);

			const response = await trialMembersApp().request(rowPath(alex.id, '/snooze'), post('u-admin', { days: 7 }));

			expect(response.status).toBe(200);
			expect(await changedOf(response)).toEqual({ changed: { name: 'Alex', dueAt: NOW + 7 * DAY }, names: ['Alex'] });
		});

		it('resolves one as the moderator, taking it off the list', async () => {
			const alex = add('Alex', 'u-mod', NOW);
			add('Sam', 'u-mod', NOW + 1);

			const response = await trialMembersApp().request(
				rowPath(alex.id, '/resolve'),
				post('u-mod', { outcome: 'left' }),
			);

			expect(response.status).toBe(200);
			expect(await changedOf(response)).toEqual({ changed: { name: 'Alex', dueAt: NOW }, names: ['Sam'] });
			expect(db.prepare('SELECT status, resolved_by, resolved_at FROM recruits WHERE id = ?').get(alex.id)).toEqual({
				status: 'left',
				resolved_by: 'u-mod',
				resolved_at: NOW,
			});
		});

		it('removes one', async () => {
			const alex = add('Alex', 'u-mod', NOW);

			const response = await trialMembersApp().request(rowPath(alex.id, '/remove'), post('u-mod', {}));

			expect(response.status).toBe(200);
			expect(await changedOf(response)).toEqual({ changed: { name: 'Alex', dueAt: NOW }, names: [] });
			expect(db.prepare('SELECT COUNT(*) AS count FROM recruits').get()).toEqual({ count: 0 });
		});

		it("answers gone for one already closed or another server's, changing nothing", async () => {
			const closed = add('Alex', 'u-mod', NOW);
			resolveRecruit(closed.id, 'promoted', 'u-mod', NOW);
			const elsewhere = add('Sam', 'u-mod', NOW, 'g2');
			const app = trialMembersApp();
			const actions = [
				['', { name: 'Kim', note: '', days: null }],
				['/snooze', { days: 3 }],
				['/resolve', { outcome: 'left' }],
				['/remove', {}],
			] as const;

			for (const id of [closed.id, elsewhere.id]) {
				for (const [action, body] of actions) {
					const response = await app.request(rowPath(id, action), post('u-mod', body));
					expect(response.status).toBe(409);
					expect(await response.json()).toEqual({ error: 'gone' });
				}
			}
			expect(getOpenRecruitByName('g2', 'Sam')).toMatchObject({ due_at: NOW });
		});

		it.each([
			['an id that is none', 'abc', '/snooze', { days: 3 }],
			['days out of range', 1, '/snooze', { days: 0 }],
			['an outcome that is none', 1, '/resolve', { outcome: 'pending' }],
			['a blank name', 1, '', { name: ' ', note: '', days: null }],
		])('refuses %s as invalid', async (_, id, action, body) => {
			add('Alex', 'u-mod', NOW);

			const response = await trialMembersApp().request(rowPath(id, action), post('u-mod', body));

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'invalid' });
		});

		it('asks Discord afresh, so a moderator whose role was taken within the 30 s answer changes nothing', async () => {
			const alex = add('Alex', 'u-mod', NOW);
			const app = trialMembersApp();
			expect((await app.request(trialMembersPath, { headers: signedIn('u-mod') })).status).toBe(200);

			roles['u-mod'] = [];
			const response = await app.request(rowPath(alex.id, '/remove'), post('u-mod', {}));

			expect(response.status).toBe(404);
			expect(getOpenRecruitByName('g1', 'Alex')).toBeDefined();
		});

		it.each(['u-manager', 'u-plain'])('answers 404 to %s, who is no moderator', async (userId) => {
			const alex = add('Alex', 'u-mod', NOW);

			const response = await trialMembersApp().request(rowPath(alex.id, '/resolve'), post(userId, { outcome: 'left' }));

			expect(response.status).toBe(404);
			expect(getOpenRecruitByName('g1', 'Alex')).toBeDefined();
		});
	});

	describe('live updates, /events (decision 0020)', () => {
		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		});
		afterEach(() => {
			vi.useRealTimers();
		});

		const nextNames = async (events: ReturnType<typeof eventsOf>) => {
			let event = await events.next();
			while (event !== 'closed' && event.event === 'comment') event = await events.next();
			if (event === 'closed' || event.event !== 'page') throw new Error(`not a page: ${JSON.stringify(event)}`);
			return (JSON.parse(event.data) as { members: { name: string }[] }).members.map((member) => member.name);
		};

		it('sends the list as it opens, and again when /recruit adds or resolves one', async () => {
			add('Alex', 'u-mod', NOW + 1_000);
			const events = eventsOf(
				await trialMembersApp().request(`${trialMembersPath}/events`, { headers: signedIn('u-mod') }),
			);
			expect(await nextNames(events)).toEqual(['Alex']);

			const sam = add('Sam', 'u-mod', NOW + 500);
			await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
			expect(await nextNames(events)).toEqual(['Sam', 'Alex']);

			resolveRecruit(sam.id, 'left', 'u-mod', NOW);
			await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
			expect(await nextNames(events)).toEqual(['Alex']);
			await events.cancel();
		});

		it('ends once the viewer has signed out', async () => {
			const headers = signedIn('u-mod');
			const events = eventsOf(await trialMembersApp().request(`${trialMembersPath}/events`, { headers }));
			expect(await nextNames(events)).toEqual([]);

			endSession(headers.Cookie.replace('__Host-session=', ''));
			await vi.advanceTimersByTimeAsync(RECHECK_MS);

			let event = await events.next();
			while (event !== 'closed' && event.event === 'comment') event = await events.next();
			expect(event).toEqual({ event: 'end', data: JSON.stringify({ reason: 'signed-out' }) });
		});

		it('ends once the viewer is no longer a moderator', async () => {
			const events = eventsOf(
				await trialMembersApp().request(`${trialMembersPath}/events`, { headers: signedIn('u-mod') }),
			);
			expect(await nextNames(events)).toEqual([]);

			roles['u-mod'] = [];
			clock += ACCESS_CACHE_MS + 1;
			await vi.advanceTimersByTimeAsync(RECHECK_MS);

			let event = await events.next();
			while (event !== 'closed' && event.event === 'comment') event = await events.next();
			expect(event).toEqual({ event: 'end', data: JSON.stringify({ reason: 'not-found' }) });
		});
	});
});

describe('Lodestone news, /api/servers/:guildId/ffxiv/lodestone (decision 0030)', () => {
	const lodestonePath = '/api/servers/g1/ffxiv/lodestone';
	const view = PermissionFlagsBits.ViewChannel;
	const send = PermissionFlagsBits.SendMessages;
	const embed = PermissionFlagsBits.EmbedLinks;
	const mentionEveryone = PermissionFlagsBits.MentionEveryone;
	const NEWS = '200000000000000011';
	const PLAIN = '200000000000000012';
	const ANNOUNCE = '200000000000000013';
	const READ_ONLY = '200000000000000014';
	const STAFF = '200000000000000015';
	const OFFICERS = '300000000000000011';
	const QUIET = '300000000000000012';
	const LATEST: LatestNews = {
		topics: [
			{ id: 't2', url: 'https://na.finalfantasyxiv.com/lodestone/topics/detail/t2', title: 'Newest', publishedAt: NOW },
			{
				id: 't1',
				url: 'https://na.finalfantasyxiv.com/lodestone/topics/detail/t1',
				title: 'Older',
				publishedAt: NOW - 1,
			},
		],
		notices: [],
		maintenance: [],
		updates: [],
		status: [],
		developers: [],
	};

	// u-admin and u-mod can post in #news, #plain and #announce (an
	// announcement channel), only view #read-only, and post with Mention
	// Everyone in #staff, which u-mod can't see. The bot can post embeds in
	// #news, post without embeds in #plain, and nothing elsewhere. Officers
	// allow anyone to mention them; Quiet doesn't. The poller has read NA only.
	function lodestoneApp(
		roles: Record<string, string[]> = { 'u-mod': ['r-mod'], 'u-admin': ['r-admin'] },
		extra: { sendFails?: Record<string, Error>; now?: () => number } = {},
	) {
		const mods = {
			[NEWS]: [view, send],
			[PLAIN]: [view, send],
			[ANNOUNCE]: [view, send],
			[READ_ONLY]: [view],
		};
		const admins = { ...mods, [STAFF]: [view, send, mentionEveryone] };
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ 'u-owner': false, 'u-mod': false, 'u-admin': false, 'u-plain': false },
			{ [NEWS]: 'news', [PLAIN]: 'plain', [ANNOUNCE]: 'announce', [READ_ONLY]: 'read-only', [STAFF]: 'staff' },
			{
				ownerId: 'u-owner',
				roles,
				serverRoles: {
					[OFFICERS]: { name: 'Officers', mentionable: true },
					[QUIET]: 'Quiet',
					g1: '@everyone',
				},
				channelTypes: { [ANNOUNCE]: ChannelType.GuildAnnouncement },
				botCan: { [NEWS]: [view, send, embed], [PLAIN]: [view, send] },
				memberCan: { 'u-admin': admins, 'u-mod': mods },
				...(extra.sendFails && { sendFails: extra.sendFails }),
			},
		);
		const app = createApp({
			auth,
			client: fakeClient([guild]),
			now: extra.now ?? (() => NOW),
			lodestoneNews: (locale) => (locale === 'na' ? LATEST : undefined),
		});
		return { app, guild };
	}

	const turnOn = (category: string, channelId: string, mentionRoleId: string | null = null) => ({
		category,
		channelId,
		mentionRoleId,
	});
	const pageIn = async (response: Response) => (await response.json()) as ReturnType<typeof lodestonePage>;
	const sentWith = (guild: ReturnType<typeof lodestoneApp>['guild'], channelId: string) =>
		(guild.channels.cache.get(channelId)!.send as unknown as { mock: { calls: [MessageCreateOptions][] } }).mock.calls;

	it('gives an admin every category off, the region, the toggle, their channels with what the bot lacks, and the roles', async () => {
		const response = await lodestoneApp().app.request(lodestonePath, { headers: signedIn('u-admin') });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			canEdit: true,
			locale: 'na',
			locales: ['na', 'eu', 'fr', 'de', 'jp'],
			moderatorsSee: false,
			categories: ['topics', 'notices', 'maintenance', 'updates', 'status', 'developers'].map((category) => ({
				category,
				subscription: null,
			})),
			channels: [
				{ id: ANNOUNCE, name: 'announce', botMissing: ['ViewChannel', 'SendMessages', 'EmbedLinks'] },
				{ id: NEWS, name: 'news', botMissing: [] },
				{ id: PLAIN, name: 'plain', botMissing: ['EmbedLinks'] },
				{ id: STAFF, name: 'staff', botMissing: ['ViewChannel', 'SendMessages', 'EmbedLinks'] },
			],
			roles: [
				{ id: OFFICERS, name: 'Officers', mentionable: true },
				{ id: QUIET, name: 'Quiet', mentionable: false },
			],
			events: {
				on: false,
				kinds: ['all-worlds'],
				dataCenter: null,
				offered: true,
				botCanCreate: null,
				allKinds: ['all-worlds', 'data-center', 'lodestone', 'companion', 'mog-station', 'other'],
				dataCenters: [
					'Aether',
					'Crystal',
					'Dynamis',
					'Primal',
					'Chaos',
					'Light',
					'Materia',
					'Elemental',
					'Gaia',
					'Mana',
					'Meteor',
				],
			},
			announcements: {
				mode: 'manual',
				modes: ['off', 'manual', 'auto'],
				offered: true,
				autoEvents: { made: 0, corrected: 0, removed: 0 },
			},
		});
	});

	describe("other announcements' Create event button (C4)", () => {
		it('turns it off and on, answering as GET', async () => {
			const { app } = lodestoneApp();

			const off = await app.request(`${lodestonePath}/announcements`, post('u-admin', { mode: 'off' }));

			expect(off.status).toBe(200);
			expect((await pageIn(off)).announcements).toEqual({
				mode: 'off',
				modes: ['off', 'manual', 'auto'],
				offered: true,
				autoEvents: { made: 0, corrected: 0, removed: 0 },
			});
			expect(getNewsSettings('g1').announcement_events).toBe('off');
		});

		it('turns on auto, and counts the events it made, corrected and removed (C5b)', async () => {
			const event = {
				guild_id: 'g1',
				locale: 'na',
				title_stem: 's',
				starts_at: NOW + 1,
				ends_at: NOW + 2,
				created_at: NOW,
			} as const;
			recordNewsEvent({ ...event, event_id: 'a1', news_id: 't1', origin: 'auto' });
			recordNewsEvent({ ...event, event_id: 'a2', news_id: 't2', origin: 'auto' });
			recordNewsEvent({ ...event, event_id: 'm1', news_id: 't3', origin: 'manual' });
			correctNewsEvent('g1', 'a1', { start: NOW + 3, end: NOW + 4 });
			const { app } = lodestoneApp();

			const auto = await app.request(`${lodestonePath}/announcements`, post('u-admin', { mode: 'auto' }));

			expect(auto.status).toBe(200);
			expect((await pageIn(auto)).announcements).toMatchObject({
				mode: 'auto',
				autoEvents: { made: 2, corrected: 1, removed: 0 },
			});
			expect(getNewsSettings('g1').announcement_events).toBe('auto');
		});

		it.each([{ mode: 'later' }, { mode: true }, {}])('refuses %j, saving nothing', async (body) => {
			const response = await lodestoneApp().app.request(`${lodestonePath}/announcements`, post('u-admin', body));
			expect(response.status).toBe(400);
			expect(getNewsSettings('g1').announcement_events).toBe('manual');
		});

		it('says the button is not offered outside the English regions, and lets a moderator change nothing', async () => {
			setNewsGeneral('g1', { locale: 'jp', moderatorsSee: true }, NOW);
			const { app } = lodestoneApp();

			const page = await pageIn(await app.request(lodestonePath, { headers: signedIn('u-admin') }));
			expect(page.announcements.offered).toBe(false);
			expect((await app.request(`${lodestonePath}/announcements`, post('u-mod', { mode: 'off' }))).status).toBe(404);
		});
	});

	describe('maintenance events (C3)', () => {
		const eventsPath = `${lodestonePath}/events`;

		it('turns them on with the kinds and data center, answering as GET, and keeps the kinds when off', async () => {
			const { app } = lodestoneApp();

			const on = await app.request(
				eventsPath,
				post('u-admin', { on: true, kinds: ['data-center', 'all-worlds'], dataCenter: 'Aether' }),
			);

			expect(on.status).toBe(200);
			expect((await pageIn(on)).events).toMatchObject({
				on: true,
				kinds: ['all-worlds', 'data-center'],
				dataCenter: 'Aether',
			});
			expect(getNewsSettings('g1')).toMatchObject({
				events_on: 1,
				event_kinds: 'all-worlds,data-center',
				data_center: 'Aether',
			});

			await app.request(eventsPath, post('u-admin', { on: false, kinds: ['data-center'], dataCenter: 'Aether' }));
			expect(getNewsSettings('g1')).toMatchObject({ events_on: 0, event_kinds: 'data-center' });
		});

		it.each([
			['no kinds list', { on: true, dataCenter: null }],
			['an unknown kind', { on: true, kinds: ['housing'], dataCenter: null }],
			['a kind twice', { on: true, kinds: ['all-worlds', 'all-worlds'], dataCenter: null }],
			['an unknown data center', { on: true, kinds: ['all-worlds'], dataCenter: 'Shadow' }],
			['their data center ticked without one', { on: true, kinds: ['data-center'], dataCenter: null }],
			['on not a switch', { on: 'yes', kinds: [], dataCenter: null }],
		])('refuses %s, saving nothing', async (_, body) => {
			const response = await lodestoneApp().app.request(eventsPath, post('u-admin', body));

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'invalid' });
			expect(getNewsSettings('g1').events_on).toBe(0);
		});

		it('says events are not offered in a region without usable times', async () => {
			setNewsGeneral('g1', { locale: 'de', moderatorsSee: false }, NOW);

			const page = await pageIn(await lodestoneApp().app.request(lodestonePath, { headers: signedIn('u-admin') }));

			expect(page.events.offered).toBe(false);
		});

		it('says whether the bot has Create Events', async () => {
			for (const [permissions, can] of [
				[[PermissionFlagsBits.CreateEvents], true],
				[[PermissionFlagsBits.ManageEvents], false],
			] as const) {
				const guild = fakeGuild(
					'g1',
					'Shrimp Hall',
					{ 'u-admin': false },
					{},
					{ roles: { 'u-admin': ['r-admin'] }, bot: { highest: 1, permissions: [...permissions] } },
				);
				const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW });

				const page = await pageIn(await app.request(lodestonePath, { headers: signedIn('u-admin') }));

				expect(page.events.botCanCreate).toBe(can);
			}
		});

		it("lets a moderator change nothing, even with the admins' toggle on", async () => {
			setNewsGeneral('g1', { locale: 'na', moderatorsSee: true }, NOW);
			const response = await lodestoneApp().app.request(
				eventsPath,
				post('u-mod', { on: true, kinds: ['all-worlds'], dataCenter: null }),
			);
			expect(response.status).toBe(404);
			expect(getNewsSettings('g1').events_on).toBe(0);
		});
	});

	it("answers 404 to a moderator until the admins' toggle is on, then the section read-only, a hidden channel unnamed", async () => {
		const { app } = lodestoneApp();
		setNewsSubscription('g1', 'topics', { channelId: NEWS, mentionRoleId: OFFICERS }, NOW);
		setNewsSubscription('g1', 'notices', { channelId: STAFF, mentionRoleId: null }, NOW);
		expect((await app.request(lodestonePath, { headers: signedIn('u-mod') })).status).toBe(404);

		setNewsGeneral('g1', { locale: 'na', moderatorsSee: true }, NOW);
		const response = await app.request(lodestonePath, { headers: signedIn('u-mod') });

		expect(response.status).toBe(200);
		const page = await pageIn(response);
		expect(page).toMatchObject({ canEdit: false, moderatorsSee: true, channels: [], roles: [] });
		expect(page.categories.slice(0, 2)).toEqual([
			{
				category: 'topics',
				subscription: {
					channel: { state: 'set', id: NEWS, name: 'news', botMissing: [] },
					mentionRole: { id: OFFICERS, name: 'Officers' },
					botCanPing: true,
					paused: null,
				},
			},
			{
				category: 'notices',
				subscription: { channel: { state: 'hidden' }, mentionRole: null, botCanPing: true, paused: null },
			},
		]);
	});

	it.each(['u-plain', 'u-mod'])('lets %s change nothing, even with the toggle on', async (userId) => {
		setNewsGeneral('g1', { locale: 'na', moderatorsSee: true }, NOW);
		const { app } = lodestoneApp();

		for (const [path, body] of [
			['/categories', turnOn('topics', NEWS)],
			['/settings', { locale: 'eu', moderatorsSee: false }],
			['/test', { category: 'topics' }],
		] as const) {
			expect((await app.request(`${lodestonePath}${path}`, post(userId, body))).status).toBe(404);
		}
		expect(getNewsSubscriptions('g1')).toEqual([]);
		expect(getNewsSettings('g1')).toMatchObject({ locale: 'na', moderators_see: 1 });
	});

	it('turns a category on with its channel and role, answering as GET, and off again', async () => {
		const { app } = lodestoneApp();

		const on = await app.request(
			`${lodestonePath}/categories`,
			post('u-admin', turnOn('maintenance', PLAIN, OFFICERS)),
		);

		expect(on.status).toBe(200);
		expect((await pageIn(on)).categories[2]).toEqual({
			category: 'maintenance',
			subscription: {
				channel: { state: 'set', id: PLAIN, name: 'plain', botMissing: ['EmbedLinks'] },
				mentionRole: { id: OFFICERS, name: 'Officers' },
				botCanPing: true,
				paused: null,
			},
		});
		expect(getNewsSubscriptions('g1')).toMatchObject([
			{ category: 'maintenance', channel_id: PLAIN, mention_role_id: OFFICERS, since: NOW, enabled: 1 },
		]);

		const off = await app.request(
			`${lodestonePath}/categories`,
			post('u-admin', { category: 'maintenance', channelId: null, mentionRoleId: null }),
		);
		expect((await pageIn(off)).categories[2]).toEqual({ category: 'maintenance', subscription: null });
		expect(getNewsSubscriptions('g1')).toEqual([]);
	});

	it('takes an announcement channel, as the notices channel does', async () => {
		const response = await lodestoneApp().app.request(
			`${lodestonePath}/categories`,
			post('u-admin', turnOn('topics', ANNOUNCE)),
		);
		expect(response.status).toBe(200);
		expect(getNewsSubscriptions('g1')[0]?.channel_id).toBe(ANNOUNCE);
	});

	it('says why a category was paused, and resumes it from now when saved again', async () => {
		setNewsSubscription('g1', 'topics', { channelId: NEWS, mentionRoleId: null }, NOW - 60_000);
		pauseNewsSubscription('g1', 'topics', NEWS, 'missing-permissions');
		const { app } = lodestoneApp();
		const paused = await pageIn(await app.request(lodestonePath, { headers: signedIn('u-admin') }));
		expect(paused.categories[0]!.subscription!.paused).toBe('missing-permissions');

		const saved = await app.request(`${lodestonePath}/categories`, post('u-admin', turnOn('topics', NEWS)));

		expect((await pageIn(saved)).categories[0]!.subscription!.paused).toBeNull();
		expect(getNewsSubscriptions('g1')[0]).toMatchObject({ enabled: 1, paused_reason: null, since: NOW });
	});

	it("says a deleted channel is missing, and that the bot can't ping a role no one may mention", async () => {
		setNewsSubscription('g1', 'topics', { channelId: '200000000000000099', mentionRoleId: null }, NOW);
		setNewsSubscription('g1', 'notices', { channelId: NEWS, mentionRoleId: QUIET }, NOW);
		setNewsSubscription('g1', 'updates', { channelId: NEWS, mentionRoleId: '300000000000000099' }, NOW);

		const page = await pageIn(await lodestoneApp().app.request(lodestonePath, { headers: signedIn('u-admin') }));

		expect(page.categories[0]!.subscription!.channel).toEqual({ state: 'missing' });
		expect(page.categories[1]!.subscription).toMatchObject({
			mentionRole: { id: QUIET, name: 'Quiet' },
			botCanPing: false,
		});
		expect(page.categories[3]!.subscription).toMatchObject({
			mentionRole: { id: '300000000000000099', name: null },
			botCanPing: false,
		});
	});

	it('takes a role no one may mention from an admin with Mention Everyone in the channel, and keeps it when another changes nothing', async () => {
		const { app } = lodestoneApp();
		expect(
			(await app.request(`${lodestonePath}/categories`, post('u-admin', turnOn('topics', STAFF, QUIET)))).status,
		).toBe(200);

		// Here u-mod is an admin without Mention Everyone anywhere, yet may save the category as it is.
		const other = lodestoneApp({ 'u-admin': ['r-admin'], 'u-mod': ['r-admin'] }).app;
		setNewsSubscription('g1', 'topics', { channelId: NEWS, mentionRoleId: QUIET }, NOW);
		expect(
			(await other.request(`${lodestonePath}/categories`, post('u-mod', turnOn('topics', NEWS, QUIET)))).status,
		).toBe(200);
		const moved = await other.request(`${lodestonePath}/categories`, post('u-mod', turnOn('topics', PLAIN, QUIET)));
		expect(moved.status).toBe(400);
		expect(await moved.json()).toEqual({ error: 'role-not-pingable' });
	});

	it.each([
		["a channel they can't send in", turnOn('topics', READ_ONLY), 'unusable-channel'],
		["a channel the server doesn't have", turnOn('topics', '200000000000000099'), 'unusable-channel'],
		["a role the server doesn't have", turnOn('topics', NEWS, '300000000000000099'), 'unknown-role'],
		['@everyone', turnOn('topics', NEWS, 'g1'), 'invalid'],
		['a role no one may mention, without Mention Everyone there', turnOn('topics', NEWS, QUIET), 'role-not-pingable'],
	])('refuses %s, saving nothing', async (_, sent, error) => {
		const response = await lodestoneApp().app.request(`${lodestonePath}/categories`, post('u-admin', sent));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error });
		expect(getNewsSubscriptions('g1')).toEqual([]);
	});

	it('refuses bodies that are not a category change, the settings or a test whole', async () => {
		const { app } = lodestoneApp();

		for (const [path, body] of [
			['/categories', {}],
			['/categories', turnOn('news', NEWS)],
			['/categories', turnOn('topics', 'news')],
			['/categories', { category: 'topics', channelId: null, mentionRoleId: OFFICERS }],
			['/settings', { locale: 'us', moderatorsSee: false }],
			['/settings', { locale: 'na' }],
			['/settings', { locale: 'na', moderatorsSee: 1 }],
			['/test', { category: 'everything' }],
			['/test', 'not json'],
		] as const) {
			const response = await app.request(`${lodestonePath}${path}`, post('u-admin', body));
			expect([path, response.status, await response.json()]).toEqual([path, 400, { error: 'invalid' }]);
		}
		expect(getNewsSubscriptions('g1')).toEqual([]);
		expect(getNewsSettings('g1')).toMatchObject({ locale: 'na', moderators_see: 0 });
	});

	it("saves the region, restarting the categories from now, and the moderators' toggle", async () => {
		setNewsSubscription('g1', 'topics', { channelId: NEWS, mentionRoleId: null }, NOW - 60_000);

		const response = await lodestoneApp().app.request(
			`${lodestonePath}/settings`,
			post('u-admin', { locale: 'eu', moderatorsSee: true }),
		);

		expect(await response.json()).toMatchObject({ locale: 'eu', moderatorsSee: true });
		expect(getNewsSettings('g1')).toMatchObject({ locale: 'eu', moderators_see: 1 });
		expect(getNewsSubscriptions('g1')[0]?.since).toBe(NOW);
	});

	it('asks Discord afresh before a change, so an admin who lost the role within the 30 s answer is refused', async () => {
		const roles: Record<string, string[]> = { 'u-admin': ['r-admin'] };
		const { app } = lodestoneApp(roles);
		expect((await app.request(lodestonePath, { headers: signedIn('u-admin') })).status).toBe(200);

		roles['u-admin'] = [];
		const response = await app.request(`${lodestonePath}/categories`, post('u-admin', turnOn('topics', NEWS)));

		expect(response.status).toBe(404);
		expect(getNewsSubscriptions('g1')).toEqual([]);
	});

	describe('the test post', () => {
		it("sends the category's newest post to its channel, pinging no one, without recording it", async () => {
			setNewsSubscription('g1', 'topics', { channelId: NEWS, mentionRoleId: OFFICERS }, NOW);
			const { app, guild } = lodestoneApp();

			const response = await app.request(`${lodestonePath}/test`, post('u-admin', { category: 'topics' }));

			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({ sent: true, canEdit: true });
			const [message] = sentWith(guild, NEWS)[0]!;
			expect(message.content).toBeUndefined();
			expect(message.allowedMentions).toEqual({ parse: [] });
			expect((message.embeds![0] as { data: { title?: string } }).data.title).toBe('Newest');
			expect(db.prepare('SELECT COUNT(*) AS n FROM news_deliveries').get()).toEqual({ n: 0 });
		});

		it('sends one a category a minute, saying how long to wait, and another category meanwhile', async () => {
			setNewsSubscription('g1', 'topics', { channelId: NEWS, mentionRoleId: null }, NOW);
			setNewsSubscription('g1', 'notices', { channelId: NEWS, mentionRoleId: null }, NOW);
			let clock = NOW;
			const { app, guild } = lodestoneApp(undefined, { now: () => clock });
			const latest = LATEST.notices;
			LATEST.notices = [{ ...LATEST.topics[0]!, id: 'n1', title: 'Notice' }];
			try {
				expect((await app.request(`${lodestonePath}/test`, post('u-admin', { category: 'topics' }))).status).toBe(200);
				const again = await app.request(`${lodestonePath}/test`, post('u-admin', { category: 'topics' }));
				expect(again.status).toBe(429);
				expect(again.headers.get('Retry-After')).toBe('60');
				expect(await again.json()).toEqual({ error: 'too-soon' });
				expect((await app.request(`${lodestonePath}/test`, post('u-admin', { category: 'notices' }))).status).toBe(200);

				clock += 60_000;
				expect((await app.request(`${lodestonePath}/test`, post('u-admin', { category: 'topics' }))).status).toBe(200);
				expect(sentWith(guild, NEWS)).toHaveLength(3);
			} finally {
				LATEST.notices = latest;
			}
		});

		it.each([
			['a category that is off', () => {}, 400, 'not-subscribed'],
			[
				"a channel the admin can't send in",
				() => setNewsSubscription('g1', 'topics', { channelId: READ_ONLY, mentionRoleId: null }, NOW),
				400,
				'unusable-channel',
			],
			[
				'a category the last read had nothing in',
				() => setNewsSubscription('g1', 'status', { channelId: NEWS, mentionRoleId: null }, NOW),
				409,
				'no-news-yet',
			],
			[
				"a region the poller hasn't read since the bot started",
				() => {
					setNewsLocale('g1', 'jp', NOW);
					setNewsSubscription('g1', 'topics', { channelId: NEWS, mentionRoleId: null }, NOW);
				},
				409,
				'no-news-yet',
			],
		])('refuses %s, sending nothing', async (_, arrange, status, error) => {
			arrange();
			const category = getNewsSubscriptions('g1')[0]?.category ?? 'topics';
			const { app, guild } = lodestoneApp();

			const response = await app.request(`${lodestonePath}/test`, post('u-admin', { category }));

			expect(response.status).toBe(status);
			expect(await response.json()).toEqual({ error });
			expect(sentWith(guild, NEWS)).toHaveLength(0);
		});

		it('says Discord refused it, without pausing the category', async () => {
			setNewsSubscription('g1', 'topics', { channelId: PLAIN, mentionRoleId: null }, NOW);
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const { app } = lodestoneApp(undefined, {
				sendFails: { [PLAIN]: discordError(RESTJSONErrorCodes.MissingPermissions, 403) },
			});

			const response = await app.request(`${lodestonePath}/test`, post('u-admin', { category: 'topics' }));

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'refused' });
			expect(getNewsSubscriptions('g1')[0]?.enabled).toBe(1);
		});
	});

	describe('live updates, /events (decision 0020)', () => {
		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		});
		afterEach(() => {
			vi.useRealTimers();
		});

		const nextPage = async (events: ReturnType<typeof eventsOf>) => {
			let event = await events.next();
			while (event !== 'closed' && event.event === 'comment') event = await events.next();
			return event;
		};
		const pageOf = (event: { event: string; data: string } | 'closed') => {
			if (event === 'closed' || event.event !== 'page') throw new Error(`not a page: ${JSON.stringify(event)}`);
			return JSON.parse(event.data) as { categories: { subscription: { paused: string | null } | null }[] };
		};

		it('sends the section as it opens, and again when the poller pauses a category', async () => {
			setNewsSubscription('g1', 'topics', { channelId: NEWS, mentionRoleId: null }, NOW);
			const { guild } = lodestoneApp();
			const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW, streams: new LiveStreams(() => 0.5) });
			const events = eventsOf(await app.request(`${lodestonePath}/events`, { headers: signedIn('u-admin') }));
			expect(pageOf(await nextPage(events)).categories[0]?.subscription?.paused).toBeNull();

			pauseNewsSubscription('g1', 'topics', NEWS, 'channel-gone');
			await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);

			expect(pageOf(await nextPage(events)).categories[0]?.subscription?.paused).toBe('channel-gone');
			await events.cancel();
		});

		it("doesn't open for a moderator while the toggle is off, and ends one's stream when it's turned off", async () => {
			const { guild } = lodestoneApp();
			const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW, streams: new LiveStreams(() => 0.5) });
			expect((await app.request(`${lodestonePath}/events`, { headers: signedIn('u-mod') })).status).toBe(404);

			setNewsGeneral('g1', { locale: 'na', moderatorsSee: true }, NOW);
			const events = eventsOf(await app.request(`${lodestonePath}/events`, { headers: signedIn('u-mod') }));
			await nextPage(events);

			setNewsGeneral('g1', { locale: 'na', moderatorsSee: false }, NOW);
			await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);

			expect(await nextPage(events)).toEqual({ event: 'end', data: JSON.stringify({ reason: 'not-found' }) });
		});
	});
});

/** A server-sent event stream read one event at a time (as automationsApi.test.ts reads them). */
function eventsOf(response: Response) {
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	return {
		async next(): Promise<{ event: string; data: string } | 'closed'> {
			for (;;) {
				const end = buffer.indexOf('\n\n');
				if (end >= 0) {
					const block = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					if (block.startsWith(':')) return { event: 'comment', data: block.slice(1).trim() };
					const event = { event: 'message', data: '' };
					const data: string[] = [];
					for (const line of block.split('\n')) {
						const [field, ...rest] = line.split(': ');
						if (field === 'event') event.event = rest.join(': ');
						if (field === 'data') data.push(rest.join(': '));
					}
					event.data = data.join('\n');
					return event;
				}
				const { value, done } = await reader.read();
				if (done) return 'closed';
				buffer += decoder.decode(value, { stream: true });
			}
		},
		cancel: () => reader.cancel(),
	};
}
