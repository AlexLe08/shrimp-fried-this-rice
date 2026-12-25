import type { Hono, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { MemberNames } from '../core/memberNames.ts';
import type { LatestNews, Locale } from '../ffxiv/lodestone/source.ts';
import { followUpRefusal, followUpsPage, readFollowUpChange } from '../ffxiv/recruit/followUpSettings.ts';
import { getOpenRecruits, getRecruitSettings, recruitsTopic, setRecruitSettings } from '../ffxiv/recruit/storage.ts';
import {
	addTrialMember,
	editTrialMember,
	followUpDaysOf,
	readNewTrialMember,
	readOutcome,
	readSnoozeDays,
	readTrialMemberEdit,
	readTrialMemberId,
	removeTrialMember,
	resolveTrialMember,
	snoozeTrialMember,
	trialMembersPage,
	type RowAnswer,
} from '../ffxiv/recruit/trialMembers.ts';
import type { ServerRights } from './access.ts';
import type { Env } from './app.ts';
import { registerLodestoneRoutes } from './lodestoneRoutes.ts';
import { fieldsOf, jsonBody, notJson } from './requestBody.ts';
import { afresh, type RouteDeps } from './routeGuards.ts';
import { SESSION_COOKIE, sessionFromToken } from './sessions.ts';

// The FFXIV page's routes (decision 0030): one section each, with its own
// right. Trial member follow-ups are the moderators', as /recruit is.
// Lodestone news, the admins', has its own file (lodestoneRoutes.ts).

/** What the routes use of createApp's (routeGuards.ts), and the FFXIV page's own lookups. */
export interface FfxivRouteOptions extends RouteDeps {
	/** `requires('moderator')`: the server's moderators, admins included (decision 0025). */
	requireModerator: MiddlewareHandler<Env>;
	/** The 30 s answer, as on a page load (decision 0012); null if they're not in the server. */
	cachedRights(guildId: string, userId: string): Promise<ServerRights | null>;
	/** Members' names, asked of Discord within a budget (core/memberNames.ts). */
	memberNames: MemberNames;
	/** What the Lodestone poller last read for a locale, for the test post. */
	latestNews(locale: Locale): LatestNews | undefined;
}

export function registerFfxivRoutes(app: Hono<Env>, options: FfxivRouteOptions): void {
	const { guildIn, requireModerator, freshMember, asksDiscord, notFound, settingsLimit } = options;

	// Which channels and roles the moderator may choose depends on their own
	// permissions, which the 30 s answer doesn't hold, so they're fetched
	// afresh, as for the notices channel; asked on its own, so the page's
	// other sections don't wait on Discord.
	app.get('/api/servers/:guildId/ffxiv/follow-ups', requireModerator, asksDiscord, async (c) => {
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
		const found = await afresh(options, c, 'moderator', { member: true });
		if (!found) return notFound(c);
		const { guild, member: moderator } = found;
		const refusal = followUpRefusal(guild, moderator, change, before);
		if (refusal) return c.json({ error: refusal }, 400);
		const saved = setRecruitSettings(server.id, change);
		return c.json(followUpsPage(guild, moderator, saved));
	});

	registerTrialMemberRoutes(app, options);
	registerLodestoneRoutes(app, options);
}

// The open trial members, as /recruit list shows them, the moderators' as
// /recruit is. Nothing in it depends on the viewer, so the 30 s answer is
// enough to read it, as on a collection's page.
function registerTrialMemberRoutes(app: Hono<Env>, options: FfxivRouteOptions): void {
	const { now, streams, guildIn, requireModerator, cachedRights, memberNames, notFound, settingsLimit } = options;

	// The database is read before the wait for names, which may outlast the
	// stream and end after shutdown has closed it.
	const listOf = async (guildId: string) => {
		const recruits = getOpenRecruits(guildId);
		const followUpDays = followUpDaysOf(guildId);
		const guild = guildIn(guildId);
		if (!guild) return undefined;
		const memberOf = await memberNames.lookup(guild, [...new Set(recruits.map((recruit) => recruit.added_by))]);
		return trialMembersPage(recruits, memberOf, now(), followUpDays);
	};
	const pageOf = async (guildId: string) => {
		const list = await listOf(guildId);
		return list && JSON.stringify(list);
	};

	app.get('/api/servers/:guildId/ffxiv/trial-members', requireModerator, async (c) => {
		const page = await pageOf(c.get('server').id);
		return page ? c.body(page, 200, { 'Content-Type': 'application/json' }) : notFound(c);
	});

	// /recruit add from the page, by its rules. The moderator is asked of
	// Discord afresh (decision 0012); the list comes back with the one added,
	// so the page shows it even while its stream is reconnecting.
	app.post('/api/servers/:guildId/ffxiv/trial-members', requireModerator, settingsLimit, async (c) => {
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const entry = readNewTrialMember(fieldsOf(body));
		if (!entry) return c.json({ error: 'invalid' }, 400);
		if (!(await afresh(options, c, 'moderator'))) return notFound(c);
		const guildId = c.get('server').id;
		const added = addTrialMember(guildId, entry, c.get('session').user_id, now());
		if (!added.ok) return c.json({ error: added.refusal }, 409);
		const list = await listOf(guildId);
		if (!list) return notFound(c);
		return c.json({ added: { name: added.recruit.name, dueAt: added.recruit.due_at }, ...list });
	});

	// A row's actions, /recruit edit, snooze, resolve and remove, by the
	// entry's id so a rename can't send one to another entry. Each asks
	// Discord afresh (decision 0012) and answers with the list, as adding does.
	const rowAction = <T>(
		path: string,
		read: (body: Record<string, unknown>) => T | null,
		act: (guildId: string, id: number, input: T, userId: string) => RowAnswer,
	) => {
		app.post(
			`/api/servers/:guildId/ffxiv/trial-members/:trialMemberId${path}`,
			requireModerator,
			settingsLimit,
			async (c) => {
				const id = readTrialMemberId(c.req.param('trialMemberId'));
				const body = await jsonBody(c);
				if (body === undefined) return notJson(c);
				const input = read(fieldsOf(body));
				if (id === null || input === null) return c.json({ error: 'invalid' }, 400);
				if (!(await afresh(options, c, 'moderator'))) return notFound(c);
				const guildId = c.get('server').id;
				const done = act(guildId, id, input, c.get('session').user_id);
				if (!done.ok) return c.json({ error: done.refusal }, 409);
				const list = await listOf(guildId);
				if (!list) return notFound(c);
				return c.json({ changed: { name: done.recruit.name, dueAt: done.recruit.due_at }, ...list });
			},
		);
	};
	rowAction('', readTrialMemberEdit, (guildId, id, edit) => editTrialMember(guildId, id, edit));
	rowAction('/snooze', readSnoozeDays, (guildId, id, days) => snoozeTrialMember(guildId, id, days, now()));
	rowAction('/resolve', readOutcome, (guildId, id, outcome, userId) =>
		resolveTrialMember(guildId, id, outcome, userId, now()),
	);
	rowAction(
		'/remove',
		() => ({}),
		(guildId, id) => removeTrialMember(guildId, id),
	);

	// Live (decision 0020): a /recruit command, another moderator, or a
	// follow-up being posted shows without a reload.
	app.get('/api/servers/:guildId/ffxiv/trial-members/events', requireModerator, (c) => {
		const server = c.get('server');
		if (!guildIn(server.id)) return notFound(c);
		const token = getCookie(c, SESSION_COOKIE, 'host');
		const userId = c.get('session').user_id;
		return streams.open(c, userId, {
			topic: recruitsTopic(server.id),
			async read() {
				const page = await pageOf(server.id);
				return page ? { data: page } : { end: 'not-found' };
			},
			// The session, so a page left open on a shared machine stops once
			// its user has logged out, then the 30 s answer.
			async recheck() {
				if (!sessionFromToken(token, now())) return 'signed-out';
				const rights = await cachedRights(server.id, userId);
				return rights?.moderator ? null : 'not-found';
			},
		});
	});
}
