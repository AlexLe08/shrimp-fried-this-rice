import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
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
	sharedPage,
	type PageViewer,
	type SharedPage,
} from './collectionsApi.ts';
import { SharedReads } from './sharedReads.ts';
import { LOOKUP_WAIT_MS, createMemberNames, type MemberNames } from '../core/memberNames.ts';
import { createUsernames, type Usernames } from '../core/usernames.ts';
import { LiveStreams } from './liveStreams.ts';
import { SESSION_COOKIE, endSession, sessionFromToken, startSession } from './sessions.ts';
import { SESSION_LIFETIME_MS, type DashboardSession } from './storage.ts';
import { MAX_REMINDERS_PER_GUILD, getGuildReminders, isGuildMasterEnabled } from '../reminders/storage.ts';
import {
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
	joinCollection,
	renameCollection,
	updateItem,
	takeOutMember,
} from '../collections/storage.ts';
import { MAX_ROLES_PER_TIER, getServerSettings, saveRoleSettings, setNoticesChannel } from '../settings/storage.ts';
import { readNoticesChannel, readRoleSettings } from './settingsApi.ts';
import { noticesChannelState, noticesChannelToPost } from '../settings/noticesChannel.ts';
import { adminMayChoose, channelChoices, memberCanView, type PostableChannel } from '../core/postChannels.ts';
import { dashboardEntriesNotice, memberRemovedNotice } from '../collections/messages.ts';
import { MAX_IMPORT_BYTES, importCatalog } from '../collections/catalog.ts';
import { exportCsv, exportFileName, readExport } from '../collections/exportCsv.ts';
import { highestFirst, isNoLongerMember } from '../core/discord.ts';
import { fieldsOf, jsonBody, notJson } from './requestBody.ts';
import { commandAccessIn, type AccessRole, type CommandOverridesReader } from '../settings/commandAccess.ts';
import { reminderState } from '../reminders/reminderState.ts';
import type { Announcer } from '../minecraft/announcement.ts';
import {
	bridgeSettings,
	checkPictureChange,
	checkSettingsChange,
	hiddenPostsOf,
	readSettingsForm,
	type PictureField,
} from '../minecraft/bridgeSettings.ts';
import type { BridgePairing } from '../minecraft/dashboardPairing.ts';
import { HelperHub, LEASE_MS, POLL_HOLD_MS } from '../minecraft/helperHub.ts';
import { registerHelperRoutes } from '../minecraft/helperRoutes.ts';
import { MARK_PERMISSIONS, isUnknownEmoji } from '../minecraft/downMark.ts';
import { BOT_PERMISSIONS, type BotPermission } from '../minecraft/pairing.ts';
import { queueLinkChanged } from '../minecraft/linkedPictures.ts';
import { isPlayerName } from '../minecraft/bridge/shapes.ts';
import { GENERATED_AVATARS, hashName, skinUrl } from '../minecraft/bridge/avatars.ts';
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
	MAX_DOWN_NOTICE_GAP_MINUTES,
	MIN_DOWN_NOTICE_GAP_MINUTES,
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

