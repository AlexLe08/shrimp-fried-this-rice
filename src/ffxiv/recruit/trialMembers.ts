import type { MemberName } from '../../core/memberNames.ts';
import {
	addRecruit,
	DAY_MS,
	DEFAULT_FOLLOW_UP_DAYS,
	getOpenRecruitByName,
	getOpenRecruitCount,
	getRecruitSettings,
	MAX_FOLLOW_UP_DAYS,
	MAX_OPEN_RECRUITS_PER_GUILD,
	MAX_RECRUIT_NAME_LENGTH,
	MAX_RECRUIT_NOTE_LENGTH,
	MIN_FOLLOW_UP_DAYS,
	deleteRecruit,
	getOpenRecruit,
	resolveRecruit,
	updateRecruit,
	type Recruit,
	type RecruitOutcome,
} from './storage.ts';

/** One open trial member, as the FFXIV page lists it. */
export interface TrialMemberEntry {
	id: number;
	name: string;
	note: string;
	/** Who added them, by their name in the server now; null if Discord hasn't named them yet, or they've left. */
	addedBy: string | null;
	/** Discord said the member who added them isn't in the server. */
	addedByLeft: boolean;
	addedAt: number;
	dueAt: number;
	/** The follow-up was posted and nobody has resolved or snoozed them since. */
	followedUp: boolean;
}

/** `GET /api/servers/<id>/ffxiv/trial-members`: what `/recruit list` shows, soonest follow-up first. */
export interface TrialMembersPage {
	members: TrialMemberEntry[];
	maxOpen: number;
	/** The bot's clock, so the page words "overdue" and "in 3 days" from it, not the browser's. */
	now: number;
	/** The days a member added without their own gets, as the follow-ups' settings have it. */
	followUpDays: number;
	minDays: number;
	maxDays: number;
	maxNameLength: number;
	maxNoteLength: number;
}

export function trialMembersPage(
	recruits: readonly Recruit[],
	memberOf: (userId: string) => MemberName | null | undefined,
	now: number,
	followUpDays: number,
): TrialMembersPage {
	return {
		members: recruits.map((recruit) => {
			const adder = memberOf(recruit.added_by);
			return {
				id: recruit.id,
				name: recruit.name,
				note: recruit.note,
				addedBy: adder?.displayName ?? null,
				addedByLeft: adder === null,
				addedAt: recruit.added_at,
				dueAt: recruit.due_at,
				followedUp: recruit.status === 'reminded',
			};
		}),
		maxOpen: MAX_OPEN_RECRUITS_PER_GUILD,
		now,
		followUpDays,
		minDays: MIN_FOLLOW_UP_DAYS,
		maxDays: MAX_FOLLOW_UP_DAYS,
		maxNameLength: MAX_RECRUIT_NAME_LENGTH,
		maxNoteLength: MAX_RECRUIT_NOTE_LENGTH,
	};
}

/** The days a member added without their own gets: the server's, or the default before any are set. */
export function followUpDaysOf(guildId: string): number {
	return getRecruitSettings(guildId)?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS;
}

/** A trial member to add, as `/recruit add` or the FFXIV page gives one; `days` null for the server's. */
export interface NewTrialMember {
	name: string;
	note: string;
	days: number | null;
}

export type AddRefusal = 'no-name' | 'full' | 'name-taken';

/**
 * `/recruit add`'s rules, which the FFXIV page follows too: a name, room
 * under the open cap, no open entry of that name in any capitals, and the
 * server's days unless given. The checks and the insert run without an
 * await between them, so nothing else can add in between.
 */
export function addTrialMember(
	guildId: string,
	entry: NewTrialMember,
	addedBy: string,
	now: number,
): { ok: true; recruit: Recruit } | { ok: false; refusal: AddRefusal } {
	const name = entry.name.trim();
	if (!name) return { ok: false, refusal: 'no-name' };
	if (getOpenRecruitCount(guildId) >= MAX_OPEN_RECRUITS_PER_GUILD) return { ok: false, refusal: 'full' };
	if (getOpenRecruitByName(guildId, name)) return { ok: false, refusal: 'name-taken' };
	const days = entry.days ?? followUpDaysOf(guildId);
	const recruit = addRecruit({
		guildId,
		name,
		note: entry.note.trim(),
		addedBy,
		addedAt: now,
		dueAt: now + days * DAY_MS,
	});
	return { ok: true, recruit };
}

/**
 * The page's new trial member, or null for a body the form wouldn't send: a
 * name of 1 to 50 characters and a note of up to 300 once trimmed, as the
 * command's options allow, and whole days in its range or null.
 */
export function readNewTrialMember(body: Record<string, unknown>): NewTrialMember | null {
	const { name, note, days } = body;
	if (typeof name !== 'string' || typeof note !== 'string') return null;
	const trimmedName = name.trim();
	const trimmedNote = note.trim();
	if (!trimmedName || trimmedName.length > MAX_RECRUIT_NAME_LENGTH) return null;
	if (trimmedNote.length > MAX_RECRUIT_NOTE_LENGTH) return null;
	if (days !== null && !isDays(days)) return null;
	return { name: trimmedName, note: trimmedNote, days };
}

