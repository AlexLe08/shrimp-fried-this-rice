import { confirmFirst } from '../../core/confirm.ts';
import { deleteCollection, getItemCount } from '../storage.ts';
import { answerClick, collectionOption, findCollection, type AdminSubcommand } from './helpers.ts';
import { itemCount, shown } from '../messages.ts';

export default {
	name: 'delete',
	build: (subcommand) =>
		subcommand
			.setDescription("Delete a collection with its items and everyone's entries.")
			.addStringOption(collectionOption({ required: true })),
	async execute(interaction) {
		const collection = await findCollection(interaction);
		if (!collection) return;
		const clicked = await confirmFirst(interaction, {
			prompt: `Delete ${shown(collection.name)} with its ${itemCount(getItemCount(collection.id))} and everyone's entries? This can't be undone.`,
			confirmLabel: 'Delete',
		});
		if (!clicked) return;
		// Another moderator may have deleted it while this one was being asked.
		const deleted = deleteCollection(interaction.guildId, collection.id);
		await answerClick(
			clicked,
			deleted ? `Deleted ${shown(collection.name)}.` : `${shown(collection.name)} was already deleted.`,
		);
	},
} satisfies AdminSubcommand;