/** Where the generated pictures are served: the dashboard's own copies, as `/app`'s CSP allows images only from listed places. */
function generatedPicturePath(index: number): string {
	return `/pictures/generated/${index}.png`;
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

/**
 * What `default` shows for a linked player, as the helper's avatarFor would:
 * none for no picture or the helper's config's own choice.
 */
function serverPreview(picture: string | null, link: { uuid: string; name: string }): string | null {
	if (picture === null || picture === 'none') return null;
	if (picture === 'skin') return skinUrl(link.uuid);
	const index = picture === 'generated' ? hashName(link.name) : Number(picture.slice('generated:'.length));
	return generatedPicturePath(index);
}

/** The pictures a linked member may choose, in the order offered. */
const LINK_PICTURES: readonly LinkPicture[] = ['discord', 'skin', 'generated', 'default'];

/** A role offered for a setting: not @everyone, nor one an integration holds. */
interface RoleChoice {
	id: string;
	name: string;
}

const bridgeRef = (bridge: MinecraftBridge) => ({ id: bridge.id, serverName: bridge.server_name });

// A CSV import (B8g), as the command takes: its file's bytes.
const importLimit = bodyLimit({ maxSize: MAX_IMPORT_BYTES, onError: (c) => c.json({ error: 'too-large' }, 413) });
// The rows left out an import's answer names; how many there were is `invalid`.
const SHOWN_INVALID_LINES = 100;
// A batch of ticks names at most a collection's 500 items, each a few digits.
const entriesLimit = bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: 'too-large' }, 413) });
// Who sees usernames: a flag and at most 10 role ids of 20 digits. The
// notices channel: one id.
const settingsLimit = bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: 'too-large' }, 413) });
// My Minecraft accounts' writes: a bridge's id, a name of 16 letters and a picture's.
const accountsLimit = bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: 'too-large' }, 413) });
// Pairing: a token, two channel ids and a name of at most 80 characters.
// Regenerating a config takes the token alone, and removing a bridge nothing.
const pairingLimit = bodyLimit({ maxSize: 2048, onError: (c) => c.json({ error: 'too-large' }, 413) });
// The server's settings: a flag and at most 10 role ids a tier, of 20 digits.
const roleSettingsLimit = bodyLimit({ maxSize: 2048, onError: (c) => c.json({ error: 'too-large' }, 413) });

