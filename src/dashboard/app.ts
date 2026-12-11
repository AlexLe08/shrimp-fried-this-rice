import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import { DiscordRateLimitedError, authorizeUrl, discordUserFromCode, type AuthConfig, type Fetch } from './auth.ts';
import {
	serverAccess,
	type DashboardClient,
	type DashboardGuild,
	type DashboardMember,
	type ServerRights,
} from './access.ts';
import { automationsPage, problemWithServer, readAutomationInput, readEnabled } from './automationsApi.ts';
import { parseSpec } from '../automations/spec.ts';
import { findLoop } from '../automations/loops.ts';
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
import { createFormTokens } from './formTokens.ts';
import { createLoginGate } from './loginGate.ts';
import {
	MINUTE_MS,
	USER_REQUESTS_PER_MINUTE,
	VISITOR_LOGIN_WINDOW_MS,
	VISITOR_LOGINS_PER_WINDOW,
	VISITOR_REQUESTS_PER_MINUTE,
	UNKNOWN_VISITOR,
	createRateLimiter,
	setRetryAfter,
	type RateLimiter,
	visitorKey,
} from './rateLimit.ts';
import {
	LINK_PICTURES,
	accountsPage,
	addBridgePage,
	bridgeSettingsPage,
	homePage,
	messagePage,
	minecraftPage,
	pairedPage,
	regeneratePage,
	regeneratedPage,
	removePage,
	serverPage,
	serversPage,
	type AccountsCode,
	type AccountsView,
	type AddBridgeProblem,
	type BridgeSettingsView,
	type CodeProblem,
	type LinkPictureProblem,
	type RegenerateProblem,
	type RoleChoice,
	type SettingsValues,
	type UndeletedWebhookView,
} from './pages.ts';
import {
	collectionList,
	collectionMemberIds,
	catalogOf,
	collectionSnapshot,
	pageFor,
	readCollectionName,
	readItemEdit,
	readItemIds,
	readNewItem,
	readEntryChanges,
	readMemberEntryChanges,
	readMemberRemoval,
	readUsernameSettings,
	sharedPage,
	type PageViewer,
	type SharedPage,
} from './collectionsApi.ts';
import { SharedReads } from './sharedReads.ts';
import { LOOKUP_WAIT_MS, createMemberNames, type MemberNames } from '../core/memberNames.ts';
import { createUsernames, type Usernames } from '../core/usernames.ts';
import { LiveStreams } from './liveStreams.ts';
import { endSession, sessionFromToken, startSession } from './sessions.ts';
import { SESSION_LIFETIME_MS, type DashboardSession } from './storage.ts';
import { MAX_REMINDERS_PER_GUILD, getGuildReminders, isGuildMasterEnabled } from '../reminders/storage.ts';
import {
	MAX_USERNAME_ROLES,
	applyEntryChanges,
	applyModeratorEntryChanges,
	collectionTopic,
	addItem,
	createCollection,
	deleteCollection,
	deleteItems,
	getCollection,
	getCollections,
	getItems,
	getMembers,
	getUsernameSettings,
	joinCollection,
	renameCollection,
	setUsernameSettings,
	updateItem,
	takeOutMember,
} from '../collections/storage.ts';
import { MAX_ROLES_PER_TIER, getServerSettings, saveRoleSettings, setNoticesChannel } from '../settings/storage.ts';
import { readNoticesChannel, readRoleSettings } from './settingsApi.ts';
import {
	adminMayChoose,
	memberCanView,
	noticesChannelChoices,
	noticesChannelState,
	noticesChannelToPost,
	type PostableChannel,
} from '../settings/noticesChannel.ts';
import { dashboardEntriesNotice, memberRemovedNotice } from '../collections/messages.ts';
import { MAX_IMPORT_BYTES, importCatalog } from '../collections/catalog.ts';
import { exportCsv, exportFileName, readExport } from '../collections/exportCsv.ts';
import { isNoLongerMember } from '../core/discord.ts';
import { tiersOf } from '../settings/tiers.ts';
import { commandAccessIn, type AccessRole, type CommandOverridesReader } from '../settings/commandAccess.ts';
import { reminderState } from '../reminders/reminderState.ts';
import type { Announcer } from '../minecraft/announcement.ts';
import { bridgeSettings, checkPictureChange, checkSettingsChange, hiddenPostsOf } from '../minecraft/bridgeSettings.ts';
import type { BridgePairing } from '../minecraft/dashboardPairing.ts';
import { HelperHub, LEASE_MS, POLL_HOLD_MS } from '../minecraft/helperHub.ts';
import { registerHelperRoutes } from '../minecraft/helperRoutes.ts';
import { MARK_PERMISSIONS, isUnknownEmoji } from '../minecraft/downMark.ts';
import { BOT_PERMISSIONS, type BotPermission } from '../minecraft/pairing.ts';
import { queueLinkChanged } from '../minecraft/linkedPictures.ts';
import { POST_KINDS } from '../minecraft/bridge/settings.ts';
import { isPlayerName } from '../minecraft/bridge/shapes.ts';
import { GENERATED_AVATARS } from '../minecraft/bridge/avatars.ts';
import { LINK_CODE_TTL_MS, LinkCodes } from '../minecraft/linking.ts';
import {
	MAX_BRIDGES_PER_GUILD,
	MAX_PICTURES_PER_BRIDGE,
	deleteLink,
	deleteOwnLink,
	getBridge,
	getBridgeLinks,
	getGuildBridges,
	getMemberLinks,
	downMarkSettingsOf,
	getPlayerPictures,
	setLinkPicture,
	setPlayerPicture,
	updateBridgeSettings,
	type LinkPicture,
	type MinecraftBridge,
} from '../minecraft/storage.ts';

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
}

type Env = {
	Variables: {
		session: DashboardSession;
		server: ServerRights;
		/** The CSP's img-src for this response; without it, no images. */
		imageSources?: string;
	};
};

/**
 * Who may reach each route, which a test checks against the app's routes, so
 * a new route can't be added without saying (decision 0009: deny by default).
 * `signed-in` routes go through requireSession. `admin`, `owner` and
 * `member` routes are under /servers/:guildId, or /api/servers/:guildId for
 * `/app`'s data (decision 0019), where requireServer checks the user is a
 * member of that server before any handler runs, then the route's own
 * `requires` checks the right it needs: the server's admins for `admin` (its
 * settings, reminders and Minecraft bridges, decision 0025; who the admins are
 * is checked within the settings route, for the owner and Administrators), the
 * owner alone for `owner`, and nothing more for `member` (a member's own
 * Minecraft accounts, decision 0014). `helper`
 * routes are the Minecraft helper's, which open only with a bridge's keys
 * (minecraft/helperRoutes.ts). Under /api/ the guards answer in JSON (a 401
 * signed out, not a redirect), chosen by the path, not the level, so a right
 * means the same on a page and in `/app`'s data.
 */
