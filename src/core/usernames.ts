import { RESTJSONErrorCodes } from 'discord.js';
import { describeDiscordFailure } from './discord.ts';

/** What a username lookup uses of the client; discord.js's Client fits it. */
export interface UsersClient {
	users: {
		/** Get User (`GET /users/<id>`): any account by ID, no shared server needed (probed 2026-12-06). */
		fetch(id: string, options: { cache: boolean; force: boolean }): Promise<{ username: string }>;
	};
}

export interface Usernames {
	/**
	 * Asks Discord for the usernames it doesn't have, within the budget,
	 * waiting at most `waitMs`, then gives each one it has: undefined for an
	 * account Discord says doesn't exist, and for one not asked about yet.
	 */
	lookup(userIds: readonly string[], waitMs: number): Promise<(userId: string) => string | undefined>;
}

// Every user id shares one rate-limit bucket on Get User (30, probed on the
// dev bot), so a cap per user doesn't bound it: a page of many "Unknown
// member"s would use it all. Its window wasn't measured; 10 a minute stays
// far below it, and below the 50 a second all the bot's requests share.
export const USER_REQUESTS_PER_MINUTE = 10;
// Usernames rarely change, and those asked about have left the server, so
// the bot hears of no change to them anyway (decision 0021).
export const USERNAME_TTL_MS = 60 * 60_000;
const MINUTE_MS = 60_000;

interface Answer {
	expiresAt: number;
	/** Null when Discord says there's no such account (deleted). */
	username: string | null;
}

/**
 * Usernames of "Unknown member"s, for viewers who may see them (decision
 * 0021). Without a client (the dashboard's tests, or no bot) it gives none.
 */
export function createUsernames(client: UsersClient | null, now: () => number = Date.now): Usernames {
	const answers = new Map<string, Answer>();
	// One request per user at a time, so two views of one page share it.
	const asking = new Map<string, Promise<void>>();
	const sent: number[] = [];

	function takeRequest(): boolean {
		const time = now();
		while (sent.length > 0 && sent[0]! <= time - MINUTE_MS) sent.shift();
		if (sent.length >= USER_REQUESTS_PER_MINUTE) return false;
		sent.push(time);
		return true;
	}

	function ask(users: UsersClient['users'], userId: string): Promise<void> {
		// Not cached by discord.js: those asked about aren't in the bot's
		// servers, and its user cache is never swept.
		const run = users
			.fetch(userId, { cache: false, force: false })
			.then(
				(user) => {
					answers.set(userId, { expiresAt: now() + USERNAME_TTL_MS, username: user.username });
				},
				(error: unknown) => {
					if ((error as { code?: unknown } | null)?.code === RESTJSONErrorCodes.UnknownUser) {
						answers.set(userId, { expiresAt: now() + USERNAME_TTL_MS, username: null });
					} else {
						// Not kept, so the next view asks again, within the budget.
						console.error(`Usernames: couldn't ask Discord for a user: ${describeDiscordFailure(error)}`);
					}
				},
			)
			.finally(() => asking.delete(userId));
		asking.set(userId, run);
		return run;
	}

	return {
		async lookup(userIds, waitMs) {
			if (!client) return () => undefined;
			const time = now();
			for (const [id, answer] of answers) if (answer.expiresAt <= time) answers.delete(id);
			const waiting: Promise<void>[] = [];
			for (const id of new Set(userIds)) {
				if (answers.has(id)) continue;
				const under = asking.get(id);
				if (under) waiting.push(under);
				else if (takeRequest()) waiting.push(ask(client.users, id));
			}
			if (waiting.length > 0 && waitMs > 0) {
				let timer: NodeJS.Timeout | undefined;
				const waited = new Promise<void>((resolve) => {
					timer = setTimeout(resolve, waitMs);
					timer.unref();
				});
				await Promise.race([Promise.all(waiting), waited]);
				clearTimeout(timer);
			}
			return (userId) => answers.get(userId)?.username ?? undefined;
		},
	};
}
