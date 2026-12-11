import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { readNoticesChannel, readRoleSettings } from '../../src/dashboard/settingsApi.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests } from '../../src/core/database.ts';
import {
	MAX_ROLES_PER_TIER,
	getServerSettings,
	saveRoleSettings,
	setNoticesChannel,
} from '../../src/settings/storage.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';
import { createCollection } from '../../src/collections/storage.ts';
import { isGuildMasterEnabled } from '../../src/reminders/storage.ts';
import { getRecruitSettings, pauseRecruitFollowUps, setRecruitSettings } from '../../src/ffxiv/recruit/storage.ts';
import { testBridge } from '../minecraft/testBridge.ts';
import type { CommandOverrides, CommandOverridesReader } from '../../src/settings/commandAccess.ts';

const auth: AuthConfig = { clientId: 'client-1', clientSecret: 'secret-1', origin: 'https://dash.example' };
const NOW = 1_000_000;
const path = '/api/servers/g1/settings';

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

function post(userId: string, body: unknown, headers: Record<string, string> = {}): RequestInit {
	return {
		method: 'POST',
		headers: { ...signedIn(userId), origin: auth.origin, 'content-type': 'application/json', ...headers },
		body: typeof body === 'string' ? body : JSON.stringify(body),
	};
}

// g1 is @everyone (its id is the server's), r-bot an integration's role: neither
// may be chosen. Listed highest first. u-owner owns the server, u-administrator
// is an Administrator, u-admin has the admin role, u-mod a moderator role,
// u-manager Manage Server alone, u-plain nothing.
const serverRoles = {
	'r-admin': 'Admins',
	'r-mod': 'Moderators',
	'r-helper': 'Helpers',
	'r-bot': { name: 'Shrimp', managed: true },
	g1: '@everyone',
};
const choices = [
	{ id: 'r-admin', name: 'Admins' },
	{ id: 'r-mod', name: 'Moderators' },
	{ id: 'r-helper', name: 'Helpers' },
];

function settingsApp(
	people: Record<string, boolean | 'manage server' | 'timed out'> = {},
	commandOverrides?: CommandOverridesReader,
) {
	const members = {
		'u-owner': false,
		'u-administrator': true,
		'u-admin': false,
		'u-mod': false,
		'u-manager': 'manage server',
		'u-plain': false,
		...people,
	} as const;
	const guild = fakeGuild(
		'g1',
		'Shrimp Hall',
		members,
		{},
		{
			ownerId: 'u-owner',
			roles: { 'u-admin': ['r-admin'], 'u-mod': ['r-mod'] },
			serverRoles,
		},
	);
	return createApp({
		auth,
		client: fakeClient([guild]),
		now: () => NOW,
		...(commandOverrides && { commandOverrides }),
	});
}

function saveRoles(adminRoleIds: string[], moderatorRoleIds: string[], manageServerIsAdmin = false) {
	const saved = saveRoleSettings('g1', { manageServerIsAdmin, adminRoleIds, moderatorRoleIds });
	if (!saved.ok) throw new Error(saved.error);
}

describe('GET /api/servers/:guildId/settings (decision 0025)', () => {
	beforeEach(() => saveRoles(['r-admin'], ['r-mod']));

	it("gives an admin the settings, the server's roles that may be chosen, the limit, and whether they may change the admins", async () => {
		const owner = await settingsApp().request(path, { headers: signedIn('u-owner') });
		const byRole = await settingsApp().request(path, { headers: signedIn('u-admin') });

		expect(owner.status).toBe(200);
		expect(await owner.json()).toEqual({
			manageServerIsAdmin: false,
			adminRoleIds: ['r-admin'],
			moderatorRoleIds: ['r-mod'],
			choices,
			maxRoles: MAX_ROLES_PER_TIER,
			canChangeAdmins: true,
			isOwner: true,
		});
		expect(await byRole.json()).toMatchObject({ canChangeAdmins: false, isOwner: false });
	});

	it.each(['u-mod', 'u-manager', 'u-plain'])('answers 404 to %s, who is no admin', async (userId) => {
		const response = await settingsApp().request(path, { headers: signedIn(userId) });

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'not-found' });
	});

	it('lists two roles at one position older (lower ID) first, as Discord does', async () => {
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ 'u-owner': false },
			{},
			{
				ownerId: 'u-owner',
				serverRoles: {
					'222222222222222222': { name: 'Newer', position: 3 },
					'111111111111111111': { name: 'Older', position: 3 },
					g1: '@everyone',
				},
			},
		);
		const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW });

		const response = await app.request(path, { headers: signedIn('u-owner') });

		expect(await response.json()).toMatchObject({
			choices: [
				{ id: '111111111111111111', name: 'Older' },
				{ id: '222222222222222222', name: 'Newer' },
			],
		});
	});

	it('leaves out a role the server no longer has', async () => {
		saveRoles(['r-admin', 'r-gone'], ['r-mod']);

		const response = await settingsApp().request(path, { headers: signedIn('u-owner') });

		expect(await response.json()).toMatchObject({ adminRoleIds: ['r-admin'] });
	});
});

