import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { onChange } from '../../src/core/liveUpdates.ts';
import {
	addItem,
	collectionTopic,
	createCollection,
	getCollectionEntries,
	getMembers,
	joinCollection,
	leaveCollection,
	markObtained,
	type Collection,
	type GuildItem,
} from '../../src/collections/storage.ts';
import { setNoticesChannel } from '../../src/settings/storage.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';
import { setRoles } from '../settings/roles.ts';

// A moderator taking a member out of a collection on the collections page
// (decision 0024), `POST /api/servers/:guildId/collections/:collectionId/members/remove`.

const auth: AuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', origin: 'https://dash.example' };
const NOW = 1_000_000;
const { ViewChannel: view, SendMessages: send } = PermissionFlagsBits;

const NOTICES = 'c-notices';
const NO_BOT = 'c-no-bot';
const MOD_ONLY = 'c-mod-only';

beforeEach(() => {
	__resetForTests();
	// Requests here come without CF-Connecting-IP, which the app warns of once.
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

function signedIn(userId: string): { Cookie: string } {
	return { Cookie: `__Host-session=${startSession({ id: userId, username: 'Alex' }, NOW).token}` };
}

function item(c: Collection, name: string): GuildItem {
	const result = addItem(c.guild_id, c.id, { name, category: 'Trials' });
	if (!result.ok) throw new Error(result.error);
	return result.value;
}

/**
 * id-mod-1111 is a moderator by role, id-plain-4444 a member with no right.
 * Bea (place 0, with Kirin and Ixion) and Cy (place 1, with Kirin) have
 * joined the collection; both can view the notices channel, where the bot
 * can post, and neither the channel only moderators see.
 */
function setUp(members: Record<string, boolean | 'timed out' | Error> = {}, sendFails?: Error) {
	const memberList: Record<string, boolean | 'timed out' | Error> = {
		'id-mod-1111': false,
		'id-bea-2222': false,
		'id-cy-3333': false,
		'id-plain-4444': false,
		...members,
	};
	const guild = fakeGuild(
		'g1',
		'Shrimp Hall',
		memberList,
		{ [NOTICES]: 'bot-notices', [NO_BOT]: 'quiet', [MOD_ONLY]: 'mod-only' },
		{
			ownerId: 'id-owner-elsewhere',
			roles: { 'id-mod-1111': ['r-mod'] },
			botCan: { [NOTICES]: [view, send], [MOD_ONLY]: [view, send] },
			memberCan: {
				'id-bea-2222': { [NOTICES]: [view], [NO_BOT]: [view] },
				'id-cy-3333': { [NOTICES]: [view] },
			},
			...(sendFails && { sendFails: { [NOTICES]: sendFails } }),
		},
	);
	setRoles('g1', { moderator: ['r-mod'] });
	setNoticesChannel('g1', NOTICES);
	const created = createCollection('g1', 'FF14 Mounts', NOW);
	if (!created.ok) throw new Error(created.error);
	const c = created.value;
	const kirin = item(c, 'Kirin');
	const ixion = item(c, 'Ixion');
	joinCollection('g1', c.id, 'id-bea-2222', 10);
	joinCollection('g1', c.id, 'id-cy-3333', 20);
	markObtained('g1', kirin.id, 'id-bea-2222', 'id-bea-2222', 11);
	markObtained('g1', ixion.id, 'id-bea-2222', 'id-bea-2222', 11);
	markObtained('g1', kirin.id, 'id-cy-3333', 'id-cy-3333', 21);
	const app = createApp({
		auth,
		client: fakeClient([guild, fakeGuild('g2', 'Other', { 'id-mod-1111': true })]),
		now: () => NOW,
	});
	const sent = guild.channels.cache.get(NOTICES)!.send;
	return { app, guild, memberList, c, kirin, sent };
}

const BEA = { place: 0, joinedAt: 10 };

function takeOut(c: Collection, userId: string, body: unknown, headers: Record<string, string> = {}) {
	return [
		`/api/servers/${c.guild_id}/collections/${c.id}/members/remove`,
		{
			method: 'POST',
			headers: { ...signedIn(userId), origin: auth.origin, 'content-type': 'application/json', ...headers },
			body: typeof body === 'string' ? body : JSON.stringify(body),
		},
	] as const;
}

const memberIds = (c: Collection) => getMembers(c.id).map((member) => member.user_id);

describe('a moderator taking a member out', () => {
	it('takes them out with their entries, and tells them once in the notices channel', async () => {
		const { app, c, sent } = setUp();
		let told = 0;
		const stop = onChange(collectionTopic(c.id), () => told++);

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member: BEA }));
		stop();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ entries: 2, notice: 'sent' });
		expect(memberIds(c)).toEqual(['id-cy-3333']);
		expect(getCollectionEntries(c.id).map((entry) => entry.user_id)).toEqual(['id-cy-3333']);
		expect(told).toBe(1);
		// Pinging Bea alone.
		expect(sent.mock.calls).toEqual([
			[
				{
					content:
						'<@id-bea-2222>, <@id-mod-1111> took you out of **FF14 Mounts** on the dashboard, with your entries (2 items obtained). If that was a mistake, `/collection join`, or Join on the collections page, puts you back, though your entries need adding again.',
					allowedMentions: { users: ['id-bea-2222'] },
				},
			],
		]);
	});

	it('takes out the member the place names, by when they joined', async () => {
		const { app, c, sent } = setUp();

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member: { place: 1, joinedAt: 20 } }));

		expect(await response.json()).toEqual({ entries: 1, notice: 'sent' });
		expect(memberIds(c)).toEqual(['id-bea-2222']);
		expect(sent.mock.calls[0]![0]).toMatchObject({ allowedMentions: { users: ['id-cy-3333'] } });
	});

	// Decision 0023's one exception: no channel reaches them, and the rule would keep their entries for good.
	it.each([
		['with no notices channel set', () => setNoticesChannel('g1', null)],
		['with a notices channel the bot cannot post in', () => setNoticesChannel('g1', NO_BOT)],
		['with the notices channel set as is', () => {}],
	])('takes out a member who left the server without a notice, %s', async (_, arrange) => {
		const { app, memberList, c, sent } = setUp();
		delete memberList['id-bea-2222'];
		arrange();

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member: BEA }));

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ entries: 2, notice: 'left-server' });
		expect(memberIds(c)).toEqual(['id-cy-3333']);
		expect(sent).not.toHaveBeenCalled();
	});

	it('keeps the change when Discord refuses the notice, and says the member was not told', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { app, c, sent } = setUp({}, new Error('Missing Access'));

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member: BEA }));

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ entries: 2, notice: 'refused' });
		expect(memberIds(c)).toEqual(['id-cy-3333']);
		expect(sent).toHaveBeenCalledOnce();
	});

	it('sends no IDs back, nor the channel’s name, which the moderator may not see', async () => {
		const { app, c } = setUp();

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member: BEA }));

		expect(await response.text()).not.toMatch(/id-|bot-notices/);
	});

	type Setup = ReturnType<typeof setUp>;
	// Each refused before anything is written or sent.
	it.each<[string, () => Setup, unknown, number, string]>([
		[
			'no notices channel set',
			() => {
				const setup = setUp();
				setNoticesChannel('g1', null);
				return setup;
			},
			BEA,
			409,
			'no-notices-channel',
		],
		[
			'a notices channel since deleted',
			() => {
				const setup = setUp();
				setNoticesChannel('g1', 'c-deleted');
				return setup;
			},
			BEA,
			409,
			'notices-channel-missing',
		],
		[
			'a notices channel the bot cannot post in',
			() => {
				const setup = setUp();
				setNoticesChannel('g1', NO_BOT);
				return setup;
			},
			BEA,
			409,
			'bot-cannot-post',
		],
		[
			'a member who cannot view the notices channel',
			() => {
				const setup = setUp();
				setNoticesChannel('g1', MOD_ONLY);
				return setup;
			},
			BEA,
			409,
			'member-cannot-see',
		],
		[
			'a member Discord could not be asked about',
			() => {
				vi.spyOn(console, 'error').mockImplementation(() => {});
				return setUp({ 'id-bea-2222': new Error('Service Unavailable') });
			},
			BEA,
			503,
			'unavailable',
		],
		['a place whose member joined at another time', () => setUp(), { place: 0, joinedAt: 20 }, 409, 'members-changed'],
		['a place past the members', () => setUp(), { place: 2, joinedAt: 30 }, 409, 'members-changed'],
		[
			"the moderator's own column",
			() => {
				const setup = setUp();
				joinCollection('g1', setup.c.id, 'id-mod-1111', 30);
				return setup;
			},
			{ place: 2, joinedAt: 30 },
			400,
			'yourself',
		],
	])('refuses a Take out with %s, changing nothing', async (_, arrange, member, status, error) => {
		const { app, c, sent } = arrange();
		const members = getMembers(c.id);
		const entries = getCollectionEntries(c.id);

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member }));

		expect(response.status).toBe(status);
		expect(await response.json()).toEqual({ error });
		expect(getMembers(c.id)).toEqual(members);
		expect(getCollectionEntries(c.id)).toEqual(entries);
		expect(sent).not.toHaveBeenCalled();
	});

	// The checks above wait on Discord, so the members may change meanwhile.
	it.each<[string, (c: Collection) => void, [string, number][]]>([
		['left the collection', (c) => leaveCollection('g1', c.id, 'id-bea-2222'), [['id-cy-3333', 20]]],
		[
			'left and joined again',
			(c) => {
				leaveCollection('g1', c.id, 'id-bea-2222');
				joinCollection('g1', c.id, 'id-bea-2222', 40);
			},
			[
				['id-cy-3333', 20],
				['id-bea-2222', 40],
			],
		],
	])('refuses a member who %s while Discord was asked', async (_, change, expected) => {
		const { app, guild, c, sent } = setUp();
		const fetch = guild.members.fetch.getMockImplementation() as (options: {
			user: string | string[];
		}) => Promise<unknown>;
		guild.members.fetch.mockImplementation((options: { user: string | string[] }) => {
			if (options.user === 'id-bea-2222') change(c);
			return fetch(options);
		});

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member: BEA }));

		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ error: 'members-changed' });
		expect(getMembers(c.id).map(({ user_id, joined_at }) => [user_id, joined_at])).toEqual(expected);
		expect(sent).not.toHaveBeenCalled();
	});

	// Decision 0025: the moderators include the admins.
	it('lets an admin without a moderator role take a member out', async () => {
		const { app, c, sent } = setUp({ 'id-admin-5555': true });

		const response = await app.request(...takeOut(c, 'id-admin-5555', { member: BEA }));

		expect(await response.json()).toEqual({ entries: 2, notice: 'sent' });
		expect(sent).toHaveBeenCalledOnce();
	});

	it('answers 404 to a member with no right, as for any route they lack', async () => {
		const { app, c, sent } = setUp();

		const response = await app.request(...takeOut(c, 'id-plain-4444', { member: BEA }));

		expect(response.status).toBe(404);
		expect(memberIds(c)).toEqual(['id-bea-2222', 'id-cy-3333']);
		expect(sent).not.toHaveBeenCalled();
	});

	// Decision 0012: the guard's answer is kept 30 s; a Take out asks Discord again.
	it('refuses a moderator whose role was taken since the answer the guard kept, and says why', async () => {
		const { app, c } = setUp();
		await app.request(`/api/servers/g1/collections/${c.id}`, { headers: signedIn('id-mod-1111') });
		setRoles('g1', { moderator: [] });

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member: BEA }));

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'not-moderator' });
		expect(memberIds(c)).toEqual(['id-bea-2222', 'id-cy-3333']);
	});

	it('refuses a moderator put in timeout since the answer the guard kept', async () => {
		const { app, memberList, c } = setUp();
		await app.request(`/api/servers/g1/collections/${c.id}`, { headers: signedIn('id-mod-1111') });
		memberList['id-mod-1111'] = 'timed out';

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member: BEA }));

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'timed-out' });
		expect(memberIds(c)).toEqual(['id-bea-2222', 'id-cy-3333']);
	});

	it('answers 404 for a collection in another server, changing nothing', async () => {
		const { app } = setUp();
		const theirs = createCollection('g2', 'Theirs', NOW);
		if (!theirs.ok) throw new Error(theirs.error);
		joinCollection('g2', theirs.value.id, 'id-bea-2222', 10);

		const response = await app.request(
			`/api/servers/g1/collections/${theirs.value.id}/members/remove`,
			takeOut(theirs.value, 'id-mod-1111', { member: BEA })[1],
		);

		expect(response.status).toBe(404);
		expect(memberIds(theirs.value)).toEqual(['id-bea-2222']);
	});

	it.each([
		['without a member', {}],
		['that is not an object', 'null'],
		['with a member that is not an object', { member: 0 }],
		['with a negative place', { member: { place: -1, joinedAt: 10 } }],
		['with a joining time as a string', { member: { place: 0, joinedAt: '10' } }],
	])('answers 400 to a Take out %s, changing nothing', async (_, body) => {
		const { app, c, sent } = setUp();

		const response = await app.request(...takeOut(c, 'id-mod-1111', body));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'invalid' });
		expect(memberIds(c)).toEqual(['id-bea-2222', 'id-cy-3333']);
		expect(sent).not.toHaveBeenCalled();
	});

	it('answers 415 to a body that is not JSON by its content type', async () => {
		const { app, c } = setUp();

		const response = await app.request(...takeOut(c, 'id-mod-1111', { member: BEA }, { 'content-type': 'text/plain' }));

		expect(response.status).toBe(415);
		expect(memberIds(c)).toEqual(['id-bea-2222', 'id-cy-3333']);
	});
});
