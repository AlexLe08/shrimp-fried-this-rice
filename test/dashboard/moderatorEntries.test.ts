import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { onChange } from '../../src/core/liveUpdates.ts';
import {
	addItem,
	collectionTopic,
	createCollection,
	deleteItem,
	getCollectionEntries,
	getMembers,
	joinCollection,
	leaveCollection,
	markObtained,
	type Collection,
	type GuildItem,
} from '../../src/collections/storage.ts';
import { setNoticesChannel } from '../../src/settings/storage.ts';
import { fakeClient, fakeGuild, type FakeGuildPeople } from './fakeGuilds.ts';
import { setRoles } from '../settings/roles.ts';

// A moderator's Save of another member's entries on the collections page
// (decision 0024), `POST /api/servers/:guildId/collections/:collectionId/members/entries`.

const auth: AuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', origin: 'https://dash.example' };
const NOW = 1_000_000;
const { ViewChannel: view, SendMessages: send } = PermissionFlagsBits;

const NOTICES = 'c-notices';
const NO_BOT = 'c-no-bot';
const MOD_ONLY = 'c-mod-only';
const VOICE = 'c-voice';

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
 * Bea (place 0) and Cy (place 1) have joined the collection; both can view
 * the notices channel, where the bot can post, and neither the channel only
 * moderators see.
 */
function setUp(members: Record<string, boolean | 'timed out' | Error> = {}, people: FakeGuildPeople = {}) {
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
		{ [NOTICES]: 'bot-notices', [NO_BOT]: 'quiet', [MOD_ONLY]: 'mod-only', [VOICE]: 'Lounge' },
		{
			ownerId: 'id-owner-elsewhere',
			roles: { 'id-mod-1111': ['r-mod'] },
			channelTypes: { [VOICE]: ChannelType.GuildVoice },
			botCan: { [NOTICES]: [view, send], [MOD_ONLY]: [view, send], [VOICE]: [view, send] },
			memberCan: {
				'id-bea-2222': { [NOTICES]: [view], [NO_BOT]: [view], [VOICE]: [view] },
				'id-cy-3333': { [NOTICES]: [view] },
			},
			...people,
		},
	);
	setRoles('g1', { moderator: ['r-mod'] });
	setNoticesChannel('g1', NOTICES);
	const created = createCollection('g1', 'FF14 Mounts', NOW);
	if (!created.ok) throw new Error(created.error);
	const c = created.value;
	const kirin = item(c, 'Kirin');
	const ixion = item(c, 'Ixion');
	const fox = item(c, 'Fox');
	joinCollection('g1', c.id, 'id-bea-2222', 10);
	joinCollection('g1', c.id, 'id-cy-3333', 20);
	const app = createApp({
		auth,
		client: fakeClient([guild, fakeGuild('g2', 'Other', { 'id-mod-1111': true })]),
		now: () => NOW,
	});
	const sent = guild.channels.cache.get(NOTICES)!.send;
	return { app, guild, memberList, c, kirin, ixion, fox, sent };
}

const BEA = { place: 0, joinedAt: 10 };

function save(c: Collection, userId: string, body: unknown, headers: Record<string, string> = {}) {
	return [
		`/api/servers/${c.guild_id}/collections/${c.id}/members/entries`,
		{
			method: 'POST',
			headers: { ...signedIn(userId), origin: auth.origin, 'content-type': 'application/json', ...headers },
			body: typeof body === 'string' ? body : JSON.stringify(body),
		},
	] as const;
}

