import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApplicationCommandPermissionType, PermissionFlagsBits } from 'discord.js';
import { loadCommands } from '../../src/core/loadCommands.ts';
import {
	ADMIN_COMMANDS,
	commandAccessIn,
	commandOverridesReader,
	roleMayUse,
	type CommandAccessClient,
	type CommandOverrides,
	type CommandPermission,
} from '../../src/settings/commandAccess.ts';

const GUILD = '1000';
// "All Channels" is the server's id minus one (decision 0025's probes).
const ALL_CHANNELS = '999';
const APP = 'app-1';
const { ManageGuild, Administrator, SendMessages } = PermissionFlagsBits;

afterEach(() => {
	vi.restoreAllMocks();
});

const role = (id: string, permission: boolean): CommandPermission => ({
	id,
	type: ApplicationCommandPermissionType.Role,
	permission,
});
const channel = (id: string, permission: boolean): CommandPermission => ({
	id,
	type: ApplicationCommandPermissionType.Channel,
	permission,
});
const user = (id: string, permission: boolean): CommandPermission => ({
	id,
	type: ApplicationCommandPermissionType.User,
	permission,
});

const mods = { id: 'r-mod', permissions: 0n };
const managers = { id: 'r-manager', permissions: ManageGuild };
const asCommand = (
	own: CommandPermission[] = [],
	app: CommandPermission[] = [],
	defaultPermissions: bigint | null = ManageGuild,
) => ({ own, app, default: defaultPermissions });

// Discord's flowchart for command permissions (discord-api-docs'
// images/new-permissions-flowchart.svg), at the server level, for a member
// holding one role and @everyone.
describe('roleMayUse', () => {
	it('with no entries, follows the default permission: the role, or @everyone, must have it', () => {
		expect(roleMayUse(mods, 0n, GUILD, asCommand())).toBe('not-allowed');
		expect(roleMayUse(managers, 0n, GUILD, asCommand())).toBe(true);
		expect(roleMayUse(mods, ManageGuild, GUILD, asCommand())).toBe(true);
		expect(roleMayUse(mods, 0n, GUILD, asCommand([], [], ManageGuild | SendMessages))).toBe('not-allowed');
	});

	it('lets everyone in with no default, and no one with a default of 0', () => {
		expect(roleMayUse(mods, 0n, GUILD, asCommand([], [], null))).toBe(true);
		expect(roleMayUse(managers, 0n, GUILD, asCommand([], [], 0n))).toBe('not-allowed');
	});

	it("lets an Administrator role in whatever the entries say, as Discord's docs say", () => {
		const admins = { id: 'r-admin', permissions: Administrator };

		expect(roleMayUse(admins, 0n, GUILD, asCommand([role('r-admin', false), role(GUILD, false)], [], 0n))).toBe(true);
		expect(roleMayUse(mods, Administrator, GUILD, asCommand([role('r-mod', false)]))).toBe(true);
	});

	it("decides by the command's own entry for the role, past the default and @everyone's entry", () => {
		expect(roleMayUse(mods, 0n, GUILD, asCommand([role('r-mod', true), role(GUILD, false)]))).toBe(true);
		expect(roleMayUse(managers, 0n, GUILD, asCommand([role('r-manager', false), role(GUILD, true)]))).toBe('denied');
	});

	it("else by the command's own @everyone entry, before anything set for the bot as a whole", () => {
		expect(roleMayUse(mods, 0n, GUILD, asCommand([role(GUILD, true)], [role('r-mod', false)]))).toBe(true);
		expect(roleMayUse(managers, 0n, GUILD, asCommand([role(GUILD, false)]))).toBe('denied');
	});

	it("refuses a role the bot as a whole denies, the role's entry before @everyone's", () => {
		expect(roleMayUse(managers, 0n, GUILD, asCommand([], [role('r-manager', false)]))).toBe('denied');
		expect(roleMayUse(managers, 0n, GUILD, asCommand([], [role(GUILD, false)]))).toBe('denied');
		expect(roleMayUse(managers, 0n, GUILD, asCommand([], [role('r-manager', true), role(GUILD, false)]))).toBe(true);
	});

	it('still asks for the default permission of a role the bot as a whole allows', () => {
		expect(roleMayUse(mods, 0n, GUILD, asCommand([], [role('r-mod', true)]))).toBe('not-allowed');
		expect(roleMayUse(mods, 0n, GUILD, asCommand([], [role(GUILD, true)]))).toBe('not-allowed');
		expect(roleMayUse(managers, 0n, GUILD, asCommand([], [role('r-manager', true)]))).toBe(true);
	});

	it("ignores other roles', members' and channels' entries", () => {
		const others = [role('r-other', true), user('r-mod', true), channel('r-mod', true)];

		expect(roleMayUse(mods, 0n, GUILD, asCommand(others, others))).toBe('not-allowed');
	});
});

function overrides(
	permissions: Record<string, CommandPermission[]> = {},
	commands = ['reminder', 'recruit', 'collectionadmin'],
): CommandOverrides {
	return {
		applicationId: APP,
		botName: 'Shrimp',
		commands: commands.map((name) => ({ id: `c-${name}`, name, defaultMemberPermissions: ManageGuild })),
		permissions: new Map(Object.entries(permissions)),
	};
}

const tiers = {
	admin: [{ id: 'r-admin', name: 'Admins', permissions: 0n }],
	moderator: [
		{ id: 'r-mod', name: 'Moderators', permissions: 0n },
		{ id: 'r-manager', name: 'Managers', permissions: ManageGuild },
	],
};