describe('POST /api/servers/:guildId/settings (decision 0025)', () => {
	beforeEach(() => saveRoles(['r-admin'], ['r-mod']));

	it('lets the owner set the switch and both tiers, in the order sent, answering with the page', async () => {
		const response = await settingsApp().request(
			path,
			post('u-owner', { manageServerIsAdmin: true, adminRoleIds: ['r-helper', 'r-admin'], moderatorRoleIds: [] }),
		);

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			manageServerIsAdmin: true,
			adminRoleIds: ['r-helper', 'r-admin'],
			moderatorRoleIds: [],
			canChangeAdmins: true,
		});
		expect(getServerSettings('g1')).toMatchObject({
			manageServerIsAdmin: true,
			adminRoleIds: ['r-helper', 'r-admin'],
			moderatorRoleIds: [],
		});
	});

	it('lets an Administrator change the admins too', async () => {
		const response = await settingsApp().request(
			path,
			post('u-administrator', { manageServerIsAdmin: false, adminRoleIds: [], moderatorRoleIds: ['r-mod'] }),
		);

		expect(response.status).toBe(200);
		expect(getServerSettings('g1').adminRoleIds).toEqual([]);
	});

	it('lets an admin by role change the moderators, keeping the admins as they are', async () => {
		const response = await settingsApp().request(
			path,
			post('u-admin', {
				manageServerIsAdmin: false,
				adminRoleIds: ['r-admin'],
				moderatorRoleIds: ['r-helper', 'r-mod'],
			}),
		);

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ canChangeAdmins: false });
		expect(getServerSettings('g1').moderatorRoleIds).toEqual(['r-helper', 'r-mod']);
	});

	it.each([
		[
			'adding an admin role',
			{ manageServerIsAdmin: false, adminRoleIds: ['r-admin', 'r-helper'], moderatorRoleIds: ['r-mod'] },
		],
		['taking one away', { manageServerIsAdmin: false, adminRoleIds: [], moderatorRoleIds: ['r-mod'] }],
		[
			'moving one to the moderators',
			{ manageServerIsAdmin: false, adminRoleIds: [], moderatorRoleIds: ['r-mod', 'r-admin'] },
		],
		['turning Manage Server on', { manageServerIsAdmin: true, adminRoleIds: ['r-admin'], moderatorRoleIds: ['r-mod'] }],
	])('refuses an admin by role %s, changing nothing', async (_change, body) => {
		const response = await settingsApp().request(path, post('u-admin', body));

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'admins-not-yours' });
		expect(getServerSettings('g1')).toMatchObject({
			manageServerIsAdmin: false,
			adminRoleIds: ['r-admin'],
			moderatorRoleIds: ['r-mod'],
		});
	});

	it.each([
		['a role not in the server', { adminRoleIds: ['r-admin'], moderatorRoleIds: ['r-gone'] }, 'unknown-role'],
		['@everyone', { adminRoleIds: ['r-admin'], moderatorRoleIds: ['g1'] }, 'unknown-role'],
		["an integration's role", { adminRoleIds: ['r-bot'], moderatorRoleIds: [] }, 'unknown-role'],
		['a role in both tiers', { adminRoleIds: ['r-admin'], moderatorRoleIds: ['r-admin'] }, 'role-in-both'],
	])('refuses %s, changing nothing', async (_case, roles, error) => {
		const response = await settingsApp().request(path, post('u-owner', { manageServerIsAdmin: false, ...roles }));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error });
		expect(getServerSettings('g1')).toMatchObject({ adminRoleIds: ['r-admin'], moderatorRoleIds: ['r-mod'] });
	});

	it('refuses more roles in a tier than it holds', async () => {
		const extra = Object.fromEntries(Array.from({ length: MAX_ROLES_PER_TIER + 1 }, (_, i) => [`r-x${i}`, `X${i}`]));
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ 'u-owner': false },
			{},
			{
				ownerId: 'u-owner',
				serverRoles: { ...serverRoles, ...extra },
			},
		);
		const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW });

		const response = await app.request(
			path,
			post('u-owner', { manageServerIsAdmin: false, adminRoleIds: [], moderatorRoleIds: Object.keys(extra) }),
		);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'too-many-roles' });
	});

	it.each([
		['not an object', '"roles"'],
		['a switch that is not a boolean', { manageServerIsAdmin: 'yes', adminRoleIds: [], moderatorRoleIds: [] }],
		['a tier missing', { manageServerIsAdmin: false, adminRoleIds: [] }],
		['a role twice in a tier', { manageServerIsAdmin: false, adminRoleIds: [], moderatorRoleIds: ['r-mod', 'r-mod'] }],
	])('refuses %s as invalid', async (_case, body) => {
		const response = await settingsApp().request(path, post('u-owner', body));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'invalid' });
	});

	it('refuses a body that is not JSON, and one far larger than the settings', async () => {
		const body = { manageServerIsAdmin: false, adminRoleIds: [], moderatorRoleIds: [] };
		const text = await settingsApp().request(
			path,
			post('u-owner', JSON.stringify(body), { 'content-type': 'text/plain' }),
		);
		const large = await settingsApp().request(path, post('u-owner', { ...body, padding: 'x'.repeat(4000) }));

		expect(text.status).toBe(415);
		expect(large.status).toBe(413);
		expect(getServerSettings('g1').adminRoleIds).toEqual(['r-admin']);
	});

	it('counts a reordering of the admin roles as a change to the admins', async () => {
		saveRoles(['r-admin', 'r-helper'], ['r-mod']);

		const response = await settingsApp().request(
			path,
			post('u-admin', {
				manageServerIsAdmin: false,
				adminRoleIds: ['r-helper', 'r-admin'],
				moderatorRoleIds: ['r-mod'],
			}),
		);

		expect(response.status).toBe(403);
		expect(getServerSettings('g1').adminRoleIds).toEqual(['r-admin', 'r-helper']);
	});

	it('lets an admin by Manage Server, while the server counts it, change the moderators and not the admins', async () => {
		saveRoles(['r-admin'], ['r-mod'], true);
		const app = settingsApp();

		const moderators = await app.request(
			path,
			post('u-manager', { manageServerIsAdmin: true, adminRoleIds: ['r-admin'], moderatorRoleIds: ['r-helper'] }),
		);
		const admins = await app.request(
			path,
			post('u-manager', { manageServerIsAdmin: true, adminRoleIds: [], moderatorRoleIds: ['r-helper'] }),
		);

		expect(moderators.status).toBe(200);
		expect(admins.status).toBe(403);
		expect(getServerSettings('g1')).toMatchObject({ adminRoleIds: ['r-admin'], moderatorRoleIds: ['r-helper'] });
	});

	it("drops an admin role the server no longer has at any admin's save, as it makes no one an admin", async () => {
		saveRoles(['r-admin', 'r-gone'], ['r-mod']);

		const response = await settingsApp().request(
			path,
			post('u-admin', {
				manageServerIsAdmin: false,
				adminRoleIds: ['r-admin'],
				moderatorRoleIds: ['r-mod', 'r-helper'],
			}),
		);

		expect(response.status).toBe(200);
		expect(getServerSettings('g1').adminRoleIds).toEqual(['r-admin']);
	});

	it('asks Discord afresh whether the sender may change the admins, so one who lost Administrator is refused', async () => {
		const members: Record<string, boolean | 'timed out'> = { 'u-administrator': true };
		// Still an admin by role once Administrator goes, so it's the right to change the admins that's lost.
		const roles = { 'u-administrator': ['r-admin'] };
		const guild = fakeGuild('g1', 'Shrimp Hall', members, {}, { ownerId: 'u-owner', roles, serverRoles });
		const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW });
		expect(await (await app.request(path, { headers: signedIn('u-administrator') })).json()).toMatchObject({
			canChangeAdmins: true,
		});

		members['u-administrator'] = false;
		const response = await app.request(
			path,
			post('u-administrator', {
				manageServerIsAdmin: false,
				adminRoleIds: ['r-admin', 'r-helper'],
				moderatorRoleIds: ['r-mod'],
			}),
		);

		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ error: 'admins-not-yours' });
		expect(getServerSettings('g1').adminRoleIds).toEqual(['r-admin']);
	});

	it('asks Discord afresh before saving, so an admin who lost the role within the 30 s answer is refused', async () => {
		const members: Record<string, boolean | 'timed out'> = { 'u-admin': false };
		const roles: Record<string, string[]> = { 'u-admin': ['r-admin'] };
		const guild = fakeGuild('g1', 'Shrimp Hall', members, {}, { ownerId: 'u-owner', roles, serverRoles });
		const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW });
		expect((await app.request(path, { headers: signedIn('u-admin') })).status).toBe(200);

		roles['u-admin'] = [];
		const response = await app.request(
			path,
			post('u-admin', { manageServerIsAdmin: false, adminRoleIds: ['r-admin'], moderatorRoleIds: [] }),
		);

		expect(response.status).toBe(404);
		expect(getServerSettings('g1').moderatorRoleIds).toEqual(['r-mod']);
	});

	it('makes a member whose role was just made the admin role an admin at their next check', async () => {
		saveRoles([], ['r-mod']);
		const app = settingsApp();
		await app.request(
			path,
			post('u-owner', { manageServerIsAdmin: false, adminRoleIds: ['r-mod'], moderatorRoleIds: [] }),
		);

		// u-mod hasn't been checked before, so this is a fresh answer.
		expect((await app.request('/servers/g1', { headers: signedIn('u-mod') })).status).toBe(200);
	});
});

