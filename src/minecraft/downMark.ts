import { RESTJSONErrorCodes, escapeMarkdown, type Message } from 'discord.js';
import { describeDiscordFailure, isRefusedByDiscord } from '../core/discord.ts';
import { ANNOUNCEMENT_RETRY_MS, postWithWebhook } from './announcement.ts';
import type { HelperHub } from './helperHub.ts';
import type { BotPermission } from './pairing.ts';
import type { MinecraftBridge } from './storage.ts';

// Decision 0015: a message posted in a bridge's chat channel while its
// helper has reported the server down gets a ⛔, as the helper drops chat
// then. Only what the bot knows won't arrive is marked: an unknown state
// (no report yet, or no live session, as just after a deploy) never is.
// Decision 0016: the first ⛔ of an outage also gets one post saying what
// it means. Decision 0017: each bridge's managers choose whether it reacts,
// with which emoji, and whether and how often it posts. Decision 0018: chat
// is marked the same way while the bridge's helper is away, as the bot
// holds it 30 s for the helper, then drops it, and while the helper reports
// that RCON fails with the server up, as it drops it then.

/** The reaction a bridge gets unless its managers choose another (the column's default). */
export const DOWN_MARK = '⛔';

/** What reacting needs in the chat channel: Add Reactions for an emoji nobody has used on the message yet. */
export const MARK_PERMISSIONS = ['ReadMessageHistory', 'AddReactions'] as const satisfies readonly BotPermission[];

/** How long a bridge whose reaction was refused goes unmarked before it's tried again (decision 0016). */
export const REFUSED_RETRY_MS = 10 * 60_000;

// Bridges paired before pairing asked for Add Reactions may lack it. A
// refused reaction counts toward Discord's invalid-request limit (10,000 per
// 10 minutes, then the bot's address is cut off), so after one the bridge
// isn't marked for REFUSED_RETRY_MS, or until its chat moves (a new key):
// at most one refused request per bridge in that time, and a manager who
// grants the permission sees the ⛔ again without waiting for a restart.
// Then one message tries it, and the rest wait for its answer (Infinity
// meanwhile): a busy channel would otherwise send a refused request each.
const keyOf = (bridge: MinecraftBridge) => `${bridge.id}:${bridge.chat_channel_id}`;
const refusedUntil = new Map<string, number>();
const isRefused = (bridge: MinecraftBridge) => (refusedUntil.get(keyOf(bridge)) ?? 0) > Date.now();
const ids = (bridges: MinecraftBridge[]) => bridges.map((bridge) => bridge.id).join(', ');

const STOPS_MARKING = new Set<unknown>([RESTJSONErrorCodes.MissingPermissions, RESTJSONErrorCodes.MissingAccess]);
// Deleted before the reaction landed, or its author blocked the bot: nothing to fix.
const EXPECTED = new Set<unknown>([RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.ReactionWasBlocked]);

/** Why chat doesn't reach a bridge's game: its server is down, RCON fails with it up, or its helper is away (decision 0018). */
export type CutReason = 'down' | 'rcon' | 'away';

/** Since when, and why, chat posted for the bridge won't reach its game; null when it may. */
export function cutOff(bridge: MinecraftBridge, hub: HelperHub): { reason: CutReason; since: number } | null {
	const downSince = hub.downSince(bridge.id);
	if (downSince !== null) return { reason: 'down', since: downSince };
	const chatOffSince = hub.chatOffSince(bridge.id);
	if (chatOffSince !== null) return { reason: 'rcon', since: chatOffSince };
	const awaySince = hub.awaySince(bridge.id);
	return awaySince === null ? null : { reason: 'away', since: awaySince };
}

/**
 * Marks `message` when no bridge it goes to will take it into its game
 * (with one that will, it reaches that game): a reaction from each bridge
 * that reacts, and the outage's explanation. Not waited on, so the relay
 * never waits on Discord.
 */
export function markIfDown(message: Message, bridges: MinecraftBridge[], hub: HelperHub): void {
	if (bridges.length === 0) return;
	if (!bridges.every((bridge) => cutOff(bridge, hub) !== null)) return;
	// With no reaction to wait for, the message itself starts the explanation.
	for (const bridge of bridges) if (bridge.down_reactions === 0) void explain(bridge, hub);
	const reacting = bridges.filter((bridge) => bridge.down_reactions === 1);
	if (reacting.length === 0 || reacting.some(isRefused)) return;
	const retrying = reacting.filter((bridge) => refusedUntil.has(keyOf(bridge)));
	for (const bridge of retrying) refusedUntil.set(keyOf(bridge), Infinity);
	void react(message, reacting, retrying, hub);
}

async function react(
	message: Message,
	bridges: MinecraftBridge[],
	retrying: MinecraftBridge[],
	hub: HelperHub,
): Promise<void> {
	let refused = false;
	try {
		// One each, in order, when bridges sharing the channel chose different ones.
		for (const emoji of new Set(bridges.map(emojiOf))) {
			try {
				await message.react(emoji);
			} catch (error) {
				if (!isRefusedByDiscord(error) || error.code !== RESTJSONErrorCodes.UnknownEmoji || emoji === DOWN_MARK) {
					throw error;
				}
				unknownEmoji.add(emoji);
				console.warn(
					`Minecraft bridge ${ids(bridges)}: Discord doesn't know the emoji ${emoji}; reacting ${DOWN_MARK} instead until the bot restarts. Its settings page asks for another.`,
				);
				await message.react(DOWN_MARK);
			}
		}
	} catch (error) {
		if (isRefusedByDiscord(error) && EXPECTED.has(error.code)) return;
		if (isRefusedByDiscord(error) && STOPS_MARKING.has(error.code)) {
			refused = true;
			for (const bridge of bridges) refusedUntil.set(keyOf(bridge), Date.now() + REFUSED_RETRY_MS);
			console.warn(
				`Minecraft bridge ${ids(bridges)}: can't react in its chat channel ${message.channelId} (${describeDiscordFailure(error)}); it needs Add Reactions and Read Message History there. Not marking chat there for ${REFUSED_RETRY_MS / 60_000} minutes.`,
			);
			return;
		}
		console.error(
			`Minecraft bridge ${ids(bridges)}: couldn't react in its chat channel: ${describeDiscordFailure(error)}`,
		);
		return;
	} finally {
		// Anything but another refusal says nothing against the permission.
		if (!refused) for (const bridge of retrying) refusedUntil.delete(keyOf(bridge));
	}
	// Only after a reaction Discord took: a bridge refused it isn't told its chat gets one.
	for (const bridge of bridges) void explain(bridge, hub);
}