function isDays(days: unknown): days is number {
	return typeof days === 'number' && Number.isInteger(days) && days >= MIN_FOLLOW_UP_DAYS && days <= MAX_FOLLOW_UP_DAYS;
}

/** An open entry's change, as `/recruit edit` or the FFXIV page gives it: what's left out stays. */
export interface TrialMemberEdit {
	name?: string;
	note?: string;
	/** Days after they were added, not from now. */
	days?: number;
}

/** Why an action on one entry didn't happen: it's no longer open in the server, or the new name is. */
export type RowRefusal = 'gone' | 'name-taken';

/** What a row's action did: the entry as it now is (as it was, for one closed or deleted), or why not. */
export type RowAnswer = { ok: true; recruit: Recruit } | { ok: false; refusal: RowRefusal };

const GONE: RowAnswer = { ok: false, refusal: 'gone' };

/**
 * `/recruit edit`'s rules, which the FFXIV page follows too: a new name no
 * other open entry has, in any capitals (the same one in other capitals is
 * fine), and days counted from when they were added, so `30` means the
 * usual follow-up whenever it's set. A new date posts the follow-up again
 * (`updateRecruit`). Nothing is awaited between the checks and the write.
 */
export function editTrialMember(guildId: string, id: number, change: TrialMemberEdit): RowAnswer {
	const recruit = getOpenRecruit(guildId, id);
	if (!recruit) return GONE;
	const clash = change.name ? getOpenRecruitByName(guildId, change.name) : undefined;
	if (clash && clash.id !== recruit.id) return { ok: false, refusal: 'name-taken' };
	const updated = updateRecruit(recruit.id, {
		...(change.note === undefined ? {} : { note: change.note }),
		...(change.name ? { name: change.name } : {}),
		...(change.days === undefined ? {} : { dueAt: recruit.added_at + change.days * DAY_MS }),
	});
	return updated ? { ok: true, recruit: updated } : GONE;
}

/** `/recruit snooze`'s rule: the next follow-up that many days from now, posted again when it comes. */
export function snoozeTrialMember(guildId: string, id: number, days: number, now: number): RowAnswer {
	const recruit = getOpenRecruit(guildId, id);
	const updated = recruit && updateRecruit(recruit.id, { dueAt: now + days * DAY_MS });
	return updated ? { ok: true, recruit: updated } : GONE;
}

/** Closes an open entry of the server's, promoted or left, as `/recruit resolve` does. */
export function resolveTrialMember(
	guildId: string,
	id: number,
	outcome: RecruitOutcome,
	resolvedBy: string,
	now: number,
): RowAnswer {
	const recruit = getOpenRecruit(guildId, id);
	return recruit && resolveRecruit(recruit.id, outcome, resolvedBy, now) ? { ok: true, recruit } : GONE;
}

/** Deletes an open entry of the server's, as `/recruit remove` does. */
export function removeTrialMember(guildId: string, id: number): RowAnswer {
	const recruit = getOpenRecruit(guildId, id);
	if (!recruit) return GONE;
	deleteRecruit(recruit.id);
	return { ok: true, recruit };
}

/**
 * The page's edit, or null for a body its form wouldn't send: only what the
 * moderator changed, so a rename or note made elsewhere meanwhile stands. A
 * name of 1 to 50 characters and a note of up to 300 once trimmed, and days
 * after they were added; at least one of them.
 */
export function readTrialMemberEdit(body: Record<string, unknown>): TrialMemberEdit | null {
	const { name, note, days } = body;
	const edit: TrialMemberEdit = {};
	if (name !== undefined) {
		if (typeof name !== 'string') return null;
		edit.name = name.trim();
		if (!edit.name || edit.name.length > MAX_RECRUIT_NAME_LENGTH) return null;
	}
	if (note !== undefined) {
		if (typeof note !== 'string') return null;
		edit.note = note.trim();
		if (edit.note.length > MAX_RECRUIT_NOTE_LENGTH) return null;
	}
	if (days !== undefined) {
		if (!isDays(days)) return null;
		edit.days = days;
	}
	return Object.keys(edit).length > 0 ? edit : null;
}

/** The page's snooze: whole days from now, in the command's range. */
export function readSnoozeDays(body: Record<string, unknown>): number | null {
	const { days } = body;
	return isDays(days) ? days : null;
}

export function readOutcome(body: Record<string, unknown>): RecruitOutcome | null {
	const { outcome } = body;
	return outcome === 'promoted' || outcome === 'left' ? outcome : null;
}

/** A route's `:trialMemberId`: an entry's id, or null for anything else. */
export function readTrialMemberId(param: string): number | null {
	return /^[1-9][0-9]{0,14}$/.test(param) ? Number(param) : null;
}
