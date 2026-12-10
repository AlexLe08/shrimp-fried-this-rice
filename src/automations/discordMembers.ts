import type { MemberState } from './conditions.ts';
import { catchUpServer } from './memberEvents.ts';
import { getAutomations } from './storage.ts';

/** What the automations read of a discord.js GuildMember, which fits it. */
export interface AutomationMember {
	id: string;
	guild: { id: string };
	user: { bot: boolean };
	pending: boolean;
	roles: { cache: { keys(): Iterable<string> } };
}

export function memberState(member: AutomationMember): MemberState {
	return {
		guildId: member.guild.id,
		userId: member.id,
		roleIds: new Set(member.roles.cache.keys()),
		pending: member.pending,
		isBot: member.user.bot,
	};
}

/** What the catch-up needs of the client: discord.js's Client fits it. */
export interface CatchUpClient {
	guilds: {
		cache: {
			values(): Iterable<{
				id: string;
				members: { fetch(): Promise<{ values(): Iterable<AutomationMember> }> };
			}>;
		};
	};
}

/**
 * Once the bot is ready: each server with automations fetches its member list
 * (one request per 1000 members, the Server Members intent, decision 0027) and
 * catches up on what changed while the bot was down. One server failing
 * doesn't stop the others; its record waits for the next startup.
 */
export async function catchUpAutomations(client: CatchUpClient, now: () => number = Date.now): Promise<void> {
	for (const guild of client.guilds.cache.values()) {
		if (getAutomations(guild.id).length === 0) continue;
		try {
			const members = await guild.members.fetch();
			catchUpServer(guild.id, [...members.values()].map(memberState), now());
		} catch (error) {
			console.error(`Couldn't catch up the automations of server ${guild.id}:`, error);
		}
	}
}