// An emoji that passed the settings' check (Unicode's RGI set) but that
// Discord refused as unknown (10014): its emoji list can lag Unicode's, and
// the check can't know. Without this, every message during an outage would
// be refused it and no outage explained; ⛔ stands in, and the settings page
// says to pick another. Memory only: tried again once after a restart.
const unknownEmoji = new Set<string>();

/** The reaction a bridge gets: its own, unless Discord refused that one as unknown. */
export function emojiOf(bridge: MinecraftBridge): string {
	return unknownEmoji.has(bridge.down_emoji) ? DOWN_MARK : bridge.down_emoji;
}

/** Whether Discord refused this emoji as unknown since the bot started. */
export function isUnknownEmoji(emoji: string): boolean {
	return unknownEmoji.has(emoji);
}

/** The explanation; `emoji` is the bridge's reaction, or null when it doesn't react. */
export function downMarkText(serverName: string, emoji: string | null, reason: CutReason = 'down'): string {
	const server = `**${escapeMarkdown(serverName)}**`;
	// Members aren't told why the helper is away, which the bot can't know, nor
	// what RCON's fault is: that's for the server's owner, in the alerts channel.
	const cut = {
		down: `${server} is down, so messages posted here won't reach it until it's back.`,
		// Not "is up": a crash without a report looks like RCON not answering.
		rcon: `Messages posted here can't reach ${server} until a problem on its side is fixed.`,
		away: `${server} isn't connected to Discord, so messages posted here won't reach it until it's back.`,
	}[reason];
	return emoji === null ? cut : `${emoji} ${cut} Until then, they get a ${emoji}.`;
}

// The outage each bridge's post was for, per reason (when it began), set
// before posting so two marks at once post once. A new reason is a new
// outage, which the bridge's gap still spaces out; a reason coming back with
// the same start, as a down server whose helper was away a while, isn't.
// Memory only: a restart may explain an outage again, once.
const explained = new Map<string, number>();
// After a failed post, as the announcement waits: a webhook refusing every
// post would otherwise be asked at each mark, and refused requests count
// toward Discord's invalid-request limit, for the bot as a whole, so it isn't
// the managers' to set.
const retryExplainAt = new Map<string, number>();
// After a success, the bridge's own gap (decision 0017): a server in a crash
// loop starts an outage each time and would be explained each time while
// members chat. When it was, not when it may be again, so a gap shortened
// since applies at once.
const lastExplainedAt = new Map<string, number>();
// A webhook Discord says is gone won't come back; regenerating makes a new one.
const goneWebhooks = new Set<string>();

async function explain(bridge: MinecraftBridge, hub: HelperHub): Promise<void> {
	if (bridge.down_notice === 0) return;
	const cut = cutOff(bridge, hub);
	if (cut === null) return;
	const key = `${bridge.id}:${cut.reason}`;
	const since = cut.since;
	if (explained.get(key) === since) return;
	if (goneWebhooks.has(bridge.chat_webhook_id) || (retryExplainAt.get(bridge.id) ?? 0) > Date.now()) return;
	const last = lastExplainedAt.get(bridge.id);
	if (last !== undefined && Date.now() < last + bridge.down_notice_gap_minutes * 60_000) return;
	explained.set(key, since);
	try {
		await postWithWebhook({
			webhook: { id: bridge.chat_webhook_id, token: bridge.chat_webhook_token },
			username: bridge.server_name,
			content: downMarkText(bridge.server_name, bridge.down_reactions === 1 ? emojiOf(bridge) : null, cut.reason),
		});
		lastExplainedAt.set(bridge.id, Date.now());
	} catch (error) {
		// Only this outage's: a later one's post may have set its own meanwhile.
		if (explained.get(key) === since) explained.delete(key);
		if ((error as { code?: unknown } | null)?.code === RESTJSONErrorCodes.UnknownWebhook) {
			goneWebhooks.add(bridge.chat_webhook_id);
			console.error(
				`Minecraft bridge ${bridge.id}: its chat webhook is gone, so the server being down isn't explained there.`,
			);
			return;
		}
		retryExplainAt.set(bridge.id, Date.now() + ANNOUNCEMENT_RETRY_MS);
		console.error(
			`Minecraft bridge ${bridge.id}: saying the server is down failed (${describeDiscordFailure(error)}); trying again at a mark in ${ANNOUNCEMENT_RETRY_MS / 60_000} minutes or more.`,
		);
	}
}

/** Test-only: forgets the bridges that stopped being marked, and the outages explained. Not used in application code. */
export function __resetDownMarksForTests(): void {
	refusedUntil.clear();
	explained.clear();
	retryExplainAt.clear();
	lastExplainedAt.clear();
	goneWebhooks.clear();
	unknownEmoji.clear();
}
