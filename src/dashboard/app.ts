import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import { DiscordRateLimitedError, authorizeUrl, discordUserFromCode, type AuthConfig, type Fetch } from './auth.ts';
import { serverAccess, type DashboardClient, type DashboardGuild, type ServerRights } from './access.ts';
import { registerAutomationRoutes } from './automationsRoutes.ts';
import { registerFfxivRoutes } from './ffxivRoutes.ts';
import { lastRead } from '../ffxiv/lodestone/poller.ts';
import type { LatestNews, Locale } from '../ffxiv/lodestone/source.ts';
import { createFormTokens } from './formTokens.ts';
import { createLoginGate } from './loginGate.ts';
import {
	MINUTE_MS,
	USER_READS_PER_MINUTE,
	USER_DISCORD_CHECKS_PER_MINUTE,
	VISITOR_LOGIN_WINDOW_MS,
	VISITOR_LOGINS_PER_WINDOW,
	VISITOR_REQUESTS_PER_MINUTE,
	UNKNOWN_VISITOR,
	createRateLimiter,
	setRetryAfter,
	type RateLimiter,
	visitorKey,
} from './rateLimit.ts';
import { messagePage } from './pages.ts';
import { createMemberNames, type MemberNames } from '../core/memberNames.ts';
import { createUsernames, type Usernames } from '../core/usernames.ts';
import { LiveStreams } from './liveStreams.ts';
import { SESSION_COOKIE, endSession, sessionFromToken, startSession } from './sessions.ts';
import { SESSION_LIFETIME_MS, type DashboardSession } from './storage.ts';
import { MAX_REMINDERS_PER_GUILD, getGuildReminders, isGuildMasterEnabled } from '../reminders/storage.ts';
import { getCollections } from '../collections/storage.ts';
import { isNoLongerMember } from '../core/discord.ts';
import { jsonLimit } from './requestBody.ts';
import type { RouteDeps } from './routeGuards.ts';
import { registerMinecraftAccountsRoutes } from './minecraftAccountsRoutes.ts';
import { registerCollectionsRoutes } from './collectionsRoutes.ts';
import { registerMinecraftRoutes } from './minecraftRoutes.ts';
import { registerSettingsRoutes } from './settingsRoutes.ts';
import type { CommandOverridesReader } from '../settings/commandAccess.ts';
import { reminderState } from '../reminders/reminderState.ts';
import type { Announcer } from '../minecraft/announcement.ts';
import type { BridgePairing } from '../minecraft/dashboardPairing.ts';
import { HelperHub } from '../minecraft/helperHub.ts';
import { registerHelperRoutes } from '../minecraft/helperRoutes.ts';
import { GENERATED_AVATARS } from '../minecraft/bridge/avatars.ts';
import { LinkCodes } from '../minecraft/linking.ts';
import { getGuildBridges } from '../minecraft/storage.ts';

/** /health's header naming the bot's version (`readBotVersion`); web/src/health.ts reads it. */
export const BOT_VERSION_HEADER = 'Bot-Version';

