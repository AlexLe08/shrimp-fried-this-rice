import { askBot, isRecord, namedErrors, postJson, type RequestProblem } from './api.ts';
import { fromNowText } from './reminders.ts';

/** One open trial member, as `/recruit list` shows them. */
export interface TrialMember {
	id: number;
	name: string;
	note: string;
	/** Who added them, by their name in the server now; null if the bot can't name them. */
	addedBy: string | null;
	/** Discord said the member who added them has left the server. */
	addedByLeft: boolean;
	addedAt: number;
	dueAt: number;
	/** The follow-up was posted, and nobody has resolved or snoozed them since. */
	followedUp: boolean;
}

/**
 * `GET /api/servers/<id>/ffxiv/trial-members`, a moderator's to see, kept
 * live by its `/events` stream: the open trial members, soonest follow-up first.
 */
export interface TrialMembers {
	members: TrialMember[];
	maxOpen: number;
	/** The bot's clock when it was read. */
	now: number;
	/** The days one added without their own gets: the server's follow-ups' setting. */
	followUpDays: number;
	minDays: number;
	maxDays: number;
	maxNameLength: number;
	maxNoteLength: number;
}

/** What the add form sends; `days` null for the server's. */
export interface NewTrialMember {
	name: string;
	note: string;
	days: number | null;
}

/**
 * Why adding one didn't work, besides any request's problems:
 * - `full`: the server has its most open trial members.
 * - `name-taken`: one of that name is open already, in any capitals.
 * - `invalid`: a name, note or days the bot doesn't take (the form keeps to them).
 */
export type AddProblem = RequestProblem | 'full' | 'name-taken' | 'invalid';

/** `POST` to the list: the list as it is now, with the one added. */
export type Added = TrialMembers & { added: { name: string; dueAt: number } };

export type AddAnswer = { ok: true; value: Added } | { ok: false; problem: AddProblem };

export function trialMembersUrl(guildId: string): string {
	return `/api/servers/${guildId}/ffxiv/trial-members`;
}

/** Adds one by `/recruit add`'s rules, as the signed-in moderator. */
export function addTrialMember(
	guildId: string,
	entry: NewTrialMember,
	fetchFn: typeof fetch = fetch,
): Promise<AddAnswer> {
	return askBot(
		fetchFn,
		trialMembersUrl(guildId),
		postJson({ name: entry.name, note: entry.note, days: entry.days }),
		isAdded,
		namedErrors(['full', 'name-taken', 'invalid']),
	);
}

const isMember = (value: unknown): value is TrialMember =>
	isRecord(value) &&
	typeof value['id'] === 'number' &&
	typeof value['name'] === 'string' &&
	typeof value['note'] === 'string' &&
	typeof value['addedAt'] === 'number' &&
	typeof value['dueAt'] === 'number';

/** Enough of the list to show it, for its stream and the answers that carry it; the rest of its shape is trusted. */
export function isTrialMembers(body: unknown): body is TrialMembers {
	return (
		isRecord(body) &&
		Array.isArray(body['members']) &&
		body['members'].every(isMember) &&
		['maxOpen', 'now', 'followUpDays', 'minDays', 'maxDays', 'maxNameLength', 'maxNoteLength'].every(
			(field) => typeof body[field] === 'number',
		)
	);
}

function isAdded(body: unknown): body is Added {
	if (!isRecord(body) || !isTrialMembers(body)) return false;
	const added = body['added'];
	return isRecord(added) && typeof added['name'] === 'string' && typeof added['dueAt'] === 'number';
}

/**
 * Why a row's action didn't work, besides any request's problems:
 * - `gone`: they're no longer on the list (resolved or removed meanwhile).
 * - `name-taken`: an edit's new name is another open trial member's.
 * - `invalid`: a name, note or number of days the bot doesn't take.
 */
export type RowProblem = RequestProblem | 'gone' | 'name-taken' | 'invalid';

/** A row's action's answer: the list as it is now, with the entry as it now is (or was, once closed or deleted). */
export type Changed = TrialMembers & { changed: { name: string; dueAt: number } };

export type RowAnswer = { ok: true; value: Changed } | { ok: false; problem: RowProblem };

/**
 * What the edit form sends: only what the moderator changed, so a rename or
 * note made elsewhere meanwhile stands; days after they were added.
 */
export interface TrialMemberEdit {
	name?: string;
	note?: string;
	days?: number;
}

function rowAction(guildId: string, id: number, action: string, body: unknown, fetchFn: typeof fetch) {
	return askBot(
		fetchFn,
		`${trialMembersUrl(guildId)}/${id}${action}`,
		postJson(body),
		isChanged,
		namedErrors(['gone', 'name-taken', 'invalid']),
	);
}

/** `/recruit edit` by the entry's id. */
export function editTrialMember(
	guildId: string,
	id: number,
	edit: TrialMemberEdit,
	fetchFn: typeof fetch = fetch,
): Promise<RowAnswer> {
	return rowAction(guildId, id, '', edit, fetchFn);
}

/** `/recruit snooze`: the next follow-up `days` from now. */
export function snoozeTrialMember(
	guildId: string,
	id: number,
	days: number,
	fetchFn: typeof fetch = fetch,
): Promise<RowAnswer> {
	return rowAction(guildId, id, '/snooze', { days }, fetchFn);
}

/** `/recruit resolve`: promoted to a full member, or left the FC. */
export function resolveTrialMember(
	guildId: string,
	id: number,
	outcome: 'promoted' | 'left',
	fetchFn: typeof fetch = fetch,
): Promise<RowAnswer> {
	return rowAction(guildId, id, '/resolve', { outcome }, fetchFn);
}

/** `/recruit remove`: their entry deleted, for one added by mistake. */
export function removeTrialMember(guildId: string, id: number, fetchFn: typeof fetch = fetch): Promise<RowAnswer> {
	return rowAction(guildId, id, '/remove', {}, fetchFn);
}

function isChanged(body: unknown): body is Changed {
	if (!isRecord(body) || !isTrialMembers(body)) return false;
	const changed = body['changed'];
	return isRecord(changed) && typeof changed['name'] === 'string' && typeof changed['dueAt'] === 'number';
}

/** The problems the section's forms word alike; each words the rest (a 404, its own refusals) itself. */
export function problemText(problem: Exclude<RequestProblem, 'not-found'> | 'invalid'): string {
	switch (problem) {
		case 'invalid':
			return "The bot didn't take that name, note or number of days. Check them, then try again.";
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

/** Where a member's follow-up stands, worded from the bot's clock as `/recruit list` words it. */
export function followUpText(member: TrialMember, now: number): string {
	// Since it came due, as /recruit list says: a paused server or a restart may
	// have posted it later, so it isn't called the day it was posted.
	if (member.followedUp) return `Followed up, waiting since ${dateText(member.dueAt)}`;
	if (member.dueAt <= now) return `Overdue since ${dateText(member.dueAt)}`;
	const ahead = fromNowText(member.dueAt, now);
	return ahead.charAt(0).toUpperCase() + ahead.slice(1);
}

/** When they were added, and by whom if the bot can say. */
export function addedText(member: TrialMember): string {
	const by = member.addedBy ?? (member.addedByLeft ? 'someone who has left the server' : null);
	return by ? `${dateText(member.addedAt)} by ${by}` : dateText(member.addedAt);
}

export function dateText(at: number): string {
	return new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });
}
