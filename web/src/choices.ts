// What the bot offers a page to choose from, as each settings and feature page has it.
import { isRecord } from './api.ts';

/** A role, as the bot offers it (highest first, as Discord lists them). */
export interface RoleChoice {
	id: string;
	name: string;
}

/** A role a feature may ping; one no one may mention takes Mention Everyone in the channel. */
export interface PingRoleChoice extends RoleChoice {
	mentionable: boolean;
}

/** A channel the viewer may choose (they can view and send in it), and whether the bot can post there now. */
export interface ChannelChoice {
	id: string;
	name: string;
	botCanPost: boolean;
}

export function isChannelChoice(value: unknown): value is ChannelChoice {
	return (
		isRecord(value) &&
		typeof value['id'] === 'string' &&
		typeof value['name'] === 'string' &&
		typeof value['botCanPost'] === 'boolean'
	);
}

/**
 * What a setting's ping role says beside it, problems marked: deleted, or
 * out of the bot's reach in the channel. `role` is null when it pings no one.
 */
export function pingLines(role: { exists: boolean; botCanPing: boolean } | null): { text: string; problem: boolean }[] {
	if (role === null) return [];
	if (!role.exists) return [{ text: 'The role it pinged was deleted, so it pings no one.', problem: true }];
	if (!role.botCanPing)
		return [
			{
				text: 'The bot may not reach the role: allow anyone to mention it, or give the bot Mention Everyone in the channel.',
				problem: true,
			},
		];
	return [];
}
