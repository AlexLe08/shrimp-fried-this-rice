import type { GatedAlert } from './alertGate.ts';
import type { AdvancementKind, AlertKind, BridgeEvent } from './classify.ts';

/** Discord's limit on a message's content. */
export const MAX_CONTENT = 2000;

export interface Message {
	content: string;
	/** The sender's name shown in Discord: the player for chat, otherwise the server. */
	username: string;
	/** The sender's picture, for chat; unset, the webhook's own. */
	avatarUrl?: string;
}

type Posted = Exclude<BridgeEvent, { type: 'alert' } | { type: 'uuid' } | { type: 'link' }>;

export function eventMessage(event: Posted, serverName: string): Message {
	const server = (content: string) => ({ content, username: serverName });
	switch (event.type) {
		case 'started':
			return server(`🟢 **${escapeMarkdown(serverName)}** is up (started in ${event.seconds} s)`);
		case 'stopping':
			return server(`🔴 **${escapeMarkdown(serverName)}** is stopping`);
		case 'joined':
			return server(`➕ **${escapeMarkdown(event.player)}** joined`);
		case 'left':
			return server(`➖ **${escapeMarkdown(event.player)}** left`);
		case 'advancement':
			// A datapack's title can be any length.
			return server(
				truncate(
					`${ADVANCEMENT_ICON[event.kind]} **${escapeMarkdown(event.player)}** has ${ADVANCEMENT_WORDING[event.kind]} **${escapeChat(event.title)}**`,
				),
			);
		// Mob and item names in them can be anything typed on an anvil, so
		// they're escaped as chat is.
		case 'death':
			return server(truncate(`💀 ${escapeChat(event.text)}`));
		case 'named-death':
			return server(truncate(`🪦 ${escapeChat(event.text)}`));
		case 'chat':
			return { content: escapeChat(event.text), username: event.player };
		// A command's text isn't held to chat's 256 characters, so these are cut to fit.
		case 'say': {
			const content = truncate(`📢 ${escapeChat(event.text)}`);
			return event.player === null ? server(content) : { content, username: event.player };
		}
		case 'emote': {
			// Trimmed, as Discord doesn't italicise `_ text_`.
			const text = escapeChat(event.text.trim());
			// In italics as the game shows it, except with a link, which could
			// take the closing underscore into its address. Cut before wrapping,
			// so the underscores stay paired.
			const content = HAS_URL.test(event.text) ? truncate(text) : `_${truncate(text, MAX_CONTENT - 2)}_`;
			return event.player === null ? server(content) : { content, username: event.player };
		}
	}
}

const ADVANCEMENT_ICON: Record<AdvancementKind, string> = { task: '🏆', challenge: '🏅', goal: '🎯' };
const ADVANCEMENT_WORDING: Record<AdvancementKind, string> = {
	task: 'made the advancement',
	challenge: 'completed the challenge',
	goal: 'reached the goal',
};

const KIND_TITLE: Record<AlertKind, string> = {
	error: 'Error',
	'bind-failed': "Can't bind to its port: the server didn't come up",
	lag: "Lagging: “Can't keep up!” repeated",
	crash: 'Crashed',
};

// Log text goes inside a code block; three backticks in a row anywhere in
// it would end the block early and let the rest render as Markdown. A
// zero-width space between every pair leaves no run of two, however long.
function defuse(text: string): string {
	return text.replace(/`(?=`)/g, '`​');
}

/**
 * A name shown as text, not formatting: vanilla names may contain `_`, so
 * `__bob__` would otherwise underline.
 */
