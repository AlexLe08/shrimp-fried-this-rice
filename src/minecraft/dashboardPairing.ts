import type { ChannelType } from 'discord.js';
import { isNoLongerMember } from '../core/discord.ts';
import {
	isBridgeChannelType,
	memberCanPick,
	pairBridge,
	regenerateBridge,
	removeBridge,
	type Paired,
	type PairingGuild,
	type PairingMember,
	type PairingRefusal,
	type Permissions,
	type NoticePoster,
	type Regenerated,
	type Removed,
} from './pairing.ts';

// What the dashboard's Minecraft pages need of pairing, from the bot's own
// client. The dashboard sees only this, so its pages are tested with a fake
// and its guild type stays narrow (dashboard/access.ts).

/** A channel the member may pick for a bridge's chat or alerts. */
export interface ChannelChoice {
	id: string;
	name: string;
}

export type PairAnswer = Paired | ({ ok: false } & PairingRefusal);
export type RegenerateAnswer = Regenerated | ({ ok: false } & PairingRefusal);
export type RemoveAnswer = Removed | { ok: false; reason: 'not-allowed' | 'unknown-bridge' | 'error' };

export interface BridgePairing {
	/** Null when the member can't be fetched (gone, or Discord failed). */
	channelChoices(guildId: string, userId: string): Promise<ChannelChoice[] | null>;
	pair(request: {
		guildId: string;
		userId: string;
		chatChannelId: string;
		alertsChannelId: string;
		serverName: string;
		dashboardUrl: string;
	}): Promise<PairAnswer>;
	regenerate(request: {
		guildId: string;
		userId: string;
		bridgeId: string;
		dashboardUrl: string;
	}): Promise<RegenerateAnswer>;
	remove(request: { guildId: string; userId: string; bridgeId: string }): Promise<RemoveAnswer>;
}

/** Any channel in the server, as discord.js's cache holds it. */
interface ListedChannel<M> {
	id: string;
	name: string;
	type: ChannelType;
	permissionsFor?(member: M): Permissions | null;
}

/** What this uses of a server; discord.js's Guild fits it, with GuildMember as M. */
export interface PairingServer<M extends PairingMember> extends PairingGuild<M> {
	members: PairingGuild<M>['members'] & {
		fetch(options: { user: string; force: boolean; cache: boolean }): Promise<M>;
	};
	channels: PairingGuild<M>['channels'] & { cache: { values(): Iterable<ListedChannel<M>> } };
}

export interface PairingClient<M extends PairingMember> {
	guilds: { cache: { get(id: string): PairingServer<M> | undefined } };
}

/**
 * Fetched from Discord, not the cache: the cache misses role changes made
 * while the gateway was disconnected (a new session, not a resumed one),
 * and a change checks access fresh (decision 0012). Null for someone who isn't a member, or on any error.
 */
async function freshMember<M extends PairingMember>(guild: PairingServer<M>, userId: string): Promise<M | null> {
	try {
		return await guild.members.fetch({ user: userId, force: true, cache: false });
	} catch (error) {
		if (!isNoLongerMember(error)) {
			console.error(`Minecraft pairing: couldn't fetch member ${userId} in ${guild.id}:`, error);
		}
		return null;
	}
}

export function bridgePairing<M extends PairingMember>(
	client: PairingClient<M>,
	{ notify }: { notify: NoticePoster },
): BridgePairing {
	const memberIn = async ({ guildId, userId }: { guildId: string; userId: string }) => {
		const guild = client.guilds.cache.get(guildId);
		const member = guild && (await freshMember(guild, userId));
		return guild && member ? { guild, member } : null;
	};
	return {
		async channelChoices(guildId, userId) {
			const found = await memberIn({ guildId, userId });
			if (!found) return null;
			// Only channels pairing would accept from them, so the list names no
			// channel they can't see.
			const choices: ChannelChoice[] = [];
			for (const channel of found.guild.channels.cache.values()) {
				if (isBridgeChannelType(channel.type) && memberCanPick(channel.permissionsFor?.(found.member))) {
					choices.push({ id: channel.id, name: channel.name });
				}
			}
			return choices.sort((a, b) => a.name.localeCompare(b.name));
		},

		async pair(request) {
			const found = await memberIn(request);
			return found ? pairBridge({ ...request, ...found }) : { ok: false, reason: 'not-allowed' };
		},

		async regenerate(request) {
			const found = await memberIn(request);
			return found ? regenerateBridge({ ...request, ...found, notify }) : { ok: false, reason: 'not-allowed' };
		},

		async remove(request) {
			const found = await memberIn(request);
			return found ? removeBridge({ ...request, ...found, notify }) : { ok: false, reason: 'not-allowed' };
		},
	};
}
