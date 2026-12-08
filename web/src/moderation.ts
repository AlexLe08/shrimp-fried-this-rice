import { collectionUrl, type CollectionItem } from './collections.ts';

// A moderator's edit of another member's entries on the collections page
// (decision 0024): changes wait for a Save, which pings the member once in
// the server's notices channel.

/** The member a moderator is editing: their place in the page's members, and when they joined, which the Save names them by. */
export interface EditTarget {
	place: number;
	joinedAt: number;
}

/**
 * The edited member's place in new data, followed by when they joined, as a
 * member leaving or joining shifts places; the place they had first, should
 * two have joined in the same millisecond. Null once they're no longer in
 * the collection.
 */
export function followTarget(target: EditTarget, joinedAt: readonly number[]): EditTarget | null {
	if (joinedAt[target.place] === target.joinedAt) return target;
	const place = joinedAt.indexOf(target.joinedAt);
	return place < 0 ? null : { place, joinedAt: target.joinedAt };
}

/** A Save's changes, in the items' order: only those that differ from what the member has now. */
export function pendingBatch(
	items: readonly CollectionItem[],
	has: readonly boolean[],
	pending: ReadonlyMap<number, boolean>,
): { obtained: number[]; missing: number[] } {
	const batch = { obtained: [] as number[], missing: [] as number[] };
	items.forEach((item, row) => {
		const wanted = pending.get(item.id);
		if (wanted === undefined || wanted === has[row]) return;
		(wanted ? batch.obtained : batch.missing).push(item.id);
	});
	return batch;
}

/** What the bot made of a Save. */
export interface SaveResult {
	changed: number;
	/** Items deleted since the page loaded. */
	skipped: number;
	/** Whether the notice reached the notices channel; the change stands either way. */
	told: boolean;
}

/**
 * Why a Save was refused, nothing changed: the bot's error codes
 * (POST …/members/entries in the README's Design notes), and those of any request.
 */
export type SaveProblem =
	| 'signed-out'
	| 'not-found'
	| 'too-many-requests'
	| 'timed-out'
	| 'not-moderator'
	| 'members-changed'
	| 'yourself'
	| 'no-notices-channel'
	| 'notices-channel-missing'
	| 'bot-cannot-post'
	| 'member-left'
	| 'member-cannot-see'
	| 'unavailable'
	| 'unreachable'
	| 'failed';

const NAMED_ERRORS = new Set<string>([
	'timed-out',
	'not-moderator',
	'members-changed',
	'yourself',
	'no-notices-channel',
	'notices-channel-missing',
	'bot-cannot-post',
	'member-left',
	'member-cannot-see',
	'unavailable',
]);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function isSaveResult(body: unknown): body is SaveResult {
	return (
		isObject(body) &&
		typeof body['changed'] === 'number' &&
		typeof body['skipped'] === 'number' &&
		typeof body['told'] === 'boolean'
	);
}

export type SaveAnswer = { ok: true; value: SaveResult } | { ok: false; problem: SaveProblem };

export async function saveMemberEntries(
	guildId: string,
	collectionId: number,
	member: EditTarget,
	batch: { obtained: number[]; missing: number[] },
	fetchFn: typeof fetch = fetch,
): Promise<SaveAnswer> {
	let response: Response;
	let body: unknown;
	try {
		response = await fetchFn(`${collectionUrl(guildId, collectionId)}/members/entries`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ member, ...batch }),
		});
		body = await response.json();
	} catch {
		// Not the bot's JSON: Cloudflare's page while the bot restarts, or no answer at all.
		return { ok: false, problem: 'unreachable' };
	}
	if (response.ok) return isSaveResult(body) ? { ok: true, value: body } : { ok: false, problem: 'failed' };
	if (response.status === 401) return { ok: false, problem: 'signed-out' };
	if (response.status === 404) return { ok: false, problem: 'not-found' };
	if (response.status === 429) return { ok: false, problem: 'too-many-requests' };
	const error = isObject(body) ? body['error'] : undefined;
	return {
		ok: false,
		problem: typeof error === 'string' && NAMED_ERRORS.has(error) ? (error as SaveProblem) : 'failed',
	};
}

/** A refused Save in words, naming the member. */
export function saveProblemText(problem: SaveProblem, member: string): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out, so nothing was saved. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found, so nothing was saved: the collection may be gone, or Discord didn't answer. Try again in a minute.";
		case 'too-many-requests':
			return 'Too many requests, so nothing was saved. Wait a minute, then Save again.';
		case 'timed-out':
			return "You're in timeout in this server, so you can't change members' entries until it ends.";
		case 'not-moderator':
			return "You're no longer a moderator here, so nothing was saved.";
		case 'members-changed':
			return `The collection's members changed since the page loaded, so nothing was saved. Look again, and edit ${member} anew if needed.`;
		case 'yourself':
			return 'That column is yours: tick it as your own, without a Save.';
		case 'no-notices-channel':
			return `Nothing was saved: this server has no notices channel, where the bot tells ${member} of the change. An admin sets it on the server settings page.`;
		case 'notices-channel-missing':
			return `Nothing was saved: the server's notices channel is gone. An admin chooses another on the server settings page.`;
		case 'bot-cannot-post':
			return `Nothing was saved: the bot can't post in the server's notices channel, to tell ${member}. An admin gives it View Channel and Send Messages there, or chooses another on the server settings page.`;
		case 'member-left':
			return `${member} has left the server, so nothing was saved.`;
		case 'member-cannot-see':
			return `${member} can't see the server's notices channel, so they couldn't be told, and nothing was saved. An admin chooses a channel every member can see on the server settings page.`;
		case 'unavailable':
			return "Discord didn't answer about the member, so nothing was saved. Try again in a moment.";
		case 'unreachable':
			return "The bot didn't answer, so nothing was saved. It may be restarting: Save again in a moment.";
		case 'failed':
			return 'Something went wrong, so nothing was saved. Please try again.';
	}
}

/** Whether the refusal is one an admin fixes on the server settings page, which the page then links. */
export function needsSettings(problem: SaveProblem): boolean {
	return (
		problem === 'no-notices-channel' ||
		problem === 'notices-channel-missing' ||
		problem === 'bot-cannot-post' ||
		problem === 'member-cannot-see'
	);
}

/** A Save that went through, in words. */
export function savedText(result: SaveResult, member: string): string {
	const skipped =
		result.skipped === 0
			? ''
			: ` ${result.skipped === 1 ? 'An item was' : `${result.skipped} items were`} deleted from the collection meanwhile, so not saved.`;
	if (result.changed === 0) return `Nothing to save: ${member}'s entries were already so.${skipped}`;
	const told = result.told
		? `and ${member} was told in the server's notices channel.`
		: `but Discord refused the message telling ${member}, so please let them know.`;
	return `Saved, ${told}${skipped}`;
}

/** The settings page an admin sets the notices channel on. */
export function settingsPath(guildId: string): string {
	return `/app/servers/${guildId}/settings`;
}