export interface AppOptions {
	/** Login's settings; null serves the dashboard without login. */
	auth: AuthConfig | null;
	/** The bot's client, to see which servers a user may manage; without it none are shown. */
	client?: DashboardClient | null;
	fetch?: Fetch;
	now?: () => number;
	/** The Minecraft helpers' sessions and waiting messages; a new, empty one if not given. */
	helpers?: HelperHub;
	/** The link codes given to members; a new, empty set if not given. */
	linkCodes?: LinkCodes;
	/** How many codes each account has asked for, shared with `/minecraft link`; a new one if not given. */
	linkCodeRequests?: RateLimiter;
	/** Announces a bridge's relay when its helper is first active; without it, none is announced. */
	announcer?: Announcer;
	/** Pairs Minecraft bridges with the bot's client; without it, none can be added. */
	pairing?: BridgePairing;
	/** Members' names asked of Discord, within its budget; a new one if not given. */
	memberNames?: MemberNames;
	/** "Unknown member"s' usernames asked of Discord, within its budget; one asking the client if not given. */
	usernames?: Usernames;
	/** The bot's version (`readBotVersion`), for /health; null if unknown. */
	version?: string | null;
	/** The open live-update streams, which shutdown ends; a new set if not given. */
	streams?: LiveStreams;
	/** Reads a server's command permissions for the settings page; without it, the page gives the step alone. */
	commandOverrides?: CommandOverridesReader;
	/**
	 * Catches a server's automations up with its members (fetching them all),
	 * after a save starts watching a role; without it, a newly watched role
	 * counts from the next restart (decision 0028).
	 */
	seedAutomations?: (guildId: string) => Promise<void>;
	/** What the Lodestone poller last read for a locale, for the test post; the poller's own if not given. */
	lodestoneNews?: (locale: Locale) => LatestNews | undefined;
}

export type Env = {
	Variables: {
		session: DashboardSession;
		server: ServerRights;
	};
};

/**
 * Who may reach each route, which a test checks against the app's routes, so
 * a new route can't be added without saying (decision 0009: deny by default).
 * `signed-in` routes go through requireSession. `admin`, `moderator` and
 * `member` routes are `/app`'s data under /api/servers/:guildId (decisions
 * 0019 and 0038), where requireServer checks the user is a member of that
 * server before any handler runs, then the route's own
 * `requires` checks the right it needs: the server's admins for `admin` (its
 * settings, reminders and Minecraft bridges, decision 0025; who the admins are
 * is checked within the settings route, for the owner and Administrators), the
 * admins and moderator roles for `moderator`, and nothing more for `member` (a member's own
 * Minecraft accounts, decision 0014). `helper`
 * routes are the Minecraft helper's, which open only with a bridge's keys
 * (minecraft/helperRoutes.ts). The guards answer in JSON (a 401 signed out,
 * a 404 for a server or a right the user lacks), as the bot serves no pages
 * of its own but its message page (decision 0038).
 */