export const ROUTE_ACCESS = {
	'GET /health': 'public',
	'GET /pictures/generated/:file': 'public',
	'GET /': 'public',
	'GET /login': 'public',
	'GET /auth/callback': 'public',
	'POST /logout': 'public',
	'GET /servers': 'signed-in',
	'GET /servers/:guildId': 'admin',
	'GET /servers/:guildId/minecraft': 'admin',
	'GET /servers/:guildId/minecraft/new': 'admin',
	'POST /servers/:guildId/minecraft/new': 'admin',
	'GET /servers/:guildId/minecraft/bridges/:bridgeId': 'admin',
	'POST /servers/:guildId/minecraft/bridges/:bridgeId': 'admin',
	'POST /servers/:guildId/minecraft/bridges/:bridgeId/pictures': 'admin',
	'POST /servers/:guildId/minecraft/bridges/:bridgeId/links/remove': 'admin',
	'GET /servers/:guildId/minecraft/bridges/:bridgeId/regenerate': 'admin',
	'POST /servers/:guildId/minecraft/bridges/:bridgeId/regenerate': 'admin',
	'GET /servers/:guildId/minecraft/bridges/:bridgeId/remove': 'admin',
	'POST /servers/:guildId/minecraft/bridges/:bridgeId/remove': 'admin',
	'GET /servers/:guildId/minecraft/accounts': 'member',
	'POST /servers/:guildId/minecraft/accounts/code': 'member',
	'POST /servers/:guildId/minecraft/accounts/unlink': 'member',
	'POST /servers/:guildId/minecraft/accounts/picture': 'member',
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
	'GET /api/servers/:guildId/collection-settings': 'owner',
	'POST /api/servers/:guildId/collection-settings': 'owner',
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

// Discord's CDN serves every member's picture (per-server, user and default).
const DISCORD_IMAGES = 'https://cdn.discordapp.com';
const SKIN_IMAGES = 'https://mc-heads.net';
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

// Both __Host-: only this exact hostname can set them, so another site under
// alexle.dev can't plant or overwrite one (decision 0009).
const SESSION_COOKIE = 'session';
const STATE_COOKIE = 'oauth_state';
const STATE_LIFETIME_S = 10 * 60;

const cookieOptions = { prefix: 'host', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' } as const;

function sameState(a: string, b: string): boolean {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
}

// A form field's text; empty when it's missing, or a file.
function formText(body: Record<string, unknown>, name: string): string {
	const value = body[name];
	return typeof value === 'string' ? value : '';
}

const bridgeRef = (bridge: MinecraftBridge) => ({ id: bridge.id, serverName: bridge.server_name });

// Bounds what's read of a form; each route's limit is well above its fields.
const formLimit = (maxSize: number) =>
	bodyLimit({ maxSize, onError: (c) => c.html(messagePage('Too large', 'That form was too large.'), 413) });
const smallForm = formLimit(1024);
// A CSV import (B8g), as the command takes: its file's bytes.
const importLimit = bodyLimit({ maxSize: MAX_IMPORT_BYTES, onError: (c) => c.json({ error: 'too-large' }, 413) });
// The rows left out an import's answer names; how many there were is `invalid`.
const SHOWN_INVALID_LINES = 100;
// A batch of ticks names at most a collection's 500 items, each a few digits.
const entriesLimit = bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: 'too-large' }, 413) });
// Who sees usernames: a flag and at most 10 role ids of 20 digits. The
// notices channel: one id.
const settingsLimit = bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: 'too-large' }, 413) });
// A spec of ten steps with long messages, and its name: well under 32 KiB.
const automationLimit = bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.json({ error: 'too-large' }, 413) });
// The server's settings: a flag and at most 10 role ids a tier, of 20 digits.
const roleSettingsLimit = bodyLimit({ maxSize: 2048, onError: (c) => c.json({ error: 'too-large' }, 413) });

