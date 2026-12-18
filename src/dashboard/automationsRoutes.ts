import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import { findLoop } from '../automations/loops.ts';
import { parseSpec } from '../automations/spec.ts';
import {
	automationsTopic,
	countRuns,
	createAutomation,
	deleteAutomation,
	getAutomation,
	getAutomations,
	getSeededRoles,
	rolesWatchedBy,
	setAutomationEnabled,
	updateAutomation,
} from '../automations/storage.ts';
import { isNoLongerMember } from '../core/discord.ts';
import { tiersOf } from '../settings/tiers.ts';
import type { DashboardGuild, DashboardMember, ServerRights } from './access.ts';
import type { Env } from './app.ts';
import { automationsPage, problemWithServer, readAutomationInput, readEnabled } from './automationsApi.ts';
import type { LiveStreams } from './liveStreams.ts';
import { jsonBody, notJson } from './requestBody.ts';
import { SESSION_COOKIE, sessionFromToken } from './sessions.ts';

// Automations (decision 0028), the admins' to see and change (decision
// 0025). Each answer is the whole page, for this admin, whose roles and
// channels are fetched afresh: what they may give and post in depends on
// them, as for the notices channel.

// A spec of ten steps with long messages, and its name: well under 32 KiB.
const automationLimit = bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.json({ error: 'too-large' }, 413) });

/** What the routes use of createApp's: its clock, streams, guards, member lookups, 404, a body limit and the seeder. */
export interface AutomationRouteOptions {
	now: () => number;
	streams: LiveStreams;
	guildIn(guildId: string): DashboardGuild | undefined;
	/** `requires('admin')`: the server's admins (decision 0025). */
	requireAdmin: MiddlewareHandler<Env>;
	/** The rights asked of Discord afresh, not the 30 s answer (decision 0012). */
	freshRights(c: Context<Env>): Promise<ServerRights | null>;
	/** The member fetched afresh, for their roles and permissions; null if gone or Discord failed. */
	freshMember(guild: DashboardGuild, userId: string): Promise<DashboardMember | null>;
	/** Counts a read that fetches the member afresh against the account's Discord checks (decision 0039). */
	asksDiscord: MiddlewareHandler<Env>;
	notFound(c: Context): Response | Promise<Response>;
	/** The body limit of the switch and delete, as the settings' own. */
	switchLimit: MiddlewareHandler;
	/** Catches a server's automations up with its members, seeding a newly watched role. */
	seedAutomations?: (guildId: string) => Promise<void>;
}