export const ROUTE_ACCESS = {
	'GET /health': 'public',
	'GET /pictures/generated/:file': 'public',
	'GET /': 'public',
	'GET /login': 'public',
	'GET /auth/callback': 'public',
	'POST /logout': 'public',
	'GET /api/servers': 'signed-in',
	'GET /api/servers/:guildId': 'member',
	'GET /api/servers/:guildId/collections': 'member',
	'POST /api/servers/:guildId/collections': 'admin',
	'GET /api/servers/:guildId/collections/:collectionId': 'member',
	'GET /api/servers/:guildId/collections/:collectionId/catalog': 'admin',
	'POST /api/servers/:guildId/collections/:collectionId/rename': 'admin',
	'POST /api/servers/:guildId/collections/:collectionId/delete': 'admin',
	'POST /api/servers/:guildId/collections/:collectionId/items': 'admin',
	'POST /api/servers/:guildId/collections/:collectionId/items/edit': 'admin',
	'POST /api/servers/:guildId/collections/:collectionId/items/remove': 'admin',
	'POST /api/servers/:guildId/collections/:collectionId/import': 'admin',
	'GET /api/servers/:guildId/collections/:collectionId/export': 'admin',
	'POST /api/servers/:guildId/collections/:collectionId/entries': 'member',
	'POST /api/servers/:guildId/collections/:collectionId/join': 'member',
	'POST /api/servers/:guildId/collections/:collectionId/members/entries': 'moderator',
	'POST /api/servers/:guildId/collections/:collectionId/members/remove': 'moderator',
	'GET /api/servers/:guildId/collections/:collectionId/events': 'member',
	'GET /api/servers/:guildId/reminders': 'admin',
	'GET /api/servers/:guildId/minecraft': 'admin',
	'GET /api/servers/:guildId/minecraft/new': 'admin',
	'POST /api/servers/:guildId/minecraft/new': 'admin',
	'GET /api/servers/:guildId/minecraft/bridges/:bridgeId': 'admin',
	'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/settings': 'admin',
	'GET /api/servers/:guildId/minecraft/bridges/:bridgeId/players': 'admin',
	'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/pictures': 'admin',
	'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/links/remove': 'admin',
	'GET /api/servers/:guildId/minecraft/bridges/:bridgeId/regenerate': 'admin',
	'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/regenerate': 'admin',
	'POST /api/servers/:guildId/minecraft/bridges/:bridgeId/remove': 'admin',
	'GET /api/servers/:guildId/minecraft/accounts': 'member',
	'POST /api/servers/:guildId/minecraft/accounts/code': 'member',
	'POST /api/servers/:guildId/minecraft/accounts/unlink': 'member',
	'POST /api/servers/:guildId/minecraft/accounts/picture': 'member',
	'GET /api/servers/:guildId/settings': 'admin',
	'POST /api/servers/:guildId/settings': 'admin',
	'GET /api/servers/:guildId/settings/command-access': 'admin',
	'GET /api/servers/:guildId/settings/notices-channel': 'admin',
	'POST /api/servers/:guildId/settings/notices-channel': 'admin',
	'GET /api/servers/:guildId/automations': 'admin',
	'GET /api/servers/:guildId/automations/events': 'admin',
	'POST /api/servers/:guildId/automations': 'admin',
	'POST /api/servers/:guildId/automations/:automationId': 'admin',
	'POST /api/servers/:guildId/automations/:automationId/enabled': 'admin',
	'POST /api/servers/:guildId/automations/:automationId/delete': 'admin',
	'GET /api/servers/:guildId/ffxiv/follow-ups': 'moderator',
	'POST /api/servers/:guildId/ffxiv/follow-ups': 'moderator',
	'GET /api/servers/:guildId/ffxiv/trial-members': 'moderator',
	'POST /api/servers/:guildId/ffxiv/trial-members': 'moderator',
	'GET /api/servers/:guildId/ffxiv/trial-members/events': 'moderator',
	'POST /api/servers/:guildId/ffxiv/trial-members/:trialMemberId': 'moderator',
	'POST /api/servers/:guildId/ffxiv/trial-members/:trialMemberId/snooze': 'moderator',
	'POST /api/servers/:guildId/ffxiv/trial-members/:trialMemberId/resolve': 'moderator',
	'POST /api/servers/:guildId/ffxiv/trial-members/:trialMemberId/remove': 'moderator',
	'GET /api/servers/:guildId/ffxiv/lodestone': 'moderator',
	'GET /api/servers/:guildId/ffxiv/lodestone/events': 'moderator',
	'POST /api/servers/:guildId/ffxiv/lodestone/categories': 'admin',
	'POST /api/servers/:guildId/ffxiv/lodestone/settings': 'admin',
	'POST /api/servers/:guildId/ffxiv/lodestone/events': 'admin',
	'POST /api/servers/:guildId/ffxiv/lodestone/announcements': 'admin',
	'POST /api/servers/:guildId/ffxiv/lodestone/test': 'admin',
	'POST /minecraft/connect': 'helper',
	'POST /minecraft/poll': 'helper',
	'POST /minecraft/link': 'helper',
	'POST /minecraft/joined': 'helper',
	'POST /minecraft/state': 'helper',
} as const;

// Read once: the bundled pictures the helper's `generated` choice posts with
// (from GitHub), served here too so previews come from the dashboard itself.
// They ship with the code, so one that can't be read stays missing until the
// next restart rather than being retried.
let generatedPictures: (Buffer | undefined)[] | undefined;
function generatedPicture(index: number): Buffer | undefined {
	generatedPictures ??= Array.from({ length: GENERATED_AVATARS }, (_, i) => {
		try {
			return readFileSync(new URL(`../../assets/mcbridge-avatars/${i}.png`, import.meta.url));
		} catch (error) {
			console.error(`Dashboard: couldn't read generated picture ${i}:`, error);
			return undefined;
		}
	});
	return generatedPictures[index];
}