export function escapeMarkdown(text: string): string {
	return text.replace(/[\\*_~`|>#[\]()-]/g, '\\$&');
}

// A backslash inside a link would become part of it.
const URL_IN_TEXT = /https?:\/\/\S+/g;
const HAS_URL = /https?:\/\/\S/;

/**
 * Chat as typed in game, not as Discord formatting (the owner's call): no
 * headings, spoilers, masked links or code blocks, and `<@id>`, `<#id>`,
 * `<t:…>` and custom emoji shown as their text. `@everyone` already pings
 * nobody (the sender turns mentions off); escaped, it isn't highlighted
 * either. Links are left alone, so they stay clickable.
 */
export function escapeChat(text: string): string {
	let escaped = '';
	let last = 0;
	for (const url of text.matchAll(URL_IN_TEXT)) {
		escaped += escapeChatText(text.slice(last, url.index)) + url[0];
		last = url.index + url[0].length;
	}
	return escaped + escapeChatText(text.slice(last));
}

function escapeChatText(text: string): string {
	return (
		escapeMarkdown(text)
			.replace(/[<@]/g, '\\$&')
			// `1. text` at the start would render as a numbered list.
			.replace(/^(\d+)\./, '$1\\.')
	);
}

export function alertMessage({ alert, repeats, capped }: GatedAlert, serverName: string): Message {
	const notes: string[] = [];
	if (alert.file) notes.push(`Full report: \`${inline(alert.file)}\` in the crash-reports folder.`);
	if (repeats > 0) notes.push(`Seen ${repeats} more ${repeats === 1 ? 'time' : 'times'} since it last posted.`);
	if (capped > 0)
		notes.push(`${capped} other ${capped === 1 ? 'alert was' : 'alerts were'} held back by the per-minute cap.`);
	const head = `⚠️ **${escapeMarkdown(serverName)}**: ${KIND_TITLE[alert.kind]} (${alert.level})`;
	const tail = notes.length ? `\n${notes.join(' ')}` : '';
	const lines = [alert.message, ...alert.details].map(defuse);
	return { content: fitCodeBlock(head, lines, tail), username: serverName };
}

/** The gate's summaries as one message, or null when there is nothing to report. */
export function summaryMessage(
	{ repeated, capped }: { repeated: GatedAlert[]; capped: number },
	serverName: string,
): Message | null {
	const lines = repeated.map(
		({ alert, repeats }) =>
			`• ${KIND_TITLE[alert.kind]} repeated ${repeats} more ${repeats === 1 ? 'time' : 'times'}: \`${inline(alert.message)}\``,
	);
	if (capped > 0)
		lines.push(`• ${capped} more ${capped === 1 ? 'alert was' : 'alerts were'} held back by the per-minute cap`);
	if (lines.length === 0) return null;
	return {
		content: truncate(`📋 **${escapeMarkdown(serverName)}**: since the last alerts\n${lines.join('\n')}`),
		username: serverName,
	};
}

function inline(text: string): string {
	const flat = text.replace(/`/g, 'ˋ');
	return flat.length > 150 ? `${flat.slice(0, 149)}…` : flat;
}

/**
 * Head, the lines in a code block, then tail, within the limit: trailing lines
 * of the block go first (a stack trace's top says the most), then the first
 * line itself is shortened.
 */
function fitCodeBlock(head: string, lines: string[], tail: string): string {
	const build = (body: string) => `${head}\n\`\`\`\n${body}\n\`\`\`${tail}`;
	let kept = lines;
	let omitted = 0;
	const body = () => (omitted ? [...kept, `… ${omitted} more ${omitted === 1 ? 'line' : 'lines'}`] : kept).join('\n');
	while (kept.length > 1 && build(body()).length > MAX_CONTENT) {
		kept = kept.slice(0, -1);
		omitted++;
	}
	const full = build(body());
	if (full.length <= MAX_CONTENT) return full;
	// One line too long on its own: cut it to what's left.
	const room = MAX_CONTENT - build('').length - 1;
	const suffix = omitted ? `\n… ${omitted} more ${omitted === 1 ? 'line' : 'lines'}` : '';
	return build(`${cut(kept[0]!, room - suffix.length)}…${suffix}`);
}

/** A string within the limit, cut with an ellipsis. */
export function truncate(text: string, max = MAX_CONTENT): string {
	return text.length <= max ? text : `${cut(text, max - 1)}…`;
}

// Never leaves half of a surrogate pair (an emoji, say) at the end.
function cut(text: string, length: number): string {
	const sliced = text.slice(0, Math.max(0, length));
	const last = sliced.charCodeAt(sliced.length - 1);
	return last >= 0xd800 && last <= 0xdbff ? sliced.slice(0, -1) : sliced;
}
