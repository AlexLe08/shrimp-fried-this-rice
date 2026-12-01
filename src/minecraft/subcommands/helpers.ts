import {
	escapeMarkdown,
	type ChatInputCommandInteraction,
	type SlashCommandStringOption,
	type SlashCommandSubcommandBuilder,
} from 'discord.js';
import { replyEphemeral } from '../../core/discord.ts';
import { getBridge, getGuildBridges, type MinecraftBridge } from '../storage.ts';

export type GuildCommandInteraction = ChatInputCommandInteraction<'cached'>;

// One /minecraft subcommand: its definition beside its handler. `minecraft.ts`
// registers them in its list's order and routes to them by name.
export interface MinecraftSubcommand {
	name: string;
	build(subcommand: SlashCommandSubcommandBuilder): SlashCommandSubcommandBuilder;
	execute(interaction: GuildCommandInteraction): Promise<void>;
}

// A bridge's server name is at most 80 characters; its id is shorter.
const MAX_SERVER_OPTION = 100;

// Autocompleted with the Discord server's Minecraft servers, each by its id,
// so two with one name stay apart; a name typed by hand still works.
export function serverOption(description: string) {
	return (option: SlashCommandStringOption): SlashCommandStringOption =>
		option.setName('server').setDescription(description).setMaxLength(MAX_SERVER_OPTION).setAutocomplete(true);
}

/**
 * The Minecraft server the `server` option names: an id from autocomplete,
 * else a name typed by hand (without case), if exactly one has it. Only
 * this Discord server's.
 */
export function findBridge(guildId: string, value: string): MinecraftBridge | undefined {
	const byId = getBridge(value);
	if (byId?.guild_id === guildId) return byId;
	const wanted = value.trim().toLowerCase();
	const named = getGuildBridges(guildId).filter((bridge) => bridge.server_name.toLowerCase() === wanted);
	return named.length === 1 ? named[0] : undefined;
}

// Minecraft names allow `_`, and server names anything, so neither is markdown.
export function bold(text: string): string {
	return `**${escapeMarkdown(text)}**`;
}

export async function replyNoSuchServer(interaction: GuildCommandInteraction, value: string): Promise<void> {
	const wanted = value.trim().toLowerCase();
	const several = getGuildBridges(interaction.guildId).filter((bridge) => bridge.server_name.toLowerCase() === wanted);
	await replyEphemeral(
		interaction,
		several.length > 1
			? `Several Minecraft servers here are called ${bold(value.trim())}. Pick one from the list \`server:\` offers.`
			: `There's no Minecraft server called ${bold(value.trim())} here. Pick one from the list \`server:\` offers.`,
	);
}
