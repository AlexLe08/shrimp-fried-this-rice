import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Its own file: each case opens database.ts on a database file of its own,
// built the way production's was before migrations existed.
let dir: string;
let dbPath: string;

// user_version once every migration has run: 0 added snoozed_until, 1 embed,
// 2 the /recruit tables, 3 dashboard_sessions, 4 the Minecraft bridge tables,
// 5 minecraft_bridges.hidden_posts, 6 the bridges' down-mark settings, 7 the
// collection tables, 8 who sees usernames on the collections page, 9 the
// server's settings and roles (the bridges' allowed role becoming an admin
// role), 10 automations, 11 what the automations keep of members, 12 runs'
// depth, 13 dropping who sees usernames' tables (decision 0029), 14 the
// Lodestone news tables, 15 its maintenance events, 16 its announcements'
// Create event button, 17 its events read from posts (`auto`), 18 the
// follow-ups' due index.
const LATEST_VERSION = 19;
// Takes a database built at the latest back to before version 18.
const BEFORE_DUE_INDEX = `
	DROP INDEX recruits_due;
`;

// Takes a database built at the latest back to before version 17.
const BEFORE_AUTO = `
	${BEFORE_DUE_INDEX}
	ALTER TABLE news_events DROP COLUMN corrected;
`;

// Takes a database built at the latest back to before version 16.
const BEFORE_ANNOUNCEMENTS = `
	${BEFORE_AUTO}
	ALTER TABLE news_guild_settings DROP COLUMN announcement_events;
	ALTER TABLE news_deliveries DROP COLUMN message_id;
	ALTER TABLE news_events DROP COLUMN origin;
`;

// Takes a database built at the latest back to before version 15.
const BEFORE_EVENTS = `
	${BEFORE_ANNOUNCEMENTS}
	DROP TABLE news_events;
	ALTER TABLE news_guild_settings DROP COLUMN events_on;
	ALTER TABLE news_guild_settings DROP COLUMN event_kinds;
	ALTER TABLE news_guild_settings DROP COLUMN data_center;
`;

// Takes a database built at the latest back to before version 14.
const BEFORE_LODESTONE = `
	${BEFORE_DUE_INDEX}
	DROP TABLE news_events;
	DROP TABLE news_guild_settings;
	DROP TABLE news_subscriptions;
	DROP TABLE news_locales;
	DROP TABLE news_items;
	DROP TABLE news_deliveries;
`;

// Takes a database built at the latest back to before version 11.
const BEFORE_AUTOMATION_MEMBERS = `
	${BEFORE_LODESTONE}
	DROP TABLE automation_watched_roles;
	DROP TABLE automation_role_holders;
	DROP TABLE automation_pending_members;
	DROP TABLE automation_runs;
`;

// Takes a database built at the latest back to before version 9's server
// settings, with the table that held the bridges' allowed role till then (and
// without version 10's automations, which come after).
const BEFORE_SERVER_SETTINGS = `
	${BEFORE_AUTOMATION_MEMBERS}
	DROP TABLE automations;
	DROP TABLE server_settings;
	DROP TABLE server_roles;
	CREATE TABLE minecraft_guild_settings (guild_id TEXT PRIMARY KEY, allowed_role_id TEXT);
`;

function createPreMigrationDatabase(): void {
	const db = new Database(dbPath);
	db.exec(`
		CREATE TABLE guild_settings (guild_id TEXT PRIMARY KEY, master_enabled INTEGER NOT NULL DEFAULT 1);
		CREATE TABLE guild_reminders (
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
		CREATE TABLE user_settings (
			user_id TEXT PRIMARY KEY,
			dm_enabled INTEGER NOT NULL DEFAULT 0,
			interval_minutes INTEGER NOT NULL DEFAULT 60,
			message TEXT NOT NULL DEFAULT 'Time for a quick break!',
			last_sent_at INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE guild_status_messages (guild_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, message_id TEXT NOT NULL);
		INSERT INTO guild_reminders (guild_id, reminder_label, channel_id, interval_minutes, message, last_sent_at)
			VALUES ('g1', 'water', 'c1', 30, 'drink', 12345);
		INSERT INTO user_settings (user_id, dm_enabled, interval_minutes, message, last_sent_at)
			VALUES ('u1', 1, 45, 'stretch', 67890);
	`);
	db.close();
}