// A bridge's settings: four short fields, the post switches and the down
// mark (an emoji is at most a few dozen bytes); far under 4 KiB.
const bridgeLimit = bodyLimit({ maxSize: 4 * 1024, onError: (c) => c.json({ error: 'too-large' }, 413) });
// A player's picture, or a link to remove: a name of 16 letters and a picture's.
const playersLimit = bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: 'too-large' }, 413) });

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

	app.get('/api/servers/:guildId/collections', requires('member'), (c) => {
		const server = c.get('server');
		return c.json({ collections: collectionList(server.id), canAdmin: server.admin });
	});

	// Bounded so a long run of digits can't become an imprecise number.
	const collectionIdOf = (c: Context) => {
		const id = c.req.param('collectionId') ?? '';
		return /^\d{1,15}$/.test(id) ? Number(id) : null;
	};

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

	// A server's Minecraft bridges (decision 0038, P5), its admins' to see.
	// Built field by field: a bridge's row also holds its webhooks' URLs and
	// tokens and the keys derived from its pairing secret, none of which may
	// leave the bot here. Its id is in the links to its own pages already. The
	// state is as its helper last reported it, without when (no time beside it:
	// a join is a report too, so the last one isn't when the server went up).
	// An admin role the server no longer has makes nobody an admin, so it's left out.
	app.get('/api/servers/:guildId/minecraft', requires('admin'), (c) => {
		const server = c.get('server');
		const guild = guildIn(server.id);
		const channel = (id: string) => ({ id, name: guild?.channels.cache.get(id)?.name ?? null });
		return c.json({
			max: MAX_BRIDGES_PER_GUILD,
			adminRoles: getServerSettings(server.id).adminRoleIds.flatMap((id) => {
				const name = guild?.roles.cache.get(id)?.name;
				return name === undefined ? [] : [{ id, name }];
			}),
			bridges: getGuildBridges(server.id).map((bridge) => {
				const state = hub.stateOf(bridge.id);
				return {
					id: bridge.id,
					serverName: bridge.server_name,
					chat: channel(bridge.chat_channel_id),
					alerts: channel(bridge.alerts_channel_id),
					announced: bridge.announced_channel_id === bridge.chat_channel_id,
					state: state && { up: state.up, players: state.players, chat: state.chat ?? null },
				};
			}),
		});
	});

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
		choices: channelChoices(guild, admin),
	});

	app.get('/api/servers/:guildId/settings/notices-channel', requires('admin'), asksDiscord, async (c) => {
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

	registerAutomationRoutes(app, {
		now,
		streams,
		guildIn,
		requireAdmin: requires('admin'),
		freshRights,
		freshMember,
		asksDiscord,
		notFound,
		switchLimit: settingsLimit,
		...(options.seedAutomations && { seedAutomations: options.seedAutomations }),
	});

	registerFfxivRoutes(app, {
		now,
		streams,
		guildIn,
		requireAdmin: requires('admin'),
		requireModerator: requires('moderator'),
		freshRights,
		cachedRights: (guildId, userId) => (access ? access.rightsIn(guildId, userId) : Promise.resolve(null)),
		memberNames,
		freshMember,
		asksDiscord,
		notFound,
		settingsLimit,
		latestNews: options.lodestoneNews ?? lastRead,
	});

	const atLimit = (guildId: string) => getGuildBridges(guildId).length >= MAX_BRIDGES_PER_GUILD;
	const pairForm = (guildId: string, userId: string) => `pair:${guildId}:${userId}`;

	// Pairing a Minecraft server from /app (decision 0038, P6). The secret is
	// only in the POST's answer, so the GET issues a one-time token the POST
	// uses up before anything changes (item 7): a second send of the same
	// form, a double click or a retry after a lost answer, can't pair twice.
	// The channels offered are asked of Discord, not the access cache, so the
	// form offers exactly those pairing would accept from the member now.
	const pairingForm = async (guildId: string, userId: string) => {
		const choices = await options.pairing?.channelChoices(guildId, userId);
		return choices ? { token: formTokens.issue(pairForm(guildId, userId)), choices } : null;
	};

	app.get('/api/servers/:guildId/minecraft/new', requires('admin'), asksDiscord, async (c) => {
		const server = c.get('server');
		if (!options.pairing) return c.json({ error: 'pairing-off' }, 503);
		if (atLimit(server.id)) return c.json({ error: 'bridge-limit', max: MAX_BRIDGES_PER_GUILD }, 409);
		const form = await pairingForm(server.id, c.get('session').user_id);
		return form ? c.json(form) : notFound(c);
	});

	app.post('/api/servers/:guildId/minecraft/new', requires('admin'), pairingLimit, async (c) => {
		const server = c.get('server');
		const pairing = options.pairing;
		if (!pairing || !auth) return c.json({ error: 'pairing-off' }, 503);
		const userId = c.get('session').user_id;
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fields = fieldsOf(body);
		const text = (name: string) => {
			const value = fields[name];
			return typeof value === 'string' ? value.trim() : '';
		};
		// Used up before anything else, synchronously, so a second send of the
		// same token can't pair a second bridge.
		if (!formTokens.take(text('token'), pairForm(server.id, userId))) return c.json({ error: 'sent' }, 409);

		// A refusal comes with a new token and the member's channels afresh.
		// It names a channel by id alone, for the page to name from those
		// choices: pairing refuses some channels before checking the member
		// can see them, so the bot's cache could name one they can't.
		const again = async (refusal: Record<string, unknown>, status: 400 | 502) => {
			const form = await pairingForm(server.id, userId);
			return form ? c.json({ ...refusal, ...form }, status) : notFound(c);
		};
		const chat = text('chat');
		const alerts = text('alerts');
		if (!chat || !alerts) return again({ error: 'no-channel' }, 400);

		const answer = await pairing.pair({
			guildId: server.id,
			userId,
			chatChannelId: chat,
			alertsChannelId: alerts,
			serverName: text('serverName'),
			dashboardUrl: auth.origin,
		});
		// Every bot answer is `no-store`, this one with the secret included.
		if (answer.ok) return c.json({ serverName: answer.bridge.server_name, config: answer.config });
		// Checked fresh, they may no longer: the same 404 as the guard's.
		if (answer.reason === 'not-allowed') return notFound(c);
		if (answer.reason === 'bridge-limit') return c.json({ error: 'bridge-limit', max: answer.max }, 409);
		switch (answer.reason) {
			case 'bad-name':
				return again({ error: 'bad-name' }, 400);
			case 'unusable-channel':
			case 'member-cant-manage-channel':
				return again({ error: answer.reason, channelId: answer.channelId }, 400);
			case 'bot-missing-permissions':
				return again({ error: answer.reason, channelId: answer.channelId, missing: answer.missing }, 400);
			case 'webhook-limit':
				return again({ error: answer.reason, channelId: answer.channelId, scope: answer.scope }, 400);
			// Only regenerating gives the others; pairing never should.
			default:
				return again({ error: 'error' }, 502);
		}
	});

	// The bridge in the path, if it's this server's: another server's is as
	// unknown as one that doesn't exist, with the same 404.
	const bridgeIn = (c: Context<Env>) => {
		const bridge = getBridge(c.req.param('bridgeId') ?? '');
		return bridge && bridge.guild_id === c.get('server').id ? bridge : undefined;
	};
	const channelNameIn = (guildId: string) => (id: string) => guildIn(guildId)?.channels.cache.get(id)?.name ?? null;
	// An old webhook Discord wouldn't delete still posts for anyone with the
	// old config, so it's named for the admin to delete by hand.
	const undeletedIn = (guildId: string, webhooks: { channelId: string; webhookId: string }[]) =>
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

	// A bridge's settings for `/app` (decision 0038, P7), built field by field:
	// the row also holds its webhooks' URLs and tokens and the keys derived from
	// its pairing secret, none of which may leave the bot here.
	const bridgeSettingsOf = (bridge: MinecraftBridge) => {
		const down = downMarkSettingsOf(bridge);
		return {
			id: bridge.id,
			settings: {
				serverName: bridge.server_name,
				prefix: bridge.prefix,
				colour: bridge.colour,
				// '' leaves it to the helper's config, as the select offers it.
				defaultPicture: bridge.default_picture ?? '',
				hiddenPosts: hiddenPostsOf(bridge),
				down: {
					reactions: down.reactions,
					notice: down.notice,
					noticeGapMinutes: down.noticeGapMinutes,
					emoji: down.emoji,
				},
			},
			gapMinutes: { min: MIN_DOWN_NOTICE_GAP_MINUTES, max: MAX_DOWN_NOTICE_GAP_MINUTES },
			missingToMark: missingToMark(bridge),
			markEmojiUnknown: bridge.down_reactions === 1 && isUnknownEmoji(bridge.down_emoji),
		};
	};

	// A bridge's players' pictures and members' links for `/app` (decision
	// 0038, P8), built field by field. A link names its member as the
	// collections page does (core/memberNames.ts), the cache alone being near
	// empty after a restart, with their username, as only admins see this
	// (decision 0029); no user ID, which the site never carries (decision
	// 0021). The database is read before the wait for names: shutdown closes
	// it after the dashboard's last answer.
	const playersOf = async (bridge: MinecraftBridge) => {
		const pictures = getPlayerPictures(bridge.id).map(({ name, picture }) => ({ name, picture }));
		const links = getBridgeLinks(bridge.id);
		const guild = guildIn(bridge.guild_id);
		const started = performance.now();
		const memberOf = guild
			? await memberNames.lookup(
					guild,
					links.map((link) => link.user_id),
				)
			: () => undefined;
		// Only those Discord said have left are asked about by ID (Get User), as
		// on the collections page (decision 0021): with no user ID shown, a
		// username is what tells an admin who they were. One wait for both, so
		// the answer stays within the dashboard's 2 s grace at shutdown.
		const left = links.map((link) => link.user_id).filter((userId) => memberOf(userId) === null);
		const usernameOf =
			left.length > 0 ? await usernames.lookup(left, LOOKUP_WAIT_MS - (performance.now() - started)) : () => undefined;
		return {
			id: bridge.id,
			serverName: bridge.server_name,
			pictures,
			maxPictures: MAX_PICTURES_PER_BRIDGE,
			generatedPictures: GENERATED_AVATARS,
			links: links.map((link) => {
				const member = memberOf(link.user_id);
				return {
					name: link.name,
					// `left` once Discord said they aren't in the server, with their
					// username once it's known; null while it hasn't named them yet.
					member: member
						? { displayName: member.displayName, username: member.user.username }
						: member === null
							? { left: true as const, username: usernameOf(link.user_id) ?? null }
							: null,
					linkedAt: link.linked_at,
				};
			}),
		};
	};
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

	app.get('/api/servers/:guildId/minecraft/bridges/:bridgeId', requires('admin'), (c) => {
		const bridge = bridgeIn(c);
		return bridge ? c.json(bridgeSettingsOf(bridge)) : notFound(c);
	});

	// No one-time token: saving the same settings twice changes nothing, and
	// the answer holds nothing secret. readSettingsForm types the body, so a
	// field missing is refused as an empty one is.
	app.post('/api/servers/:guildId/minecraft/bridges/:bridgeId/settings', requires('admin'), bridgeLimit, async (c) => {
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fresh = await freshRights(c);
		if (!fresh?.admin) return notFound(c);
		// Looked up after that await, as it may have been removed meanwhile.
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const checked = checkSettingsChange(readSettingsForm(fieldsOf(body)));
		if (!checked.ok) return c.json({ error: 'refused', refused: checked.refused }, 400);
		const updated = updateBridgeSettings(bridge.id, checked.change);
		if (!updated) return notFound(c);
		queueSettings(updated);
		return c.json(bridgeSettingsOf(updated));
	});

	app.get('/api/servers/:guildId/minecraft/bridges/:bridgeId/players', requires('admin'), async (c) => {
		const bridge = bridgeIn(c);
		return bridge ? c.json(await playersOf(bridge)) : notFound(c);
	});

	// One player's picture, set or removed (an empty picture). No token, as
	// for the settings: sending it twice changes nothing. Answers the players
	// afresh, or every field refused.
	app.post('/api/servers/:guildId/minecraft/bridges/:bridgeId/pictures', requires('admin'), playersLimit, async (c) => {
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fresh = await freshRights(c);
		if (!fresh?.admin) return notFound(c);
		// Looked up after the last await: a bridge removed meanwhile would get
		// a picture row no remove deletes, and settings saved meanwhile would be
		// overwritten on the helper by the older ones queued here.
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const { name, picture } = fieldsOf(body);
		// A picture left out is refused rather than read as empty, which would remove it.
		const checked = checkPictureChange({
			name: typeof name === 'string' ? name : '',
			picture: typeof picture === 'string' ? picture : '',
		});
		const refused: PictureField[] = checked.ok ? [] : [...checked.refused];
		if (typeof picture !== 'string' && !refused.includes('picture')) refused.push('picture');
		if (!checked.ok || refused.length > 0) return c.json({ error: 'refused', refused }, 400);
		if (!setPlayerPicture(bridge.id, checked.change.name, checked.change.picture)) {
			return c.json({ error: 'refused', refused: ['limit'] }, 400);
		}
		queueSettings(bridge);
		return c.json(await playersOf(bridge));
	});

	// Any member's link, by the player's name: the plan's A8 lets a bridge's
	// managers remove any, not only their own. No token or confirmation:
	// removing twice finds nothing, and the player can link again. A connected
	// helper is told, so the player's chat stops showing the member's picture.
	app.post(
		'/api/servers/:guildId/minecraft/bridges/:bridgeId/links/remove',
		requires('admin'),
		playersLimit,
		async (c) => {
			const body = await jsonBody(c);
			if (body === undefined) return notJson(c);
			const fresh = await freshRights(c);
			if (!fresh?.admin) return notFound(c);
			const bridge = bridgeIn(c);
			if (!bridge) return notFound(c);
			const { name } = fieldsOf(body);
			if (typeof name === 'string' && deleteLink(bridge.id, name)) queueLinkChanged(hub, bridge.id, name);
			return c.json(await playersOf(bridge));
		},
	);

	// My Minecraft accounts (decision 0007): any member's own links on this
	// server's bridges, and codes to link more. Never anyone else's. Built field
	// by field (decision 0038): the bridge's keys stay out, and a link's UUID is
	// sent only inside its skin preview's address, which the page loads only once
	// the member asks (the owner's call, 2026-11-30). Previews are worked out
	// here, from the helper's own rules (avatars.ts), so the page and Discord agree.
	const accountsOf = (server: ServerRights, userId: string) => {
		const guildId = server.id;
		const guildBridges = new Map(getGuildBridges(guildId).map((bridge) => [bridge.id, bridge]));
		const pictures = new Map<string, ReturnType<typeof getPlayerPictures>>();
		const links = getMemberLinks(guildId, userId).map((link) => {
			const bridge = guildBridges.get(link.bridge_id);
			if (!pictures.has(link.bridge_id)) pictures.set(link.bridge_id, getPlayerPictures(link.bridge_id));
			const own = pictures.get(link.bridge_id)?.find((picture) => picture.name_key === link.name_key);
			const serverPicture = own?.picture ?? bridge?.default_picture ?? null;
			return {
				bridgeId: link.bridge_id,
				serverName: bridge?.server_name ?? '',
				name: link.name,
				linkedAt: link.linked_at,
				picture: link.picture,
				// What `default` gives this player: the bridge's picture for them,
				// else its default; null leaves it to the helper's config.
				serverPicture,
				previews: {
					skin: skinUrl(link.uuid),
					generated: generatedPicturePath(hashName(link.name)),
					server: serverPreview(serverPicture, link),
				},
			};
		});
		return {
			bridges: [...guildBridges.values()].map(bridgeRef),
			links,
			// The member's picture in this server, from the access check's own fetch of them.
			discordPicture: server.avatarUrl,
		};
	};
	// The bridge a request names, if it's this server's.
	const bridgeOf = (guildId: string, value: unknown) => {
		const bridge = typeof value === 'string' ? getBridge(value) : undefined;
		return bridge && bridge.guild_id === guildId ? bridge : undefined;
	};

	app.get('/api/servers/:guildId/minecraft/accounts', requires('member'), (c) =>
		c.json(accountsOf(c.get('server'), c.get('session').user_id)),
	);

	// The code is in this answer alone, held in the page's memory (decision
	// 0038, item 7), so a reload can't show it again. No token: sending it
	// again only replaces the member's code for that name, and the per-member
	// limit (LinkCodes caps nothing itself) bounds how many.
	app.post('/api/servers/:guildId/minecraft/accounts/code', requires('member'), accountsLimit, async (c) => {
		const server = c.get('server');
		const userId = c.get('session').user_id;
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		// A code changes what the bot will accept, so membership is asked afresh.
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		const fields = fieldsOf(body);
		const bridge = bridgeOf(server.id, fields['bridge']);
		if (!bridge) return c.json({ error: 'bridge' }, 400);
		const name = typeof fields['name'] === 'string' ? fields['name'].trim() : '';
		if (!isPlayerName(name)) return c.json({ error: 'name' }, 400);
		const wait = codeRequests.take(userId);
		if (wait > 0) {
			setRetryAfter(c, wait);
			return c.json({ error: 'too-many-codes' }, 429);
		}
		return c.json({
			code: linkCodes.issue(bridge.id, name, userId),
			player: name,
			serverName: bridge.server_name,
			minutes: LINK_CODE_TTL_MS / MINUTE_MS,
		});
	});

	// Only the member's own link: someone else's to that name is left alone.
	// No token or confirmation, as unlinking twice finds nothing and they can
	// link again. A connected helper is told, as for a manager's. Answers the
	// page afresh.
	app.post('/api/servers/:guildId/minecraft/accounts/unlink', requires('member'), accountsLimit, async (c) => {
		const server = c.get('server');
		const userId = c.get('session').user_id;
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		const fields = fieldsOf(body);
		const bridge = bridgeOf(server.id, fields['bridge']);
		const name = fields['name'];
		if (bridge && typeof name === 'string' && deleteOwnLink(bridge.id, name, userId)) {
			queueLinkChanged(hub, bridge.id, name);
		}
		return c.json(accountsOf(fresh, userId));
	});

	// Only the member's own link. No token: saving twice changes nothing.
	// A connected helper is told, so it applies while they're on.
	app.post('/api/servers/:guildId/minecraft/accounts/picture', requires('member'), accountsLimit, async (c) => {
		const server = c.get('server');
		const userId = c.get('session').user_id;
		const body = await jsonBody(c);
		if (body === undefined) return notJson(c);
		const fresh = await freshRights(c);
		if (!fresh) return notFound(c);
		const fields = fieldsOf(body);
		const picture = fields['picture'];
		const name = fields['name'];
		const bridge = bridgeOf(server.id, fields['bridge']);
		if (typeof picture !== 'string' || !LINK_PICTURES.includes(picture as LinkPicture)) {
			return c.json({ error: 'picture' }, 400);
		}
		if (!bridge || typeof name !== 'string' || !setLinkPicture(bridge.id, name, userId, picture as LinkPicture)) {
			return c.json({ error: 'link' }, 400);
		}
		queueLinkChanged(hub, bridge.id, name);
		return c.json(accountsOf(fresh, userId));
	});

	// Regenerating a bridge's config from /app (decision 0038, P9). As with
	// pairing, the new secret is only in the POST's answer, so the GET issues a
	// one-time token the POST uses up before anything changes (item 7): a
	// second send would revoke the config the first one showed.
	app.get('/api/servers/:guildId/minecraft/bridges/:bridgeId/regenerate', requires('admin'), (c) => {
		// As its POST: the new config names the dashboard's public origin.
		if (!options.pairing || !auth) return c.json({ error: 'pairing-off' }, 503);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const token = formTokens.issue(regenerateForm(c.get('server').id, c.get('session').user_id, bridge.id));
		return c.json({ serverName: bridge.server_name, token });
	});

	app.post(
		'/api/servers/:guildId/minecraft/bridges/:bridgeId/regenerate',
		requires('admin'),
		pairingLimit,
		async (c) => {
			const server = c.get('server');
			const pairing = options.pairing;
			if (!pairing || !auth) return c.json({ error: 'pairing-off' }, 503);
			const body = await jsonBody(c);
			if (body === undefined) return notJson(c);
			const bridge = bridgeIn(c);
			if (!bridge) return notFound(c);
			const userId = c.get('session').user_id;
			const { token } = fieldsOf(body);
			// Used up before anything else, synchronously, so a second send of the
			// same token can't regenerate twice.
			if (!formTokens.take(typeof token === 'string' ? token : '', regenerateForm(server.id, userId, bridge.id))) {
				return c.json({ error: 'sent' }, 409);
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
				// Every bot answer is `no-store`, this one with the secret included.
				return c.json({
					serverName: answer.bridge.server_name,
					config: answer.config,
					undeleted: undeletedIn(server.id, answer.undeletedWebhooks),
				});
			}
			// Checked fresh, they may no longer, or it was removed meanwhile.
			if (answer.reason === 'not-allowed' || answer.reason === 'unknown-bridge') return notFound(c);
			// A refusal comes with a new token, to try again. Its channel is one of
			// the bridge's own, named from the bot's cache as its Minecraft list
			// names them: unlike pairing's, the admin didn't pick it.
			const again = formTokens.issue(regenerateForm(server.id, userId, bridge.id));
			const channel = (id: string) => ({ id, name: channelNameIn(server.id)(id) });
			switch (answer.reason) {
				case 'unusable-channel':
				case 'member-cant-manage-channel':
					return c.json({ error: answer.reason, channel: channel(answer.channelId), token: again }, 400);
				case 'bot-missing-permissions':
					return c.json(
						{ error: answer.reason, channel: channel(answer.channelId), missing: answer.missing, token: again },
						400,
					);
				case 'webhook-limit':
					return c.json(
						{ error: answer.reason, channel: channel(answer.channelId), scope: answer.scope, token: again },
						400,
					);
				case 'bridge-changed':
					return c.json({ error: answer.reason, token: again }, 400);
				// Only pairing gives the others; regenerating never should.
				default:
					return c.json({ error: 'error', token: again }, 502);
			}
		},
	);

	// No one-time token: nothing in the answer is secret, and removing twice
	// finds nothing the second time. A JSON body, though it carries nothing, as
	// /api's other writes take: a page elsewhere can't send one unasked.
	app.post('/api/servers/:guildId/minecraft/bridges/:bridgeId/remove', requires('admin'), pairingLimit, async (c) => {
		const server = c.get('server');
		if (!options.pairing) return c.json({ error: 'pairing-off' }, 503);
		if ((await jsonBody(c)) === undefined) return notJson(c);
		const bridge = bridgeIn(c);
		if (!bridge) return notFound(c);
		const answer = await options.pairing.remove({
			guildId: server.id,
			userId: c.get('session').user_id,
			bridgeId: bridge.id,
		});
		if (answer.ok) {
			hub.end(bridge.id);
			return c.json({
				serverName: answer.bridge.server_name,
				undeleted: undeletedIn(server.id, answer.undeletedWebhooks),
			});
		}
		if (answer.reason === 'error') return c.json({ error: 'error' }, 502);
		return notFound(c);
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
