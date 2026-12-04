import { markObtained } from '../storage.ts';
import { answer, findItem, findMember, itemOption, memberOption, shownItem, type AdminSubcommand } from './helpers.ts';

export default {
	group: 'entry',
	name: 'add',
	build: (subcommand) =>
		subcommand
			.setDescription('Mark an item as obtained for a member, recording you as who changed it.')
			.addUserOption(memberOption('The member who has it'))
			.addStringOption(itemOption),
	async execute(interaction) {
		const member = await findMember(interaction);
		if (!member) return;
		const item = await findItem(interaction);
		if (!item) return;
		const changed = markObtained(interaction.guildId, item.id, member.id, interaction.user.id, Date.now());
		await answer(
			interaction,
			changed === undefined
				? `${shownItem(item)} was removed meanwhile.`
				: changed
					? `Marked ${shownItem(item)} as obtained for <@${member.id}>.`
					: `<@${member.id}> already has ${shownItem(item)}.`,
		);
	},
} satisfies AdminSubcommand;
