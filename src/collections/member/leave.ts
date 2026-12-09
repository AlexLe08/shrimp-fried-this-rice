import { confirmFirst } from '../../core/confirm.ts';
import { replyEphemeral } from '../../core/discord.ts';
import { getObtainedItemIds, isCollectionMember, leaveCollection } from '../storage.ts';
import { collectionGone, collectionOption, findCollection, type CollectionSubcommand } from './helpers.ts';
import { shown } from '../messages.ts';

export default {
	name: 'leave',
	build: (subcommand) =>
		subcommand.setDescription('Leave a collection, deleting what you marked in it.').addStringOption(collectionOption),
	async execute(interaction) {
		const collection = await findCollection(interaction);
		if (!collection) return;
		const userId = interaction.user.id;
		const name = shown(collection.name);
		if (!isCollectionMember(collection.id, userId)) {
			await replyEphemeral(interaction, `You're not in ${name}.`);
			return;
		}

		const marked = getObtainedItemIds(collection.id, userId).size;
		const clicked = await confirmFirst(interaction, {
			prompt: `Leave ${name}? The ${marked} item${marked === 1 ? '' : 's'} you marked as obtained in it will be deleted.`,
			confirmLabel: 'Leave',
		});
		if (!clicked) return;

		// Checked again: the collection can be deleted, or the member removed
		// by a moderator, while the question waits for an answer.
		const left = leaveCollection(interaction.guildId, collection.id, userId);
		let content: string;
		if (left === undefined) content = collectionGone(collection);
		else if (left) content = `You left ${name}, and what you marked in it was deleted.`;
		else content = `You're no longer in ${name}: nothing to delete.`;
		await clicked.update({ content, components: [] });
	},
} satisfies CollectionSubcommand;
