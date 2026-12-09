import { escapeMarkdown } from 'discord.js';
import { DISCORD_MESSAGE_LIMIT } from '../core/discord.ts';

// How collections read in messages, for /collection, /collectionadmin and
// the dashboard's notices alike.

// Item, collection and category names are typed by members or imported:
// a `*` in one isn't markdown.
export function shown(name: string): string {
	return `**${escapeMarkdown(name)}**`;
}

export function itemCount(count: number): string {
	return `${count} item${count === 1 ? '' : 's'}`;
}

export interface MemberRemovedNotice {
	memberId: string;
	moderatorId: string;
	collectionName: string;
	/** How many items they had marked obtained, which went with them. */
	entries: number;
	/** From the dashboard's Take out (decision 0024), rather than `/collectionadmin member remove`. */
	onDashboard: boolean;
}

/** A moderator taking a member out of a collection, pinging the member, from the command or the dashboard. */
export function memberRemovedNotice(notice: MemberRemovedNotice): string {
	const { memberId, moderatorId, collectionName, entries, onDashboard } = notice;
	const where = onDashboard ? ' on the dashboard' : '';
	const back = onDashboard ? '`/collection join`, or Join on the collections page,' : '`/collection join`';
	return `<@${memberId}>, <@${moderatorId}> took you out of ${shown(collectionName)}${where}, with your entries (${itemCount(entries)} obtained). If that was a mistake, ${back} puts you back, though your entries need adding again.`;
}

export interface DashboardEntriesNotice {
	memberId: string;
	moderatorId: string;
	collectionName: string;
	/** Item names, in the collection's order. */
	obtained: string[];
	missing: string[];
}

/**
 * A moderator's Save on the dashboard, as one message pinging the member
 * (decision 0024), worded as the `entry` commands' notices are. Every item
 * changed, until Discord's 2000 characters: then the first of each list and
 * how many more, which the member sees in full on the page.
 */
export function dashboardEntriesNotice(notice: DashboardEntriesNotice): string {
	const { memberId, moderatorId, collectionName, obtained, missing } = notice;
	const head = `<@${memberId}>, <@${moderatorId}> changed your entries in ${shown(collectionName)} on the dashboard.`;
	const undo: string[] = [];
	if (obtained.length > 0) undo.push("`/collection remove` undoes one you don't have");
	if (missing.length > 0) undo.push('`/collection add` marks one you have');
	const tail = `If any is wrong, ${undo.join(', and ')}, or tick it yourself on the collections page.`;
	// Escaped once, not on each pass below: a Save may name 500 items, and the
	// loop runs on the event loop the gateway and reminders share.
	const shownObtained = obtained.map(shown);
	const shownMissing = missing.map(shown);
	const line = (label: string, names: string[], shownCount: number) => {
		if (names.length === 0) return [];
		const left = names.length - shownCount;
		const listed = names.slice(0, shownCount).join(', ');
		const more = left > 0 ? `${shownCount > 0 ? ' and ' : ''}${left} more` : '';
		return [`${label}: ${listed}${more}`];
	};
	const total = obtained.length + missing.length;
	for (let count = total; ; count--) {
		const fromObtained = Math.min(count, obtained.length);
		const content = [
			head,
			...line('Marked as obtained', shownObtained, fromObtained),
			...line('Marked as not obtained', shownMissing, count - fromObtained),
			tail,
		].join('\n');
		if (content.length <= DISCORD_MESSAGE_LIMIT || count === 0) return content;
	}
}