describe('GET /api/servers/:guildId/settings/command-access (decision 0025)', () => {
	const accessPath = '/api/servers/g1/settings/command-access';
	const role = (id: string, permission: boolean) => ({ id, type: 1, permission });
	// /reminder allows the moderator role, which isn't its tier; /recruit
	// allows it; /collectionadmin denies the admin role.
	const overrides: CommandOverrides = {
		applicationId: 'app-1',
		botName: 'Shrimp',
		commands: ['reminder', 'recruit', 'collectionadmin'].map((name) => ({
			id: `c-${name}`,
			name,
			defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
		})),
		permissions: new Map([
			['c-reminder', [role('r-mod', true)]],
			['c-recruit', [role('r-mod', true)]],
			['c-collectionadmin', [role('r-admin', false)]],
		]),
	};
	const reader = () => vi.fn<CommandOverridesReader>(() => Promise.resolve(overrides));

	beforeEach(() => saveRoles(['r-admin'], ['r-mod']));

	it("gives an admin each admin command's roles of its tier that can't use it, asking Discord once", async () => {
		const read = reader();

		const response = await settingsApp({}, read).request(accessPath, { headers: signedIn('u-admin') });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			botName: 'Shrimp',
			commands: [
				{
					name: 'reminder',
					tier: 'admin',
					registered: true,
					blocked: [{ id: 'r-admin', name: 'Admins', reason: 'not-allowed' }],
					limitedToChannels: false,
				},
				{
					name: 'recruit',
					tier: 'moderator',
					registered: true,
					blocked: [{ id: 'r-admin', name: 'Admins', reason: 'not-allowed' }],
					limitedToChannels: false,
				},
				{
					name: 'collectionadmin',
					tier: 'moderator',
					registered: true,
					blocked: [
						{ id: 'r-admin', name: 'Admins', reason: 'denied' },
						{ id: 'r-mod', name: 'Moderators', reason: 'not-allowed' },
					],
					limitedToChannels: false,
				},
			],
		});
		expect(read).toHaveBeenCalledExactlyOnceWith('g1');
	});

	it("counts @everyone's permissions and a role's own toward the default", async () => {
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ 'u-owner': false },
			{},
			{
				ownerId: 'u-owner',
				serverRoles: {
					'r-admin': { name: 'Admins', permissions: PermissionFlagsBits.ManageGuild },
					'r-mod': 'Moderators',
					g1: { name: '@everyone', permissions: 0n },
				},
			},
		);
		const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW, commandOverrides: reader() });

		const response = await app.request(accessPath, { headers: signedIn('u-owner') });

		const { commands } = (await response.json()) as { commands: { blocked: { id: string }[] }[] };
		expect(commands.map((command) => command.blocked.map((blocked) => blocked.id))).toEqual([
			[],
			[],
			['r-admin', 'r-mod'],
		]);
	});

	it('leaves out a role the server no longer has', async () => {
		saveRoles(['r-admin', 'r-gone'], ['r-mod']);

		const response = await settingsApp({}, reader()).request(accessPath, { headers: signedIn('u-owner') });

		const { commands } = (await response.json()) as { commands: { blocked: { id: string }[] }[] };
		expect(commands[0]?.blocked.map((blocked) => blocked.id)).toEqual(['r-admin']);
	});

	it.each(['u-mod', 'u-manager', 'u-plain'])(
		'answers 404 to %s, who is no admin, asking Discord nothing',
		async (userId) => {
			const read = reader();

			const response = await settingsApp({}, read).request(accessPath, { headers: signedIn(userId) });

			expect(response.status).toBe(404);
			expect(read).not.toHaveBeenCalled();
		},
	);

	it("answers 503 when Discord's command permissions can't be read, or there's no reader", async () => {
		const failed = await settingsApp({}, () => Promise.resolve(null)).request(accessPath, {
			headers: signedIn('u-owner'),
		});
		const none = await settingsApp().request(accessPath, { headers: signedIn('u-owner') });

		expect(failed.status).toBe(503);
		expect(await failed.json()).toEqual({ error: 'unavailable' });
		expect(none.status).toBe(503);
	});
});

