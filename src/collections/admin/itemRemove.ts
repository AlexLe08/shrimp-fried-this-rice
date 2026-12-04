import { confirmFirst } from '../../core/confirm.ts';
import { deleteItem } from '../storage.ts';
import { answerClick, findItem, itemOption, shownItem, type AdminSubcommand } from './helpers.ts';

export default {
	group: 'item',
	name: 'remove',
	build: (subcommand) =>
		subcommand.setDescription("Remove an item and everyone's entry for it.").addStringOption(itemOption),
	async execute(interaction) {
		const item = await findItem(interaction);
		if (!item) return;
		const clicked = await confirmFirst(interaction, {
			prompt: `Remove ${shownItem(item)} with everyone's entry for it? This can't be undone.`,
			confirmLabel: 'Remove',
		});
		if (!clicked) return;
		// Another moderator may have removed it while this one was being asked.
		const removed = deleteItem(interaction.guildId, item.id);
		await answerClick(clicked, removed ? `Removed ${shownItem(item)}.` : `${shownItem(item)} was already removed.`);
	},
} satisfies AdminSubcommand;
