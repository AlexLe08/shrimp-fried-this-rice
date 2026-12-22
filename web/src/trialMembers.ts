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
}

export function trialMembersUrl(guildId: string): string {
	return `/api/servers/${guildId}/ffxiv/trial-members`;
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