describe('readRoleSettings', () => {
	it('reads the switch and both tiers', () => {
		expect(readRoleSettings({ manageServerIsAdmin: true, adminRoleIds: ['1'], moderatorRoleIds: ['2', '3'] })).toEqual({
			manageServerIsAdmin: true,
			adminRoleIds: ['1'],
			moderatorRoleIds: ['2', '3'],
		});
	});

	it.each([
		['null', null],
		[
			'a role id longer than a snowflake',
			{ manageServerIsAdmin: false, adminRoleIds: ['1'.repeat(21)], moderatorRoleIds: [] },
		],
		['an empty role id', { manageServerIsAdmin: false, adminRoleIds: [''], moderatorRoleIds: [] }],
		['a role id that is a number', { manageServerIsAdmin: false, adminRoleIds: [], moderatorRoleIds: [7] }],
	])('refuses %s', (_case, body) => {
		expect(readRoleSettings(body)).toBeNull();
	});
});

// /app's navigation: the pages /servers would link for this viewer.
describe('GET /api/servers/:guildId', () => {
	beforeEach(() => saveRoles(['r-admin'], ['r-mod']));

	const pagesFor = async (userId: string) => {
		const response = await settingsApp().request('/api/servers/g1', { headers: signedIn(userId) });
		expect(response.status).toBe(200);
		return (await response.json()) as { name: string; pages: Record<string, boolean> };
	};

	it("gives the owner every page the server has, and the server's name", async () => {
		createCollection('g1', 'Mounts', NOW);
		testBridge();

		expect(await pagesFor('u-owner')).toEqual({
			name: 'Shrimp Hall',
			pages: {
				settings: true,
				automations: true,
				reminders: true,
				minecraft: true,
				minecraftAccounts: true,
				collections: true,
				collectionSettings: false,
			},
		});
	});

	it("gives an admin by role the admins' pages", async () => {
		expect((await pagesFor('u-admin')).pages).toEqual({
			settings: true,
			automations: true,
			reminders: true,
			minecraft: true,
			minecraftAccounts: false,
			// With none yet, to create the first (B8e).
			collections: true,
			collectionSettings: false,
		});
	});

	it('gives a moderator or plain member only the pages any member has, where the server has them', async () => {
		testBridge();
		const none = {
			settings: false,
			automations: false,
			reminders: false,
			minecraft: false,
			minecraftAccounts: true,
			collections: false,
			collectionSettings: false,
		};

		expect((await pagesFor('u-mod')).pages).toEqual(none);
		expect((await pagesFor('u-plain')).pages).toEqual(none);
	});

	it('answers 404 to someone who is not a member', async () => {
		const response = await settingsApp().request('/api/servers/g1', { headers: signedIn('u-stranger') });

		expect(response.status).toBe(404);
	});
});

