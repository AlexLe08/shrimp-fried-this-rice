import type { Hono } from 'hono';
import { highestFirst } from '../core/discord.ts';
import { adminMayChoose, channelChoices } from '../core/postChannels.ts';
import { commandAccessIn, type AccessRole, type CommandOverridesReader } from '../settings/commandAccess.ts';
import { noticesChannelState } from '../settings/noticesChannel.ts';
import { MAX_ROLES_PER_TIER, getServerSettings, saveRoleSettings, setNoticesChannel } from '../settings/storage.ts';
import type { DashboardGuild } from './access.ts';
import type { Env } from './app.ts';
import { jsonBody, jsonLimit, notJson } from './requestBody.ts';
import { afresh, type RouteDeps } from './routeGuards.ts';
import { readNoticesChannel, readRoleSettings } from './settingsApi.ts';

// The server settings page's routes (decision 0025), the admins': who the
// admins and moderators are, which of them can't use the admin commands in
// Discord yet, and the notices channel. Registered by app.ts.

/** A role offered for a setting: not @everyone, nor one an integration holds. */
interface RoleChoice {
	id: string;
	name: string;
}

// The server's settings: a flag and at most 10 role ids a tier, of 20 digits.
const roleSettingsLimit = jsonLimit(2048);

/** What the routes use of createApp's (routeGuards.ts), and Discord's command permissions. */
export interface SettingsRouteOptions extends RouteDeps {
	/** The server's command permissions in Discord, for command access; absent, it answers 503. */
	commandOverrides?: CommandOverridesReader;
}

