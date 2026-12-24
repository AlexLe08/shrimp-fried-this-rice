import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { snapshotBeforeMigration } from './backup.ts';

// From the project root, not this file's folder: a default that moved with
// this file would open a new, empty database without any error (the tests use
// DB_PATH, and *.db* is gitignored). One file for every area (decision 0004).
export function databasePath(): string {
	return process.env['DB_PATH'] ?? path.join(import.meta.dirname, '..', '..', 'bot.db');
}

const dbPath = databasePath();
// Checked before opening, which creates the file: a new database has nothing
// to save before its first migrations.
const existed = dbPath !== ':memory:' && dbPath !== '' && fs.existsSync(dbPath);

/** Where snapshots of the database go (src/core/backup.ts); null for an in-memory or temporary database. */
export function backupDirectory(): string | null {
	return dbPath === ':memory:' || dbPath === '' ? null : path.join(path.dirname(dbPath), 'backups');
}

// Owner-only (0600), as the database will hold webhook tokens and keys. SQLite
// gives its -wal and -shm files the database's own mode whatever the umask
// (checked on better-sqlite3's SQLite 3.53.4), so setting the database's
// mode covers them once reopened; ones left by a process that didn't close
// cleanly are set here too. Logged rather than thrown: reminders matter more
// than this, and a file the bot can't chmod (not its owner) it couldn't
// have created either.
function restrictToOwner(file: string, isNew: boolean): void {
	if (file === ':memory:' || file === '') return;
	try {
		// EEXIST: deploycommands, which imports this too, created it first.
		if (isNew) {
			try {
				fs.writeFileSync(file, '', { mode: 0o600, flag: 'wx' });
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
			}
		}
		for (const name of [file, `${file}-wal`, `${file}-shm`]) {
			if (fs.existsSync(name)) fs.chmodSync(name, 0o600);
		}
	} catch (error) {
		console.error(`Couldn't make ${file} readable only by its owner:`, error);
	}
}

restrictToOwner(dbPath, !existed);

export const db = new Database(dbPath);

// WAL: the scheduler reads while commands write.
db.pragma('journal_mode = WAL');

// The tables as first created. CREATE TABLE IF NOT EXISTS never alters an
// existing table, so these stay as they are and every later column comes from
// MIGRATIONS below; a new database and production's go through the same steps.
// Booleans are INTEGER 0/1; labels are unique per server.
const FIRST_TABLES = `
	CREATE TABLE IF NOT EXISTS guild_settings (
		guild_id TEXT PRIMARY KEY,
		master_enabled INTEGER NOT NULL DEFAULT 1
	);

	CREATE TABLE IF NOT EXISTS guild_reminders (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		guild_id TEXT NOT NULL,
		reminder_label TEXT NOT NULL,
		channel_id TEXT NOT NULL,
		interval_minutes INTEGER NOT NULL,
		message TEXT NOT NULL,
		enabled INTEGER NOT NULL DEFAULT 1,
		last_sent_at INTEGER NOT NULL DEFAULT 0,
		UNIQUE(guild_id, reminder_label)
	);
	CREATE TABLE IF NOT EXISTS user_settings (
		user_id TEXT PRIMARY KEY,
		dm_enabled INTEGER NOT NULL DEFAULT 0,
		interval_minutes INTEGER NOT NULL DEFAULT 60,
		message TEXT NOT NULL DEFAULT 'Time for a quick break!',
		last_sent_at INTEGER NOT NULL DEFAULT 0
	);
    CREATE TABLE IF NOT EXISTS guild_status_messages (
        guild_id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        message_id TEXT NOT NULL
    );
`;
db.exec(FIRST_TABLES);