export function registerAutomationRoutes(app: Hono<Env>, options: AutomationRouteOptions): void {
	const {
		now,
		streams,
		guildIn,
		requireAdmin,
		freshRights,
		freshMember,
		asksDiscord,
		notFound,
		switchLimit,
		seedAutomations,
	} = options;

	const automationIdOf = (c: Context) => {
		const id = c.req.param('automationId') ?? '';
		return /^\d{1,15}$/.test(id) ? Number(id) : null;
	};
	const automationsPageOf = (guild: DashboardGuild, admin: DashboardMember) =>
		automationsPage(guild, admin, getAutomations(guild.id), countRuns);
	// A change checks with Discord (decision 0012), then fetches the admin for
	// their roles and permissions, which the rights don't keep.
	const adminAfresh = async (c: Context<Env>) => {
		const fresh = await freshRights(c);
		const guild = guildIn(c.get('server').id);
		const admin = fresh?.admin && guild ? await freshMember(guild, c.get('session').user_id) : null;
		return guild && admin ? { guild, admin } : null;
	};
	// A save that leaves a watched role not yet seeded catches the server up,
	// which seeds it, so it counts now rather than from the next restart; a
	// seed that failed is tried again at the next save. One at a time a
	// server: each fetches every member. Not awaited, as that can take
	// seconds; one finishing after shutdown has closed the database fails,
	// logged, as the startup catch-up would.
	const seeding = new Set<string>();
	const seedIfUnseeded = (guildId: string) => {
		const seeded = getSeededRoles(guildId);
		if (seeding.has(guildId) || ![...rolesWatchedBy(guildId)].some((roleId) => !seeded.has(roleId))) return;
		if (!seedAutomations) return;
		seeding.add(guildId);
		seedAutomations(guildId)
			.catch((error: unknown) => console.error(`Couldn't seed the automations of server ${guildId}:`, error))
			.finally(() => seeding.delete(guildId));
	};
	const SAVE_ERRORS = {
		invalid_name: [400, 'invalid-name'],
		duplicate: [409, 'duplicate'],
		limit: [409, 'limit'],
	} as const;
	const saveAutomation = async (c: Context<Env>, id: number | null) => {
		const server = c.get('server');
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const input = readAutomationInput(body);
		if (!input) return c.json({ error: 'invalid' }, 400);
		const parsed = parseSpec(input.spec);
		if (!parsed.ok) return c.json({ error: 'invalid-spec', ...parsed.error }, 400);
		const found = await adminAfresh(c);
		if (!found) return notFound(c);
		const { guild, admin } = found;
		const problem = problemWithServer(parsed.spec, guild, admin);
		if (problem) return c.json(problem, 400);
		// With the server's others, switched off too, so switching one on can't
		// close a loop (loops.ts); the depth guard stops what this can't see.
		const others = getAutomations(server.id).filter((automation) => automation.id !== id);
		const loop = findLoop([...others, { name: input.name.trim(), spec: parsed.spec }]);
		if (loop) return c.json({ error: 'loop', names: loop }, 400);
		const userId = c.get('session').user_id;
		const saving = { name: input.name, spec: parsed.spec };
		const saved =
			id === null ? createAutomation(server.id, saving, userId, now()) : updateAutomation(server.id, id, saving, now());
		if (!saved.ok) {
			if (saved.error === 'not_found') return notFound(c);
			if (saved.error === 'invalid_spec') return c.json({ error: 'invalid-spec', ...saved.problem }, 400);
			const [status, error] = SAVE_ERRORS[saved.error];
			return c.json({ error }, status);
		}
		seedIfUnseeded(server.id);
		return c.json(automationsPageOf(guild, admin));
	};

	app.get('/api/servers/:guildId/automations', requireAdmin, asksDiscord, async (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		// Read before Discord is asked, which may answer after shutdown has
		// closed the database.
		const automations = getAutomations(server.id);
		const runs = new Map(automations.map((a) => [a.id, countRuns(a.id)]));
		const admin = guild && (await freshMember(guild, c.get('session').user_id));
		if (!guild || !admin) return notFound(c);
		return c.json(automationsPage(guild, admin, automations, (id) => runs.get(id) ?? 0));
	});

	// The page's live updates (decision 0020), for this admin: fetched once as
	// the stream opens and at each minute's recheck, not at every change, so a
	// busy server's changes don't each cost a call to Discord per open page.
	app.get('/api/servers/:guildId/automations/events', requireAdmin, asksDiscord, async (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		const token = getCookie(c, SESSION_COOKIE, 'host');
		const userId = c.get('session').user_id;
		let admin = guild ? await freshMember(guild, userId) : null;
		if (!guild || !admin) return notFound(c);
		const pageJson = (seenBy: DashboardMember) => JSON.stringify(automationsPageOf(guild, seenBy));
		// What the page last got: the members part way through change with every
		// member event, which doesn't tell the topic (storage.ts), so the minute's
		// recheck compares with this and sends any change.
		let sent = '';
		return streams.open(c, userId, {
			topic: automationsTopic(server.id),
			// Synchronous: nothing awaited before the database is read. Built for
			// each stream, as each admin's differs; admins are few a server.
			read() {
				sent = pageJson(admin!);
				return Promise.resolve({ data: sent });
			},
			// The session, then the admin afresh: one call to Discord a minute,
			// whose roles and permissions say both whether they're still an admin
			// (settings/tiers.ts) and what they may give or see. Discord failing
			// to answer keeps the stream as it is; only its saying they've left
			// ends it.
			async recheck(signal) {
				if (!sessionFromToken(token, now())) return 'signed-out';
				let fresh: DashboardMember;
				try {
					fresh = await guild.members.fetch({ user: userId, force: true, cache: false });
				} catch (error) {
					if (isNoLongerMember(error)) return 'not-found';
					console.error(`Dashboard: couldn't recheck member ${userId} in ${guild.id}:`, error);
					return null;
				}
				if (signal.aborted) return null;
				if (!tiersOf(guild, fresh).admin) return 'not-found';
				admin = fresh;
				return pageJson(fresh) === sent ? null : 'reread';
			},
		});
	});

	app.post('/api/servers/:guildId/automations', requireAdmin, automationLimit, (c) => saveAutomation(c, null));

	app.post('/api/servers/:guildId/automations/:automationId', requireAdmin, automationLimit, (c) => {
		const id = automationIdOf(c);
		return id === null ? notFound(c) : saveAutomation(c, id);
	});

	app.post('/api/servers/:guildId/automations/:automationId/enabled', requireAdmin, switchLimit, async (c) => {
		const id = automationIdOf(c);
		if (id === null) return notFound(c);
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const enabled = readEnabled(body);
		if (enabled === null) return c.json({ error: 'invalid' }, 400);
		const found = await adminAfresh(c);
		if (!found) return notFound(c);
		// Turning one on lets it give and take its roles again: only an admin
		// who could save it may (decision 0028), so an admin can't switch on
		// what a higher one switched off. Off is anyone's, to stop it.
		if (enabled) {
			const automation = getAutomation(found.guild.id, id);
			if (!automation) return notFound(c);
			const problem = problemWithServer(automation.spec, found.guild, found.admin);
			if (problem?.error === 'role-not-yours') return c.json(problem, 400);
		}
		// Turning one on clears its pause: the admin says the refusal is fixed.
		if (!setAutomationEnabled(found.guild.id, id, enabled, now())) return notFound(c);
		return c.json(automationsPageOf(found.guild, found.admin));
	});

	app.post('/api/servers/:guildId/automations/:automationId/delete', requireAdmin, switchLimit, async (c) => {
		const id = automationIdOf(c);
		if (id === null) return notFound(c);
		const found = await adminAfresh(c);
		if (!found) return notFound(c);
		// As a collection's delete: already gone (another tab's) isn't an error.
		const deleted = deleteAutomation(found.guild.id, id);
		return c.json({ deleted, ...automationsPageOf(found.guild, found.admin) });
	});
}