// /app's data (decision 0019): its guards answer in JSON, which fetch can act on.
const isApi = (c: Context) => c.req.path.startsWith('/api/');
// Opening a page's stream isn't counted against the account's per-minute
// limit: the caps on open streams stand in for it, so reconnects after a
// deploy don't use up what ticks need (decision 0020).
const STREAM_PATH = /^\/api\/servers\/[^/]+\/collections\/[^/]+\/events$/;
const isStreamOpening = (c: Context) => c.req.method === 'GET' && STREAM_PATH.test(c.req.path);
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
	const userRequests = createRateLimiter(USER_REQUESTS_PER_MINUTE, MINUTE_MS, now);
	const codeRequests = options.linkCodeRequests ?? createLinkCodeRequests(now);

	const tooMany = (c: Context, waitMs: number, message: string) => {
		setRetryAfter(c, waitMs);
		if (isApi(c)) return c.json({ error: 'too-many-requests' }, 429);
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
		// Set here rather than by secureHeaders, which fixes its value before the
		// route runs: the pages have no scripts or styles and post forms only to
		// the dashboard, and show images only where the route says (My Minecraft
		// accounts' previews).
		c.header(
			'Content-Security-Policy',
			`default-src 'none'; img-src ${c.get('imageSources') ?? "'none'"}; form-action 'self'; frame-ancestors 'none'`,
		);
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
	// Form posts only from the dashboard's own pages. Either check lets one
	// through: an Origin of the exact public origin (behind the tunnel the
	// request's own URL is 127.0.0.1's), or Sec-Fetch-Site: same-origin. A
	// sibling site under alexle.dev has its own Origin and is same-site, so it
	// passes neither.
	app.use(csrf({ origin: auth ? auth.origin : [], secFetchSite: 'same-origin' }));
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

	app.get('/', (c) => {
		const session = sessionFromToken(getCookie(c, SESSION_COOKIE, 'host'), now());
		return c.html(homePage(session ? session.username : null, auth !== null));
	});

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
		return c.redirect('/', 302);
	});

	const notFound = (c: Context) =>
		isApi(c)
			? c.json({ error: 'not-found' }, 404)
			: c.html(messagePage('Not found', "There's nothing here, or it isn't yours to see."), 404);

	// Signed out, a page goes back to the home page, which offers login; /app
	// gets a status it can act on, and offers login itself.
	const requireSession: MiddlewareHandler<Env> = async (c, next) => {
		const session = sessionFromToken(getCookie(c, SESSION_COOKIE, 'host'), now());
		if (!session) return isApi(c) ? c.json({ error: 'signed-out' }, 401) : c.redirect('/', 302);
		// Per account, whichever sessions and addresses it uses: its pages may ask Discord about its servers.
		const wait = isStreamOpening(c) ? 0 : userRequests.take(session.user_id);
		if (wait > 0) return tooMany(c, wait, 'Too many requests from your account. Please try again in a minute.');
		c.set('session', session);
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
	const RIGHT_OF = { admin: 'admin', moderator: 'moderator', owner: 'owner' } as const;
	const requires =
		(level: keyof typeof RIGHT_OF | 'member'): MiddlewareHandler<Env> =>
		async (c, next) =>
			level === 'member' || c.get('server')[RIGHT_OF[level]] ? next() : notFound(c);

	app.use('/servers', requireSession);
	// The wildcard matches /servers/:guildId itself too, so one registration
	// covers the server's page and everything under it.
	app.use('/servers/:guildId/*', requireSession, requireServer);
	app.use('/api/servers/:guildId/*', requireSession, requireServer);

	// The server's name and which of its pages the viewer may open, for /app's
	// navigation, as /servers links them: from the guard's own answer, so it
	// costs no Discord call of its own.
	app.get('/api/servers/:guildId', requires('member'), (c) => {
		const server = c.get('server');
		const hasBridges = getGuildBridges(server.id).length > 0;
		return c.json({
			name: server.name,
			pages: {
				settings: server.admin,
				automations: server.admin,
				reminders: server.admin,
				minecraft: server.admin,
				minecraftAccounts: hasBridges,
				// An admin's way to create the first (B8e).
				collections: server.admin || getCollections(server.id).length > 0,
				collectionSettings: server.owner,
			},
		});
	});

	app.get('/api/servers/:guildId/collections', requires('member'), (c) => {
		const server = c.get('server');
		return c.json({ collections: collectionList(server.id), canAdmin: server.admin });
	});

	// Bounded so a long run of digits can't become an imprecise number.
	const collectionIdOf = (c: Context) => {
		const id = c.req.param('collectionId') ?? '';
		return /^\d{1,15}$/.test(id) ? Number(id) : null;
	};

	// /api's writes take only JSON (the CSV import aside), which a page
	// elsewhere can't send without the browser asking first. The body is read
	// before Discord is asked; undefined if it wasn't sent as JSON, null if it
	// doesn't parse.
	const jsonBody = async (c: Context<Env>) =>
		c.req.header('content-type')?.startsWith('application/json') ? await c.req.json().catch(() => null) : undefined;
	const notJson = (c: Context<Env>) => c.json({ error: 'unsupported-content-type' }, 415);

	// The member afresh before a write (decision 0012): leaving, a timeout or a
	// role taken away within the 30 s answer counts. A member in timeout is
	// refused, as Discord refuses them its commands, and told why, as it's
	// their own server; null if they may go on.
	const refusedAfresh = async (c: Context<Env>, right?: 'moderator' | 'admin') => {
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		if (fresh.inTimeout) return c.json({ error: 'timed-out' }, 403);
		if (right && !fresh[right]) return c.json({ error: `not-${right}` }, 403);
		return null;
	};

	// A storage write's refusal: the collection or item gone, a name it won't
	// take, or one the admin can act on (a name taken, the limit), a 409.
	const storageRefusal = (c: Context<Env>, error: 'not_found' | 'invalid' | 'duplicate' | 'limit') =>
		error === 'not_found' ? notFound(c) : c.json({ error }, error === 'invalid' ? 400 : 409);

	// Decisions 0021 and 0025. From the 30 s answer, so a change to who may see
	// usernames or moderate reaches a page within it, and an open stream at
	// its next re-check.
	const viewerOf = (userId: string, rights: ServerRights): PageViewer => ({
		userId,
		showUsernames: rights.seeUsernames,
		moderator: rights.moderator,
		admin: rights.admin,
	});

	// A page as every viewer who sees the same thing sees it. The database is
	// read before the wait for names, as a shared build may outlast the
	// streams waiting on it, and shutdown closes the database after them.
	const buildPage = async (guildId: string, id: number, showUsernames: boolean) => {
		const snapshot = collectionSnapshot(guildId, id);
		const guild = guildIn(guildId);
		if (!snapshot || !guild) return undefined;
		// The cache is near empty after a restart, so names are asked of Discord.
		const started = performance.now();
		const memberOf = await memberNames.lookup(guild, snapshot.memberIds);
		let usernameOf: ((userId: string) => string | undefined) | undefined;
		if (showUsernames) {
			// Only those Discord said have left: one not named yet is still in
			// the server, and has their name and username at a later read, so
			// asking about them would spend the budget leavers need. Both lookups
			// share one wait, so a page still answers within the dashboard's
			// 2 s grace at shutdown; what's late is there at the next read.
			const left = snapshot.memberIds.filter((userId) => memberOf(userId) === null);
			usernameOf = await usernames.lookup(left, LOOKUP_WAIT_MS - (performance.now() - started));
		}
		return sharedPage(snapshot, showUsernames, memberOf, usernameOf);
	};
	const sharedPages = new SharedReads<SharedPage | undefined>();

	// The page's data, for its route and its stream alike, so the two can't
	// differ in what a viewer sees; undefined if the collection isn't there.
	// `reuse` for a stream reading after a change, with every other stream on it.
	const readPage = async (guildId: string, id: number, viewer: PageViewer, reuse = false) => {
		const { showUsernames } = viewer;
		const shared = await sharedPages.read(
			collectionTopic(id),
			`${guildId}/${id}/${showUsernames}`,
			() => buildPage(guildId, id, showUsernames),
			{ reuse },
		);
		return shared && pageFor(shared, viewer);
	};

	app.get('/api/servers/:guildId/collections/:collectionId', requires('member'), async (c) => {
		const server = c.get('server');
		const id = collectionIdOf(c);
		if (id === null) return notFound(c);
		const page = await readPage(server.id, id, viewerOf(c.get('session').user_id, server));
		// Already JSON (pageFor), so the shared page isn't serialised again.
		return page ? c.body(page, 200, { 'Content-Type': 'application/json' }) : notFound(c);
	});

	// The page's live updates (decision 0020): its data when the stream opens,
	// so a reconnect reads afresh, and again after each change to the
	// collection, worked out for this viewer as the route above.
	app.get('/api/servers/:guildId/collections/:collectionId/events', requires('member'), (c) => {
		const server = c.get('server');
		const id = collectionIdOf(c);
		if (id === null || !collectionMemberIds(server.id, id)) return notFound(c);
		const token = getCookie(c, SESSION_COOKIE, 'host');
		const userId = c.get('session').user_id;
		let viewer = viewerOf(userId, server);
		return streams.open(c, userId, {
			topic: collectionTopic(id),
			// Touches the database only before its first await (buildPage), so
			// it needs no signal.
			async read(_signal, afterChange) {
				const page = await readPage(server.id, id, viewer, afterChange);
				return page ? { data: page } : { end: 'not-found' };
			},
			// The 30 s answer, as on a page load (decision 0012); and the
			// session, so a page left open on a shared machine stops once its
			// user has logged out.
			async recheck() {
				if (!sessionFromToken(token, now())) return 'signed-out';
				const rights = access && (await access.rightsIn(server.id, userId));
				if (!rights) return 'not-found';
				const before = viewer;
				viewer = viewerOf(userId, rights);
				const same =
					viewer.showUsernames === before.showUsernames &&
					viewer.moderator === before.moderator &&
					viewer.admin === before.admin;
				return same ? null : 'reread';
			},
		});
	});

	app.post('/api/servers/:guildId/collections/:collectionId/entries', requires('member'), entriesLimit, async (c) => {
		const server = c.get('server');
		const id = collectionIdOf(c);
		if (id === null) return notFound(c);
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const batch = readEntryChanges(body);
		if (!batch) return c.json({ error: 'invalid' }, 400);
		const refused = await refusedAfresh(c);
		if (refused) return refused;
		const userId = c.get('session').user_id;
		const result = applyEntryChanges(server.id, id, userId, batch.obtained, batch.missing, now());
		if (result === 'not-joined') return c.json({ error: 'not-joined' }, 403);
		return result ? c.json(result) : notFound(c);
	});

	// The page's Join button (B6f): a member's rows only once they opt in, as
	// /collection join does. Joining twice changes nothing, so it needs no token.
	app.post('/api/servers/:guildId/collections/:collectionId/join', requires('member'), async (c) => {
		const server = c.get('server');
		const id = collectionIdOf(c);
		if (id === null) return notFound(c);
		const refused = await refusedAfresh(c);
		if (refused) return refused;
		const joined = joinCollection(server.id, id, c.get('session').user_id, now());
		return joined === undefined ? notFound(c) : c.json({ joined });
	});

	// The member a Save would tell, fetched afresh for their permissions in
	// the notices channel; 'left' if Discord says they're not in the server,
	// null if it couldn't answer.
	const memberToNotify = async (guild: DashboardGuild, userId: string) => {
		try {
			return await guild.members.fetch({ user: userId, force: true, cache: false });
		} catch (error) {
			if (isNoLongerMember(error)) return 'left' as const;
			console.error(`Dashboard: couldn't fetch member ${userId} in ${guild.id} for a notice:`, error);
			return null;
		}
	};

	// A moderator's Save of another member's entries (decision 0024). Every
	// check comes before the write, so a refused Save changes nothing; then one
	// transaction, and one message in the notices channel pinging only that
	// member. Refusals are 409s the page explains, as the moderator can act on
	// each (set a channel, pick a member again).
	app.post(
		'/api/servers/:guildId/collections/:collectionId/members/entries',
		requires('moderator'),
		entriesLimit,
		async (c) => {
			const server = c.get('server');
			const id = collectionIdOf(c);
			if (id === null) return notFound(c);
			const body = await jsonBody(c);
			if (body === undefined) return notJson(c);
			const batch = readMemberEntryChanges(body);
			if (!batch) return c.json({ error: 'invalid' }, 400);
			const refused = await refusedAfresh(c, 'moderator');
			if (refused) return refused;
			const collection = getCollection(server.id, id);
			const guild = guildIn(server.id);
			if (!collection || !guild) return notFound(c);
			// Named by place and when they joined, as the page has no IDs
			// (decision 0021): a member who left or joined since the page read
			// shifts the places, and the joining time tells.
			const target = getMembers(id)[batch.member.place];
			if (target?.joined_at !== batch.member.joinedAt) return c.json({ error: 'members-changed' }, 409);
			const moderatorId = c.get('session').user_id;
			// Their own column is ticked as a member's, with no one to tell.
			if (target.user_id === moderatorId) return c.json({ error: 'yourself' }, 400);
			const channel = noticesChannelToPost(guild, getServerSettings(server.id).noticesChannelId);
			if (typeof channel === 'string') return c.json({ error: channel }, 409);
			const member = await memberToNotify(guild, target.user_id);
			if (member === 'left') return c.json({ error: 'member-left' }, 409);
			if (!member) return c.json({ error: 'unavailable' }, 503);
			if (!memberCanView(channel, member)) return c.json({ error: 'member-cannot-see' }, 409);
			// Checked again in the transaction: the members may have changed
			// while Discord was asked.
			const result = applyModeratorEntryChanges(
				server.id,
				id,
				target.user_id,
				moderatorId,
				batch.obtained,
				batch.missing,
				now(),
			);
			if (result === undefined) return notFound(c);
			if (result === 'not-joined') return c.json({ error: 'members-changed' }, 409);
			const changed = result.obtained.length + result.missing.length;
			if (changed === 0) return c.json({ changed, skipped: result.skipped, told: false });
			// Read before the message is sent, which may finish after shutdown
			// has closed the database.
			const items = getItems(id);
			const namesOf = (ids: number[]) => {
				const wanted = new Set(ids);
				return items.filter((item) => wanted.has(item.id)).map((item) => item.name);
			};
			const content = dashboardEntriesNotice({
				memberId: target.user_id,
				moderatorId,
				collectionName: collection.name,
				obtained: namesOf(result.obtained),
				missing: namesOf(result.missing),
			});
			// The change stands if Discord refuses the message; the page asks
			// the moderator to tell the member (decisions 0023 and 0024).
			let told = true;
			try {
				await channel.send({ content, allowedMentions: { users: [target.user_id] } });
			} catch (error) {
				told = false;
				console.error(`Dashboard: couldn't tell ${target.user_id} of a moderator's change to their entries:`, error);
			}
			return c.json({ changed, skipped: result.skipped, told });
		},
	);

	// A moderator taking a member out of a collection with their entries
	// (decision 0024): the Save's checks, except that a member who has left
	// the server is taken out without a notice, as no channel can reach them
	// and the rule would keep their entries for good (decision 0023's one
	// exception). `notice` says which: 'sent', 'refused' by Discord after the
	// change (the page asks the moderator to tell them), or 'left-server'.
	app.post(
		'/api/servers/:guildId/collections/:collectionId/members/remove',
		requires('moderator'),
		settingsLimit,
		async (c) => {
			const server = c.get('server');
			const id = collectionIdOf(c);
			if (id === null) return notFound(c);
			const body = await jsonBody(c);
			if (body === undefined) return notJson(c);
			const removal = readMemberRemoval(body);
			if (!removal) return c.json({ error: 'invalid' }, 400);
			const refused = await refusedAfresh(c, 'moderator');
			if (refused) return refused;
			const collection = getCollection(server.id, id);
			const guild = guildIn(server.id);
			if (!collection || !guild) return notFound(c);
			const { place, joinedAt } = removal.member;
			const target = getMembers(id)[place];
			if (target?.joined_at !== joinedAt) return c.json({ error: 'members-changed' }, 409);
			const moderatorId = c.get('session').user_id;
			// Leaving is the member's own to do, with /collection leave.
			if (target.user_id === moderatorId) return c.json({ error: 'yourself' }, 400);
			// Read before Discord is asked, as shutdown may close the database meanwhile.
			const { noticesChannelId } = getServerSettings(server.id);
			const member = await memberToNotify(guild, target.user_id);
			if (!member) return c.json({ error: 'unavailable' }, 503);
			let channel: PostableChannel | null = null;
			if (member !== 'left') {
				const found = noticesChannelToPost(guild, noticesChannelId);
				if (typeof found === 'string') return c.json({ error: found }, 409);
				if (!memberCanView(found, member)) return c.json({ error: 'member-cannot-see' }, 409);
				channel = found;
			}
			// By when they joined too: they may have left, or left and joined
			// again, while Discord was asked.
			const entries = takeOutMember(server.id, id, target.user_id, joinedAt);
			if (entries === undefined) return notFound(c);
			if (entries === 'not-member') return c.json({ error: 'members-changed' }, 409);
			if (!channel) return c.json({ entries, notice: 'left-server' });
			const content = memberRemovedNotice({
				memberId: target.user_id,
				moderatorId,
				collectionName: collection.name,
				entries,
				onDashboard: true,
			});
			try {
				await channel.send({ content, allowedMentions: { users: [target.user_id] } });
			} catch (error) {
				console.error(`Dashboard: couldn't tell ${target.user_id} they were taken out of collection ${id}:`, error);
				return c.json({ entries, notice: 'refused' });
			}
			return c.json({ entries, notice: 'sent' });
		},
	);

	// The catalog's writes (B8e), as /collectionadmin's catalog subcommands,
	// for a server's admins (decision 0025). None pings anyone, so they apply
	// at once, a delete after the page's confirmation. JSON only, as the other
	// writes; refusals the admin can act on (a name taken, the limit) are 409s.
	// The admin afresh first (decision 0012).
	app.post('/api/servers/:guildId/collections', requires('admin'), settingsLimit, async (c) => {
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const name = readCollectionName(body);
		if (name === null) return c.json({ error: 'invalid' }, 400);
		const refused = await refusedAfresh(c, 'admin');
		if (refused) return refused;
		const result = createCollection(c.get('server').id, name, now());
		if (!result.ok) return storageRefusal(c, result.error);
		return c.json({ id: result.value.id, name: result.value.name });
	});

	app.get('/api/servers/:guildId/collections/:collectionId/catalog', requires('admin'), (c) => {
		const id = collectionIdOf(c);
		const catalog = id === null ? undefined : catalogOf(c.get('server').id, id);
		return catalog ? c.json(catalog) : notFound(c);
	});

	app.post('/api/servers/:guildId/collections/:collectionId/rename', requires('admin'), settingsLimit, async (c) => {
		const id = collectionIdOf(c);
		if (id === null) return notFound(c);
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const name = readCollectionName(body);
		if (name === null) return c.json({ error: 'invalid' }, 400);
		const refused = await refusedAfresh(c, 'admin');
		if (refused) return refused;
		const result = renameCollection(c.get('server').id, id, name);
		if (!result.ok) return storageRefusal(c, result.error);
		return c.json({ name: result.value.name });
	});

	// Deleting twice deletes once: `deleted` is false if it had gone already,
	// as another admin may have deleted it while this one confirmed.
	app.post('/api/servers/:guildId/collections/:collectionId/delete', requires('admin'), async (c) => {
		const id = collectionIdOf(c);
		if (id === null) return notFound(c);
		const refused = await refusedAfresh(c, 'admin');
		if (refused) return refused;
		return c.json({ deleted: deleteCollection(c.get('server').id, id) });
	});

	// The catalog's items (B8f), as `/collectionadmin item add`, `edit` and
	// `remove`, with the collections' checks above.
	app.post('/api/servers/:guildId/collections/:collectionId/items', requires('admin'), settingsLimit, async (c) => {
		const id = collectionIdOf(c);
		if (id === null) return notFound(c);
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const item = readNewItem(body);
		if (!item) return c.json({ error: 'invalid' }, 400);
		const refused = await refusedAfresh(c, 'admin');
		if (refused) return refused;
		const result = addItem(c.get('server').id, id, item);
		if (!result.ok) return storageRefusal(c, result.error);
		const { id: itemId, name, category } = result.value;
		return c.json({ id: itemId, name, category });
	});

	app.post(
		'/api/servers/:guildId/collections/:collectionId/items/edit',
		requires('admin'),
		settingsLimit,
		async (c) => {
			const id = collectionIdOf(c);
			if (id === null) return notFound(c);
			const body = await jsonBody(c);
			if (body === undefined) return notJson(c);
			const edit = readItemEdit(body);
			if (!edit) return c.json({ error: 'invalid' }, 400);
			const refused = await refusedAfresh(c, 'admin');
			if (refused) return refused;
			const { item, ...changes } = edit;
			// The item's id is only what the page sent: it must be this collection's.
			const result = updateItem(c.get('server').id, item, changes, id);
			if (!result.ok) return storageRefusal(c, result.error);
			const { name, category } = result.value;
			return c.json({ id: item, name, category });
		},
	);

	// Removing several at once, after a bad import: one transaction, items
	// gone meanwhile skipped and not counted.
	app.post(
		'/api/servers/:guildId/collections/:collectionId/items/remove',
		requires('admin'),
		entriesLimit,
		async (c) => {
			const id = collectionIdOf(c);
			if (id === null) return notFound(c);
			const body = await jsonBody(c);
			if (body === undefined) return notJson(c);
			const items = readItemIds(body);
			if (!items) return c.json({ error: 'invalid' }, 400);
			const refused = await refusedAfresh(c, 'admin');
			if (refused) return refused;
			const removed = deleteItems(c.get('server').id, id, items);
			return removed === undefined ? notFound(c) : c.json({ removed });
		},
	);

	// A CSV of items (B8g), as `/collectionadmin item import`: the file's
	// bytes as text/csv, which a page elsewhere can't send without the
	// browser asking first, as with JSON. UTF-8 or refused, as the command
	// refuses it: Excel's plain CSV in another encoding would garble names.
	app.post('/api/servers/:guildId/collections/:collectionId/import', requires('admin'), importLimit, async (c) => {
		const id = collectionIdOf(c);
		if (id === null) return notFound(c);
		if (!c.req.header('content-type')?.startsWith('text/csv')) {
			return c.json({ error: 'unsupported-content-type' }, 415);
		}
		let text: string;
		try {
			text = new TextDecoder('utf-8', { fatal: true }).decode(await c.req.arrayBuffer());
		} catch {
			return c.json({ error: 'not-utf8' }, 400);
		}
		const refused = await refusedAfresh(c, 'admin');
		if (refused) return refused;
		const result = importCatalog(c.get('server').id, id, text);
		if (!result) return notFound(c);
		const { added, duplicates, overLimit, invalid, invalidLines } = result;
		return c.json({ added, duplicates, overLimit, invalid, invalidLines: invalidLines.slice(0, SHOWN_INVALID_LINES) });
	});

	// A collection as the command's spreadsheet, without the member ID column:
	// the site sends no user IDs (decision 0021, the owner's call of
	// 2026-12-08). Members are named as the page names them, a name Discord
	// hasn't given being "Unknown member" with their place. A read, so the
	// 30 s answer will do, as for the catalog's.
	app.get('/api/servers/:guildId/collections/:collectionId/export', requires('admin'), async (c) => {
		const server = c.get('server');
		const id = collectionIdOf(c);
		const collection = id === null ? undefined : getCollection(server.id, id);
		const guild = guildIn(server.id);
		if (!collection || !guild) return notFound(c);
		// Read before the wait for names: shutdown closes the database after it.
		const data = readExport(collection);
		const memberOf = await memberNames.lookup(
			guild,
			data.members.map((member) => member.userId),
		);
		// The lookup waits 1.5 s, and Discord names 100 members a request, 20
		// requests a minute: soon after a restart, a large collection's file
		// would keep many as Unknown for good, where the page fills them in at
		// its next read. Counted, so the page can say so and offer a retry.
		let unnamed = 0;
		const csv = exportCsv(
			data,
			(userId, place) => {
				const name = memberOf(userId)?.displayName;
				if (name !== undefined) return name;
				unnamed++;
				return `Unknown member ${place + 1}`;
			},
			{ memberIds: false },
		);
		// A byte order mark, so Excel reads accented names as UTF-8, as the command's file has.
		return c.body(`\uFEFF${csv}`, 200, {
			'Content-Type': 'text/csv; charset=utf-8',
			// The name is a slug of ASCII letters, digits and dashes, so it needs no quoting rules.
			'Content-Disposition': `attachment; filename="${exportFileName(collection.name)}"`,
			'Cache-Control': 'no-store',
			'Unnamed-Members': String(unnamed),
		});
	});

	app.get('/servers', async (c) => {
		// A plain member sees a server only where there's a Minecraft server to
		// link or a collection to open. Read once, so the list and its links agree.
		const guildIds = [...(options.client?.guilds.cache.values() ?? [])].map((guild) => guild.id);
		const withBridges = new Set(guildIds.filter((id) => getGuildBridges(id).length > 0));
		const withCollections = new Set(guildIds.filter((id) => getCollections(id).length > 0));
		const hasBridges = (guildId: string) => withBridges.has(guildId);
		const hasCollections = (guildId: string) => withCollections.has(guildId);
		const servers = access
			? await access.serversWithRights(c.get('session').user_id, (id) => hasBridges(id) || hasCollections(id))
			: [];
		return c.html(
			serversPage(
				servers.map((server) => ({
					...server,
					hasBridges: hasBridges(server.id),
					hasCollections: hasCollections(server.id),
				})),
			),
		);
	});

	app.get('/servers/:guildId', requires('admin'), (c) => {
		const server = c.get('server');
		const time = now();
		const masterEnabled = isGuildMasterEnabled(server.id);
		const channels = guildIn(server.id)?.channels.cache;
		const reminders = getGuildReminders(server.id).map((reminder) => ({
			label: reminder.reminder_label,
			channelId: reminder.channel_id,
			channelName: channels?.get(reminder.channel_id)?.name ?? null,
			intervalMinutes: reminder.interval_minutes,
			message: reminder.message,
			embed: reminder.embed === 1,
			state: reminderState(reminder, masterEnabled, time),
		}));
		return c.html(serverPage(server, { masterEnabled, reminders, max: MAX_REMINDERS_PER_GUILD, now: time }));
	});

	app.get('/servers/:guildId/minecraft', requires('admin'), (c) => {
		const server = c.get('server');
		const channels = guildIn(server.id)?.channels.cache;
		const channel = (id: string) => ({ id, name: channels?.get(id)?.name ?? null });
		const bridges = getGuildBridges(server.id).map((bridge) => ({
			id: bridge.id,
			serverName: bridge.server_name,
			chat: channel(bridge.chat_channel_id),
			alerts: channel(bridge.alerts_channel_id),
			announced: bridge.announced_channel_id === bridge.chat_channel_id,
			state: hub.stateOf(bridge.id),
		}));
		const roles = guildIn(server.id)?.roles.cache;
		const adminRoles = getServerSettings(server.id).adminRoleIds.map((id) => ({
			id,
			name: roles?.get(id)?.name ?? null,
		}));
		return c.html(
			minecraftPage(server, {
				bridges,
				max: MAX_BRIDGES_PER_GUILD,
				adminRoles,
			}),
		);
	});

	// Roles that may be chosen: not @everyone (its id is the server's), which
	// would give every member the right, nor one an integration holds, which
	// can't be given to members. Highest first, as Discord lists them.
	const roleChoices = (guildId: string): RoleChoice[] => {
		const roles = guildIn(guildId)?.roles.cache;
		if (!roles) return [];
		return [...roles.values()]
			.filter((role) => role.id !== guildId && !role.managed)
			.sort((a, b) => b.position - a.position)
			.map(({ id, name }) => ({ id, name }));
	};
	// Who sees members' usernames on the collections page (decision 0021), for
	// the owner's page in /app. A chosen role the server no longer has (deleted
	// while the bot was down) isn't shown, and goes at the next save.
	const usernameSettingsOf = (guildId: string) => {
		const choices = roleChoices(guildId);
		const offered = new Set(choices.map((choice) => choice.id));
		const settings = getUsernameSettings(guildId);
		return {
			manageServer: settings.manageServer,
			roleIds: settings.roleIds.filter((id) => offered.has(id)),
			choices,
			maxRoles: MAX_USERNAME_ROLES,
		};
	};

	app.get('/api/servers/:guildId/collection-settings', requires('owner'), (c) =>
		c.json(usernameSettingsOf(c.get('server').id)),
	);

	app.post('/api/servers/:guildId/collection-settings', requires('owner'), settingsLimit, async (c) => {
		const server = c.get('server');
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const settings = readUsernameSettings(body);
		if (!settings) return c.json({ error: 'invalid' }, 400);
		// After the server changes hands, the cached answer still calls the
		// former owner its owner for up to 30 s.
		const fresh = await freshRights(c);
		if (!fresh?.owner) return notFound(c);
		const offered = new Set(roleChoices(server.id).map((choice) => choice.id));
		if (!settings.roleIds.every((id) => offered.has(id))) return c.json({ error: 'unknown-role' }, 400);
		const saved = setUsernameSettings(server.id, settings);
		if (!saved.ok) return c.json({ error: saved.error }, 400);
		return c.json(usernameSettingsOf(server.id));
	});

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

	app.get('/api/servers/:guildId/settings', requires('admin'), (c) => {
		const server = c.get('server');
		return c.json(settingsPageOf(server.id, server.changeAdmins));
	});

	app.post('/api/servers/:guildId/settings', requires('admin'), roleSettingsLimit, async (c) => {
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
	app.get('/api/servers/:guildId/settings/command-access', requires('admin'), async (c) => {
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
	const noticesChannelOf = (guild: DashboardGuild, admin: object, channelId: string | null) => ({
		current: noticesChannelState(guild, admin, channelId),
		choices: noticesChannelChoices(guild, admin),
	});

	app.get('/api/servers/:guildId/settings/notices-channel', requires('admin'), async (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		// Read before Discord is asked, which may answer after shutdown has
		// closed the database.
		const { noticesChannelId } = getServerSettings(server.id);
		const admin = guild && (await freshMember(guild, c.get('session').user_id));
		if (!guild || !admin) return notFound(c);
		return c.json(noticesChannelOf(guild, admin, noticesChannelId));
	});

	app.post('/api/servers/:guildId/settings/notices-channel', requires('admin'), settingsLimit, async (c) => {
		const server = c.get('server');
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const sent = readNoticesChannel(body);
		if (!sent) return c.json({ error: 'invalid' }, 400);
		// Two calls to Discord: the rights afresh (decision 0012), then the
		// member for their permissions in the channel, which the rights don't keep.
		const fresh = await freshRights(c);
		const guild = guildIn(server.id);
		const admin = fresh?.admin && guild ? await freshMember(guild, c.get('session').user_id) : null;
		if (!guild || !admin) return notFound(c);
		// A channel the bot can't post in is accepted, and the page says so: the
		// admin may grant the bot its permissions after choosing.
		if (sent.channelId !== null && !adminMayChoose(guild, admin, sent.channelId)) {
			return c.json({ error: 'unusable-channel' }, 400);
		}
		setNoticesChannel(server.id, sent.channelId);
		return c.json(noticesChannelOf(guild, admin, sent.channelId));
	});

	// Automations (decision 0028), the admins' to see and change (decision
	// 0025). Each answer is the whole page, for this admin, whose roles and
	// channels are fetched afresh: what they may give and post in depends on
	// them, as for the notices channel.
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
		if (!options.seedAutomations) return;
		seeding.add(guildId);
		options
			.seedAutomations(guildId)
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

	app.get('/api/servers/:guildId/automations', requires('admin'), async (c) => {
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
	app.get('/api/servers/:guildId/automations/events', requires('admin'), async (c) => {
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

	app.post('/api/servers/:guildId/automations', requires('admin'), automationLimit, (c) => saveAutomation(c, null));

	app.post('/api/servers/:guildId/automations/:automationId', requires('admin'), automationLimit, (c) => {
		const id = automationIdOf(c);
		return id === null ? notFound(c) : saveAutomation(c, id);
	});

	app.post('/api/servers/:guildId/automations/:automationId/enabled', requires('admin'), settingsLimit, async (c) => {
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

	app.post('/api/servers/:guildId/automations/:automationId/delete', requires('admin'), settingsLimit, async (c) => {
		const id = automationIdOf(c);
		if (id === null) return notFound(c);
		const found = await adminAfresh(c);
		if (!found) return notFound(c);
		// As a collection's delete: already gone (another tab's) isn't an error.
		const deleted = deleteAutomation(found.guild.id, id);
		return c.json({ deleted, ...automationsPageOf(found.guild, found.admin) });
	});

	const pairingOff = (c: Context) =>
		c.html(messagePage('Pairing unavailable', "Minecraft servers can't be paired on this bot."), 503);
	const atLimit = (guildId: string) => getGuildBridges(guildId).length >= MAX_BRIDGES_PER_GUILD;
	const pairForm = (guildId: string, userId: string) => `pair:${guildId}:${userId}`;

	app.get('/servers/:guildId/minecraft/new', requires('admin'), async (c) => {
		const server = c.get('server');
		if (!options.pairing) return pairingOff(c);
		if (atLimit(server.id)) return c.html(addBridgePage(server, { kind: 'limit', max: MAX_BRIDGES_PER_GUILD }));
		// Asked of Discord, not the access cache, so the form offers exactly the
		// channels pairing would accept from them now.
		const userId = c.get('session').user_id;
		const choices = await options.pairing.channelChoices(server.id, userId);
		if (!choices) return notFound(c);
		const token = formTokens.issue(pairForm(server.id, userId));
		return c.html(addBridgePage(server, { kind: 'form', token, choices }));
	});

	app.post(
		'/servers/:guildId/minecraft/new',
		requires('admin'),
		// The form has three short fields; anything much larger isn't it.
		formLimit(8 * 1024),
		async (c) => {
			const server = c.get('server');
			const pairing = options.pairing;
			if (!pairing || !auth) return pairingOff(c);
			const userId = c.get('session').user_id;
			const body = await c.req.parseBody();
			const field = (name: string) => formText(body, name).trim();
			// Used up before anything else, synchronously, so a second submit of
			// the same form (a reload, a double click) can't pair a second bridge.
			if (!formTokens.take(field('form'), pairForm(server.id, userId))) {
				return c.html(addBridgePage(server, { kind: 'sent' }), 409);
			}
			const values = { serverName: field('serverName'), chat: field('chat'), alerts: field('alerts') };

			// Only channels this member may pick are named, from their own choices:
			// pairing refuses some channels before checking the member can see them.
			const again = async (problem: AddBridgeProblem, status: 400 | 502) => {
				const choices = await pairing.channelChoices(server.id, userId);
				if (!choices) return notFound(c);
				const token = formTokens.issue(pairForm(server.id, userId));
				const channelName = (id: string) => choices.find((choice) => choice.id === id)?.name ?? null;
				return c.html(addBridgePage(server, { kind: 'form', token, choices, values, problem, channelName }), status);
			};
			if (!values.chat || !values.alerts) return again({ reason: 'no-channel' }, 400);

			const answer = await pairing.pair({
				guildId: server.id,
				userId,
				chatChannelId: values.chat,
				alertsChannelId: values.alerts,
				serverName: values.serverName,
				dashboardUrl: auth.origin,
			});
			if (answer.ok) {
				return c.html(pairedPage(server, { serverName: answer.bridge.server_name, config: answer.config }));
			}
			// Checked fresh, they may no longer: the same 404 as the guard's.
			if (answer.reason === 'not-allowed') return notFound(c);
			if (answer.reason === 'bridge-limit') {
				return c.html(addBridgePage(server, { kind: 'limit', max: answer.max }), 400);
			}
			// Only regenerating gives these; pairing never should.
			if (answer.reason === 'unknown-bridge' || answer.reason === 'bridge-changed') {
				return again({ reason: 'error' }, 502);
			}
			return again(answer, answer.reason === 'error' ? 502 : 400);
		},
	);

	// The bridge in the path, if it's this server's: another server's is as
	// unknown as one that doesn't exist, with the same 404.
	const bridgeIn = (c: Context<Env>) => {
		const bridge = getBridge(c.req.param('bridgeId') ?? '');
		return bridge && bridge.guild_id === c.get('server').id ? bridge : undefined;
	};
	const channelNameIn = (guildId: string) => (id: string) => guildIn(guildId)?.channels.cache.get(id)?.name ?? null;
	const undeletedIn = (guildId: string, webhooks: { channelId: string; webhookId: string }[]): UndeletedWebhookView[] =>
		webhooks.map(({ channelId, webhookId }) => ({
			channel: { id: channelId, name: channelNameIn(guildId)(channelId) },
			webhookId,
		}));
	const regenerateForm = (guildId: string, userId: string, bridgeId: string) =>
		`regenerate:${guildId}:${userId}:${bridgeId}`;

	// Bridges paired before pairing asked for Add Reactions may lack it
	// (decision 0015). Read from the cache; empty when it can't tell.
	const missingToMark = (bridge: MinecraftBridge): BotPermission[] => {
		if (bridge.down_reactions === 0) return [];
		const guild = guildIn(bridge.guild_id);
		const me = guild?.members.me;
		const ours = me ? guild.channels.cache.get(bridge.chat_channel_id)?.permissionsFor?.(me) : null;
		return ours ? MARK_PERMISSIONS.filter((name) => !ours.has(BOT_PERMISSIONS[name])) : [];
	};

	const downFormOf = (bridge: MinecraftBridge): SettingsValues['down'] => {
		const down = downMarkSettingsOf(bridge);
		return { ...down, noticeGapMinutes: String(down.noticeGapMinutes) };
	};

	const settingsView = (
		bridge: MinecraftBridge,
		form: Pick<BridgeSettingsView, 'refused' | 'pictureForm'> & { values?: SettingsValues } = {},
	): BridgeSettingsView => ({
		bridge: bridgeRef(bridge),
		missingToMark: missingToMark(bridge),
		markEmoji: bridge.down_emoji,
		markEmojiUnknown: bridge.down_reactions === 1 && isUnknownEmoji(bridge.down_emoji),
		values: form.values ?? {
			serverName: bridge.server_name,
			prefix: bridge.prefix,
			colour: bridge.colour,
			defaultPicture: bridge.default_picture ?? '',
			hiddenPosts: hiddenPostsOf(bridge),
			down: downFormOf(bridge),
		},
		...(form.refused ? { refused: form.refused } : {}),
		pictures: getPlayerPictures(bridge.id).map(({ name, picture }) => ({ name, picture })),
		maxPictures: MAX_PICTURES_PER_BRIDGE,
		...(form.pictureForm ? { pictureForm: form.pictureForm } : {}),
		links: getBridgeLinks(bridge.id).map((link) => {
			// The cache, not a fetch per link: a page of links would wait on
			// Discord's rate limit, and the id names the member regardless.
			const cached = guildIn(bridge.guild_id)?.members.cache.get(link.user_id);
			return {
				name: link.name,
				userId: link.user_id,
				member: cached ? { displayName: cached.displayName, username: cached.user.username } : null,
				linkedAt: link.linked_at,
			};
		}),
	});
	// A connected helper applies them now, not at its next connect, which may
	// be days away; one not connected gets them when it connects. Held as long
	// as a session can live without polling (a helper backing off keeps its
	// session), not chat's 30 s: missed, they'd wait for the next connect.
	// Each is complete, and the helper keeps only the last.
	const queueSettings = (bridge: MinecraftBridge) => {
		if (!hub.deliver(bridge.id, bridgeSettings(bridge), LEASE_MS + POLL_HOLD_MS)) {
			console.error(`Dashboard: bridge ${bridge.id}'s settings were saved but not queued: too many messages waiting.`);
		}
	};

	app.get('/servers/:guildId/minecraft/bridges/:bridgeId', requires('admin'), (c) => {
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		return c.html(bridgeSettingsPage(c.get('server'), settingsView(bridge)));
	});

	// No one-time token: saving the same settings twice changes nothing, and
	// the answer holds nothing secret.
	app.post(
		'/servers/:guildId/minecraft/bridges/:bridgeId',
		requires('admin'),
		// Four short fields, the post switches and the down section (an emoji is at most about 130 bytes
		// percent-encoded); a name of 80 characters percent-encoded is under 1 KiB.
		formLimit(4 * 1024),
		async (c) => {
			const server = c.get('server');
			const fresh = await freshRights(c);
			if (!fresh?.admin) return notFound(c);
			// Looked up after that await, as it may have been removed meanwhile.
			const bridge = bridgeIn(c);
			if (!bridge) return notFound(c);
			const body = await c.req.parseBody();
			const field = (name: string) => formText(body, name);
			// A box left unticked isn't sent at all, so without the form's marker
			// (a page loaded before the switches existed) nothing is turned off.
			const hiddenPosts =
				field('posts') === '1' ? POST_KINDS.filter((kind) => field(`post-${kind}`) === '') : undefined;
			// The same marker for the down section, so an older page's form keeps it as saved.
			const down =
				field('down') === '1'
					? {
							reactions: field('downReactions') !== '',
							notice: field('downNotice') !== '',
							noticeGapMinutes: field('downNoticeGapMinutes'),
							emoji: field('downEmoji'),
						}
					: undefined;
			const values = {
				serverName: field('serverName'),
				prefix: field('prefix'),
				colour: field('colour'),
				defaultPicture: field('defaultPicture'),
			};
			const checked = checkSettingsChange({
				...values,
				...(hiddenPosts ? { hiddenPosts } : {}),
				...(down ? { down } : {}),
			});
			if (!checked.ok) {
				const shown = {
					...values,
					hiddenPosts: hiddenPosts ?? hiddenPostsOf(bridge),
					down: down ?? downFormOf(bridge),
				};
				return c.html(
					bridgeSettingsPage(server, settingsView(bridge, { values: shown, refused: checked.refused })),
					400,
				);
			}
			const updated = updateBridgeSettings(bridge.id, checked.change);
			if (!updated) return notFound(c);
			queueSettings(updated);
			return c.redirect(`/servers/${server.id}/minecraft`, 303);
		},
	);

	// One player's picture, set or removed (an empty picture). No token, as
	// for the settings: sending it twice changes nothing.
	app.post('/servers/:guildId/minecraft/bridges/:bridgeId/pictures', requires('admin'), smallForm, async (c) => {
		const server = c.get('server');
		const fresh = await freshRights(c);
		if (!fresh?.admin) return notFound(c);
		const body = await c.req.parseBody();
		// Looked up after the last await: a bridge removed meanwhile would get
		// a picture row no remove deletes, and settings saved meanwhile would be
		// overwritten on the helper by the older ones queued here.
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const values = { name: formText(body, 'name'), picture: formText(body, 'picture') };
		const checked = checkPictureChange(values);
		if (!checked.ok) {
			return c.html(
				bridgeSettingsPage(server, settingsView(bridge, { pictureForm: { values, refused: checked.refused } })),
				400,
			);
		}
		if (!setPlayerPicture(bridge.id, checked.change.name, checked.change.picture)) {
			return c.html(
				bridgeSettingsPage(server, settingsView(bridge, { pictureForm: { values, refused: ['limit'] } })),
				400,
			);
		}
		queueSettings(bridge);
		return c.redirect(`/servers/${server.id}/minecraft/bridges/${bridge.id}`, 303);
	});

	// Any member's link, by the player's name: the plan's A8 lets a bridge's
	// managers remove any, not only their own. No token or page that asks first: removing twice finds
	// nothing, and the player can link again. A connected helper is told, so
	// the player's chat stops showing the member's picture.
	app.post('/servers/:guildId/minecraft/bridges/:bridgeId/links/remove', requires('admin'), smallForm, async (c) => {
		const server = c.get('server');
		const fresh = await freshRights(c);
		if (!fresh?.admin) return notFound(c);
		const body = await c.req.parseBody();
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const name = body['name'];
		if (typeof name === 'string' && deleteLink(bridge.id, name)) queueLinkChanged(hub, bridge.id, name);
		return c.redirect(`/servers/${server.id}/minecraft/bridges/${bridge.id}`, 303);
	});

	// My Minecraft accounts (decision 0007): any member's own links on this
	// server's bridges, and codes to link more. Never anyone else's.
	const accountsView = (server: ServerRights, userId: string, extra: Partial<AccountsView> = {}): AccountsView => {
		const guildBridges = new Map(getGuildBridges(server.id).map((bridge) => [bridge.id, bridge]));
		const bridges = [...guildBridges.values()].map(bridgeRef);
		const pictures = new Map<string, ReturnType<typeof getPlayerPictures>>();
		const links = getMemberLinks(server.id, userId).map((link) => {
			const bridge = guildBridges.get(link.bridge_id);
			if (!pictures.has(link.bridge_id)) pictures.set(link.bridge_id, getPlayerPictures(link.bridge_id));
			const own = pictures.get(link.bridge_id)?.find((picture) => picture.name_key === link.name_key);
			return {
				bridgeId: link.bridge_id,
				serverName: bridge?.server_name ?? '',
				name: link.name,
				uuid: link.uuid,
				linkedAt: link.linked_at,
				picture: link.picture,
				serverPicture: own?.picture ?? bridge?.default_picture ?? null,
			};
		});
		return { bridges, links, avatarUrl: server.avatarUrl, showSkins: false, ...extra };
	};
	// Only the accounts page shows images: Discord's CDN for the member's own
	// picture, the dashboard's for generated ones, and mc-heads.net only when
	// the member asked for skin previews.
	const accountsImages = (c: Context<Env>, showSkins: boolean) =>
		c.set('imageSources', ["'self'", DISCORD_IMAGES, ...(showSkins ? [SKIN_IMAGES] : [])].join(' '));
	// The bridge a form names, if it's this server's.
	const formBridge = (server: ServerRights, value: unknown) => {
		const bridge = typeof value === 'string' ? getBridge(value) : undefined;
		return bridge && bridge.guild_id === server.id ? bridge : undefined;
	};

	// Codes just given, each waiting under a one-time id for the page the form
	// redirects to (Post/Redirect/Get, from A8h): answering the form with the
	// page itself made a refresh ask to send it again, which issued a new code
	// in place of the one shown and counted towards the limit. Memory only, as
	// the codes are; the per-member limit bounds how many wait.
	const shownCodes = new Map<string, { userId: string; guildId: string; code: AccountsCode; expiresAt: number }>();
	const takeShownCode = (id: string, userId: string, guildId: string): AccountsCode | undefined => {
		for (const [key, held] of shownCodes) if (held.expiresAt <= now()) shownCodes.delete(key);
		const held = shownCodes.get(id);
		// Someone else's id leaves it for its member: only theirs takes it.
		if (!held || held.userId !== userId || held.guildId !== guildId) return undefined;
		shownCodes.delete(id);
		return held.code;
	};

	app.get('/servers/:guildId/minecraft/accounts', requires('member'), (c) => {
		const showSkins = c.req.query('skins') === 'show';
		const server = c.get('server');
		const userId = c.get('session').user_id;
		const codeId = c.req.query('code');
		const code = codeId === undefined ? undefined : takeShownCode(codeId, userId, server.id);
		accountsImages(c, showSkins);
		return c.html(
			accountsPage(
				server,
				accountsView(server, userId, {
					showSkins,
					...(code && { code }),
					...(codeId !== undefined && !code && { codeGone: true }),
				}),
			),
		);
	});

	// No token: sending it again only replaces the member's code for that
	// name, and the per-member limit (LinkCodes caps nothing itself) bounds how
	// many.
	app.post('/servers/:guildId/minecraft/accounts/code', requires('member'), smallForm, async (c) => {
		const server = c.get('server');
		const userId = c.get('session').user_id;
		// A code changes what the bot will accept, so membership is asked afresh.
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		const body = await c.req.parseBody();
		const values = { bridge: formText(body, 'bridge'), name: formText(body, 'name').trim() };
		accountsImages(c, false);
		const refuse = (problem: CodeProblem, status: 400 | 429) =>
			c.html(accountsPage(server, accountsView(server, userId, { form: { values, problem } })), status);
		const bridge = formBridge(server, values.bridge);
		if (!bridge) return refuse('bridge', 400);
		if (!isPlayerName(values.name)) return refuse('name', 400);
		const wait = codeRequests.take(userId);
		if (wait > 0) {
			setRetryAfter(c, wait);
			return refuse('too-many', 429);
		}
		const code = linkCodes.issue(bridge.id, values.name, userId);
		const id = randomBytes(18).toString('base64url');
		shownCodes.set(id, {
			userId,
			guildId: server.id,
			code: { code, player: values.name, serverName: bridge.server_name, minutes: LINK_CODE_TTL_MS / MINUTE_MS },
			expiresAt: now() + LINK_CODE_TTL_MS,
		});
		return c.redirect(`/servers/${server.id}/minecraft/accounts?code=${id}`, 303);
	});

	// Only the member's own link: someone else's to that name is left alone.
	// No token or page that asks first, as unlinking twice finds nothing and
	// they can link again. A connected helper is told, as for a manager's.
	app.post('/servers/:guildId/minecraft/accounts/unlink', requires('member'), smallForm, async (c) => {
		const server = c.get('server');
		const userId = c.get('session').user_id;
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		const body = await c.req.parseBody();
		const bridge = formBridge(server, body['bridge']);
		const name = body['name'];
		if (bridge && typeof name === 'string' && deleteOwnLink(bridge.id, name, userId)) {
			queueLinkChanged(hub, bridge.id, name);
		}
		return c.redirect(`/servers/${server.id}/minecraft/accounts`, 303);
	});

	// Only the member's own link. No token: saving twice changes nothing.
	// A connected helper is told, so it applies while they're on.
	app.post('/servers/:guildId/minecraft/accounts/picture', requires('member'), smallForm, async (c) => {
		const server = c.get('server');
		const userId = c.get('session').user_id;
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		const body = await c.req.parseBody();
		const showSkins = body['skins'] === 'show';
		const picture = body['picture'];
		const name = body['name'];
		const bridge = formBridge(server, body['bridge']);
		const refuse = (pictureProblem: LinkPictureProblem) => {
			accountsImages(c, showSkins);
			return c.html(accountsPage(fresh, accountsView(fresh, userId, { showSkins, pictureProblem })), 400);
		};
		if (typeof picture !== 'string' || !LINK_PICTURES.includes(picture as LinkPicture)) return refuse('picture');
		if (!bridge || typeof name !== 'string' || !setLinkPicture(bridge.id, name, userId, picture as LinkPicture)) {
			return refuse('link');
		}
		queueLinkChanged(hub, bridge.id, name);
		return c.redirect(`/servers/${server.id}/minecraft/accounts${showSkins ? '?skins=show' : ''}#pictures`, 303);
	});

	app.get('/servers/:guildId/minecraft/bridges/:bridgeId/regenerate', requires('admin'), (c) => {
		const server = c.get('server');
		// As its POST: the new config names the dashboard's public origin.
		if (!options.pairing || !auth) return pairingOff(c);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const token = formTokens.issue(regenerateForm(server.id, c.get('session').user_id, bridge.id));
		return c.html(regeneratePage(server, { kind: 'confirm', bridge: bridgeRef(bridge), token }));
	});

	app.post('/servers/:guildId/minecraft/bridges/:bridgeId/regenerate', requires('admin'), smallForm, async (c) => {
		const server = c.get('server');
		const pairing = options.pairing;
		if (!pairing || !auth) return pairingOff(c);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const userId = c.get('session').user_id;
		const body = await c.req.parseBody();
		const token = formText(body, 'form');
		// As with pairing: the new secret is only in this answer, so a second
		// submit would revoke the config the first one showed.
		if (!formTokens.take(token, regenerateForm(server.id, userId, bridge.id))) {
			return c.html(regeneratePage(server, { kind: 'sent' }), 409);
		}

		const answer = await pairing.regenerate({
			guildId: server.id,
			userId,
			bridgeId: bridge.id,
			dashboardUrl: auth.origin,
		});
		if (answer.ok) {
			// Its helper's poll held with the old keys would still get chat.
			hub.end(bridge.id);
			return c.html(
				regeneratedPage(server, {
					serverName: answer.bridge.server_name,
					config: answer.config,
					undeleted: undeletedIn(server.id, answer.undeletedWebhooks),
				}),
			);
		}
		// Checked fresh, they may no longer, or it was removed meanwhile.
		if (answer.reason === 'not-allowed' || answer.reason === 'unknown-bridge') return notFound(c);
		// Only pairing gives these; regenerating never should.
		const problem: RegenerateProblem =
			answer.reason === 'bad-name' || answer.reason === 'bridge-limit' ? { reason: 'error' } : answer;
		return c.html(
			regeneratePage(server, {
				kind: 'confirm',
				bridge: bridgeRef(bridge),
				token: formTokens.issue(regenerateForm(server.id, userId, bridge.id)),
				problem,
				channelName: channelNameIn(server.id),
			}),
			problem.reason === 'error' ? 502 : 400,
		);
	});

	app.get('/servers/:guildId/minecraft/bridges/:bridgeId/remove', requires('admin'), (c) => {
		if (!options.pairing) return pairingOff(c);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		return c.html(removePage(c.get('server'), { kind: 'confirm', bridge: bridgeRef(bridge) }));
	});

	// No one-time token: nothing in the answer is secret, and removing twice
	// finds nothing the second time.
	app.post('/servers/:guildId/minecraft/bridges/:bridgeId/remove', requires('admin'), smallForm, async (c) => {
		const server = c.get('server');
		if (!options.pairing) return pairingOff(c);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const answer = await options.pairing.remove({
			guildId: server.id,
			userId: c.get('session').user_id,
			bridgeId: bridge.id,
		});
		if (answer.ok) {
			hub.end(bridge.id);
			if (answer.undeletedWebhooks.length === 0) return c.redirect(`/servers/${server.id}/minecraft`, 303);
			return c.html(
				removePage(server, {
					kind: 'removed',
					serverName: answer.bridge.server_name,
					undeleted: undeletedIn(server.id, answer.undeletedWebhooks),
				}),
			);
		}
		if (answer.reason === 'error') {
			return c.html(
				removePage(server, {
					kind: 'confirm',
					bridge: bridgeRef(bridge),
					problem: 'error',
				}),
				502,
			);
		}
		return notFound(c);
	});

	app.post('/logout', (c) => {
		endSession(getCookie(c, SESSION_COOKIE, 'host'));
		deleteCookie(c, SESSION_COOKIE, cookieOptions);
		return c.redirect('/', 303);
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