describe('the notices channel, /api/servers/:guildId/settings/notices-channel (decisions 0024 and 0025)', () => {
	const noticesPath = '/api/servers/g1/settings/notices-channel';
	const view = PermissionFlagsBits.ViewChannel;
	const send = PermissionFlagsBits.SendMessages;
	const GENERAL = '100000000000000001';
	const BOT_NOTICES = '100000000000000002';
	const MOD_ONLY = '100000000000000003';
	const ANNOUNCEMENTS = '100000000000000004';
	const VOICE = '100000000000000005';
	const NEWS = '100000000000000006';

	// u-admin (an admin by role) can view and send in #general, #bot-notices,
	// #news and the voice channel, only view #announcements, and not view
	// #mod-only; the bot can post everywhere but #bot-notices.
	function noticesApp(roles: Record<string, string[]> = { 'u-admin': ['r-admin'] }) {
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ 'u-owner': false, 'u-administrator': true, 'u-admin': false, 'u-mod': false },
			{
				[GENERAL]: 'general',
				[BOT_NOTICES]: 'bot-notices',
				[MOD_ONLY]: 'mod-only',
				[ANNOUNCEMENTS]: 'announcements',
				[VOICE]: 'Lounge',
				[NEWS]: 'news',
			},
			{
				ownerId: 'u-owner',
				roles: Object.assign(roles, { 'u-mod': ['r-mod'] }),
				serverRoles,
				channelTypes: {
					[ANNOUNCEMENTS]: ChannelType.GuildAnnouncement,
					[NEWS]: ChannelType.GuildAnnouncement,
					[VOICE]: ChannelType.GuildVoice,
				},
				botCan: Object.fromEntries([GENERAL, MOD_ONLY, ANNOUNCEMENTS, VOICE, NEWS].map((id) => [id, [view, send]])),
				memberCan: {
					'u-admin': {
						[GENERAL]: [view, send],
						[BOT_NOTICES]: [view, send],
						[NEWS]: [view, send],
						[VOICE]: [view, send],
						[ANNOUNCEMENTS]: [view],
					},
				},
			},
		);
		saveRoles(['r-admin'], ['r-mod']);
		return { guild, app: createApp({ auth, client: fakeClient([guild]), now: () => NOW }) };
	}

	const adminChoices = [
		{ id: BOT_NOTICES, name: 'bot-notices', botCanPost: false },
		{ id: GENERAL, name: 'general', botCanPost: true },
		{ id: NEWS, name: 'news', botCanPost: true },
	];

	describe('GET', () => {
		it('gives an admin the text and announcement channels they can view and send in, by name, and whether the bot can post in each', async () => {
			const { app } = noticesApp();

			const response = await app.request(noticesPath, { headers: signedIn('u-admin') });

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ current: { state: 'unset' }, choices: adminChoices });
		});

		it('offers the owner and an Administrator every text and announcement channel, as Discord lets them post anywhere', async () => {
			const { app } = noticesApp();
			const everyChannel = [
				{ id: ANNOUNCEMENTS, name: 'announcements', botCanPost: true },
				{ id: BOT_NOTICES, name: 'bot-notices', botCanPost: false },
				{ id: GENERAL, name: 'general', botCanPost: true },
				{ id: MOD_ONLY, name: 'mod-only', botCanPost: true },
				{ id: NEWS, name: 'news', botCanPost: true },
			];

			for (const userId of ['u-owner', 'u-administrator']) {
				const response = await app.request(noticesPath, { headers: signedIn(userId) });
				expect(await response.json()).toMatchObject({ choices: everyChannel });
			}
		});

		it('names the channel set, and whether the bot can post there', async () => {
			const { app } = noticesApp();
			setNoticesChannel('g1', BOT_NOTICES);

			const response = await app.request(noticesPath, { headers: signedIn('u-admin') });

			expect(await response.json()).toMatchObject({
				current: { state: 'set', id: BOT_NOTICES, name: 'bot-notices', botCanPost: false },
			});
		});

		it("doesn't name a channel set that this admin can't view", async () => {
			const { app } = noticesApp();
			setNoticesChannel('g1', MOD_ONLY);

			const response = await app.request(noticesPath, { headers: signedIn('u-admin') });

			// Exactly so: neither its name nor its id is theirs to see.
			expect(await response.json()).toEqual({ current: { state: 'hidden' }, choices: adminChoices });
		});

		it('names a channel set that this admin can view but not send in, though it is not among their choices', async () => {
			const { app } = noticesApp();
			setNoticesChannel('g1', ANNOUNCEMENTS);

			const response = await app.request(noticesPath, { headers: signedIn('u-admin') });

			expect(await response.json()).toEqual({
				current: { state: 'set', id: ANNOUNCEMENTS, name: 'announcements', botCanPost: true },
				choices: adminChoices,
			});
		});

		it('says the channel set is missing once it is deleted, without clearing it', async () => {
			const { app, guild } = noticesApp();
			setNoticesChannel('g1', GENERAL);
			guild.channels.cache.delete(GENERAL);

			const response = await app.request(noticesPath, { headers: signedIn('u-admin') });

			expect(await response.json()).toEqual({
				current: { state: 'missing' },
				choices: adminChoices.filter((choice) => choice.id !== GENERAL),
			});
			expect(getServerSettings('g1').noticesChannelId).toBe(GENERAL);
		});

		it('answers 404 to a moderator, who is no admin', async () => {
			const { app } = noticesApp();

			const response = await app.request(noticesPath, { headers: signedIn('u-mod') });

			expect(response.status).toBe(404);
		});

		it("answers 404 when Discord can't give the admin's permissions, logging why", async () => {
			const { app, guild } = noticesApp();
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			// The guard's fetch answers; the fresh one for the channels fails.
			const answer = guild.members.fetch.getMockImplementation()!;
			guild.members.fetch.mockImplementationOnce(answer).mockRejectedValueOnce(new Error('Discord is down'));

			const response = await app.request(noticesPath, { headers: signedIn('u-admin') });

			expect(response.status).toBe(404);
			expect(error).toHaveBeenCalledWith("Dashboard: couldn't fetch member u-admin in g1:", expect.any(Error));
		});
	});

	describe('POST', () => {
		it('sets a channel the admin can post in, answering with the setting as GET gives it', async () => {
			const { app } = noticesApp();

			const response = await app.request(noticesPath, post('u-admin', { channelId: NEWS }));

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				current: { state: 'set', id: NEWS, name: 'news', botCanPost: true },
				choices: adminChoices,
			});
			expect(getServerSettings('g1').noticesChannelId).toBe(NEWS);
		});

		it("accepts a channel the bot can't post in yet, saying so, as the admin may grant it after", async () => {
			const { app } = noticesApp();

			const response = await app.request(noticesPath, post('u-admin', { channelId: BOT_NOTICES }));

			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({ current: { state: 'set', botCanPost: false } });
		});

		it('clears the channel with null', async () => {
			const { app } = noticesApp();
			setNoticesChannel('g1', GENERAL);

			const response = await app.request(noticesPath, post('u-admin', { channelId: null }));

			expect(await response.json()).toMatchObject({ current: { state: 'unset' } });
			expect(getServerSettings('g1').noticesChannelId).toBeNull();
		});

		it('keeps the roles and the switch as they are', async () => {
			const { app } = noticesApp();
			saveRoles(['r-admin'], ['r-mod'], true);

			await app.request(noticesPath, post('u-admin', { channelId: GENERAL }));

			expect(getServerSettings('g1')).toEqual({
				manageServerIsAdmin: true,
				noticesChannelId: GENERAL,
				adminRoleIds: ['r-admin'],
				moderatorRoleIds: ['r-mod'],
			});
		});

		it.each([
			["one they can't view", MOD_ONLY],
			['one they can view but not send in', ANNOUNCEMENTS],
			['a voice channel', VOICE],
			["one the server doesn't have", '100000000000000099'],
		])('refuses %s, changing nothing', async (_, channelId) => {
			const { app } = noticesApp();
			setNoticesChannel('g1', GENERAL);

			const response = await app.request(noticesPath, post('u-admin', { channelId }));

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'unusable-channel' });
			expect(getServerSettings('g1').noticesChannelId).toBe(GENERAL);
		});

		it('refuses a body that is not the setting, and one that is not JSON', async () => {
			const { app } = noticesApp();

			for (const body of [{}, { channelId: 'general' }, { channelId: 5 }, 'not json']) {
				const response = await app.request(noticesPath, post('u-admin', body));
				expect(response.status).toBe(400);
				expect(await response.json()).toEqual({ error: 'invalid' });
			}
			const form = await app.request(
				noticesPath,
				post('u-admin', `channelId=${GENERAL}`, { 'content-type': 'application/x-www-form-urlencoded' }),
			);
			expect(form.status).toBe(415);
			expect(getServerSettings('g1').noticesChannelId).toBeNull();
		});

		it('asks Discord afresh before saving, so an admin who lost the role within the 30 s answer is refused', async () => {
			const roles: Record<string, string[]> = { 'u-admin': ['r-admin'] };
			const { app } = noticesApp(roles);
			expect((await app.request(noticesPath, { headers: signedIn('u-admin') })).status).toBe(200);

			roles['u-admin'] = [];
			const response = await app.request(noticesPath, post('u-admin', { channelId: GENERAL }));

			expect(response.status).toBe(404);
			expect(getServerSettings('g1').noticesChannelId).toBeNull();
		});
	});
});