export function registerSettingsRoutes(app: Hono<Env>, options: SettingsRouteOptions): void {
	const { guildIn, requireAdmin, freshRights, freshMember, asksDiscord, notFound, settingsLimit } = options;

	// Roles that may be chosen: not @everyone (its id is the server's), which
	// would give every member the right, nor one an integration holds, which
	// can't be given to members. Highest first, as Discord lists them.
	const roleChoices = (guildId: string): RoleChoice[] => {
		const roles = guildIn(guildId)?.roles.cache;
		if (!roles) return [];
		return [...roles.values()]
			.filter((role) => role.id !== guildId && !role.managed)
			.sort(highestFirst)
			.map(({ id, name }) => ({ id, name }));
	};

	// The server's settings every feature reads (decision 0025), for /app's
	// settings page: its admins' to see. A role the server no longer has
	// (deleted while the bot was down) isn't shown, and goes at the next save.
	const roleSettingsOf = (guildId: string) => {
		const offered = new Set(roleChoices(guildId).map((choice) => choice.id));
		const settings = getServerSettings(guildId);
		return {
			manageServerIsAdmin: settings.manageServerIsAdmin,
			adminRoleIds: settings.adminRoleIds.filter((id) => offered.has(id)),
			moderatorRoleIds: settings.moderatorRoleIds.filter((id) => offered.has(id)),
		};
	};
	const settingsPageOf = (guildId: string, canChangeAdmins: boolean) => ({
		...roleSettingsOf(guildId),
		choices: roleChoices(guildId),
		maxRoles: MAX_ROLES_PER_TIER,
		canChangeAdmins,
	});

	app.get('/api/servers/:guildId/settings', requireAdmin, (c) => {
		const server = c.get('server');
		return c.json(settingsPageOf(server.id, server.changeAdmins));
	});

	app.post('/api/servers/:guildId/settings', requireAdmin, roleSettingsLimit, async (c) => {
		const server = c.get('server');
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const sent = readRoleSettings(body);
		if (!sent) return c.json({ error: 'invalid' }, 400);
		// Someone who lost a role or Administrator within the 30 s answer is
		// refused (decision 0012).
		const fresh = await freshRights(c);
		if (!fresh?.admin) return notFound(c);
		const offered = new Set(roleChoices(server.id).map((choice) => choice.id));
		if (![...sent.adminRoleIds, ...sent.moderatorRoleIds].every((id) => offered.has(id))) {
			return c.json({ error: 'unknown-role' }, 400);
		}
		// An admin by role or Manage Server changes the moderators only: who the
		// admins are is the owner's and Administrators' (decision 0025). Sent
		// back as the page received them, so the same order, or it's a change.
		const current = roleSettingsOf(server.id);
		const adminsChanged =
			sent.manageServerIsAdmin !== current.manageServerIsAdmin ||
			sent.adminRoleIds.join() !== current.adminRoleIds.join();
		if (adminsChanged && !fresh.changeAdmins) return c.json({ error: 'admins-not-yours' }, 403);
		const saved = saveRoleSettings(server.id, sent);
		if (!saved.ok) return c.json({ error: saved.error }, 400);
		return c.json(settingsPageOf(server.id, fresh.changeAdmins));
	});

	// Which admin and moderator roles can't use the admin commands in Discord
	// yet (decision 0025). Asked of Discord on each request, as the page asks
	// only when opened or told to check again, and its whole point is to show
	// a change just made in Integrations. 503 if Discord can't be read, so the
	// page gives the step alone.
	app.get('/api/servers/:guildId/settings/command-access', requireAdmin, async (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		// Read before Discord is asked: its answer may come after shutdown has
		// closed the database (a read took up to 2.6 s, past CLOSE_GRACE_MS).
		const { adminRoleIds, moderatorRoleIds } = roleSettingsOf(server.id);
		const overrides = guild && options.commandOverrides ? await options.commandOverrides(server.id) : null;
		if (!guild || !overrides) return c.json({ error: 'unavailable' }, 503);
		const roleOf = (id: string): AccessRole[] => {
			const role = guild.roles.cache.get(id);
			return role ? [{ id, name: role.name, permissions: role.permissions.bitfield }] : [];
		};
		const everyone = guild.roles.cache.get(server.id)?.permissions.bitfield ?? 0n;
		return c.json({
			botName: overrides.botName,
			commands: commandAccessIn(server.id, overrides, everyone, {
				admin: adminRoleIds.flatMap(roleOf),
				moderator: moderatorRoleIds.flatMap(roleOf),
			}),
		});
	});

	// The notices channel (decisions 0024 and 0025). Which channels an admin
	// may choose depends on their own permissions in each, which the 30 s
	// answer doesn't hold, so they're fetched afresh; asked on its own, as
	// command access is, so the rest of the page doesn't wait on Discord.
	const noticesChannelOf = (guild: DashboardGuild, admin: object, channelId: string | null) => ({
		current: noticesChannelState(guild, admin, channelId),
		choices: channelChoices(guild, admin),
	});

	app.get('/api/servers/:guildId/settings/notices-channel', requireAdmin, asksDiscord, async (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		// Read before Discord is asked, which may answer after shutdown has
		// closed the database.
		const { noticesChannelId } = getServerSettings(server.id);
		const admin = guild && (await freshMember(guild, c.get('session').user_id));
		if (!guild || !admin) return notFound(c);
		return c.json(noticesChannelOf(guild, admin, noticesChannelId));
	});

	app.post('/api/servers/:guildId/settings/notices-channel', requireAdmin, settingsLimit, async (c) => {
		const server = c.get('server');
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const sent = readNoticesChannel(body);
		if (!sent) return c.json({ error: 'invalid' }, 400);
		// Two calls to Discord: the rights afresh (decision 0012), then the
		// member for their permissions in the channel, which the rights don't keep.
		const found = await afresh(options, c, 'admin', { member: true });
		if (!found) return notFound(c);
		const { guild, member: admin } = found;
		// A channel the bot can't post in is accepted, and the page says so: the
		// admin may grant the bot its permissions after choosing.
		if (sent.channelId !== null && !adminMayChoose(guild, admin, sent.channelId)) {
			return c.json({ error: 'unusable-channel' }, 400);
		}
		setNoticesChannel(server.id, sent.channelId);
		return c.json(noticesChannelOf(guild, admin, sent.channelId));
	});
}