// Migration n (from 0) takes PRAGMA user_version from n to n + 1. Append
// only: production's database has already run the ones here
// (docs/decisions/0002-schema-migrations-with-user-version.md), except a
// pre-release reset that deletes that database (decision 0003). One list for
// every area, as user_version is a single number.
const MIGRATIONS = [
	// snoozed_until: epoch ms; a reminder isn't sent before it. 0 = not snoozed.
	`ALTER TABLE guild_reminders ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;
	 ALTER TABLE user_settings ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;`,
	// embed: 1 sends the reminder as an embed, 0 as plain text. Reminders made
	// before the choice existed were already sent as embeds, so they stay so.
	`ALTER TABLE guild_reminders ADD COLUMN embed INTEGER NOT NULL DEFAULT 1;
	 ALTER TABLE user_settings ADD COLUMN embed INTEGER NOT NULL DEFAULT 1;`,
	// /recruit (src/ffxiv/recruit/storage.ts). enabled = 0 pauses a server's
	// follow-ups after its channel went or Discord refused a post, until
	// a moderator saves the channel again (on the FFXIV page since
	// /recruit config was removed). Names are of in-game characters, not
	// Discord accounts; name_key is the trimmed, lowercased name. status is
	// pending, reminded (posted, still open), promoted or left; times are epoch
	// ms. A name is open (pending or reminded) at most once per server, but can
	// be added again once resolved.
	`CREATE TABLE recruit_settings (
		guild_id TEXT PRIMARY KEY,
		channel_id TEXT NOT NULL,
		ping_role_id TEXT,
		follow_up_days INTEGER NOT NULL DEFAULT 30,
		enabled INTEGER NOT NULL DEFAULT 1
	);
	CREATE TABLE recruits (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		guild_id TEXT NOT NULL,
		name TEXT NOT NULL,
		name_key TEXT NOT NULL,
		note TEXT NOT NULL DEFAULT '',
		added_by TEXT NOT NULL,
		added_at INTEGER NOT NULL,
		due_at INTEGER NOT NULL,
		status TEXT NOT NULL DEFAULT 'pending',
		resolved_by TEXT,
		resolved_at INTEGER
	);
	CREATE UNIQUE INDEX recruits_open_name ON recruits (guild_id, name_key) WHERE status IN ('pending', 'reminded');`,
	// Dashboard logins (src/dashboard/storage.ts). id_hash is the SHA-256 of
	// the session cookie's token, never the token itself, so a copy of the
	// database can't be used to sign in. username is the Discord name at login,
	// for display only. Times are epoch ms.
	`CREATE TABLE dashboard_sessions (
		id_hash TEXT PRIMARY KEY,
		user_id TEXT NOT NULL,
		username TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		expires_at INTEGER NOT NULL
	);`,
	// Two-way Minecraft chat (src/minecraft/storage.ts; decisions 0006, 0007
	// and 0010). A bridge's id is random, not a row number: the helper sends it
	// in the clear and requests are rate-limited per bridge before decrypting,
	// so a guessable id would let anyone use up another bridge's limit.
	// request_key and response_key are the AES-256 keys derived from the
	// pairing secret, one per direction so a sealed reply can't be sent back
	// as a request; the secret itself is never stored. They and the webhook
	// tokens are secrets. default_picture NULL means the helper's config
	// decides. announced_channel_id is where the opt-in announcement was
	// posted: nothing is relayed from a channel until it matches.
	// last_relayed_message_id is a message id, never its text. Names are
	// Minecraft names; name_key is the name lowercased, as Minecraft names
	// don't depend on case. No foreign keys: SQLite enforces them only per
	// connection with a pragma that's off, so storage.ts deletes a bridge's
	// rows together. Times are epoch ms.
	`CREATE TABLE minecraft_guild_settings (
		guild_id TEXT PRIMARY KEY,
		allowed_role_id TEXT
	);
	CREATE TABLE minecraft_bridges (
		id TEXT PRIMARY KEY,
		guild_id TEXT NOT NULL,
		chat_channel_id TEXT NOT NULL,
		chat_webhook_id TEXT NOT NULL,
		chat_webhook_token TEXT NOT NULL,
		alerts_channel_id TEXT NOT NULL,
		alerts_webhook_id TEXT NOT NULL,
		alerts_webhook_token TEXT NOT NULL,
		request_key BLOB NOT NULL,
		response_key BLOB NOT NULL,
		server_name TEXT NOT NULL,
		prefix TEXT NOT NULL DEFAULT '[Discord]',
		colour TEXT NOT NULL DEFAULT '#5865F2',
		default_picture TEXT,
		announced_channel_id TEXT,
		last_relayed_message_id TEXT,
		created_at INTEGER NOT NULL
	);
	CREATE INDEX minecraft_bridges_guild ON minecraft_bridges (guild_id);
	CREATE TABLE minecraft_bridge_pictures (
		bridge_id TEXT NOT NULL,
		name TEXT NOT NULL,
		name_key TEXT NOT NULL,
		picture TEXT NOT NULL,
		PRIMARY KEY (bridge_id, name_key)
	);
	CREATE TABLE minecraft_links (
		bridge_id TEXT NOT NULL,
		name TEXT NOT NULL,
		name_key TEXT NOT NULL,
		user_id TEXT NOT NULL,
		uuid TEXT NOT NULL,
		picture TEXT NOT NULL DEFAULT 'default',
		linked_at INTEGER NOT NULL,
		PRIMARY KEY (bridge_id, name_key)
	);
	CREATE INDEX minecraft_links_user ON minecraft_links (user_id);`,
	// The kinds of post a bridge's managers turned off in the dashboard
	// (POST_KINDS in src/minecraft/bridge/settings.ts), comma-separated; ''
	// posts everything. Hidden rather than shown, so a kind added later is
	// posted until someone turns it off.
	`ALTER TABLE minecraft_bridges ADD COLUMN hidden_posts TEXT NOT NULL DEFAULT '';`,
	// What the bot does with chat posted while the server is down (decisions
	// 0015 to 0017), set by the bridge's managers: the defaults are what it did
	// before they could.
	`ALTER TABLE minecraft_bridges ADD COLUMN down_reactions INTEGER NOT NULL DEFAULT 1;
	ALTER TABLE minecraft_bridges ADD COLUMN down_notice INTEGER NOT NULL DEFAULT 1;
	ALTER TABLE minecraft_bridges ADD COLUMN down_notice_gap_minutes INTEGER NOT NULL DEFAULT 10;
	ALTER TABLE minecraft_bridges ADD COLUMN down_emoji TEXT NOT NULL DEFAULT '⛔';`,
	// The collection tracker (src/collections/storage.ts). name_key is the
	// name trimmed and lowercased, so "kirin" finds "Kirin". A row in
	// collection_entries means the member has the item; no row, that they
	// don't. collection_members lists who takes part, so someone who has
	// nothing yet still shows in who needs an item. No foreign keys, as for
	// the Minecraft tables: storage.ts deletes a collection's or an item's
	// rows together. Times are epoch ms.
	`CREATE TABLE collections (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		guild_id TEXT NOT NULL,
		name TEXT NOT NULL,
		name_key TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		UNIQUE (guild_id, name_key)
	);
	CREATE TABLE collection_items (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		collection_id INTEGER NOT NULL,
		name TEXT NOT NULL,
		name_key TEXT NOT NULL,
		category TEXT NOT NULL,
		sort_order INTEGER NOT NULL,
		UNIQUE (collection_id, name_key)
	);
	CREATE TABLE collection_members (
		collection_id INTEGER NOT NULL,
		user_id TEXT NOT NULL,
		joined_at INTEGER NOT NULL,
		PRIMARY KEY (collection_id, user_id)
	);
	CREATE TABLE collection_entries (
		item_id INTEGER NOT NULL,
		user_id TEXT NOT NULL,
		obtained_at INTEGER NOT NULL,
		updated_by TEXT NOT NULL,
		PRIMARY KEY (item_id, user_id)
	);
	CREATE INDEX collection_entries_user ON collection_entries (user_id);`,
	// Who sees members' usernames on the collections page besides the server's
	// owner (decision 0021): Manage Server, off until the owner turns it on, and
	// the roles they choose, a row each so a role Discord reports deleted goes
	// with one statement (by role id, which is unique across servers).
	`CREATE TABLE collection_guild_settings (
		guild_id TEXT PRIMARY KEY,
		manage_server_sees_usernames INTEGER NOT NULL DEFAULT 0
	);
	CREATE TABLE collection_username_roles (
		guild_id TEXT NOT NULL,
		role_id TEXT NOT NULL,
		PRIMARY KEY (guild_id, role_id)
	);
	CREATE INDEX collection_username_roles_role ON collection_username_roles (role_id);`,
	// A server's settings every feature reads (decision 0025): whether Manage
	// Server makes a member an admin, off until the owner or an Administrator
	// turns it on, and the notices channel; and its admin and moderator roles,
	// a role in one tier at most. The bridges' allowed role (decision 0013)
	// becomes an admin role, and its table, which held nothing else, goes: not
	// additive, agreed with the owner in 0025.
	`CREATE TABLE server_settings (
		guild_id TEXT PRIMARY KEY,
		manage_server_is_admin INTEGER NOT NULL DEFAULT 0,
		notices_channel_id TEXT
	);
	CREATE TABLE server_roles (
		guild_id TEXT NOT NULL,
		role_id TEXT NOT NULL,
		tier TEXT NOT NULL CHECK (tier IN ('admin', 'moderator')),
		PRIMARY KEY (guild_id, role_id)
	);
	CREATE INDEX server_roles_role ON server_roles (role_id);
	INSERT INTO server_roles (guild_id, role_id, tier)
		SELECT guild_id, allowed_role_id, 'admin' FROM minecraft_guild_settings WHERE allowed_role_id IS NOT NULL;
	DROP TABLE minecraft_guild_settings;`,
	// Automations (decision 0028, src/automations/storage.ts): each a typed
	// spec as JSON, whose shape automations/spec.ts checks on write and read.
	// SQLite checks it's JSON at least, and keeps trigger_kind, which the
	// member events look automations up by, derived from it so the two can't
	// differ. enabled is the admin's switch; paused_reason is set when Discord
	// refused a step for good, until an admin resumes it. name_key is the
	// trimmed, lowercased name, unique per server. Times are epoch ms. Runs and
	// the record of who holds each watched role come with the runner.
	`CREATE TABLE automations (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		guild_id TEXT NOT NULL,
		name TEXT NOT NULL,
		name_key TEXT NOT NULL,
		spec TEXT NOT NULL CHECK (json_valid(spec)),
		trigger_kind TEXT GENERATED ALWAYS AS (json_extract(spec, '$.trigger.kind')) VIRTUAL,
		enabled INTEGER NOT NULL DEFAULT 1,
		paused_reason TEXT,
		created_by TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		UNIQUE (guild_id, name_key)
	);
	CREATE INDEX automations_by_trigger ON automations (guild_id, trigger_kind);`,
	// What the automations know of members (decision 0028), kept from member
	// events so a role gained or lost is told from the member's roles now,
	// never from discord.js's old member, which may be partial (decision
	// 0027). A role is watched once some automation's trigger names it, and
	// seeded (its holders recorded without firing anything) before its
	// events count, so turning one on doesn't fire for everyone already
	// holding the role. Members who joined while still in rules screening
	// wait in automation_pending_members until it clears. A run is one
	// automation working through its steps for one member, one at a time:
	// step is the next to run, due_at when (epoch ms).
	`CREATE TABLE automation_watched_roles (
		guild_id TEXT NOT NULL,
		role_id TEXT NOT NULL,
		seeded_at INTEGER NOT NULL,
		PRIMARY KEY (guild_id, role_id)
	);
	CREATE TABLE automation_role_holders (
		guild_id TEXT NOT NULL,
		role_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		PRIMARY KEY (guild_id, role_id, user_id)
	);
	CREATE INDEX automation_role_holders_member ON automation_role_holders (guild_id, user_id);
	CREATE TABLE automation_pending_members (
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		joined_at INTEGER NOT NULL,
		PRIMARY KEY (guild_id, user_id)
	);
	CREATE TABLE automation_runs (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		automation_id INTEGER NOT NULL,
		guild_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		step INTEGER NOT NULL DEFAULT 0,
		due_at INTEGER NOT NULL,
		started_at INTEGER NOT NULL,
		UNIQUE (automation_id, user_id)
	);
	CREATE INDEX automation_runs_due ON automation_runs (due_at);
	CREATE INDEX automation_runs_member ON automation_runs (guild_id, user_id);`,
	// How many automations led to a run (decision 0028): one started by a
	// role this bot gave is one deeper than the run that gave it, and past 3
	// it isn't started, so automations giving and taking roles can't loop.
	// Runs already waiting were started by people: 0.
	`ALTER TABLE automation_runs ADD COLUMN depth INTEGER NOT NULL DEFAULT 0;`,
	// Who sees usernames on the collections page follows the server's tiers
	// (decision 0029): the owner's choice of roles and Manage Server goes, with
	// its tables. Not additive: agreed with the owner on 2026-12-11. IF EXISTS
	// is harmless here, as migration 8 always created them.
	`DROP TABLE IF EXISTS collection_username_roles;
	DROP TABLE IF EXISTS collection_guild_settings;`,
	// Lodestone news (src/ffxiv/lodestone/storage.ts; decisions 0030 and
	// 0031), set up on the dashboard's FFXIV page. A server has a settings row
	// from its first subscription, so no read has to supply defaults for a
	// missing one. A subscription is one category's posts to one channel;
	// enabled = 0 pauses it (paused_reason says why) after its channel went or
	// Discord refused a post for good, until an admin saves it again. since:
	// it receives only posts that appeared after this, so subscribing or
	// resuming doesn't post a backlog. news_items is every post the poller has
	// seen, per locale (the same post has another id in each): seen_after is
	// when the locale was last read before the post appeared, NULL for posts
	// recorded without posting (on the bot's first read of the locale, or
	// after a gap of more than a day). news_locales says when each locale was
	// last read. news_deliveries makes a restart mid-batch neither repeat nor
	// skip a post. Times are epoch ms. Maintenance events (C3) and other
	// announcements (C4) add their own columns and table.
	`CREATE TABLE news_guild_settings (
		guild_id TEXT PRIMARY KEY,
		locale TEXT NOT NULL DEFAULT 'na',
		moderators_see INTEGER NOT NULL DEFAULT 0
	);
	CREATE TABLE news_subscriptions (
		guild_id TEXT NOT NULL,
		category TEXT NOT NULL,
		channel_id TEXT NOT NULL,
		mention_role_id TEXT,
		since INTEGER NOT NULL,
		enabled INTEGER NOT NULL DEFAULT 1,
		paused_reason TEXT,
		PRIMARY KEY (guild_id, category)
	);
	CREATE TABLE news_locales (
		locale TEXT PRIMARY KEY,
		fetched_at INTEGER NOT NULL
	);
	CREATE TABLE news_items (
		locale TEXT NOT NULL,
		id TEXT NOT NULL,
		category TEXT NOT NULL,
		title TEXT NOT NULL,
		url TEXT NOT NULL,
		published_at INTEGER NOT NULL,
		first_seen_at INTEGER NOT NULL,
		seen_after INTEGER,
		PRIMARY KEY (locale, id)
	);
	CREATE TABLE news_deliveries (
		guild_id TEXT NOT NULL,
		locale TEXT NOT NULL,
		news_id TEXT NOT NULL,
		delivered_at INTEGER NOT NULL,
		PRIMARY KEY (guild_id, locale, news_id)
	);`,
	// Lodestone maintenance events (C3; decision 0031): off until an admin
	// turns them on, then made for the kinds of maintenance they ticked
	// (event_kinds, comma-separated; All Worlds to start, the owner's call),
	// data_center for the kind naming theirs. news_events is each Discord
	// scheduled event the bot made from a maintenance post, so a follow-up
	// post edits it (matched by title_stem and window) and one a human
	// deleted (dismissed = 1) is never made again. Times are epoch ms.
	`ALTER TABLE news_guild_settings ADD COLUMN events_on INTEGER NOT NULL DEFAULT 0;
	ALTER TABLE news_guild_settings ADD COLUMN event_kinds TEXT NOT NULL DEFAULT 'all-worlds';
	ALTER TABLE news_guild_settings ADD COLUMN data_center TEXT;
	CREATE TABLE news_events (
		guild_id TEXT NOT NULL,
		event_id TEXT NOT NULL,
		locale TEXT NOT NULL,
		news_id TEXT NOT NULL,
		title_stem TEXT NOT NULL,
		starts_at INTEGER NOT NULL,
		ends_at INTEGER NOT NULL,
		dismissed INTEGER NOT NULL DEFAULT 0,
		created_at INTEGER NOT NULL,
		PRIMARY KEY (guild_id, event_id)
	);`,
	// Lodestone announcements' Create event button (C4): announcement_events
	// says whether a post that looks like a dated announcement carries it
	// ('manual', Track C's default) or not ('off'; 'auto' is C5's).
	// news_deliveries.message_id is the post a button was clicked on (NULL
	// for rows from before, and for a post Discord refused), and
	// news_events.origin tells a moderator's event ('manual') from a
	// maintenance one, so a post gets one of each at most.
	`ALTER TABLE news_guild_settings ADD COLUMN announcement_events TEXT NOT NULL DEFAULT 'manual';
	ALTER TABLE news_deliveries ADD COLUMN message_id TEXT;
	ALTER TABLE news_events ADD COLUMN origin TEXT NOT NULL DEFAULT 'maintenance';`,
	// Lodestone announcements' `auto` mode (C5b; decision 0032): an event the
	// bot made from the times in a post is origin 'auto', and corrected = 1
	// once a member fixed its times with the post's button, so the FFXIV page
	// can count how often a reading was wrong (dismissed counts removals).
	`ALTER TABLE news_events ADD COLUMN corrected INTEGER NOT NULL DEFAULT 0;`,
	// The follow-up check (getDueRecruits) runs every minute and only wants
	// pending entries in due order; resolved ones are kept for good, so without
	// this it scanned all of them and sorted the rest each time (from the
	// refactor review, task 1.4). Partial, so it holds the pending ones only.
	`CREATE INDEX recruits_due ON recruits (due_at, id) WHERE status = 'pending';`,
];

