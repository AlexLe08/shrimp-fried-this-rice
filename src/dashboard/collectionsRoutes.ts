import type { Context, Hono, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { DashboardGuild, ServerAccess, ServerRights } from './access.ts';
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
import { LOOKUP_WAIT_MS, type MemberNames } from '../core/memberNames.ts';
import type { Usernames } from '../core/usernames.ts';
import { SESSION_COOKIE, sessionFromToken } from './sessions.ts';
import {
	applyEntryChanges,
	applyModeratorEntryChanges,
	collectionTopic,
	addItem,
	createCollection,
	deleteCollection,
	deleteItems,
	getCollection,
	getItems,
	getMembers,
	joinCollection,
	renameCollection,
	updateItem,
	takeOutMember,
} from '../collections/storage.ts';
import { getServerSettings } from '../settings/storage.ts';
import { noticesChannelToPost } from '../settings/noticesChannel.ts';
import { memberCanView, type PostableChannel } from '../core/postChannels.ts';
import { dashboardEntriesNotice, memberRemovedNotice } from '../collections/messages.ts';
import { MAX_IMPORT_BYTES, importCatalog } from '../collections/catalog.ts';
import { exportCsv, exportFileName, readExport } from '../collections/exportCsv.ts';
import { isNoLongerMember } from '../core/discord.ts';
import { idParam, jsonBody, jsonLimit, notJson } from './requestBody.ts';
import type { RouteDeps } from './routeGuards.ts';
import type { Env } from './app.ts';

// A server's collections on /app (B6, B8): their pages and live updates, a
// member's own entries and joining, a moderator's Save and removal of
// another member's, and the admins' catalog, its items, import and export.
// Registered by app.ts with its guards.

// A CSV import (B8g), as the command takes: its file's bytes.
const importLimit = jsonLimit(MAX_IMPORT_BYTES);
// The rows left out an import's answer names; how many there were is `invalid`.
const SHOWN_INVALID_LINES = 100;
// A batch of ticks names at most a collection's 500 items, each a few digits.
const entriesLimit = jsonLimit(16 * 1024);

export interface CollectionsRouteOptions extends RouteDeps {
	/** `requires('member')`: anyone in the server (decision 0014). */
	requireMember: MiddlewareHandler<Env>;
	/** `requires('moderator')`: the admins and the moderator roles (decision 0025). */
	requireModerator: MiddlewareHandler<Env>;
	/** The 30 s answer an open stream re-checks against; null without a client. */
	access: ServerAccess | null;
	/** Members' names asked of Discord, within its budget. */
	memberNames: MemberNames;
	/** "Unknown member"s' usernames asked of Discord, within its budget. */
	usernames: Usernames;
}

export function registerCollectionsRoutes(app: Hono<Env>, options: CollectionsRouteOptions) {
	const {
		now,
		streams,
		guildIn,
		requireAdmin,
		freshRights,
		notFound,
		settingsLimit,
		requireMember,
		requireModerator,
		access,
		memberNames,
		usernames,
	} = options;

	app.get('/api/servers/:guildId/collections', requireMember, (c) => {
		const server = c.get('server');
		return c.json({ collections: collectionList(server.id), canAdmin: server.admin });
	});

	const collectionIdOf = (c: Context) => idParam(c, 'collectionId');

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

	app.get('/api/servers/:guildId/collections/:collectionId', requireMember, async (c) => {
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
	app.get('/api/servers/:guildId/collections/:collectionId/events', requireMember, (c) => {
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

	app.post('/api/servers/:guildId/collections/:collectionId/entries', requireMember, entriesLimit, async (c) => {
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
	app.post('/api/servers/:guildId/collections/:collectionId/join', requireMember, async (c) => {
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
		requireModerator,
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
		requireModerator,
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
	app.post('/api/servers/:guildId/collections', requireAdmin, settingsLimit, async (c) => {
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

	app.get('/api/servers/:guildId/collections/:collectionId/catalog', requireAdmin, (c) => {
		const id = collectionIdOf(c);
		const catalog = id === null ? undefined : catalogOf(c.get('server').id, id);
		return catalog ? c.json(catalog) : notFound(c);
	});

	app.post('/api/servers/:guildId/collections/:collectionId/rename', requireAdmin, settingsLimit, async (c) => {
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
	app.post('/api/servers/:guildId/collections/:collectionId/delete', requireAdmin, async (c) => {
		const id = collectionIdOf(c);
		if (id === null) return notFound(c);
		const refused = await refusedAfresh(c, 'admin');
		if (refused) return refused;
		return c.json({ deleted: deleteCollection(c.get('server').id, id) });
	});

	// The catalog's items (B8f), as `/collectionadmin item add`, `edit` and
	// `remove`, with the collections' checks above.
	app.post('/api/servers/:guildId/collections/:collectionId/items', requireAdmin, settingsLimit, async (c) => {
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

	app.post('/api/servers/:guildId/collections/:collectionId/items/edit', requireAdmin, settingsLimit, async (c) => {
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
	});

	// Removing several at once, after a bad import: one transaction, items
	// gone meanwhile skipped and not counted.
	app.post('/api/servers/:guildId/collections/:collectionId/items/remove', requireAdmin, entriesLimit, async (c) => {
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
	});

	// A CSV of items (B8g), as `/collectionadmin item import`: the file's
	// bytes as text/csv, which a page elsewhere can't send without the
	// browser asking first, as with JSON. UTF-8 or refused, as the command
	// refuses it: Excel's plain CSV in another encoding would garble names.
	app.post('/api/servers/:guildId/collections/:collectionId/import', requireAdmin, importLimit, async (c) => {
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
	app.get('/api/servers/:guildId/collections/:collectionId/export', requireAdmin, async (c) => {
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
}
