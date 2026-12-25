import {
	DiscordAPIError,
	MessageFlags,
	RESTJSONErrorCodes,
	type InteractionResponse,
	type RepliableInteraction,
} from 'discord.js';

// Discord refuses a message or reply longer than this.
export const DISCORD_MESSAGE_LIMIT = 2000;

/** A Discord ID (snowflake) as the API sends it: 17 to 20 digits. */
export function isSnowflake(value: unknown): value is string {
	return typeof value === 'string' && /^\d{17,20}$/.test(value);
}

/** What the role order reads of a role; discord.js's Role fits it. */
export interface RankedRole {
	id: string;
	position: number;
}

/**
 * Whether role `a` sits above role `b` in Discord's hierarchy: by position,
 * and between equal positions the older (lower ID) above, as discord.js's
 * comparePositions has it.
 */
export function isAbove(a: RankedRole, b: RankedRole): boolean {
	if (a.position !== b.position) return a.position > b.position;
	return /^\d+$/.test(a.id) && /^\d+$/.test(b.id) && BigInt(a.id) < BigInt(b.id);
}

/** A sort comparator listing roles highest first, as Discord lists them. */
export function highestFirst(a: RankedRole, b: RankedRole): number {
	return isAbove(a, b) ? -1 : isAbove(b, a) ? 1 : 0;
}

// Code shows its text as typed, so a mention, link or emoji in it is only text.
export const CODE = /```[\s\S]*?```|`[^`\n]*`/g;

export function replyEphemeral(interaction: RepliableInteraction, content: string): Promise<InteractionResponse> {
	return interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

// A Discord timestamp: shown in each reader's own time zone.
export function discordTime(ms: number, style: 'f' | 'R'): string {
	return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

/**
 * As many of `lines` as fit in `limit` characters, joined by `separator`,
 * followed by `more(left out)` when some don't fit. The `more` text counts
 * towards the limit, as the limits it guards are Discord's. If not even one
 * line fits, only the `more` text is returned.
 */
export function fitLines(
	lines: string[],
	limit: number,
	{ separator = '\n', more = () => '' }: { separator?: string; more?: (leftOut: number) => string } = {},
): string {
	for (let shown = lines.length; shown > 0; shown--) {
		const leftOut = lines.length - shown;
		const content = lines.slice(0, shown).join(separator) + (leftOut > 0 ? more(leftOut) : '');
		if (content.length <= limit) return content;
	}
	return lines.length > 0 ? more(lines.length) : '';
}

// Cuts whole characters, never half of a surrogate pair (an emoji in a
// channel name): a lone surrogate is invalid text, and Discord could refuse
// the whole answer. Length is in UTF-16 units, as discord.js checks it.
export function fitTo(text: string, max: number): string {
	if (text.length <= max) return text;
	let cut = '';
	for (const char of text) {
		if (cut.length + char.length > max - 1) break;
		cut += char;
	}
	return `${cut}…`;
}

// Discord answered and refused (missing access or permissions, DMs closed):
// the same request would fail again if repeated. discord.js raises
// DiscordAPIError only for 4xx answers and queues rate limits itself; 5xx
// and timeouts arrive as other errors, after its own retries, and are
// worth trying again.
export function isRefusedByDiscord(error: unknown): error is DiscordAPIError {
	return error instanceof DiscordAPIError && error.status >= 400 && error.status < 500 && error.status !== 429;
}

/** Discord's error code when it refused (`isRefusedByDiscord`), else null: one comparison, where each caller wrote two. */
export function discordRefusalCode(error: unknown): DiscordAPIError['code'] | null {
	return isRefusedByDiscord(error) ? error.code : null;
}

/**
 * A Discord error as its status, code and message, never the error itself:
 * @discordjs/rest's errors carry the request's URL, and a webhook's URL (or a
 * delete with its token) holds the whole secret.
 */
export function describeDiscordFailure(error: unknown): string {
	const { status, code, message } = (error ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
	return [status, code, message].filter((part) => typeof part === 'number' || typeof part === 'string').join(' ');
}

const NOT_A_MEMBER = new Set<unknown>([RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser]);

// Discord's answers for someone not in the server, and for a deleted account.
// Anything else (a network error, a 5xx, a rate limit) says nothing about
// membership.
export function isNoLongerMember(error: unknown): boolean {
	return NOT_A_MEMBER.has((error as { code?: unknown } | null)?.code);
}

// Discord shows at most 25 autocomplete choices, each name at most 100 characters.
export const MAX_CHOICES = 25;
export const MAX_CHOICE_NAME = 100;

/**
 * The items whose key contains what was typed, those starting with it first,
 * so a short prefix finds its item at the top, then by key; at most
 * MAX_CHOICES. Keys are compared as given, so they should be lowercase.
 */
export function rankChoices<T>(items: T[], typed: string, keyOf: (item: T) => string): T[] {
	const query = typed.trim().toLowerCase();
	return items
		.filter((item) => keyOf(item).includes(query))
		.sort(
			(a, b) =>
				Number(!keyOf(a).startsWith(query)) - Number(!keyOf(b).startsWith(query)) || keyOf(a).localeCompare(keyOf(b)),
		)
		.slice(0, MAX_CHOICES);
}