async function openStorage() {
	vi.resetModules();
	vi.stubEnv('DB_PATH', dbPath);
	// Imported together after the reset, so the queries run on the database
	// that this database.ts opened.
	return { ...(await import('../../../src/core/database.ts')), ...(await import('../../../src/reminders/storage.ts')) };
}

function inspect(): { version: number; reminderColumns: string[]; userColumns: string[] } {
	const db = new Database(dbPath, { readonly: true });
	const result = {
		version: db.pragma('user_version', { simple: true }) as number,
		reminderColumns: (db.pragma('table_info(guild_reminders)') as { name: string }[]).map((c) => c.name),
		userColumns: (db.pragma('table_info(user_settings)') as { name: string }[]).map((c) => c.name),
	};
	db.close();
	return result;
}

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reminders-migrations-'));
	dbPath = path.join(dir, 'reminders.db');
});

afterEach(() => {
	vi.unstubAllEnvs();
	fs.rmSync(dir, { recursive: true, force: true });
});

describe('schema migrations', () => {
	it('adds snoozed_until and embed to a pre-migration database and keeps its rows', async () => {
		createPreMigrationDatabase();

		const storage = await openStorage();
		const reminder = storage.getGuildReminderByLabel('g1', 'water');
		const user = storage.getUserSettings('u1');
		storage.closeDatabase();

		expect(reminder).toMatchObject({
			interval_minutes: 30,
			message: 'drink',
			last_sent_at: 12345,
			snoozed_until: 0,
			embed: 1,
		});
		expect(user).toMatchObject({
			interval_minutes: 45,
			message: 'stretch',
			last_sent_at: 67890,
			snoozed_until: 0,
			embed: 1,
		});
		expect(inspect()).toMatchObject({ version: LATEST_VERSION });
	});

	it('gives a new database the same schema', async () => {
		const storage = await openStorage();
		storage.closeDatabase();

		const { version, reminderColumns, userColumns } = inspect();
		expect(version).toBe(LATEST_VERSION);
		expect(reminderColumns).toEqual(expect.arrayContaining(['snoozed_until', 'embed']));
		expect(userColumns).toEqual(expect.arrayContaining(['snoozed_until', 'embed']));
	});

	it('rolls back the whole migration, and its version, when part of it fails', async () => {
		createPreMigrationDatabase();
		// The first ALTER (guild_reminders) succeeds; the second fails on the
		// column that's already there.
		const db = new Database(dbPath);
		db.exec('ALTER TABLE user_settings ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0');
		db.close();

		await expect(openStorage()).rejects.toThrow(/duplicate column/);

		const { version, reminderColumns } = inspect();
		expect(version).toBe(0);
		expect(reminderColumns).not.toContain('snoozed_until');
		expect(reminderColumns).not.toContain('embed');
	});

	it('saves the database as it was before migrating, beside it in backups/', async () => {
		createPreMigrationDatabase();

		(await openStorage()).closeDatabase();

		const backups = path.join(dir, 'backups');
		const [snapshot, ...others] = fs.readdirSync(backups);
		expect(others).toEqual([]);
		expect(snapshot).toMatch(/^pre-migration-v0-.+\.db$/);
		const copy = new Database(path.join(backups, snapshot!), { readonly: true });
		expect(copy.pragma('user_version', { simple: true })).toBe(0);
		expect(copy.prepare('SELECT message FROM guild_reminders').all()).toEqual([{ message: 'drink' }]);
		copy.close();
	});

	it("doesn't migrate when the snapshot can't be saved", async () => {
		createPreMigrationDatabase();
		// A file where the folder should be.
		fs.writeFileSync(path.join(dir, 'backups'), '');

		await expect(openStorage()).rejects.toThrow();

		expect(inspect().version).toBe(0);
	});

	it('saves no snapshot for a new database, or one already up to date', async () => {
		(await openStorage()).closeDatabase();
		(await openStorage()).closeDatabase();

		expect(fs.existsSync(path.join(dir, 'backups'))).toBe(false);
	});

	it('does nothing on a database that is already up to date', async () => {
		createPreMigrationDatabase();
		(await openStorage()).closeDatabase();

		const storage = await openStorage();
		expect(storage.getGuildReminderByLabel('g1', 'water')?.snoozed_until).toBe(0);
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it('refuses to start on a database whose version is the latest but whose columns are not, naming them', async () => {
		// As a decision 0003 reset deployed without deleting bot.db leaves it: migrations skipped, the tables kept.
		(await openStorage()).closeDatabase();
		const db = new Database(dbPath);
		db.exec(`
			ALTER TABLE news_events DROP COLUMN corrected;
			DROP TABLE recruits;
			ALTER TABLE guild_settings ADD COLUMN old_flag INTEGER NOT NULL;
		`);
		db.close();

		const refused = openStorage();

		await expect(refused).rejects.toThrow(/table recruits is missing/);
		await expect(refused).rejects.toThrow(/news_events\.corrected is missing/);
		await expect(refused).rejects.toThrow(/guild_settings\.old_flag isn't the code's/);
	});

	it('starts on a database with a table or a nullable column the code no longer has', async () => {
		(await openStorage()).closeDatabase();
		const db = new Database(dbPath);
		db.exec(`
			CREATE TABLE old_feature (id INTEGER PRIMARY KEY);
			ALTER TABLE guild_settings ADD COLUMN old_note TEXT;
		`);
		db.close();

		const storage = await openStorage();
		expect(storage.isGuildMasterEnabled('g1')).toBe(true);
		storage.closeDatabase();
	});

	// Production's database ran migration 0 when snoozing shipped (#20).
	it('takes a database at version 1 to the latest, sending its reminders as embeds', async () => {
		createPreMigrationDatabase();
		const db = new Database(dbPath);
		db.exec(`
			ALTER TABLE guild_reminders ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;
			ALTER TABLE user_settings ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;
			UPDATE guild_reminders SET snoozed_until = 999;
		`);
		db.pragma('user_version = 1');
		db.close();

		const storage = await openStorage();
		const reminder = storage.getGuildReminderByLabel('g1', 'water');
		const user = storage.getUserSettings('u1');
		storage.closeDatabase();

		expect(reminder).toMatchObject({ message: 'drink', last_sent_at: 12345, snoozed_until: 999, embed: 1 });
		expect(user).toMatchObject({ message: 'stretch', embed: 1 });
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	// Production's database ran migrations 0 and 1 (#20, #24).
	it('takes a database at version 2 to the latest, adding the /recruit tables and keeping its reminders', async () => {
		createPreMigrationDatabase();
		const db = new Database(dbPath);
		db.exec(`
			ALTER TABLE guild_reminders ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;
			ALTER TABLE user_settings ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;
			ALTER TABLE guild_reminders ADD COLUMN embed INTEGER NOT NULL DEFAULT 1;
			ALTER TABLE user_settings ADD COLUMN embed INTEGER NOT NULL DEFAULT 1;
			UPDATE guild_reminders SET embed = 0;
		`);
		db.pragma('user_version = 2');
		db.close();

		const storage = await openStorage();
		const recruit = await import('../../../src/ffxiv/recruit/storage.ts');
		expect(storage.getGuildReminderByLabel('g1', 'water')).toMatchObject({ message: 'drink', embed: 0 });
		expect(recruit.setRecruitSettings('g1', { channelId: 'c1' })).toMatchObject({ follow_up_days: 30, enabled: 1 });
		expect(
			recruit.addRecruit({ guildId: 'g1', name: 'Alex Le', note: '', addedBy: 'u1', addedAt: 1, dueAt: 2 }),
		).toMatchObject({ name_key: 'alex le', status: 'pending' });
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	// Production's database ran migrations 0 to 2 (#20, #24, #39).
	it('takes a database at version 3 to the latest, adding dashboard_sessions and keeping its reminders', async () => {
		createPreMigrationDatabase();
		const db = new Database(dbPath);
		db.exec(`
			ALTER TABLE guild_reminders ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;
			ALTER TABLE user_settings ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;
			ALTER TABLE guild_reminders ADD COLUMN embed INTEGER NOT NULL DEFAULT 1;
			ALTER TABLE user_settings ADD COLUMN embed INTEGER NOT NULL DEFAULT 1;
			CREATE TABLE recruit_settings (guild_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, ping_role_id TEXT,
				follow_up_days INTEGER NOT NULL DEFAULT 30, enabled INTEGER NOT NULL DEFAULT 1);
			CREATE TABLE recruits (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, name TEXT NOT NULL,
				name_key TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', added_by TEXT NOT NULL, added_at INTEGER NOT NULL,
				due_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', resolved_by TEXT, resolved_at INTEGER);
			CREATE UNIQUE INDEX recruits_open_name ON recruits (guild_id, name_key) WHERE status IN ('pending', 'reminded');
		`);
		db.pragma('user_version = 3');
		db.close();

		const storage = await openStorage();
		const sessions = await import('../../../src/dashboard/sessions.ts');
		expect(storage.getGuildReminderByLabel('g1', 'water')).toMatchObject({ message: 'drink', last_sent_at: 12345 });
		const { token } = sessions.startSession({ id: 'u1', username: 'alex' }, 1000);
		expect(sessions.sessionFromToken(token, 2000)).toMatchObject({ user_id: 'u1' });
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	// Production's database ran migrations 0 to 3 (#20, #24, #39, #69).
	it('takes a database at version 4 to the latest, adding the Minecraft tables and keeping its sessions', async () => {
		createPreMigrationDatabase();
		const db = new Database(dbPath);
		db.exec(`
			ALTER TABLE guild_reminders ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;
			ALTER TABLE user_settings ADD COLUMN snoozed_until INTEGER NOT NULL DEFAULT 0;
			ALTER TABLE guild_reminders ADD COLUMN embed INTEGER NOT NULL DEFAULT 1;
			ALTER TABLE user_settings ADD COLUMN embed INTEGER NOT NULL DEFAULT 1;
			CREATE TABLE recruit_settings (guild_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, ping_role_id TEXT,
				follow_up_days INTEGER NOT NULL DEFAULT 30, enabled INTEGER NOT NULL DEFAULT 1);
			CREATE TABLE recruits (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, name TEXT NOT NULL,
				name_key TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', added_by TEXT NOT NULL, added_at INTEGER NOT NULL,
				due_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', resolved_by TEXT, resolved_at INTEGER);
			CREATE UNIQUE INDEX recruits_open_name ON recruits (guild_id, name_key) WHERE status IN ('pending', 'reminded');
			CREATE TABLE dashboard_sessions (id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, username TEXT NOT NULL,
				created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
			INSERT INTO dashboard_sessions VALUES ('h1', 'u1', 'alex', 1000, 5000);
		`);
		db.pragma('user_version = 4');
		db.close();

		const storage = await openStorage();
		const dashboard = await import('../../../src/dashboard/storage.ts');
		const minecraft = await import('../../../src/minecraft/storage.ts');
		expect(storage.getGuildReminderByLabel('g1', 'water')).toMatchObject({ message: 'drink', last_sent_at: 12345 });
		expect(dashboard.getSession('h1', 2000)).toMatchObject({ user_id: 'u1' });
		const bridge = minecraft.createBridge({
			guildId: 'g1',
			chat: { channelId: 'c1', webhookId: 'w1', token: 't1' },
			alerts: { channelId: 'c2', webhookId: 'w2', token: 't2' },
			keys: { request: Buffer.alloc(32, 1), response: Buffer.alloc(32, 2) },
			serverName: 'Survival',
			now: 1,
		});
		minecraft.saveLink({
			bridgeId: bridge.id,
			name: 'Steve',
			userId: 'u1',
			uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5',
			now: 1,
		});
		expect(minecraft.getMemberLinks('g1', 'u1')).toHaveLength(1);
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it("takes a database at version 5 to the latest, posting everything on a bridge that's already paired", async () => {
		// Built at the latest, then taken back to version 5's minecraft_bridges.
		const fresh = await openStorage();
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(`
			${BEFORE_SERVER_SETTINGS}
			DROP TABLE collections;
			DROP TABLE collection_items;
			DROP TABLE collection_members;
			DROP TABLE collection_entries;
			ALTER TABLE minecraft_bridges DROP COLUMN hidden_posts;
			ALTER TABLE minecraft_bridges DROP COLUMN down_reactions;
			ALTER TABLE minecraft_bridges DROP COLUMN down_notice;
			ALTER TABLE minecraft_bridges DROP COLUMN down_notice_gap_minutes;
			ALTER TABLE minecraft_bridges DROP COLUMN down_emoji;
			INSERT INTO minecraft_bridges (id, guild_id, chat_channel_id, chat_webhook_id, chat_webhook_token,
				alerts_channel_id, alerts_webhook_id, alerts_webhook_token, request_key, response_key, server_name, created_at)
				VALUES ('b1', 'g1', 'c1', 'w1', 't1', 'c2', 'w2', 't2', zeroblob(32), zeroblob(32), 'Survival', 1);
		`);
		db.pragma('user_version = 5');
		db.close();

		const storage = await openStorage();
		const minecraft = await import('../../../src/minecraft/storage.ts');
		expect(minecraft.getBridge('b1')).toMatchObject({ server_name: 'Survival', hidden_posts: '' });
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it('takes a database at version 6 to the latest, a bridge already paired keeping the down mark it had', async () => {
		const fresh = await openStorage();
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(`
			${BEFORE_SERVER_SETTINGS}
			DROP TABLE collections;
			DROP TABLE collection_items;
			DROP TABLE collection_members;
			DROP TABLE collection_entries;
			ALTER TABLE minecraft_bridges DROP COLUMN down_reactions;
			ALTER TABLE minecraft_bridges DROP COLUMN down_notice;
			ALTER TABLE minecraft_bridges DROP COLUMN down_notice_gap_minutes;
			ALTER TABLE minecraft_bridges DROP COLUMN down_emoji;
			INSERT INTO minecraft_bridges (id, guild_id, chat_channel_id, chat_webhook_id, chat_webhook_token,
				alerts_channel_id, alerts_webhook_id, alerts_webhook_token, request_key, response_key, server_name, created_at)
				VALUES ('b1', 'g1', 'c1', 'w1', 't1', 'c2', 'w2', 't2', zeroblob(32), zeroblob(32), 'Survival', 1);
		`);
		db.pragma('user_version = 6');
		db.close();

		const storage = await openStorage();
		const minecraft = await import('../../../src/minecraft/storage.ts');
		expect(minecraft.getBridge('b1')).toMatchObject({
			down_reactions: 1,
			down_notice: 1,
			down_notice_gap_minutes: 10,
			down_emoji: '⛔',
		});
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it('takes a database at version 7 to the latest, adding the collection tables and keeping its bridges', async () => {
		const fresh = await openStorage();
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(`
			${BEFORE_SERVER_SETTINGS}
			DROP TABLE collections;
			DROP TABLE collection_items;
			DROP TABLE collection_members;
			DROP TABLE collection_entries;
			INSERT INTO minecraft_bridges (id, guild_id, chat_channel_id, chat_webhook_id, chat_webhook_token,
				alerts_channel_id, alerts_webhook_id, alerts_webhook_token, request_key, response_key, server_name, created_at)
				VALUES ('b1', 'g1', 'c1', 'w1', 't1', 'c2', 'w2', 't2', zeroblob(32), zeroblob(32), 'Survival', 1);
		`);
		db.pragma('user_version = 7');
		db.close();

		const storage = await openStorage();
		const minecraft = await import('../../../src/minecraft/storage.ts');
		const collections = await import('../../../src/collections/storage.ts');
		expect(minecraft.getBridge('b1')).toMatchObject({ server_name: 'Survival' });
		const created = collections.createCollection('g1', 'FF14 Mounts', 1);
		expect(created.ok).toBe(true);
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it('takes a database at version 8 to the latest, its collections kept', async () => {
		const fresh = await openStorage();
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(`
			${BEFORE_SERVER_SETTINGS}
			INSERT INTO collections (guild_id, name, name_key, created_at) VALUES ('g1', 'FF14 Mounts', 'ff14 mounts', 1);
		`);
		db.pragma('user_version = 8');
		db.close();

		const storage = await openStorage();
		const collections = await import('../../../src/collections/storage.ts');
		expect(collections.getCollections('g1')).toMatchObject([{ name: 'FF14 Mounts' }]);
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it("takes a database at version 9 to the latest, a server's allowed role becoming its admin role", async () => {
		const fresh = await openStorage();
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(`
			${BEFORE_SERVER_SETTINGS}
			INSERT INTO minecraft_guild_settings (guild_id, allowed_role_id) VALUES ('g1', 'r-mc'), ('g2', NULL);
		`);
		db.pragma('user_version = 9');
		db.close();

		const storage = await openStorage();
		const settings = await import('../../../src/settings/storage.ts');
		expect(settings.getServerSettings('g1')).toEqual({
			manageServerIsAdmin: false,
			noticesChannelId: null,
			adminRoleIds: ['r-mc'],
			moderatorRoleIds: [],
		});
		expect(settings.getServerSettings('g2').adminRoleIds).toEqual([]);
		storage.closeDatabase();
		const after = new Database(dbPath, { readonly: true });
		const table = after.prepare(`SELECT name FROM sqlite_master WHERE name = 'minecraft_guild_settings'`).get();
		after.close();
		expect(table).toBeUndefined();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it("takes a database at version 10 to the latest, adding automations and keeping the server's settings", async () => {
		const fresh = await openStorage();
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(`
			${BEFORE_AUTOMATION_MEMBERS}
			DROP TABLE automations;
			INSERT INTO server_settings (guild_id, notices_channel_id) VALUES ('g1', 'c-notices');
		`);
		db.pragma('user_version = 10');
		db.close();

		const storage = await openStorage();
		const settings = await import('../../../src/settings/storage.ts');
		const automations = await import('../../../src/automations/storage.ts');
		expect(settings.getServerSettings('g1').noticesChannelId).toBe('c-notices');
		const created = automations.createAutomation(
			'g1',
			{
				name: 'Join role',
				spec: {
					version: 1,
					trigger: { kind: 'member_joined' },
					conditions: [],
					steps: [{ kind: 'add_roles', roleIds: ['222222222222222222'] }],
					botChangesTrigger: false,
				},
			},
			'u1',
			1,
		);
		expect(created.ok).toBe(true);
		expect(automations.getAutomationsTriggeredBy('g1', 'member_joined')).toHaveLength(1);
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it('takes a database at version 11 to the latest, adding what the automations keep of members and keeping its automations', async () => {
		const fresh = await openStorage();
		const automations = await import('../../../src/automations/storage.ts');
		const created = automations.createAutomation(
			'g1',
			{
				name: 'Welcome',
				spec: {
					version: 1,
					trigger: { kind: 'member_joined' },
					conditions: [],
					steps: [{ kind: 'post', channelId: '333333333333333333', message: 'Welcome!' }],
					botChangesTrigger: false,
				},
			},
			'u1',
			1,
		);
		expect(created.ok).toBe(true);
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(BEFORE_AUTOMATION_MEMBERS);
		db.pragma('user_version = 11');
		db.close();

		const storage = await openStorage();
		const after = await import('../../../src/automations/storage.ts');
		expect(after.getAutomations('g1').map((a) => a.name)).toEqual(['Welcome']);
		expect(after.startRun(created.ok ? created.value.id : 0, 'g1', 'u2', 5)).toBe(true);
		after.seedRole('g1', '111111111111111111', ['u2'], 5);
		expect(after.getRoleHolders('g1', '111111111111111111')).toEqual(new Set(['u2']));
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it("takes a database at version 13 to the latest, dropping who sees usernames' tables and keeping the collections", async () => {
		const fresh = await openStorage();
		const collections = await import('../../../src/collections/storage.ts');
		expect(collections.createCollection('g1', 'FF14 Mounts', 1).ok).toBe(true);
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(`
			${BEFORE_LODESTONE}
			CREATE TABLE collection_guild_settings (
				guild_id TEXT PRIMARY KEY,
				manage_server_sees_usernames INTEGER NOT NULL DEFAULT 0
			);
			CREATE TABLE collection_username_roles (guild_id TEXT NOT NULL, role_id TEXT NOT NULL, PRIMARY KEY (guild_id, role_id));
			INSERT INTO collection_guild_settings (guild_id, manage_server_sees_usernames) VALUES ('g1', 1);
			INSERT INTO collection_username_roles (guild_id, role_id) VALUES ('g1', 'r1');
		`);
		db.pragma('user_version = 13');
		db.close();

		const storage = await openStorage();
		const after = await import('../../../src/collections/storage.ts');
		expect(after.getCollections('g1')).toMatchObject([{ name: 'FF14 Mounts' }]);
		storage.closeDatabase();
		const check = new Database(dbPath, { readonly: true });
		const tables = check
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'collection_%' ORDER BY name")
			.all() as { name: string }[];
		check.close();
		// LIKE's _ matches any character, so `collections` is listed too.
		expect(tables.map((table) => table.name)).toEqual([
			'collection_entries',
			'collection_items',
			'collection_members',
			'collections',
		]);
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it('takes a database at version 12 to the latest, a run already waiting kept at depth 0', async () => {
		const fresh = await openStorage();
		const automations = await import('../../../src/automations/storage.ts');
		const created = automations.createAutomation(
			'g1',
			{
				name: 'Welcome',
				spec: {
					version: 1,
					trigger: { kind: 'member_joined' },
					conditions: [],
					steps: [{ kind: 'post', channelId: '333333333333333333', message: 'Welcome!' }],
					botChangesTrigger: false,
				},
			},
			'u1',
			1,
		);
		if (!created.ok) throw new Error('not created');
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(`${BEFORE_LODESTONE} ALTER TABLE automation_runs DROP COLUMN depth;`);
		db.prepare(
			'INSERT INTO automation_runs (automation_id, guild_id, user_id, step, due_at, started_at) VALUES (?, ?, ?, 0, 5, 5)',
		).run(created.value.id, 'g1', 'u2');
		db.pragma('user_version = 12');
		db.close();

		const storage = await openStorage();
		const after = await import('../../../src/automations/storage.ts');
		expect(after.getMemberRuns('g1', 'u2').map((run) => run.depth)).toEqual([0]);
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it('takes a database at version 14 to the latest, adding the Lodestone tables and keeping the automations', async () => {
		const fresh = await openStorage();
		const collections = await import('../../../src/collections/storage.ts');
		expect(collections.createCollection('g1', 'FF14 Mounts', 1).ok).toBe(true);
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(BEFORE_LODESTONE);
		db.pragma('user_version = 14');
		db.close();

		const storage = await openStorage();
		const after = await import('../../../src/collections/storage.ts');
		const lodestone = await import('../../../src/ffxiv/lodestone/storage.ts');
		expect(after.getCollections('g1')).toMatchObject([{ name: 'FF14 Mounts' }]);
		lodestone.setNewsSubscription('g1', 'maintenance', { channelId: 'c1', mentionRoleId: null }, 5);
		expect(lodestone.getNewsSubscriptions('g1')).toMatchObject([{ category: 'maintenance', since: 5, enabled: 1 }]);
		expect(lodestone.getNewsSettings('g1')).toEqual({
			guild_id: 'g1',
			locale: 'na',
			moderators_see: 0,
			events_on: 0,
			event_kinds: 'all-worlds',
			data_center: null,
			announcement_events: 'manual',
		});
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it("takes a database at version 15 to the latest, adding maintenance events off and keeping a server's Lodestone", async () => {
		const fresh = await openStorage();
		const before = await import('../../../src/ffxiv/lodestone/storage.ts');
		before.setNewsSubscription('g1', 'maintenance', { channelId: 'c1', mentionRoleId: null }, 5);
		before.setNewsGeneral('g1', { locale: 'eu', moderatorsSee: true }, 5);
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(BEFORE_EVENTS);
		db.pragma('user_version = 15');
		db.close();

		const storage = await openStorage();
		const lodestone = await import('../../../src/ffxiv/lodestone/storage.ts');
		expect(lodestone.getNewsSettings('g1')).toEqual({
			guild_id: 'g1',
			locale: 'eu',
			moderators_see: 1,
			events_on: 0,
			event_kinds: 'all-worlds',
			data_center: null,
			announcement_events: 'manual',
		});
		expect(lodestone.getNewsSubscriptions('g1')).toMatchObject([{ category: 'maintenance', channel_id: 'c1' }]);
		const event = { guild_id: 'g1', event_id: 'e1', locale: 'eu', news_id: 'm1', title_stem: 's' } as const;
		lodestone.recordNewsEvent({ ...event, starts_at: 10, ends_at: 20, created_at: 5 });
		expect(lodestone.eventFor('g1', 'eu', 's', { start: 20, end: 30 })).toMatchObject({ event_id: 'e1', dismissed: 0 });
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});
	it("takes a database at version 16 to the latest, keeping the server's deliveries and events", async () => {
		const fresh = await openStorage();
		const before = await import('../../../src/ffxiv/lodestone/storage.ts');
		before.recordDelivery('g1', 'na', 'n1', 5, null);
		const event = { guild_id: 'g1', event_id: 'e1', locale: 'na', news_id: 'm1', title_stem: 's' } as const;
		before.recordNewsEvent({ ...event, starts_at: 10, ends_at: 20, created_at: 5 });
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(BEFORE_ANNOUNCEMENTS);
		db.pragma('user_version = 16');
		db.close();

		const storage = await openStorage();
		const lodestone = await import('../../../src/ffxiv/lodestone/storage.ts');
		expect(lodestone.getNewsSettings('g1').announcement_events).toBe('manual');
		expect(lodestone.eventFor('g1', 'na', 's', { start: 10, end: 20 })).toMatchObject({ origin: 'maintenance' });
		lodestone.recordDelivery('g1', 'na', 'n2', 6, 'msg2');
		expect(storage.db.prepare('SELECT news_id, message_id FROM news_deliveries ORDER BY news_id').all()).toEqual([
			{ news_id: 'n1', message_id: null },
			{ news_id: 'n2', message_id: 'msg2' },
		]);
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it("takes a database at version 17 to the latest, keeping the server's events uncorrected", async () => {
		const fresh = await openStorage();
		const before = await import('../../../src/ffxiv/lodestone/storage.ts');
		const event = { guild_id: 'g1', event_id: 'e1', locale: 'na', news_id: 'm1', title_stem: 's' } as const;
		before.recordNewsEvent({ ...event, starts_at: 10, ends_at: 20, created_at: 5, origin: 'manual' });
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(BEFORE_AUTO);
		db.pragma('user_version = 17');
		db.close();

		const storage = await openStorage();
		const lodestone = await import('../../../src/ffxiv/lodestone/storage.ts');
		expect(lodestone.manualEventFor('g1', 'na', 'm1')).toMatchObject({ event_id: 'e1', corrected: 0 });
		lodestone.recordNewsEvent({ ...event, event_id: 'e2', starts_at: 10, ends_at: 20, created_at: 6, origin: 'auto' });
		lodestone.correctNewsEvent('g1', 'e2', { start: 11, end: 21 });
		expect(lodestone.autoEventCounts('g1')).toEqual({ made: 1, corrected: 1, removed: 0 });
		storage.closeDatabase();
		expect(inspect().version).toBe(LATEST_VERSION);
	});

	it('takes a database at version 18 to the latest, indexing the pending trial members it has', async () => {
		const fresh = await openStorage();
		const before = await import('../../../src/ffxiv/recruit/storage.ts');
		before.setRecruitSettings('g1', { channelId: 'c1' });
		const recruit = { guildId: 'g1', note: '', addedBy: 'u1', addedAt: 1 };
		before.addRecruit({ ...recruit, name: 'Due', dueAt: 5 });
		before.addRecruit({ ...recruit, name: 'Later', dueAt: 50 });
		before.resolveRecruit(before.addRecruit({ ...recruit, name: 'Gone', dueAt: 1 }).id, 'left', 'u1', 2);
		fresh.closeDatabase();
		const db = new Database(dbPath);
		db.exec(BEFORE_DUE_INDEX);
		db.pragma('user_version = 18');
		db.close();

		const storage = await openStorage();
		const recruits = await import('../../../src/ffxiv/recruit/storage.ts');
		expect(recruits.getDueRecruits(10).map((r) => r.name)).toEqual(['Due']);
		expect(
			recruits
				.getOpenRecruits('g1')
				.map((r) => r.name)
				.sort(),
		).toEqual(['Due', 'Later']);
		storage.closeDatabase();
		const after = new Database(dbPath, { readonly: true });
		expect(after.prepare("SELECT sql FROM sqlite_master WHERE name = 'recruits_due'").get()).toEqual({
			sql: "CREATE INDEX recruits_due ON recruits (due_at, id) WHERE status = 'pending'",
		});
		after.close();
		expect(inspect().version).toBe(LATEST_VERSION);
	});
});