describe("the reminders' switch, /api/servers/:guildId/settings/reminders (decision 0030)", () => {
	const remindersPath = '/api/servers/g1/settings/reminders';

	beforeEach(() => saveRoles(['r-admin'], ['r-mod']));

	function remindersApp(roles: Record<string, string[]> = { 'u-admin': ['r-admin'], 'u-mod': ['r-mod'] }) {
		const refreshReminderStatus = vi.fn<(guildId: string) => Promise<void>>(() => Promise.resolve());
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ 'u-owner': false, 'u-admin': false, 'u-mod': false },
			{},
			{ ownerId: 'u-owner', roles, serverRoles },
		);
		const app = createApp({ auth, client: fakeClient([guild]), now: () => NOW, refreshReminderStatus });
		return { app, refreshReminderStatus };
	}

	it('gives an admin whether the reminders are on, which they are until switched off', async () => {
		const { app } = remindersApp();

		const response = await app.request(remindersPath, { headers: signedIn('u-admin') });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ enabled: true });
	});

	it('answers 404 to a moderator, who is no admin, on either route', async () => {
		const { app } = remindersApp();

		expect((await app.request(remindersPath, { headers: signedIn('u-mod') })).status).toBe(404);
		expect((await app.request(remindersPath, post('u-mod', { enabled: false }))).status).toBe(404);
		expect(isGuildMasterEnabled('g1')).toBe(true);
	});

	it("switches them, as /reminder master does, and rebuilds the server's status embed", async () => {
		const { app, refreshReminderStatus } = remindersApp();

		const off = await app.request(remindersPath, post('u-admin', { enabled: false }));

		expect(off.status).toBe(200);
		expect(await off.json()).toEqual({ enabled: false });
		expect(isGuildMasterEnabled('g1')).toBe(false);
		expect(refreshReminderStatus).toHaveBeenCalledWith('g1');
		expect(await (await app.request(remindersPath, { headers: signedIn('u-admin') })).json()).toEqual({
			enabled: false,
		});

		await app.request(remindersPath, post('u-admin', { enabled: true }));
		expect(isGuildMasterEnabled('g1')).toBe(true);
	});

	it('logs a refresh that failed, the switch saved', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { app, refreshReminderStatus } = remindersApp();
		refreshReminderStatus.mockRejectedValueOnce(new Error('Discord down'));

		const response = await app.request(remindersPath, post('u-admin', { enabled: false }));
		await Promise.resolve();

		expect(response.status).toBe(200);
		expect(isGuildMasterEnabled('g1')).toBe(false);
		expect(error).toHaveBeenCalledWith("Couldn't refresh the reminder status of server g1:", expect.any(Error));
	});

	it('refuses a body that is not the switch, and one that is not JSON', async () => {
		const { app } = remindersApp();

		for (const body of [{}, { enabled: 'off' }, 'not json']) {
			const response = await app.request(remindersPath, post('u-admin', body));
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'invalid' });
		}
		const form = await app.request(
			remindersPath,
			post('u-admin', 'enabled=false', { 'content-type': 'application/x-www-form-urlencoded' }),
		);
		expect(form.status).toBe(415);
		expect(isGuildMasterEnabled('g1')).toBe(true);
	});

	it('asks Discord afresh before saving, so an admin who lost the role within the 30 s answer is refused', async () => {
		const roles: Record<string, string[]> = { 'u-admin': ['r-admin'] };
		const { app, refreshReminderStatus } = remindersApp(roles);
		expect((await app.request(remindersPath, { headers: signedIn('u-admin') })).status).toBe(200);

		roles['u-admin'] = [];
		const response = await app.request(remindersPath, post('u-admin', { enabled: false }));

		expect(response.status).toBe(404);
		expect(isGuildMasterEnabled('g1')).toBe(true);
		expect(refreshReminderStatus).not.toHaveBeenCalled();
	});
});

