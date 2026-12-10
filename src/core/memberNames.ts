/** What a name lookup gives of a member; discord.js's GuildMember fits it. */
export interface MemberName {
	/** Their server nickname, then their display name. */
	displayName: string;
	user: { username: string };
}

/** What a name lookup uses of a server; discord.js's Guild fits it. */
export interface NamesGuild {
	id: string;
	members: {
		/** Members the bot has met or fetched since it started; one who left during a gateway disconnection stays. */
		cache: { get(id: string): MemberName | undefined };
		/** Request Guild Members by `user_ids` over the gateway; members Discord didn't find are absent. */
		fetch(options: { user: string[]; time: number }): Promise<ReadonlyMap<string, MemberName>>;
	};
}

export interface MemberNames {
	/**
	 * Asks Discord for the names it doesn't know, within the budget, waiting
	 * at most `LOOKUP_WAIT_MS`, then gives each member's name: null for one
	 * Discord says isn't in the server (they've left), and for one it couldn't
	 * ask about yet the bot's cache, else undefined. Only the null ones are
	 * known to have left, so only they are worth asking Get User about
	 * (core/usernames.ts).
	 */
	lookup(guild: NamesGuild, userIds: readonly string[]): Promise<(userId: string) => MemberName | null | undefined>;
}

// Discord answers at most 100 members per request by user_ids; discord.js
// would send them all in one, and the rest would silently read as gone.
export const MEMBER_IDS_PER_REQUEST = 100;
// Each request is a gateway event. Discord allows 120 a minute on a
// connection; discord.js (@discordjs/ws) stops at 115 and holds every
// further send until the minute is up, so requests past it would sit out
// their 10 s timeout and fail, and anything else the bot sends on the
// gateway would wait behind them. 20 keeps well clear; a 3000-member
// collection needs 30, so it fills in over two minutes.
export const MEMBER_REQUESTS_PER_MINUTE = 20;
// Nicknames change and members leave; the member events (decision 0027)
// reach discord.js's cache, not these answers, so one is kept this long.
export const NAME_TTL_MS = 10 * 60_000;
// A page doesn't wait on a large collection's every request: what's left
// carries on, and the next view has it. Under the dashboard's 2 s grace at
// shutdown (dashboard/server.ts), so a waiting page finishes before the
// database closes.
export const LOOKUP_WAIT_MS = 1_500;
const REQUEST_TIMEOUT_MS = 10_000;
const MINUTE_MS = 60_000;

interface Answer {
	expiresAt: number;
	/** Null when Discord didn't return them: they've left. */
	member: MemberName | null;
}

const snapshot = (member: MemberName): MemberName => ({
	displayName: member.displayName,
	user: { username: member.user.username },
});

// discord.js rejects with GatewayRateLimitError (from @discordjs/util, not a
// dependency of ours) when Discord answers RATE_LIMITED; known by its data.
function retryAfterMs(error: unknown): number | null {
	const retryAfter = (error as { data?: { retry_after?: unknown } } | null)?.data?.retry_after;
	return typeof retryAfter === 'number' ? Math.ceil(retryAfter * 1000) : null;
}

export function createMemberNames(now: () => number = Date.now): MemberNames {
	const answers = new Map<string, Answer>();
	const sent: number[] = [];
	let blockedUntil = 0;
	// One refresh per server at a time, so two views of one page share it.
	const refreshing = new Map<string, Promise<void>>();

	const keyOf = (guildId: string, userId: string) => `${guildId}:${userId}`;

	function takeRequest(): boolean {
		const time = now();
		if (time < blockedUntil) return false;
		while (sent.length > 0 && sent[0]! <= time - MINUTE_MS) sent.shift();
		if (sent.length >= MEMBER_REQUESTS_PER_MINUTE) return false;
		sent.push(time);
		return true;
	}

	async function refresh(guild: NamesGuild, userIds: readonly string[]): Promise<void> {
		const time = now();
		for (const [key, answer] of answers) if (answer.expiresAt <= time) answers.delete(key);
		const unknown = [...new Set(userIds)].filter((id) => !answers.has(keyOf(guild.id, id)));
		for (let start = 0; start < unknown.length; start += MEMBER_IDS_PER_REQUEST) {
			if (!takeRequest()) return;
			const batch = unknown.slice(start, start + MEMBER_IDS_PER_REQUEST);
			let found: ReadonlyMap<string, MemberName>;
			try {
				found = await guild.members.fetch({ user: batch, time: REQUEST_TIMEOUT_MS });
			} catch (error) {
				const wait = retryAfterMs(error);
				if (wait !== null) blockedUntil = now() + wait;
				console.error(`Member names: couldn't ask Discord for ${batch.length} members of ${guild.id}:`, error);
				return;
			}
			const expiresAt = now() + NAME_TTL_MS;
			for (const id of batch) {
				const member = found.get(id);
				answers.set(keyOf(guild.id, id), { expiresAt, member: member ? snapshot(member) : null });
			}
		}
	}

	return {
		async lookup(guild, userIds) {
			const previous = refreshing.get(guild.id) ?? Promise.resolve();
			// Never rejects: a page still gets the names it can, and the next
			// lookup for this server isn't chained to a failure.
			const run = previous
				.then(() => refresh(guild, userIds))
				.catch((error: unknown) => console.error(`Member names: refreshing ${guild.id} failed:`, error));
			refreshing.set(guild.id, run);
			void run.finally(() => {
				if (refreshing.get(guild.id) === run) refreshing.delete(guild.id);
			});
			let timer: NodeJS.Timeout | undefined;
			const waited = new Promise<void>((resolve) => {
				timer = setTimeout(resolve, LOOKUP_WAIT_MS);
				timer.unref();
			});
			await Promise.race([run, waited]);
			clearTimeout(timer);
			return (userId) => {
				const answer = answers.get(keyOf(guild.id, userId));
				if (answer) return answer.member;
				return guild.members.cache.get(userId);
			};
		},
	};
}
