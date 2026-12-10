import { db } from '../core/database.ts';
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

export function createAutomation(
	guildId: string,
	input: { name: string; spec: AutomationSpec },
	createdBy: string,
	now: number,
): SaveResult {
	return db.transaction((): SaveResult => {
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
}

/** Replaces an automation's name and spec whole, as the page sends them; its switch and pause stay. */
export function updateAutomation(
	guildId: string,
	id: number,
	input: { name: string; spec: AutomationSpec },
	now: number,
): SaveResult {
	return db.transaction((): SaveResult => {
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
		return { ok: true, value: getAutomation(guildId, id)! };
	})();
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
	return changes > 0;
}

/** Pauses one after Discord refused a step for good, keeping the first reason given. */
export function pauseAutomation(id: number, reason: string): void {
	db.prepare('UPDATE automations SET paused_reason = ? WHERE id = ? AND paused_reason IS NULL').run(reason, id);
}

/** Pauses a server's automations naming a role Discord reports deleted; how many it paused. */
export function pauseAutomationsUsingRole(guildId: string, roleId: string, reason: string): number {
	return db.transaction(() => {
		const using = getAutomations(guildId).filter(
			(a) => a.pausedReason === null && rolesNamedBy(a.spec).includes(roleId),
		);
		for (const automation of using) pauseAutomation(automation.id, reason);
		return using.length;
	})();
}

export function deleteAutomation(guildId: string, id: number): boolean {
	return db.prepare('DELETE FROM automations WHERE guild_id = ? AND id = ?').run(guildId, id).changes > 0;
}

/** For a server the bot left. */
export function deleteGuildAutomations(guildId: string): number {
	return db.prepare('DELETE FROM automations WHERE guild_id = ?').run(guildId).changes;
}
