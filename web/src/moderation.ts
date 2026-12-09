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

/** What the bot made of a Take out (POST …/members/remove). */
export interface TakeOutResult {
	/** How many items the member had marked obtained, which went with them. */
	entries: number;
	/** 'refused' by Discord after the change, which stands; 'left-server': taken out without a notice. */
	notice: 'sent' | 'refused' | 'left-server';
}

function isTakeOutResult(body: unknown): body is TakeOutResult {
	return (
		isObject(body) &&
		typeof body['entries'] === 'number' &&
		(body['notice'] === 'sent' || body['notice'] === 'refused' || body['notice'] === 'left-server')
	);
}

export type TakeOutAnswer = { ok: true; value: TakeOutResult } | { ok: false; problem: SaveProblem };

// A moderator's request about one member: a Save and a Take out are refused alike.
async function postAboutMember<T>(
	url: string,
	body: object,
	isResult: (body: unknown) => body is T,
	fetchFn: typeof fetch,
): Promise<{ ok: true; value: T } | { ok: false; problem: SaveProblem }> {
	let response: Response;
	let answer: unknown;
	try {
		response = await fetchFn(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		});
		answer = await response.json();
	} catch {
		// Not the bot's JSON: Cloudflare's page while the bot restarts, or no answer at all.
		return { ok: false, problem: 'unreachable' };
	}
	if (response.ok) return isResult(answer) ? { ok: true, value: answer } : { ok: false, problem: 'failed' };
	if (response.status === 401) return { ok: false, problem: 'signed-out' };
	if (response.status === 404) return { ok: false, problem: 'not-found' };
	if (response.status === 429) return { ok: false, problem: 'too-many-requests' };
	const error = isObject(answer) ? answer['error'] : undefined;
	return {
		ok: false,
		problem: typeof error === 'string' && NAMED_ERRORS.has(error) ? (error as SaveProblem) : 'failed',
	};
}

export function saveMemberEntries(
	guildId: string,
	collectionId: number,
	member: EditTarget,
	batch: { obtained: number[]; missing: number[] },
	fetchFn: typeof fetch = fetch,
): Promise<SaveAnswer> {
	const url = `${collectionUrl(guildId, collectionId)}/members/entries`;
	return postAboutMember(url, { member, ...batch }, isSaveResult, fetchFn);
}

/** Takes the member out of the collection with their entries, telling them in the notices channel (decision 0024). */
export function takeOutMember(
	guildId: string,
	collectionId: number,
	member: EditTarget,
	fetchFn: typeof fetch = fetch,
): Promise<TakeOutAnswer> {
	const url = `${collectionUrl(guildId, collectionId)}/members/remove`;
	return postAboutMember(url, { member }, isTakeOutResult, fetchFn);
}

/** A refused Save or Take out in words, naming the member. */
export function saveProblemText(problem: SaveProblem, member: string, action: 'save' | 'take-out' = 'save'): string {
	const saving = action === 'save';
	const nothing = saving ? 'nothing was saved' : 'no one was taken out';
	const Nothing = saving ? 'Nothing was saved' : 'No one was taken out';
	const again = saving ? 'Save again' : 'try again';
	switch (problem) {
		case 'signed-out':
			return `You're signed out, so ${nothing}. Sign in on the dashboard, then open this page again.`;
		case 'not-found':
			return `Not found, so ${nothing}: the collection may be gone, or Discord didn't answer. Try again in a minute.`;
		case 'too-many-requests':
			return `Too many requests, so ${nothing}. Wait a minute, then ${again}.`;
		case 'timed-out':
			return `You're in timeout in this server, so you can't change ${saving ? "members' entries" : "a collection's members"} until it ends.`;
		case 'not-moderator':
			return `You're no longer a moderator here, so ${nothing}.`;
		case 'members-changed':
			return `The collection's members changed since the page loaded, so ${nothing}. Look again, and ${saving ? 'edit' : 'take'} ${member} ${saving ? 'anew' : 'out anew'} if needed.`;
		case 'yourself':
			return saving
				? 'That column is yours: tick it as your own, without a Save.'
				: 'That column is yours: `/collection leave` takes you out.';
		case 'no-notices-channel':
			return `${Nothing}: this server has no notices channel, where the bot tells ${member} of the change. An admin sets it on the server settings page.`;
		case 'notices-channel-missing':
			return `${Nothing}: the server's notices channel is gone. An admin chooses another on the server settings page.`;
		case 'bot-cannot-post':
			return `${Nothing}: the bot can't post in the server's notices channel, to tell ${member}. An admin gives it View Channel and Send Messages there, or chooses another on the server settings page.`;
		case 'member-left':
			return `${member} has left the server, so ${nothing}.`;
		case 'member-cannot-see':
			return `${member} can't see the server's notices channel, so they couldn't be told, and ${nothing}. An admin chooses a channel every member can see on the server settings page.`;
		case 'unavailable':
			return `Discord didn't answer about the member, so ${nothing}. Try again in a moment.`;
		case 'unreachable':
			return `The bot didn't answer, so ${nothing}. It may be restarting: ${again} in a moment.`;
		case 'failed':
			return `Something went wrong, so ${nothing}. Please try again.`;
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

/** A Take out that went through, in words. */
export function takenOutText(result: TakeOutResult, member: string): string {
	switch (result.notice) {
		case 'sent':
			return `Took ${member} out of the collection, and they were told in the server's notices channel.`;
		case 'refused':
			return `Took ${member} out of the collection, but Discord refused the message telling them, so please let them know.`;
		case 'left-server':
			return `Took ${member} out of the collection. They've left the server, so no one was told.`;
	}
}

/** The settings page an admin sets the notices channel on. */
export function settingsPath(guildId: string): string {
	return `/app/servers/${guildId}/settings`;
}
