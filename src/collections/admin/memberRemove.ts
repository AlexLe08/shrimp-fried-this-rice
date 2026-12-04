import { confirmFirst } from '../../core/confirm.ts';
import { getObtainedItemIds, isCollectionMember, leaveCollection } from '../storage.ts';
import {
	answer,
	answerClick,
	collectionOption,
	findCollection,
	itemCount,
	memberOption,
	shown,
	type AdminSubcommand,
} from './helpers.ts';

// The bot has no Server Members intent, so it isn't told when someone
// leaves the server: they stay in "who needs this" until removed here.
export default {
	group: 'member',
	name: 'remove',
	build: (subcommand) =>
		subcommand
			.setDescription('Take a member out of a collection with their entries, such as someone who left the server.')
			.addUserOption(memberOption('The member to take out'))
			.addStringOption(collectionOption({ required: false })),
	async execute(interaction) {
		// Not refused for a bot, unlike the entries: none can be in a
		// collection, so it's simply told it isn't.
		const member = interaction.options.getUser('member', true);
		const collection = await findCollection(interaction);
		if (!collection) return;
		if (!isCollectionMember(collection.id, member.id)) {
			await answer(interaction, `<@${member.id}> isn't in ${shown(collection.name)}.`);
			return;
		}
		const entries = getObtainedItemIds(collection.id, member.id).size;
		const clicked = await confirmFirst(interaction, {
			prompt: `Take <@${member.id}> out of ${shown(collection.name)}, with their entries (${itemCount(entries)} obtained)? This can't be undone.`,
			confirmLabel: 'Take out',
		});
		if (!clicked) return;
		const left = leaveCollection(interaction.guildId, collection.id, member.id);
		await answerClick(
			clicked,
			left === undefined
				? `${shown(collection.name)} was deleted meanwhile.`
				: left
					? `Took <@${member.id}> out of ${shown(collection.name)}.`
					: `<@${member.id}> was already out of ${shown(collection.name)}.`,
		);
	},
} satisfies AdminSubcommand;
