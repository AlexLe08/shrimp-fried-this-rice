import { PermissionFlagsBits } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/dashboard/app.ts';
import type { AuthConfig } from '../../src/dashboard/auth.ts';
import { readRoleSettings } from '../../src/dashboard/settingsApi.ts';
import { startSession } from '../../src/dashboard/sessions.ts';
import { __resetForTests } from '../../src/core/database.ts';
import { MAX_ROLES_PER_TIER, getServerSettings, saveRoleSettings } from '../../src/settings/storage.ts';
import { fakeClient, fakeGuild } from './fakeGuilds.ts';
import { createCollection } from '../../src/collections/storage.ts';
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
		});
		expect(await byRole.json()).toMatchObject({ canChangeAdmins: false });
	});

	it.each(['u-mod', 'u-manager', 'u-plain'])('answers 404 to %s, who is no admin', async (userId) => {
		const response = await settingsApp().request(path, { headers: signedIn(userId) });

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'not-found' });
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
				reminders: true,
				minecraft: true,
				minecraftAccounts: true,
				collections: true,
				collectionSettings: true,
			},
		});
	});

	it("gives an admin by role the admins' pages, not the owner's", async () => {
		expect((await pagesFor('u-admin')).pages).toEqual({
			settings: true,
			reminders: true,
			minecraft: true,
			minecraftAccounts: false,
			collections: false,
			collectionSettings: false,
		});
	});

	it('gives a moderator or plain member only the pages any member has, where the server has them', async () => {
		testBridge();
		const none = {
			settings: false,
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
