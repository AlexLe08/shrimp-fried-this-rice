import type { Context, Hono, MiddlewareHandler } from 'hono';
import { followUpRefusal, followUpsPage, readFollowUpChange } from '../ffxiv/recruit/followUpSettings.ts';
import { getRecruitSettings, setRecruitSettings } from '../ffxiv/recruit/storage.ts';
import type { DashboardGuild, DashboardMember, ServerRights } from './access.ts';
import type { Env } from './app.ts';
import { fieldsOf, jsonBody, notJson } from './requestBody.ts';

// The FFXIV page's routes (decision 0030): one section each, with its own
// right. Trial member follow-ups are the moderators', as /recruit is.

/** What the routes use of createApp's: its guards, member lookups, 404 and a body limit. */
export interface FfxivRouteOptions {
	guildIn(guildId: string): DashboardGuild | undefined;
	/** `requires('moderator')`: the server's moderators, admins included (decision 0025). */
	requireModerator: MiddlewareHandler<Env>;
	/** The rights asked of Discord afresh, not the 30 s answer (decision 0012). */
	freshRights(c: Context<Env>): Promise<ServerRights | null>;
	/** The member fetched afresh, for their roles and permissions; null if gone or Discord failed. */
	freshMember(guild: DashboardGuild, userId: string): Promise<DashboardMember | null>;
	notFound(c: Context): Response | Promise<Response>;
	/** The settings' own body limit. */
	settingsLimit: MiddlewareHandler;
}

export function registerFfxivRoutes(app: Hono<Env>, options: FfxivRouteOptions): void {
	const { guildIn, requireModerator, freshRights, freshMember, notFound, settingsLimit } = options;

	// Which channels and roles the moderator may choose depends on their own
	// permissions, which the 30 s answer doesn't hold, so they're fetched
	// afresh, as for the notices channel; asked on its own, so the page's
	// other sections don't wait on Discord.
	app.get('/api/servers/:guildId/ffxiv/follow-ups', requireModerator, async (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		// Read before Discord is asked, which may answer after shutdown has
		// closed the database.
		const settings = getRecruitSettings(server.id);
		const moderator = guild && (await freshMember(guild, c.get('session').user_id));
		if (!guild || !moderator) return notFound(c);
		return c.json(followUpsPage(guild, moderator, settings));
	});

	app.post('/api/servers/:guildId/ffxiv/follow-ups', requireModerator, settingsLimit, async (c) => {
		const server = c.get('server');
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const change = readFollowUpChange(fieldsOf(body));
		if (!change) return c.json({ error: 'invalid' }, 400);
		// Read before Discord is asked, which may answer after shutdown has
		// closed the database.
		const before = getRecruitSettings(server.id);
		// Two calls to Discord: the rights afresh (decision 0012), then the
		// member for their permissions in the channel, which the rights don't keep.
		const fresh = await freshRights(c);
		const guild = guildIn(server.id);
		const moderator = fresh?.moderator && guild ? await freshMember(guild, c.get('session').user_id) : null;
		if (!guild || !moderator) return notFound(c);
		const refusal = followUpRefusal(guild, moderator, change, before);
		if (refusal) return c.json({ error: refusal }, 400);
		const saved = setRecruitSettings(server.id, change);
		return c.json(followUpsPage(guild, moderator, saved));
	});
}