describe('a moderator saving a member’s entries', () => {
	it('applies the batch, recording the moderator, and tells the member once in the notices channel', async () => {
		const { app, c, kirin, ixion, fox, sent } = setUp();
		markObtained('g1', fox.id, 'id-bea-2222', 'id-bea-2222', 1);
		let told = 0;
		const stop = onChange(collectionTopic(c.id), () => told++);

		const response = await app.request(
			...save(c, 'id-mod-1111', { member: BEA, obtained: [ixion.id, kirin.id], missing: [fox.id] }),
		);
		stop();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ changed: 3, skipped: 0, told: true });
		expect(getCollectionEntries(c.id)).toEqual([
			{ item_id: kirin.id, user_id: 'id-bea-2222', obtained_at: NOW, updated_by: 'id-mod-1111' },
			{ item_id: ixion.id, user_id: 'id-bea-2222', obtained_at: NOW, updated_by: 'id-mod-1111' },
		]);
		expect(told).toBe(1);
		// Pinging Bea alone, the items in the collection's order.
		expect(sent.mock.calls).toEqual([
			[
				{
					content: [
						'<@id-bea-2222>, <@id-mod-1111> changed your entries in **FF14 Mounts** on the dashboard.',
						'Marked as obtained: **Kirin**, **Ixion**',
						'Marked as not obtained: **Fox**',
						"If any is wrong, `/collection remove` undoes one you don't have, and `/collection add` marks one you have, or tick it yourself on the collections page.",
					].join('\n'),
					allowedMentions: { users: ['id-bea-2222'] },
				},
			],
		]);
	});

	it('changes only the member the place names, and counts items no longer in the collection', async () => {
		const { app, c, kirin, ixion, sent } = setUp();
		deleteItem('g1', ixion.id);

		const response = await app.request(
			...save(c, 'id-mod-1111', { member: { place: 1, joinedAt: 20 }, obtained: [kirin.id, ixion.id], missing: [] }),
		);

		expect(await response.json()).toEqual({ changed: 1, skipped: 1, told: true });
		expect(getCollectionEntries(c.id)).toEqual([
			{ item_id: kirin.id, user_id: 'id-cy-3333', obtained_at: NOW, updated_by: 'id-mod-1111' },
		]);
		expect(sent.mock.calls[0]![0].content).toContain('Marked as obtained: **Kirin**\n');
		expect(sent.mock.calls[0]![0].content).not.toContain('Ixion');
	});

	it('writes and posts nothing for a batch that changes nothing, and says so', async () => {
		const { app, c, kirin, fox, sent } = setUp();
		markObtained('g1', kirin.id, 'id-bea-2222', 'id-bea-2222', 1);
		let told = 0;
		const stop = onChange(collectionTopic(c.id), () => told++);

		const response = await app.request(
			...save(c, 'id-mod-1111', { member: BEA, obtained: [kirin.id], missing: [fox.id] }),
		);
		stop();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ changed: 0, skipped: 0, told: false });
		expect(getCollectionEntries(c.id)).toEqual([
			{ item_id: kirin.id, user_id: 'id-bea-2222', obtained_at: 1, updated_by: 'id-bea-2222' },
		]);
		expect(told).toBe(0);
		expect(sent).not.toHaveBeenCalled();
	});

	// Decisions 0023 and 0024: the change stands, and the page asks the moderator to tell them.
	it('keeps the change when Discord refuses the notice, and says the member was not told', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { app, c, kirin } = setUp({}, { sendFails: { [NOTICES]: new Error('Missing Access') } });

		const response = await app.request(...save(c, 'id-mod-1111', { member: BEA, obtained: [kirin.id], missing: [] }));

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ changed: 1, skipped: 0, told: false });
		expect(getCollectionEntries(c.id)).toHaveLength(1);
		expect(error).toHaveBeenCalledOnce();
	});

	it('sends no IDs back, nor the channel’s name, which the moderator may not see', async () => {
		const { app, c, kirin } = setUp();

		const response = await app.request(...save(c, 'id-mod-1111', { member: BEA, obtained: [kirin.id], missing: [] }));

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
			'a notices channel that is no longer a text channel',
			() => {
				const setup = setUp();
				setNoticesChannel('g1', VOICE);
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
			'a member who left the server',
			() => {
				const setup = setUp();
				delete setup.memberList['id-bea-2222'];
				return setup;
			},
			BEA,
			409,
			'member-left',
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
	])('refuses a Save with %s, changing nothing', async (_, arrange, member, status, error) => {
		const { app, c, kirin, sent } = arrange();
		const before = getMembers(c.id);

		const response = await app.request(...save(c, 'id-mod-1111', { member, obtained: [kirin.id], missing: [] }));

		expect(response.status).toBe(status);
		expect(await response.json()).toEqual({ error });
		expect(getCollectionEntries(c.id)).toEqual([]);
		expect(getMembers(c.id)).toEqual(before);
		expect(sent).not.toHaveBeenCalled();
	});

	// The checks above wait on Discord, so the members may change meanwhile.
	it('refuses a member who left the collection while Discord was asked, joining no one', async () => {
		const { app, guild, c, kirin, sent } = setUp();
		const fetch = guild.members.fetch.getMockImplementation() as (options: {
			user: string | string[];
		}) => Promise<unknown>;
		guild.members.fetch.mockImplementation((options: { user: string | string[] }) => {
			if (options.user === 'id-bea-2222') leaveCollection('g1', c.id, 'id-bea-2222');
			return fetch(options);
		});

		const response = await app.request(...save(c, 'id-mod-1111', { member: BEA, obtained: [kirin.id], missing: [] }));

		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ error: 'members-changed' });
		expect(getMembers(c.id).map((member) => member.user_id)).toEqual(['id-cy-3333']);
		expect(getCollectionEntries(c.id)).toEqual([]);
		expect(sent).not.toHaveBeenCalled();
	});

	// Decision 0025: the moderators include the admins.
	it('lets an admin without a moderator role Save', async () => {
		const { app, c, kirin, sent } = setUp({ 'id-admin-5555': true });

		const response = await app.request(...save(c, 'id-admin-5555', { member: BEA, obtained: [kirin.id], missing: [] }));

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ changed: 1, skipped: 0, told: true });
		expect(sent).toHaveBeenCalledOnce();
	});

	// Decision 0012: the guard's answer is kept 30 s; a Save asks Discord again.
	it('refuses a moderator whose role was taken since the answer the guard kept, and says why', async () => {
		const { app, c, kirin } = setUp();
		await app.request(`/api/servers/g1/collections/${c.id}`, { headers: signedIn('id-mod-1111') });
		setRoles('g1', { moderator: [] });

		const response = await app.request(...save(c, 'id-mod-1111', { member: BEA, obtained: [kirin.id], missing: [] }));

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'not-moderator' });
		expect(getCollectionEntries(c.id)).toEqual([]);
	});

	it('refuses a moderator put in timeout since the answer the guard kept', async () => {
		const { app, memberList, c, kirin } = setUp();
		await app.request(`/api/servers/g1/collections/${c.id}`, { headers: signedIn('id-mod-1111') });
		memberList['id-mod-1111'] = 'timed out';

		const response = await app.request(...save(c, 'id-mod-1111', { member: BEA, obtained: [kirin.id], missing: [] }));

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'timed-out' });
		expect(getCollectionEntries(c.id)).toEqual([]);
	});

	it('answers 404 for a collection in another server, writing nothing', async () => {
		const { app, kirin } = setUp();
		const theirs = createCollection('g2', 'Theirs', NOW);
		if (!theirs.ok) throw new Error(theirs.error);
		joinCollection('g2', theirs.value.id, 'id-bea-2222', 10);

		const response = await app.request(
			`/api/servers/g1/collections/${theirs.value.id}/members/entries`,
			save(theirs.value, 'id-mod-1111', { member: BEA, obtained: [kirin.id], missing: [] })[1],
		);

		expect(response.status).toBe(404);
		expect(getCollectionEntries(theirs.value.id)).toEqual([]);
	});

	it.each([
		['without a member', { obtained: [1], missing: [] }],
		['with a member that is not an object', { member: 0, obtained: [1], missing: [] }],
		['with a negative place', { member: { place: -1, joinedAt: 10 }, obtained: [1], missing: [] }],
		['with a place that is not an integer', { member: { place: 0.5, joinedAt: 10 }, obtained: [1], missing: [] }],
		['with a joining time as a string', { member: { place: 0, joinedAt: '10' }, obtained: [1], missing: [] }],
		['with no changes', { member: BEA, obtained: [], missing: [] }],
		['with an id in both lists', { member: BEA, obtained: [1], missing: [1] }],
	])('answers 400 to a Save %s, writing nothing', async (_, body) => {
		const { app, c, sent } = setUp();

		const response = await app.request(...save(c, 'id-mod-1111', body));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'invalid' });
		expect(getCollectionEntries(c.id)).toEqual([]);
		expect(sent).not.toHaveBeenCalled();
	});

	it('answers 415 to a body that is not JSON by its content type', async () => {
		const { app, c, kirin } = setUp();

		const response = await app.request(
			...save(c, 'id-mod-1111', { member: BEA, obtained: [kirin.id], missing: [] }, { 'content-type': 'text/plain' }),
		);

		expect(response.status).toBe(415);
	});
});

describe("a moderator's view of the page", () => {
	it('tells a moderator they may edit, with when each member joined and usernames; a plain member none of it', async () => {
		const { app, c } = setUp();

		const moderator = (await (
			await app.request(`/api/servers/g1/collections/${c.id}`, { headers: signedIn('id-mod-1111') })
		).json()) as { page: { members: { username?: string }[] } };
		const plain = await (
			await app.request(`/api/servers/g1/collections/${c.id}`, { headers: signedIn('id-plain-4444') })
		).json();

		// A moderator by role isn't an admin, who edits the catalog (B8e).
		expect(moderator).toMatchObject({ you: null, canModerate: true, joinedAt: [10, 20], canAdmin: false });
		// Usernames follow the tiers since decision 0029, so the moderator's page has them.
		expect(moderator.page.members.every((member) => typeof member.username === 'string')).toBe(true);
		const withoutUsernames = moderator.page.members.map((member) => {
			const copy = { ...member };
			delete copy.username;
			return copy;
		});
		expect(plain).toEqual({
			you: null,
			canModerate: false,
			canAdmin: false,
			page: { ...moderator.page, members: withoutUsernames },
		});
	});
});
