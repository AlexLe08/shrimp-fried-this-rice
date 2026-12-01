import { replyEphemeral } from '../../core/discord.ts';
import { runningHelperHub } from '../../dashboard/server.ts';
import { queueLinkChanged } from '../linkedPictures.ts';
import { getBridge, getMemberLinks, playerNameKey, setLinkPicture, type LinkPicture } from '../storage.ts';
import { bold, findBridge, replyNoSuchServer, serverOption, type MinecraftSubcommand } from './helpers.ts';

// As My Minecraft accounts names them, without its previews.
const CHOICES: { name: string; value: LinkPicture; shown: string }[] = [
	{ name: 'My Discord picture in this server', value: 'discord', shown: 'your Discord picture in this server' },
	{ name: "My skin's face", value: 'skin', shown: "your skin's face" },
	{ name: 'A generated picture', value: 'generated', shown: 'a generated picture' },
	{ name: "The Minecraft server's choice", value: 'default', shown: "the Minecraft server's choice" },
];

// The picture My Minecraft accounts chooses, for when the dashboard can't be
// reached (the plan's A8, the owner's call of 2026-11-22).
export default {
	name: 'avatar',
	build: (subcommand) =>
		subcommand
			.setDescription('Choose the picture shown with your Minecraft chat in Discord')
			.addStringOption((option) =>
				option
					.setName('choice')
					.setDescription('The picture')
					.setRequired(true)
					.addChoices(CHOICES.map(({ name, value }) => ({ name, value }))),
			)
			.addStringOption((option) =>
				option
					.setName('name')
					.setDescription('Your linked Minecraft name (needed only if you have several)')
					.setMaxLength(16)
					.setAutocomplete(true),
			)
			.addStringOption(serverOption('Its Minecraft server (needed only if you linked the name on several)')),
	async execute(interaction) {
		const choice = CHOICES.find(({ value }) => value === interaction.options.getString('choice', true));
		// Only with definitions out of step with Discord's; thrown, so the user hears of it.
		if (!choice) throw new Error(`/minecraft avatar has no choice ${interaction.options.getString('choice')}`);
		const nameValue = interaction.options.getString('name');
		const serverValue = interaction.options.getString('server');
		let links = getMemberLinks(interaction.guildId, interaction.user.id);
		if (links.length === 0) {
			await replyEphemeral(
				interaction,
				"You haven't linked a Minecraft name in this server. Run `/minecraft link` first.",
			);
			return;
		}
		let serverName: string | undefined;
		if (serverValue !== null) {
			const bridge = findBridge(interaction.guildId, serverValue);
			if (!bridge) return replyNoSuchServer(interaction, serverValue);
			serverName = bridge.server_name;
			links = links.filter((link) => link.bridge_id === bridge.id);
		}
		if (nameValue !== null) {
			const key = playerNameKey(nameValue.trim());
			links = links.filter((link) => link.name_key === key);
		}
		if (links.length === 0) {
			const what = nameValue !== null ? bold(nameValue.trim()) : 'a Minecraft name';
			const where = serverName !== undefined ? ` on ${bold(serverName)}` : '';
			await replyEphemeral(
				interaction,
				`You haven't linked ${what}${where}. \`name:\` lists the names you've linked; \`/minecraft link\` links another.`,
			);
			return;
		}
		if (links.length > 1) {
			// The same name on several servers needs a server; otherwise a name.
			const oneName = links.every((link) => link.name_key === links[0]!.name_key);
			await replyEphemeral(
				interaction,
				oneName
					? `You've linked ${bold(links[0]!.name)} on several Minecraft servers: choose one with \`server:\`.`
					: "You've linked several Minecraft names: choose one with `name:`.",
			);
			return;
		}
		const link = links[0]!;
		// Only their own link: someone else's to the name was filtered out above,
		// and this checks it again in case it changed hands meanwhile.
		if (!setLinkPicture(link.bridge_id, link.name, interaction.user.id, choice.value)) {
			await replyEphemeral(interaction, 'That link is gone. Run `/minecraft link` to link the name again.');
			return;
		}
		const hub = runningHelperHub();
		// A connected helper asks for the picture again, so it applies while they're on.
		if (hub) queueLinkChanged(hub, link.bridge_id, link.name);
		const linkServer = getBridge(link.bridge_id)?.server_name;
		await replyEphemeral(
			interaction,
			`Your Minecraft chat as ${bold(link.name)}${linkServer ? ` on ${bold(linkServer)}` : ''} now shows ${choice.shown} in Discord.`,
		);
	},
} satisfies MinecraftSubcommand;
