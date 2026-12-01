import { discordTime, replyEphemeral } from '../../core/discord.ts';
import { runningLinking } from '../../dashboard/server.ts';
import { isPlayerName } from '../bridge/settings.ts';
import { LINK_CODE_TTL_MS } from '../linking.ts';
import { getGuildBridges } from '../storage.ts';
import { bold, findBridge, replyNoSuchServer, serverOption, type MinecraftSubcommand } from './helpers.ts';

// The same code My Minecraft accounts gives, for when the dashboard can't be
// reached (the plan's A8, the owner's call of 2026-11-22).
export default {
	name: 'link',
	build: (subcommand) =>
		subcommand
			.setDescription('Get a code to type in Minecraft chat, linking your Minecraft name to you')
			.addStringOption((option) =>
				option.setName('name').setDescription('Your Minecraft name').setRequired(true).setMinLength(1).setMaxLength(16),
			)
			.addStringOption(serverOption('The Minecraft server to link on (needed only if there are several)')),
	async execute(interaction) {
		const name = interaction.options.getString('name', true).trim();
		const serverValue = interaction.options.getString('server');
		const bridges = getGuildBridges(interaction.guildId);
		if (bridges.length === 0) {
			await replyEphemeral(interaction, 'This server has no Minecraft server to link to yet.');
			return;
		}
		let bridge = bridges.length === 1 && serverValue === null ? bridges[0] : undefined;
		if (serverValue !== null) {
			bridge = findBridge(interaction.guildId, serverValue);
			if (!bridge) return replyNoSuchServer(interaction, serverValue);
		}
		if (!bridge) {
			await replyEphemeral(interaction, 'This server has several Minecraft servers: choose one with `server:`.');
			return;
		}
		if (!isPlayerName(name)) {
			await replyEphemeral(interaction, 'A Minecraft name is 1 to 16 letters A to Z, digits or underscores.');
			return;
		}
		// Off with the dashboard's server, which is also where helpers report
		// `!link` lines: a code given then could never be typed.
		const linking = runningLinking();
		if (!linking) {
			await replyEphemeral(interaction, "Linking isn't available right now. Please try again later.");
			return;
		}
		const wait = linking.linkCodeRequests.take(interaction.user.id);
		if (wait > 0) {
			await replyEphemeral(
				interaction,
				`You've asked for several codes in the last few minutes. Try again ${discordTime(Date.now() + wait, 'R')}.`,
			);
			return;
		}
		const code = linking.linkCodes.issue(bridge.id, name, interaction.user.id);
		await replyEphemeral(
			interaction,
			`Type \`!link ${code}\` in chat on ${bold(bridge.server_name)}, logged in as ${bold(name)}, within ${
				LINK_CODE_TTL_MS / 60_000
			} minutes. It works once; if it runs out, run \`/minecraft link\` again. The server must be in online mode.`,
		);
	},
} satisfies MinecraftSubcommand;