const schemaVersion = db.pragma('user_version', { simple: true }) as number;
if (schemaVersion < MIGRATIONS.length) {
	// Throws when the snapshot can't be saved, so the bot exits unmigrated
	// (the deploy's login check reports it) rather than migrating without one.
	const backups = backupDirectory();
	if (existed && backups) snapshotBeforeMigration(db, backups, schemaVersion);
	// One transaction: a migration that fails partway leaves the database, and
	// its version, as they were.
	db.transaction(() => {
		for (const migration of MIGRATIONS.slice(schemaVersion)) {
			db.exec(migration);
		}
		db.pragma(`user_version = ${MIGRATIONS.length}`);
	})();
}

/** A table's columns, by name: what a query needs of it. */
export type Schema = Map<string, Map<string, { notNull: boolean; hasDefault: boolean }>>;

function schemaOf(database: Database.Database): Schema {
	const tables = database
		.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'`)
		.pluck()
		.all() as string[];
	const schema: Schema = new Map();
	for (const table of tables) {
		// xinfo: generated columns too (automations.trigger_kind), which table_info leaves out.
		const columns = database.pragma(`table_xinfo("${table}")`) as {
			name: string;
			notnull: number;
			dflt_value: string | null;
			pk: number;
		}[];
		schema.set(
			table,
			new Map(
				columns.map((column) => [
					column.name,
					// A primary key is filled in by SQLite (a rowid) or by every insert, like the other columns it names.
					{ notNull: column.notnull === 1, hasDefault: column.dflt_value !== null || column.pk > 0 },
				]),
			),
		);
	}
	return schema;
}

