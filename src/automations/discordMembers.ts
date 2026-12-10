import type { MemberState } from './conditions.ts';
import { catchUpServer } from './memberEvents.ts';
import { hasAutomations } from './storage.ts';

/** What the automations read of a discord.js GuildMember, which fits it. */
export interface AutomationMember {
	id: string;
	guild: { id: string };
	user: { bot: boolean };
	pending: boolean;
	roles: { cache: { keys(): Iterable<string> } };
}

/**
 * The member as the automations see them. discord.js counts @everyone among
 * a member's roles (its ID is the server's); every member holds it, so it's
 * left out, and can't make a "role gained" fire on every join, past screening.
 */
export function memberState(member: AutomationMember): MemberState {
	const roleIds = new Set(member.roles.cache.keys());
	roleIds.delete(member.guild.id);
	return {
		guildId: member.guild.id,
		userId: member.id,
		roleIds,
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
				members: { fetch(): Promise<unknown>; cache: { values(): Iterable<AutomationMember> } };
				roles: { cache: { keys(): Iterable<string> } };
			}>;
		};
	};
}

type CatchUpGuild = ReturnType<CatchUpClient['guilds']['cache']['values']> extends Iterable<infer G> ? G : never;

/**
 * One server's catch-up: its members fetched (one request per 1000, the
 * Server Members intent, decision 0027) and compared with the record. The
 * members are read from the cache once the fetch is done, not from what it
 * returned: the cache also has those who joined while it ran, and not those
 * who left, whose live events the catch-up mustn't undo.
 */
async function catchUpGuild(guild: CatchUpGuild, now: () => number): Promise<void> {
	await guild.members.fetch();
	catchUpServer(guild.id, [...guild.members.cache.values()].map(memberState), new Set(guild.roles.cache.keys()), now());
}

/**
 * After a save starts watching a role (the dashboard): the server caught up,
 * which seeds it. Logged, not thrown, as the save has already answered.
 */
export async function seedAutomationsOf(
	client: { guilds: { cache: { get(id: string): CatchUpGuild | undefined } } },
	guildId: string,
	now: () => number = Date.now,
): Promise<void> {
	const guild = client.guilds.cache.get(guildId);
	if (!guild) return;
	try {
		await catchUpGuild(guild, now);
	} catch (error) {
		console.error(`Couldn't seed the automations of server ${guildId}:`, error);
	}
}

/**
 * Once the bot is ready: each server with automations fetches its member list
 * (one request per 1000 members, the Server Members intent, decision 0027) and
 * catches up on what changed while the bot was down (catchUpGuild). One
 * server failing doesn't stop the others; its record waits for the next
 * startup.
 */
export async function catchUpAutomations(client: CatchUpClient, now: () => number = Date.now): Promise<void> {
	for (const guild of client.guilds.cache.values()) {
		try {
			// Inside the try: a shutdown can close the database while a fetch waits.
			if (!hasAutomations(guild.id)) continue;
			await catchUpGuild(guild, now);
		} catch (error) {
			console.error(`Couldn't catch up the automations of server ${guild.id}:`, error);
		}
	}
}
