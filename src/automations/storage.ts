import { db } from '../core/database.ts';
import { notifyChange } from '../core/liveUpdates.ts';
import { parseSpec, rolesNamedBy, type AutomationSpec, type SpecProblem, type TriggerKind } from './spec.ts';

// Row shape, written by hand: query results are cast to it unchecked, so a
// column change updates it in the same commit.
export interface AutomationRow {
	id: number;
	guild_id: string;
	name: string;
	name_key: string;
	/** AutomationSpec as JSON; read through parseSpec, never trusted as is. */
	spec: string;
	/** Derived by SQLite from spec. */
	trigger_kind: string;
	enabled: number;
	paused_reason: string | null;
	created_by: string;
	created_at: number;
	updated_at: number;
}

export interface Automation {
	id: number;
	guildId: string;
	name: string;
	spec: AutomationSpec;
	/** The admin's switch. */
	enabled: boolean;
	/** Why Discord's refusal paused it, until an admin resumes it; null while it isn't paused. */
	pausedReason: string | null;
	createdBy: string;
	createdAt: number;
	updatedAt: number;
}

// Matched against every member event in the server, so a few dozen at most
// (the plan's Storage).
export const MAX_AUTOMATIONS_PER_GUILD = 25;
export const MAX_AUTOMATION_NAME_LENGTH = 100;

export type SaveError =
	| { ok: false; error: 'invalid_name' | 'duplicate' | 'limit' | 'not_found' }
	| { ok: false; error: 'invalid_spec'; problem: SpecProblem };

export type SaveResult = { ok: true; value: Automation } | SaveError;

function cleanName(name: string): string {
	return name.trim().replace(/\s+/g, ' ');
}

function nameKey(name: string): string {
	return cleanName(name).toLowerCase();
}