describe('trial member follow-ups, /api/servers/:guildId/settings/follow-ups (decision 0030)', () => {
	const followUpsPath = '/api/servers/g1/settings/follow-ups';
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

	beforeEach(() => saveRoles(['r-admin'], ['r-mod']));

	// u-admin can post in #recruits and #news (an announcement channel), only
	// view #mod-only, and post with Mention Everyone in #staff. Officers allow
	// anyone to mention them; Quiet doesn't. The bot can post in #recruits only.
	function followUpsApp(roles: Record<string, string[]> = { 'u-admin': ['r-admin'], 'u-mod': ['r-mod'] }) {
		const guild = fakeGuild(
			'g1',
			'Shrimp Hall',
			{ 'u-owner': false, 'u-admin': false, 'u-mod': false },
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
				memberCan: {
					'u-admin': {
						[RECRUITS]: [view, send],
						[MOD_ONLY]: [view],
						[NEWS]: [view, send],
						[STAFF]: [view, send, mentionEveryone],
					},
				},
			},
		);
		return createApp({ auth, client: fakeClient([guild]), now: () => NOW });
	}

	const change = (channelId: string, pingRoleId: string | null = null, followUpDays = 30) => ({
		channelId,
		pingRoleId,
		followUpDays,
	});

	it("gives an admin the follow-ups unset, the text channels they can post in, and the server's roles", async () => {
		const response = await followUpsApp().request(followUpsPath, { headers: signedIn('u-admin') });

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

	it('answers 404 to a moderator, who is no admin, on either route', async () => {
		const app = followUpsApp();

		expect((await app.request(followUpsPath, { headers: signedIn('u-mod') })).status).toBe(404);
		expect((await app.request(followUpsPath, post('u-mod', change(RECRUITS)))).status).toBe(404);
		expect(getRecruitSettings('g1')).toBeUndefined();
	});

	it('saves the channel, role and days, as /recruit config does, answering as GET', async () => {
		const response = await followUpsApp().request(followUpsPath, post('u-admin', change(RECRUITS, OFFICERS, 14)));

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
		expect(await (await app.request(followUpsPath, { headers: signedIn('u-admin') })).json()).toMatchObject({
			paused: true,
		});

		const response = await app.request(followUpsPath, post('u-admin', change(RECRUITS)));

		expect(await response.json()).toMatchObject({ paused: false });
		expect(getRecruitSettings('g1')?.enabled).toBe(1);
	});

	it('takes a role no one may mention from an admin with Mention Everyone in the channel, and none', async () => {
		const app = followUpsApp();

		expect((await app.request(followUpsPath, post('u-admin', change(STAFF, QUIET)))).status).toBe(200);
		expect(getRecruitSettings('g1')?.ping_role_id).toBe(QUIET);
		expect((await app.request(followUpsPath, post('u-admin', change(STAFF, null)))).status).toBe(200);
		expect(getRecruitSettings('g1')?.ping_role_id).toBeNull();
	});

	it('lets an admin without Mention Everyone change the days under a role someone with it chose, not move it', async () => {
		setRecruitSettings('g1', { channelId: RECRUITS, pingRoleId: QUIET });
		const app = followUpsApp();

		const days = await app.request(followUpsPath, post('u-admin', change(RECRUITS, QUIET, 14)));
		expect(days.status).toBe(200);
		expect(getRecruitSettings('g1')).toMatchObject({ ping_role_id: QUIET, follow_up_days: 14 });

		// #recruits is the only channel the bot may post in, so moving there from #staff
		// is checked again; the admin can't ping Quiet there.
		setRecruitSettings('g1', { channelId: STAFF });
		const moved = await app.request(followUpsPath, post('u-admin', change(RECRUITS, QUIET, 14)));
		expect(moved.status).toBe(400);
		expect(await moved.json()).toEqual({ error: 'role-not-pingable' });
	});

	it("says the bot's pings may not reach a role no one may mention, as it lacks Mention Everyone", async () => {
		setRecruitSettings('g1', { channelId: RECRUITS, pingRoleId: QUIET });

		const response = await followUpsApp().request(followUpsPath, { headers: signedIn('u-admin') });

		expect(await response.json()).toMatchObject({ pingRoleId: QUIET, pingRoleExists: true, botCanPing: false });
	});

	it.each([
		["a channel they can't send in", change(MOD_ONLY), 'unusable-channel'],
		["an announcement channel, which the command doesn't take", change(NEWS), 'unusable-channel'],
		["a channel the server doesn't have", change('200000000000000099'), 'unusable-channel'],
		["a role the server doesn't have", change(RECRUITS, '300000000000000099'), 'unknown-role'],
		['a role no one may mention, without Mention Everyone there', change(RECRUITS, QUIET), 'role-not-pingable'],
	])('refuses %s, saving nothing', async (_, sent, error) => {
		const response = await followUpsApp().request(followUpsPath, post('u-admin', sent));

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
			const response = await app.request(followUpsPath, post('u-admin', body));
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ error: 'invalid' });
		}
		const form = await app.request(
			followUpsPath,
			post('u-admin', `channelId=${RECRUITS}`, { 'content-type': 'application/x-www-form-urlencoded' }),
		);
		expect(form.status).toBe(415);
		expect(getRecruitSettings('g1')).toBeUndefined();
	});

	it("doesn't name a channel set that the admin can't see, says a deleted one is missing, and a deleted role", async () => {
		const app = followUpsApp();
		setRecruitSettings('g1', { channelId: SECRET, pingRoleId: '300000000000000099' });

		const hidden = await app.request(followUpsPath, { headers: signedIn('u-admin') });
		expect(await hidden.json()).toMatchObject({ channel: { state: 'hidden' } });

		setRecruitSettings('g1', { channelId: '200000000000000099' });
		const gone = await app.request(followUpsPath, { headers: signedIn('u-admin') });

		expect(await gone.json()).toMatchObject({
			channel: { state: 'missing' },
			pingRoleId: '300000000000000099',
			pingRoleExists: false,
			botCanPing: false,
		});
	});

	it('asks Discord afresh before saving, so an admin who lost the role within the 30 s answer is refused', async () => {
		const roles: Record<string, string[]> = { 'u-admin': ['r-admin'] };
		const app = followUpsApp(roles);
		expect((await app.request(followUpsPath, { headers: signedIn('u-admin') })).status).toBe(200);

		roles['u-admin'] = [];
		const response = await app.request(followUpsPath, post('u-admin', change(RECRUITS)));

		expect(response.status).toBe(404);
		expect(getRecruitSettings('g1')).toBeUndefined();
	});
});

describe('readNoticesChannel', () => {
	it('reads a channel id, or null for none', () => {
		expect(readNoticesChannel({ channelId: '100000000000000001' })).toEqual({ channelId: '100000000000000001' });
		expect(readNoticesChannel({ channelId: null })).toEqual({ channelId: null });
	});

	it.each([null, 'x', {}, { channelId: '' }, { channelId: '123' }, { channelId: '1'.repeat(21) }, { channelId: 1 }])(
		'reads %j as nothing',
		(body) => {
			expect(readNoticesChannel(body)).toBeNull();
		},
	);
});
