import {
	SlashCommandBuilder,
	InteractionContextType,
	type AutocompleteInteraction,
	type ChatInputCommandInteraction,
} from 'discord.js';
import { fitTo, replyEphemeral } from '../../core/discord.ts';
import { findBridge, type MinecraftSubcommand } from '../subcommands/helpers.ts';
import link from '../subcommands/link.ts';
import avatar from '../subcommands/avatar.ts';
import { getGuildBridges, getMemberLinks, playerNameKey } from '../storage.ts';

// Discord lists subcommands in the order they're registered.
const SUBCOMMANDS: MinecraftSubcommand[] = [link, avatar];
const BY_NAME = new Map(SUBCOMMANDS.map((subcommand) => [subcommand.name, subcommand]));

// Discord shows at most 25 choices, each name at most 100 characters.
const MAX_CHOICES = 25;
const MAX_CHOICE_NAME = 100;

type Choice = { name: string; value: string };

// What starts with the typed text first, then what only contains it, as
// /recruit's and /reminder's autocompletes do.
function matching<T>(items: T[], typed: string, keyOf: (item: T) => string): T[] {
	const query = typed.trim().toLowerCase();
	return items
		.filter((item) => keyOf(item).includes(query))
		.sort(
			(a, b) =>
				Number(!keyOf(a).startsWith(query)) - Number(!keyOf(b).startsWith(query)) || keyOf(a).localeCompare(keyOf(b)),
		)
		.slice(0, MAX_CHOICES);
}

// `link` offers every Minecraft server here; `avatar` only those where the
// member has linked a name (one starting with what's in `name:`, which may
// be only partly typed).
function serverChoices(interaction: AutocompleteInteraction<'cached'>, typed: string): Choice[] {
	let bridges = getGuildBridges(interaction.guildId);
	if (interaction.options.getSubcommand() === 'avatar') {
		const name = interaction.options.getString('name')?.trim();
		const linked = new Set(
			getMemberLinks(interaction.guildId, interaction.user.id)
				.filter((link) => !name || link.name_key.startsWith(playerNameKey(name)))
				.map((link) => link.bridge_id),
		);
		bridges = bridges.filter((bridge) => linked.has(bridge.id));
	}
	return matching(bridges, typed, (bridge) => bridge.server_name.toLowerCase()).map((bridge) => ({
		name: fitTo(bridge.server_name, MAX_CHOICE_NAME),
		value: bridge.id,
	}));
}

// The member's own linked names, on the server in `server:` if it names one.
// A name linked on several servers is one choice, naming them all.
function nameChoices(interaction: AutocompleteInteraction<'cached'>, typed: string): Choice[] {
	const serverValue = interaction.options.getString('server');
	const bridge = serverValue ? findBridge(interaction.guildId, serverValue) : undefined;
	const serverNames = new Map(getGuildBridges(interaction.guildId).map((b) => [b.id, b.server_name]));
	const byName = new Map<string, { name: string; servers: string[] }>();
	for (const link of getMemberLinks(interaction.guildId, interaction.user.id)) {
		if (bridge && link.bridge_id !== bridge.id) continue;
		const entry = byName.get(link.name_key) ?? { name: link.name, servers: [] };
		entry.servers.push(serverNames.get(link.bridge_id) ?? '');
		byName.set(link.name_key, entry);
	}
	const several = serverNames.size > 1;
	return matching([...byName.values()], typed, (entry) => entry.name.toLowerCase()).map((entry) => ({
		name: fitTo(several ? `${entry.name} · ${entry.servers.sort().join(', ')}` : entry.name, MAX_CHOICE_NAME),
		value: entry.name,
	}));
}

// Any member: linking is about themselves (decision 0014), and each reply
// is theirs alone. Only in a server, as links belong to its Minecraft servers.
const data = new SlashCommandBuilder()
	.setName('minecraft')
	.setDescription('Link your Minecraft name and choose the picture shown with your chat in Discord.')
	.setContexts(InteractionContextType.Guild);
for (const subcommand of SUBCOMMANDS) {
	data.addSubcommand((builder) => subcommand.build(builder.setName(subcommand.name)));
}

export default {
	data,
	async autocomplete(interaction: AutocompleteInteraction) {
		if (!interaction.inCachedGuild()) {
			await interaction.respond([]);
			return;
		}
		const focused = interaction.options.getFocused(true);
		const typed = String(focused.value);
		await interaction.respond(
			focused.name === 'server'
				? serverChoices(interaction, typed)
				: focused.name === 'name'
					? nameChoices(interaction, typed)
					: [],
		);
	},
	async execute(interaction: ChatInputCommandInteraction) {
		if (!interaction.inCachedGuild()) {
			await replyEphemeral(interaction, 'This command can only be used in a server.');
			return;
		}
		const subcommand = BY_NAME.get(interaction.options.getSubcommand());
		// Only with definitions out of step with Discord's; thrown, so the user hears of it.
		if (!subcommand) throw new Error(`/minecraft has no subcommand ${interaction.options.getSubcommand()}`);
		await subcommand.execute(interaction);
	},
};
