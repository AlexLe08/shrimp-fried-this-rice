import { markMissing } from '../storage.ts';
import { answer, findItem, findMember, itemOption, memberOption, shownItem, type AdminSubcommand } from './helpers.ts';

export default {
	group: 'entry',
	name: 'remove',
	build: (subcommand) =>
		subcommand
			.setDescription('Mark an item as not obtained for a member: undoes a mistaken entry.')
			.addUserOption(memberOption("The member who doesn't have it"))
			.addStringOption(itemOption),
	async execute(interaction) {
		const member = await findMember(interaction);
		if (!member) return;
		const item = await findItem(interaction);
		if (!item) return;
		// An entry records who added it; one removed leaves no row to record
		// the moderator in, as a member's own removal doesn't either.
		const changed = markMissing(interaction.guildId, item.id, member.id, Date.now());
		await answer(
			interaction,
			changed === undefined
				? `${shownItem(item)} was removed meanwhile.`
				: changed
					? `Marked ${shownItem(item)} as not obtained for <@${member.id}>.`
					: `<@${member.id}> already didn't have ${shownItem(item)}.`,
		);
	},
} satisfies AdminSubcommand;