describe('commandAccessIn (decision 0025)', () => {
	it('checks /reminder against the admin roles, and /recruit and /collectionadmin against the admin and moderator roles', () => {
		const access = commandAccessIn(GUILD, overrides({ 'c-recruit': [role('r-mod', true)] }), 0n, tiers);

		expect(access).toEqual([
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
					{ id: 'r-admin', name: 'Admins', reason: 'not-allowed' },
					{ id: 'r-mod', name: 'Moderators', reason: 'not-allowed' },
				],
				limitedToChannels: false,
			},
		]);
	});

	it("reads the entries set for the bot as a whole by the application's id", () => {
		const [reminder] = commandAccessIn(GUILD, overrides({ [APP]: [role('r-admin', false)] }), ManageGuild, tiers);

		expect(reminder?.blocked).toEqual([{ id: 'r-admin', name: 'Admins', reason: 'denied' }]);
	});

	it('says a command Discord does not have is not registered, rather than judging it', () => {
		const access = commandAccessIn(GUILD, overrides({}, ['reminder', 'recruit']), 0n, tiers);

		expect(access[2]).toEqual({
			name: 'collectionadmin',
			tier: 'moderator',
			registered: false,
			blocked: [],
			limitedToChannels: false,
		});
	});

	it('says when a channel entry turns the command off somewhere, on the command or for the bot as a whole', () => {
		const limited = (permissions: Record<string, CommandPermission[]>) =>
			commandAccessIn(GUILD, overrides(permissions), 0n, tiers)[0]?.limitedToChannels;

		expect(limited({ 'c-reminder': [channel('c1', true)] })).toBe(false);
		expect(limited({ 'c-reminder': [channel('c1', false)] })).toBe(true);
		expect(limited({ 'c-reminder': [channel(ALL_CHANNELS, false), channel('c1', true)] })).toBe(true);
		expect(limited({ [APP]: [channel(ALL_CHANNELS, false)] })).toBe(true);
		// The command's All Channels comes before the bot's entries for channels.
		expect(limited({ [APP]: [channel('c1', false)], 'c-reminder': [channel(ALL_CHANNELS, true)] })).toBe(false);
		expect(limited({ [APP]: [channel(ALL_CHANNELS, false)], 'c-reminder': [channel(ALL_CHANNELS, true)] })).toBe(false);
		// The command's own entry for a channel comes before the bot's.
		expect(limited({ [APP]: [channel('c1', false)], 'c-reminder': [channel('c1', true)] })).toBe(false);
	});
});

describe('ADMIN_COMMANDS', () => {
	it("names commands the bot has, each with Manage Server as Discord's default (decision 0025)", async () => {
		const commands = new Map((await loadCommands()).map((command) => [command.data.name, command.data.toJSON()]));

		for (const { name } of ADMIN_COMMANDS) {
			expect(commands.get(name)?.default_member_permissions).toBe(String(ManageGuild));
		}
	});
});

function fakeClient(answers: { commands?: () => Promise<unknown>; permissions?: () => Promise<unknown> } = {}) {
	const commandsFetch = vi.fn(
		answers.commands ??
			(() =>
				Promise.resolve(
					new Map([
						['c-reminder', { id: 'c-reminder', name: 'reminder', defaultMemberPermissions: { bitfield: ManageGuild } }],
						['c-roll', { id: 'c-roll', name: 'roll', defaultMemberPermissions: null }],
					]),
				)),
	);
	const permissionsFetch = vi.fn(
		answers.permissions ?? (() => Promise.resolve(new Map([['c-reminder', [role('r-admin', true)]]]))),
	);
	const client = {
		user: { username: 'Shrimp' },
		application: { id: APP, commands: { fetch: commandsFetch, permissions: { fetch: permissionsFetch } } },
	} as unknown as CommandAccessClient;
	return { client, commandsFetch, permissionsFetch };
}

describe('commandOverridesReader', () => {
	it("reads the bot's commands and the server's command permissions, one call each", async () => {
		const { client, commandsFetch, permissionsFetch } = fakeClient();

		const read = await commandOverridesReader(client)(GUILD);

		expect(read).toEqual({
			applicationId: APP,
			botName: 'Shrimp',
			commands: [
				{ id: 'c-reminder', name: 'reminder', defaultMemberPermissions: ManageGuild },
				{ id: 'c-roll', name: 'roll', defaultMemberPermissions: null },
			],
			permissions: new Map([['c-reminder', [role('r-admin', true)]]]),
		});
		expect(commandsFetch).toHaveBeenCalledOnce();
		expect(permissionsFetch).toHaveBeenCalledExactlyOnceWith({ guild: GUILD });
	});

	it('answers null, logged, when Discord refuses either read', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failing = () => Promise.reject(new Error('Missing Access'));

		expect(await commandOverridesReader(fakeClient({ permissions: failing }).client)(GUILD)).toBeNull();
		expect(await commandOverridesReader(fakeClient({ commands: failing }).client)(GUILD)).toBeNull();
		expect(error).toHaveBeenCalledTimes(2);
	});

	it('answers null before the client is ready, asking Discord nothing', async () => {
		const notReady = { user: null, application: null } as CommandAccessClient;

		expect(await commandOverridesReader(notReady)(GUILD)).toBeNull();
	});
});