/**
 * What would make a query on `actual` fail where it works on `expected`: a
 * table or column missing, or an extra column every insert would have to fill
 * (NOT NULL without a default), which the code's inserts don't name. Column
 * types, defaults and order are left out: SQLite doesn't enforce the types,
 * and none of them makes a query fail, so a difference there isn't worth
 * the bot refusing to start.
 */
export function schemaProblems(actual: Schema, expected: Schema): string[] {
	const problems: string[] = [];
	for (const [table, columns] of expected) {
		const found = actual.get(table);
		if (!found) {
			problems.push(`table ${table} is missing`);
			continue;
		}
		for (const column of columns.keys()) {
			if (!found.has(column)) problems.push(`${table}.${column} is missing`);
		}
		for (const [column, { notNull, hasDefault }] of found) {
			if (!columns.has(column) && notNull && !hasDefault) {
				problems.push(`${table}.${column} isn't the code's and needs a value in every insert`);
			}
		}
	}
	return problems;
}

// The schema the code expects: the same steps on a new, empty database, so
// there's no second copy of the schema to keep in step. Checked once the
// migrations have run, so a decision 0003 reset deployed without deleting
// bot.db (its tables kept, its migrations skipped), or any other drift, stops
// the bot here: the deploy's login check fails, rather than the first query
// on the missing column failing later while the bot looks healthy.
function checkSchema(): void {
	const expected = new Database(':memory:');
	try {
		expected.exec(FIRST_TABLES);
		for (const migration of MIGRATIONS) expected.exec(migration);
		const problems = schemaProblems(schemaOf(db), schemaOf(expected));
		if (problems.length > 0) {
			throw new Error(
				`The database at ${dbPath} doesn't match the schema this code expects (a reset deployed without deleting it, decision 0003?): ${problems.join('; ')}`,
			);
		}
	} finally {
		expected.close();
	}
}

checkSchema();

export function closeDatabase(): void {
	db.close();
}

// Test-only: clears every table between tests. Every table SQLite lists, not
// a hand-kept list, so a new table can't be missed and leak rows from one test
// into the next (decision 0004); its own sqlite_ tables are SQLite's to keep.
export function __resetForTests(): void {
	const tables = db
		.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'`)
		.pluck()
		.all() as string[];
	db.transaction(() => {
		for (const table of tables) db.exec(`DELETE FROM "${table}"`);
	})();
}