// A day: the pictures change only with a deploy, and a page shows several.
const PICTURE_MAX_AGE_S = 86_400;

/** Link codes one account may ask for per window: a few typos and retries, not a stream. */
export const LINK_CODES_PER_WINDOW = 5;
export const LINK_CODE_WINDOW_MS = 10 * 60_000;

/**
 * Per account, across servers and across the dashboard and `/minecraft link`:
 * each code is held for 10 minutes, and LinkCodes caps nothing itself.
 */
export function createLinkCodeRequests(now: () => number): RateLimiter {
	return createRateLimiter(LINK_CODES_PER_WINDOW, LINK_CODE_WINDOW_MS, now);
}

// Both __Host- (SESSION_COOKIE is sessions.ts's): only this exact hostname
// can set them, so another site under alexle.dev can't plant or overwrite one
// (decision 0009).
const STATE_COOKIE = 'oauth_state';
const STATE_LIFETIME_S = 10 * 60;

const cookieOptions = { prefix: 'host', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' } as const;

function sameState(a: string, b: string): boolean {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
}

// /app's home page: the server list, or Login (decision 0038).
const HOME = '/app/';

/**
 * Which of a server's pages the viewer may open, for /app's server list and
 * navigation, so neither links a page that answers them 404.
 */
function pagesIn(server: ServerRights, hasBridges: boolean, hasCollections: boolean) {
	return {
		settings: server.admin,
		automations: server.admin,
		reminders: server.admin,
		minecraft: server.admin,
		minecraftAccounts: hasBridges,
		// Its sections are the moderators', each checking its own right (decision 0030).
		ffxiv: server.moderator,
		// An admin's way to create the first (B8e).
		collections: server.admin || hasCollections,
	};
}

// Who sees usernames: a flag and at most 10 role ids of 20 digits. The
// notices channel: one id.
const settingsLimit = jsonLimit(1024);

// /app's data (decision 0019): its guards answer in JSON, which fetch can act on.
const isApi = (c: Context) => c.req.path.startsWith('/api/');
// Opening a page's live stream isn't counted against the account's 120 reads
// a minute: the caps on open streams stand in for it, so reconnects after a
// deploy don't use up what the page's other reads need (decisions 0020, 0039
// and 0042). Named one by one rather than by a pattern, which would also let
// a later read whose path ends in /events go uncounted. Those that fetch the
// member as they open (asksDiscord) still count towards the 30.
export const STREAM_ROUTES = [
	'GET /api/servers/:guildId/collections/:collectionId/events',
	'GET /api/servers/:guildId/automations/events',
	'GET /api/servers/:guildId/ffxiv/trial-members/events',
	'GET /api/servers/:guildId/ffxiv/lodestone/events',
] as const satisfies readonly (keyof typeof ROUTE_ACCESS)[];
const STREAM_PATHS = STREAM_ROUTES.map(
	(route) => new RegExp(`^${route.slice('GET '.length).replace(/:[^/]+/g, '[^/]+')}$`),
);
const isStreamOpening = (c: Context) => c.req.method === 'GET' && STREAM_PATHS.some((path) => path.test(c.req.path));
const UNCHANGING_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createApp(options: AppOptions = { auth: null }): Hono<Env> {
	const { auth } = options;
	const fetchFn = options.fetch ?? fetch;
	const now = options.now ?? Date.now;
	const access = options.client ? serverAccess(options.client, now) : null;
	const memberNames = options.memberNames ?? createMemberNames(now);
	const usernames =
		options.usernames ?? createUsernames(options.client?.users ? { users: options.client.users } : null, now);
	const streams = options.streams ?? new LiveStreams();
	const hub = options.helpers ?? new HelperHub(now);
	const linkCodes = options.linkCodes ?? new LinkCodes(now);
	const app = new Hono<Env>();
	const loginGate = createLoginGate(now);
	const formTokens = createFormTokens(now);
	const visitorRequests = createRateLimiter(VISITOR_REQUESTS_PER_MINUTE, MINUTE_MS, now);
	const visitorLogins = createRateLimiter(VISITOR_LOGINS_PER_WINDOW, VISITOR_LOGIN_WINDOW_MS, now);
	const userReads = createRateLimiter(USER_READS_PER_MINUTE, MINUTE_MS, now);
	const userDiscordChecks = createRateLimiter(USER_DISCORD_CHECKS_PER_MINUTE, MINUTE_MS, now);
	const codeRequests = options.linkCodeRequests ?? createLinkCodeRequests(now);

	// For an account's limits, which count only /api/'s requests.
	const tooManyFromAccount = (c: Context, waitMs: number) => {
		setRetryAfter(c, waitMs);
		return c.json({ error: 'too-many-requests' }, 429);
	};
	// A path outside /api/ (a login, an old address) has no /app page to show
	// a 429 on, so it gets the message page (decision 0038).
	const tooMany = (c: Context, waitMs: number, message: string) => {
		if (isApi(c)) return tooManyFromAccount(c, waitMs);
		setRetryAfter(c, waitMs);
		return c.html(messagePage('Too many requests', message), 429);
	};
	const guildIn = (guildId: string) => options.client?.guilds.cache.get(guildId);
	// A change checks with Discord, not the 30 s answer (decision 0012).
	const freshRights = async (c: Context<Env>) =>
		access ? access.rightsIn(c.get('server').id, c.get('session').user_id, { fresh: true }) : null;

	app.use(
		secureHeaders({
			// Hono's default, no-referrer, makes browsers send `Origin: null` on the
			// dashboard's own form posts, which the CSRF check below then can't match.
			referrerPolicy: 'same-origin',
		}),
	);
	// Pages name the signed-in user, so the browser mustn't show a stored copy
	// after log-out (going back), nor keep one for the next person on the machine.
	// The generated pictures set their own, as they name no one.
	app.use(async (c, next) => {
		await next();
		if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
		// The bot's one page, the message page, has no scripts, styles, images
		// or forms (decision 0038); /app's policy is the Worker's (`_headers`).
		c.header('Content-Security-Policy', "default-src 'none'; form-action 'none'; frame-ancestors 'none'");
	});
	// Without a usable address every visitor shares one count, which would
	// look like the dashboard turning everyone away, so say so once.
	let warnedNoAddress = false;
	const visitorOf = (c: Context) => {
		const key = visitorKey(c.req.header('cf-connecting-ip'));
		if (key === UNKNOWN_VISITOR && !warnedNoAddress) {
			warnedNoAddress = true;
			console.warn(
				'Dashboard: a request came without a usable CF-Connecting-IP; all such requests share one rate limit.',
			);
		}
		return key;
	};
	// /health is left out: it touches neither Discord nor the database. So are
	// the helper's routes, which have their own limits: a busy bridge polls
	// more often than this allows a visitor.
	app.use(async (c, next) => {
		if (c.req.path === '/health' || c.req.path.startsWith('/minecraft/')) return next();
		const wait = visitorRequests.take(visitorOf(c));
		if (wait > 0) return tooMany(c, wait, 'Too many requests from your network. Please try again in a minute.');
		return next();
	});
	// Log out is the one form post left, from /app's pages (decision 0038).
	// Either check lets it through: an Origin of the exact public origin
	// (behind the tunnel the request's own URL is 127.0.0.1's), or
	// Sec-Fetch-Site: same-origin. A sibling site under alexle.dev has its own
	// Origin and is same-site, so it passes neither.
	app.use('/logout', csrf({ origin: auth ? auth.origin : [], secFetchSite: 'same-origin' }));
	// That check looks only at form-like content types, and /app sends JSON.
	// So every /api/ request that changes something passes the same rule
	// here, whatever it sends: one check for all of /api/, so a new route
	// can't forget it (decision 0019).
	app.use('/api/*', async (c, next) => {
		if (UNCHANGING_METHODS.has(c.req.method)) return next();
		const sameOrigin =
			(auth !== null && c.req.header('origin') === auth.origin) || c.req.header('sec-fetch-site') === 'same-origin';
		return sameOrigin ? next() : c.json({ error: 'forbidden' }, 403);
	});

	// For checking that the tunnel reaches the bot: it touches neither Discord
	// nor the database. /app asks it whether the bot is up, and reads the
	// version so a page open across a deploy can ask for a reload (decision
	// 0022); in a header, so the body stays the `ok` the setup's checks expect.
	const version = options.version ?? null;
	app.get('/health', (c) => {
		if (version) c.header(BOT_VERSION_HEADER, version);
		return c.text('ok');
	});

	// Public: the same files are on GitHub for any helper to post with.
	app.get('/pictures/generated/:file', (c) => {
		const match = /^(\d)\.png$/.exec(c.req.param('file'));
		const picture = match ? generatedPicture(Number(match[1])) : undefined;
		if (!picture) return c.notFound();
		c.header('Cache-Control', `public, max-age=${PICTURE_MAX_AGE_S}`);
		return c.body(new Uint8Array(picture), 200, { 'Content-Type': 'image/png' });
	});

	// The dashboard is /app's (decision 0038). Cloudflare's Redirect Rule answers / first, even
	// while the bot is down; this is for when the rule is missing. Not permanent, so browsers
	// don't keep it. With the slash, which `vite preview` needs and the Worker serves too.
	app.get('/', (c) => c.redirect(HOME, 302));

	const loginOff = (c: Context) => c.html(messagePage('Login unavailable', "Login isn't set up on this bot."), 503);

	app.get('/login', (c) => {
		if (!auth) return loginOff(c);
		const state = randomBytes(16).toString('base64url');
		setCookie(c, STATE_COOKIE, state, { ...cookieOptions, maxAge: STATE_LIFETIME_S });
		return c.redirect(authorizeUrl(auth, state), 302);
	});

	app.get('/auth/callback', async (c) => {
		if (!auth) return loginOff(c);
		const expected = getCookie(c, STATE_COOKIE, 'host');
		deleteCookie(c, STATE_COOKIE, cookieOptions);
		const { code, state, error } = c.req.query();
		if (error) {
			return c.html(messagePage('Login cancelled', "You weren't logged in: Discord's page was cancelled."), 400);
		}
		// The state ties this callback to a login this browser started, so a
		// link from someone else can't sign the visitor in as them.
		if (!code || !state || !expected || !sameState(state, expected)) {
			return c.html(messagePage('Login expired', 'That login link has expired or is invalid. Please try again.'), 400);
		}

		// Before the dashboard-wide gate, so one visitor can't use up everyone's logins.
		const wait = visitorLogins.take(visitorOf(c));
		if (wait > 0) return tooMany(c, wait, 'Too many logins from your network. Please try again in a few minutes.');
		if (!loginGate.tryTake()) {
			return c.html(messagePage('Too many logins', 'Too many logins right now. Please try again in a minute.'), 429);
		}
		let user;
		try {
			user = await discordUserFromCode(auth, code, fetchFn);
		} catch (cause) {
			if (cause instanceof DiscordRateLimitedError) loginGate.blockFor(cause.retryAfterMs);
			console.error('Dashboard login failed:', cause);
			return c.html(messagePage('Login failed', "Discord didn't complete the login. Please try again."), 502);
		}

		endSession(getCookie(c, SESSION_COOKIE, 'host'));
		const { token } = startSession({ id: user.id, username: user.name }, now());
		setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: Math.floor(SESSION_LIFETIME_MS / 1000) });
		return c.redirect(HOME, 302);
	});

	const notFound = (c: Context) => c.json({ error: 'not-found' }, 404);

	// /app's data gets a status it can act on: signed out, its page offers login.
	const requireSession: MiddlewareHandler<Env> = async (c, next) => {
		const session = sessionFromToken(getCookie(c, SESSION_COOKIE, 'host'), now());
		if (!session) return c.json({ error: 'signed-out' }, 401);
		// Per account, whichever sessions and addresses it uses: its pages may ask Discord about its servers.
		const counted = UNCHANGING_METHODS.has(c.req.method) ? userReads : userDiscordChecks;
		const wait = isStreamOpening(c) ? 0 : counted.take(session.user_id);
		if (wait > 0) return tooManyFromAccount(c, wait);
		c.set('session', session);
		return next();
	};

	// A read that fetches the member afresh for their own permissions (which
	// channels they may choose, which roles they may give): a call to Discord
	// on every load, so it counts as a write does (decision 0039), on top of
	// the read the session check counted.
	const asksDiscord: MiddlewareHandler<Env> = async (c, next) => {
		const wait = userDiscordChecks.take(c.get('session').user_id);
		if (wait > 0) return tooManyFromAccount(c, wait);
		return next();
	};

	// One answer, 404, whether the bot isn't in the server or the user isn't a
	// member: neither tells a visitor the server exists. Any member gets past,
	// as My Minecraft accounts is theirs; each route then requires its right.
	const requireServer: MiddlewareHandler<Env> = async (c, next) => {
		const rights = access && (await access.rightsIn(c.req.param('guildId') ?? '', c.get('session').user_id));
		if (!rights) return notFound(c);
		c.set('server', rights);
		return next();
	};

	// Each server route names the right it needs, after requireServer has
	// found the user's rights; the same 404 for one they lack, as for a
	// server they're not in. `member` needs no more than the guard's check.
	const RIGHT_OF = { admin: 'admin', moderator: 'moderator' } as const;
	const requires =
		(level: keyof typeof RIGHT_OF | 'member'): MiddlewareHandler<Env> =>
		async (c, next) =>
			level === 'member' || c.get('server')[RIGHT_OF[level]] ? next() : notFound(c);

	// The server list: signed-in, outside the server guard (decision 0038), so
	// its own registration, for this exact path.
	app.use('/api/servers', requireSession);
	// The wildcard matches /api/servers/:guildId itself too.
	app.use('/api/servers/:guildId/*', requireSession, requireServer);

	// Who is signed in and the servers they may open a page of, for /app's home
	// page (decision 0038), built field by field. Each server not in the 30 s
	// cache costs a member fetch (decision 0012), under the account's rate limit.
	app.get('/api/servers', async (c) => {
		const session = c.get('session');
		// A plain member sees a server only where there's a Minecraft server to
		// link or a collection to open. Read once, so the list and its pages agree.
		const guildIds = [...(options.client?.guilds.cache.values() ?? [])].map((guild) => guild.id);
		const withBridges = new Set(guildIds.filter((id) => getGuildBridges(id).length > 0));
		const withCollections = new Set(guildIds.filter((id) => getCollections(id).length > 0));
		const servers = access
			? await access.serversWithRights(session.user_id, (id) => withBridges.has(id) || withCollections.has(id))
			: [];
		return c.json({
			user: { name: session.username },
			servers: servers.map((server) => ({
				id: server.id,
				name: server.name,
				pages: pagesIn(server, withBridges.has(server.id), withCollections.has(server.id)),
			})),
		});
	});

	// The server's name and which of its pages the viewer may open, for /app's
	// navigation, as the server list links them: from the guard's own answer, so it
	// costs no Discord call of its own.
	app.get('/api/servers/:guildId', requires('member'), (c) => {
		const server = c.get('server');
		return c.json({
			name: server.name,
			pages: pagesIn(server, getGuildBridges(server.id).length > 0, getCollections(server.id).length > 0),
		});
	});

	// A server's reminders, read-only (decision 0038, P3): changing them is
	// still /reminder's. Built field by field, so nothing else of a row (its id,
	// when it was last sent) reaches the page. Where each stands comes from
	// reminderState, as the /reminder status embed's does, with the bot's clock
	// as `now`, so the page words times from it rather than the browser's own.
	app.get('/api/servers/:guildId/reminders', requires('admin'), (c) => {
		const server = c.get('server');
		const time = now();
		const masterEnabled = isGuildMasterEnabled(server.id);
		const channels = guildIn(server.id)?.channels.cache;
		return c.json({
			masterEnabled,
			max: MAX_REMINDERS_PER_GUILD,
			now: time,
			reminders: getGuildReminders(server.id).map((reminder) => ({
				label: reminder.reminder_label,
				channel: { id: reminder.channel_id, name: channels?.get(reminder.channel_id)?.name ?? null },
				intervalMinutes: reminder.interval_minutes,
				message: reminder.message,
				embed: reminder.embed === 1,
				state: reminderState(reminder, masterEnabled, time),
			})),
		});
	});

	// The member fetched afresh, for their roles and permissions, which the 30 s
	// answer doesn't hold; null if they've left or Discord didn't answer.
	const freshMember = async (guild: DashboardGuild, userId: string) => {
		try {
			return await guild.members.fetch({ user: userId, force: true, cache: false });
		} catch (error) {
			if (!isNoLongerMember(error)) {
				console.error(`Dashboard: couldn't fetch member ${userId} in ${guild.id}:`, error);
			}
			return null;
		}
	};

	// What the areas' route files take (routeGuards.ts).
	const routeDeps: RouteDeps = {
		now,
		streams,
		guildIn,
		requireAdmin: requires('admin'),
		freshRights,
		freshMember,
		asksDiscord,
		notFound,
		settingsLimit,
	};

	registerSettingsRoutes(app, {
		...routeDeps,
		...(options.commandOverrides && { commandOverrides: options.commandOverrides }),
	});

	registerAutomationRoutes(app, {
		...routeDeps,
		...(options.seedAutomations && { seedAutomations: options.seedAutomations }),
	});

	registerFfxivRoutes(app, {
		...routeDeps,
		requireModerator: requires('moderator'),
		cachedRights: (guildId, userId) => (access ? access.rightsIn(guildId, userId) : Promise.resolve(null)),
		memberNames,
		latestNews: options.lodestoneNews ?? lastRead,
	});

	registerCollectionsRoutes(app, {
		...routeDeps,
		requireMember: requires('member'),
		requireModerator: requires('moderator'),
		access,
		memberNames,
		usernames,
	});

	registerMinecraftRoutes(app, {
		...routeDeps,
		hub,
		memberNames,
		usernames,
		formTokens,
		...(options.pairing && { pairing: options.pairing }),
		...(auth && { auth }),
	});

	registerMinecraftAccountsRoutes(app, {
		...routeDeps,
		requireMember: requires('member'),
		hub,
		linkCodes,
		codeRequests,
	});

	app.post('/logout', (c) => {
		endSession(getCookie(c, SESSION_COOKIE, 'host'));
		deleteCookie(c, SESSION_COOKIE, cookieOptions);
		return c.redirect(HOME, 303);
	});

	// /app reads every /api/ answer as JSON; other paths keep Hono's plain 404.
	app.notFound((c) => (isApi(c) ? notFound(c) : c.text('404 Not Found', 404)));

	registerHelperRoutes(app, {
		hub,
		linkCodes,
		now,
		visitorOf,
		...(auth && { dashboardUrl: auth.origin }),
		...(options.announcer && { announcer: options.announcer }),
		guildOf: guildIn,
	});

	return app;
}
