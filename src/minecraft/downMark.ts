import { RESTJSONErrorCodes, type Message } from 'discord.js';
import { describeDiscordFailure, isRefusedByDiscord } from '../core/discord.ts';
import type { HelperHub } from './helperHub.ts';
import type { BotPermission } from './pairing.ts';
import type { MinecraftBridge } from './storage.ts';

// Decision 0015: a message posted in a bridge's chat channel while its
// helper has reported the server down gets a ⛔, as the helper drops chat
// then. Only what the bot knows won't arrive is marked: an unknown state
// (no report yet, or no live session, as just after a deploy) never is.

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

/**
 * Reacts ⛔ to `message` when every bridge it goes to has reported its server
 * down: with one still up, it reaches that game. Not waited on, so the relay
 * never waits on Discord.
 */
export function markIfDown(message: Message, bridges: MinecraftBridge[], hub: HelperHub): void {
	if (bridges.length === 0) return;
	if (!bridges.every((bridge) => hub.stateOf(bridge.id)?.up === false)) return;
	if (bridges.some(isRefused)) return;
	const retrying = bridges.filter((bridge) => refusedUntil.has(keyOf(bridge)));
	for (const bridge of retrying) refusedUntil.set(keyOf(bridge), Infinity);
	void react(message, bridges, retrying);
}

async function react(message: Message, bridges: MinecraftBridge[], retrying: MinecraftBridge[]): Promise<void> {
	let refused = false;
	try {
		await message.react(DOWN_MARK);
	} catch (error) {
		if (isRefusedByDiscord(error) && EXPECTED.has(error.code)) return;
		if (isRefusedByDiscord(error) && STOPS_MARKING.has(error.code)) {
			refused = true;
			for (const bridge of bridges) refusedUntil.set(keyOf(bridge), Date.now() + REFUSED_RETRY_MS);
			console.warn(
				`Minecraft bridge ${ids(bridges)}: can't react ${DOWN_MARK} in its chat channel ${message.channelId} (${describeDiscordFailure(error)}); it needs Add Reactions and Read Message History there. Not marking chat there for ${REFUSED_RETRY_MS / 60_000} minutes.`,
			);
			return;
		}
		console.error(
			`Minecraft bridge ${ids(bridges)}: couldn't react ${DOWN_MARK} in its chat channel: ${describeDiscordFailure(error)}`,
		);
	} finally {
		// Anything but another refusal says nothing against the permission.
		if (!refused) for (const bridge of retrying) refusedUntil.delete(keyOf(bridge));
	}
}

/** Test-only: forgets the bridges that stopped being marked. Not used in application code. */
export function __resetDownMarksForTests(): void {
	refusedUntil.clear();
}