// Rows whose spec no longer passes (written by an older shape the code no
// longer reads, or by hand) are skipped and logged, never run (decision 0028).
function toAutomation(row: AutomationRow): Automation | null {
	let parsed: ReturnType<typeof parseSpec>;
	try {
		parsed = parseSpec(JSON.parse(row.spec));
	} catch {
		parsed = { ok: false, error: { path: 'spec', problem: 'is not JSON' } };
	}
	if (!parsed.ok) {
		console.error(
			`Skipping automation ${row.id} in server ${row.guild_id}: ${parsed.error.path} ${parsed.error.problem}`,
		);
		return null;
	}
	return {
		id: row.id,
		guildId: row.guild_id,
		name: row.name,
		spec: parsed.spec,
		enabled: row.enabled === 1,
		pausedReason: row.paused_reason,
		createdBy: row.created_by,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function toAutomations(rows: AutomationRow[]): Automation[] {
	return rows.map(toAutomation).filter((a): a is Automation => a !== null);
}

/** A server's automations in name order, those that fail their check left out. */
export function getAutomations(guildId: string): Automation[] {
	return toAutomations(
		db.prepare('SELECT * FROM automations WHERE guild_id = ? ORDER BY name_key').all(guildId) as AutomationRow[],
	);
}

export function getAutomation(guildId: string, id: number): Automation | null {
	const row = db.prepare('SELECT * FROM automations WHERE guild_id = ? AND id = ?').get(guildId, id) as
		AutomationRow | undefined;
	return row ? toAutomation(row) : null;
}

/** What a member event in this server runs: switched on, not paused, of that trigger. */
export function getAutomationsTriggeredBy(guildId: string, kind: TriggerKind): Automation[] {
	return toAutomations(
		db
			.prepare(
				`SELECT * FROM automations
				 WHERE guild_id = ? AND trigger_kind = ? AND enabled = 1 AND paused_reason IS NULL
				 ORDER BY id`,
			)
			.all(guildId, kind) as AutomationRow[],
	);
}

/** The name and spec as stored, or why they can't be; `id` is the automation being changed, if any. */
function checkSave(
	guildId: string,
	name: string,
	spec: AutomationSpec,
	id: number | null,
): SaveError | { ok: true; name: string; spec: string } {
	const clean = cleanName(name);
	if (clean === '' || clean.length > MAX_AUTOMATION_NAME_LENGTH) return { ok: false, error: 'invalid_name' };
	// Typed callers can still build a spec the checks refuse (a wait of 0),
	// and what's stored is the spec as parseSpec rebuilt it.
	const parsed = parseSpec(spec);
	if (!parsed.ok) return { ok: false, error: 'invalid_spec', problem: parsed.error };
	const clash = db
		.prepare('SELECT id FROM automations WHERE guild_id = ? AND name_key = ?')
		.get(guildId, nameKey(clean)) as { id: number } | undefined;
	if (clash && clash.id !== id) return { ok: false, error: 'duplicate' };
	return { ok: true, name: clean, spec: JSON.stringify(parsed.spec) };
}

/** What a server's open Automations page listens to (core/liveUpdates.ts, decision 0020). */
export function automationsTopic(guildId: string): string {
	return `automations:${guildId}`;
}

// Every write that changes what the page shows tells its open pages, after
// the transaction and only when something changed, whoever made it: the
// page, the runner pausing one, a deleted role (decision 0020). Runs aren't
// told: they change with every member event.
function told<T>(guildId: string | null, result: T): T {
	if (guildId !== null) notifyChange(automationsTopic(guildId));
	return result;
}

export function createAutomation(
	guildId: string,
	input: { name: string; spec: AutomationSpec },
	createdBy: string,
	now: number,
): SaveResult {
	const result = db.transaction((): SaveResult => {
		const checked = checkSave(guildId, input.name, input.spec, null);
		if (!checked.ok) return checked;
		// Counts rows whose spec fails its check too, which getAutomations hides:
		// only after a spec version change, and deleting them frees the room.
		const { count } = db.prepare('SELECT COUNT(*) AS count FROM automations WHERE guild_id = ?').get(guildId) as {
			count: number;
		};
		if (count >= MAX_AUTOMATIONS_PER_GUILD) return { ok: false, error: 'limit' };
		const { lastInsertRowid } = db
			.prepare(
				`INSERT INTO automations (guild_id, name, name_key, spec, created_by, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(guildId, checked.name, nameKey(checked.name), checked.spec, createdBy, now, now);
		return { ok: true, value: getAutomation(guildId, Number(lastInsertRowid))! };
	})();
	return told(result.ok ? guildId : null, result);
}

/**
 * Replaces an automation's name and spec whole, as the page sends them; its
 * switch and pause stay. A change to its trigger or steps ends its runs: a
 * run's place is an index into the steps, which an edit could shift under it
 * (a post running without the check now before it). A change to the name or
 * conditions alone keeps them (the owner's call, 2026-12-10, from R3b's
 * review).
 */
export function updateAutomation(
	guildId: string,
	id: number,
	input: { name: string; spec: AutomationSpec },
	now: number,
): SaveResult {
	const result = db.transaction((): SaveResult => {
		const before = getAutomation(guildId, id);
		if (!db.prepare('SELECT 1 FROM automations WHERE guild_id = ? AND id = ?').get(guildId, id)) {
			return { ok: false, error: 'not_found' };
		}
		const checked = checkSave(guildId, input.name, input.spec, id);
		if (!checked.ok) return checked;
		db.prepare('UPDATE automations SET name = ?, name_key = ?, spec = ?, updated_at = ? WHERE id = ?').run(
			checked.name,
			nameKey(checked.name),
			checked.spec,
			now,
			id,
		);
		const after = getAutomation(guildId, id)!;
		const shape = (spec: AutomationSpec) => JSON.stringify([spec.trigger, spec.steps]);
		// A spec that failed its check before (before is null) can't be compared.
		if (!before || shape(before.spec) !== shape(after.spec)) {
			db.prepare('DELETE FROM automation_runs WHERE automation_id = ?').run(id);
		}
		forgetUnwatchedRoles(guildId);
		return { ok: true, value: after };
	})();
	return told(result.ok ? guildId : null, result);
}

/**
 * The admin's switch. Turning one on also clears a pause: resuming is how an
 * admin says the refusal behind it is fixed. False when there's no such one.
 */
export function setAutomationEnabled(guildId: string, id: number, enabled: boolean, now: number): boolean {
	const { changes } = db
		.prepare(
			`UPDATE automations SET enabled = ?, paused_reason = CASE WHEN ? THEN NULL ELSE paused_reason END, updated_at = ?
			 WHERE guild_id = ? AND id = ?`,
		)
		.run(enabled ? 1 : 0, enabled ? 1 : 0, now, guildId, id);
	return told(changes > 0 ? guildId : null, changes > 0);
}

/** Pauses one after Discord refused a step for good, keeping the first reason given. */
export function pauseAutomation(id: number, reason: string): void {
	const row = db
		.prepare('UPDATE automations SET paused_reason = ? WHERE id = ? AND paused_reason IS NULL RETURNING guild_id')
		.get(reason, id) as { guild_id: string } | undefined;
	told(row?.guild_id ?? null, undefined);
}

/** Pauses a server's automations naming a role Discord reports deleted; how many it paused. */
export function pauseAutomationsUsingRole(guildId: string, roleId: string, reason: string): number {
	const paused = db.transaction(() => {
		const using = getAutomations(guildId).filter(
			(a) => a.pausedReason === null && rolesNamedBy(a.spec).includes(roleId),
		);
		const pause = db.prepare('UPDATE automations SET paused_reason = ? WHERE id = ? AND paused_reason IS NULL');
		for (const automation of using) pause.run(reason, automation.id);
		return using.length;
	})();
	return told(paused > 0 ? guildId : null, paused);
}

/** Deletes one with its runs, and what was kept of members only for it. */
export function deleteAutomation(guildId: string, id: number): boolean {
	const deleted = db.transaction(() => {
		const deleted = db.prepare('DELETE FROM automations WHERE guild_id = ? AND id = ?').run(guildId, id).changes > 0;
		if (!deleted) return false;
		db.prepare('DELETE FROM automation_runs WHERE automation_id = ?').run(id);
		forgetUnwatchedRoles(guildId);
		return true;
	})();
	return told(deleted ? guildId : null, deleted);
}

const MEMBER_TABLES = ['automation_runs', 'automation_role_holders', 'automation_pending_members'] as const;

/** For a server the bot left: its automations and all they kept of its members. */
export function deleteGuildAutomations(guildId: string): number {
	const deleted = db.transaction(() => {
		for (const table of [...MEMBER_TABLES, 'automation_watched_roles']) {
			db.prepare(`DELETE FROM ${table} WHERE guild_id = ?`).run(guildId);
		}
		return db.prepare('DELETE FROM automations WHERE guild_id = ?').run(guildId).changes;
	})();
	return told(deleted > 0 ? guildId : null, deleted);
}

/** How many of an automation's runs are under way, for its page. */
export function countRuns(automationId: number): number {
	return (
		db.prepare('SELECT COUNT(*) AS count FROM automation_runs WHERE automation_id = ?').get(automationId) as {
			count: number;
		}
	).count;
}

// What the member events keep (decision 0028). A role is watched while some
// automation's trigger names it, switched on or not, so the record stays
// right while one is off and turning it back on fires only for what changes
// after; only active automations fire (getAutomationsTriggeredBy).

/** The roles some automation in the server is triggered by. */
export function rolesWatchedBy(guildId: string): Set<string> {
	const roles = new Set<string>();
	for (const { spec } of getAutomations(guildId)) {
		if (spec.trigger.kind !== 'member_joined') roles.add(spec.trigger.roleId);
	}
	return roles;
}

/** Watched roles whose holders are recorded, so their changes count. */
export function getSeededRoles(guildId: string): Set<string> {
	const rows = db.prepare('SELECT role_id FROM automation_watched_roles WHERE guild_id = ?').all(guildId) as {
		role_id: string;
	}[];
	return new Set(rows.map((row) => row.role_id));
}

/** Records a role's holders as they are, firing nothing: before its changes count. */
export function seedRole(guildId: string, roleId: string, holderIds: Iterable<string>, now: number): void {
	db.transaction(() => {
		db.prepare('DELETE FROM automation_role_holders WHERE guild_id = ? AND role_id = ?').run(guildId, roleId);
		const insert = db.prepare('INSERT INTO automation_role_holders (guild_id, role_id, user_id) VALUES (?, ?, ?)');
		for (const userId of holderIds) insert.run(guildId, roleId, userId);
		db.prepare(
			`INSERT INTO automation_watched_roles (guild_id, role_id, seeded_at) VALUES (?, ?, ?)
			 ON CONFLICT (guild_id, role_id) DO UPDATE SET seeded_at = excluded.seeded_at`,
		).run(guildId, roleId, now);
	})();
}

export function getRoleHolders(guildId: string, roleId: string): Set<string> {
	const rows = db
		.prepare('SELECT user_id FROM automation_role_holders WHERE guild_id = ? AND role_id = ?')
		.all(guildId, roleId) as { user_id: string }[];
	return new Set(rows.map((row) => row.user_id));
}

/**
 * Records whether the member now holds the role, answering whether that's a
 * change from what was recorded: a gain or a loss.
 */
export function recordHolding(guildId: string, roleId: string, userId: string, holds: boolean): boolean {
	const statement = holds
		? 'INSERT OR IGNORE INTO automation_role_holders (guild_id, role_id, user_id) VALUES (?, ?, ?)'
		: 'DELETE FROM automation_role_holders WHERE guild_id = ? AND role_id = ? AND user_id = ?';
	return db.prepare(statement).run(guildId, roleId, userId).changes > 0;
}

/** Drops the record of roles no automation watches any more, so watching one again seeds it afresh. */
export function forgetUnwatchedRoles(guildId: string): void {
	const watched = rolesWatchedBy(guildId);
	const recorded = db
		.prepare(
			`SELECT role_id FROM automation_watched_roles WHERE guild_id = ?
			 UNION SELECT role_id FROM automation_role_holders WHERE guild_id = ?`,
		)
		.all(guildId, guildId) as { role_id: string }[];
	for (const { role_id } of recorded) {
		if (!watched.has(role_id)) forgetRole(guildId, role_id);
	}
}

/** For a role Discord reports deleted, or one no longer watched. */
export function forgetRole(guildId: string, roleId: string): void {
	db.prepare('DELETE FROM automation_role_holders WHERE guild_id = ? AND role_id = ?').run(guildId, roleId);
	db.prepare('DELETE FROM automation_watched_roles WHERE guild_id = ? AND role_id = ?').run(guildId, roleId);
}

/** A member who joined while still in rules screening, whose join fires once it clears. */
export function addPendingMember(guildId: string, userId: string, now: number): void {
	db.prepare('INSERT OR IGNORE INTO automation_pending_members (guild_id, user_id, joined_at) VALUES (?, ?, ?)').run(
		guildId,
		userId,
		now,
	);
}

/** Whether the member was waiting on screening; either way, no longer. */
export function takePendingMember(guildId: string, userId: string): boolean {
	return (
		db.prepare('DELETE FROM automation_pending_members WHERE guild_id = ? AND user_id = ?').run(guildId, userId)
			.changes > 0
	);
}

export function getPendingMembers(guildId: string): string[] {
	const rows = db.prepare('SELECT user_id FROM automation_pending_members WHERE guild_id = ?').all(guildId) as {
		user_id: string;
	}[];
	return rows.map((row) => row.user_id);
}

export interface RunRow {
	id: number;
	automation_id: number;
	guild_id: string;
	user_id: string;
	step: number;
	due_at: number;
	started_at: number;
	/** How many automations led to it: 0 for a person's change or a join, one more than the run whose role change started it. */
	depth: number;
}

/**
 * Starts an automation's run for a member at its first step, due now; false
 * when one is already under way for them, which carries on alone (a second
 * trigger while a run waits is ignored, the plan's Runs).
 */
export function startRun(automationId: number, guildId: string, userId: string, now: number, depth = 0): boolean {
	const { changes } = db
		.prepare(
			`INSERT OR IGNORE INTO automation_runs (automation_id, guild_id, user_id, step, due_at, started_at, depth)
			 VALUES (?, ?, ?, 0, ?, ?, ?)`,
		)
		.run(automationId, guildId, userId, now, now, depth);
	return changes > 0;
}

export function getMemberRuns(guildId: string, userId: string): RunRow[] {
	return db
		.prepare('SELECT * FROM automation_runs WHERE guild_id = ? AND user_id = ? ORDER BY id')
		.all(guildId, userId) as RunRow[];
}

/**
 * Runs whose next step is due, soonest first, of automations switched on and
 * not paused: a paused one's runs wait where they are until it's resumed.
 */
export function getDueRuns(now: number, limit: number): RunRow[] {
	return db
		.prepare(
			`SELECT r.* FROM automation_runs r JOIN automations a ON a.id = r.automation_id
			 WHERE r.due_at <= ? AND a.enabled = 1 AND a.paused_reason IS NULL
			 ORDER BY r.due_at, r.id LIMIT ?`,
		)
		.all(now, limit) as RunRow[];
}

/**
 * An automation's switch and pause, read without its spec: the runner asks
 * before every step, as another run in the same batch may have paused it.
 * Null when it's been deleted.
 */
export function getAutomationSwitch(id: number): { enabled: boolean; pausedReason: string | null } | null {
	const row = db.prepare('SELECT enabled, paused_reason FROM automations WHERE id = ?').get(id) as
		Pick<AutomationRow, 'enabled' | 'paused_reason'> | undefined;
	return row ? { enabled: row.enabled === 1, pausedReason: row.paused_reason } : null;
}

/** Moves a run on to its next step, due when given; saved after each step, so a step done isn't done twice. */
export function advanceRun(runId: number, step: number, dueAt: number): boolean {
	return db.prepare('UPDATE automation_runs SET step = ?, due_at = ? WHERE id = ?').run(step, dueAt, runId).changes > 0;
}

export function endRun(runId: number): void {
	db.prepare('DELETE FROM automation_runs WHERE id = ?').run(runId);
}

export function runUnderWay(automationId: number, userId: string): boolean {
	return !!db
		.prepare('SELECT 1 FROM automation_runs WHERE automation_id = ? AND user_id = ?')
		.get(automationId, userId);
}

/** Whether the server has any automation, switched on or not: what keeps members' records worth keeping. */
export function hasAutomations(guildId: string): boolean {
	return !!db.prepare('SELECT 1 FROM automations WHERE guild_id = ? LIMIT 1').get(guildId);
}

/**
 * Runs `work` as one transaction: the catch-up's many writes land together or
 * not at all. The functions above nest in it (better-sqlite3 makes theirs
 * savepoints).
 */
export function inOneTransaction<T>(work: () => T): T {
	return db.transaction(work)();
}

/** For a member who left: their runs end, and nothing is kept of them. */
export function forgetMember(guildId: string, userId: string): void {
	db.transaction(() => {
		for (const table of MEMBER_TABLES) {
			db.prepare(`DELETE FROM ${table} WHERE guild_id = ? AND user_id = ?`).run(guildId, userId);
		}
	})();
}
