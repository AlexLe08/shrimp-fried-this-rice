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

// The list's own fields are trusted as the stream's are; what the form
// reads from the answer is checked.
function isAdded(body: unknown): body is Added {
	if (!isRecord(body) || !Array.isArray(body['members'])) return false;
	const added = body['added'];
	return isRecord(added) && typeof added['name'] === 'string' && typeof added['dueAt'] === 'number';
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
