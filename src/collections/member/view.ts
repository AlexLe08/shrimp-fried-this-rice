import { buildProgressEmbed } from '../embeds.ts';
import { getItems, getObtainedItemIds, isCollectionMember } from '../storage.ts';
import {
	categoryOption,
	collectionOption,
	findCategory,
	findCollection,
	type CollectionSubcommand,
} from './helpers.ts';

export default {
	name: 'view',
	build: (subcommand) =>
		subcommand
			.setDescription('Show what a member has and still needs in a collection (yours by default).')
			.addStringOption(collectionOption)
			.addUserOption((option) => option.setName('member').setDescription('Whose collection (default: yours)'))
			.addStringOption(categoryOption),
	async execute(interaction) {
		const collection = await findCollection(interaction);
		if (!collection) return;
		const category = await findCategory(interaction, collection);
		if (category === null) return;

		const member = interaction.options.getUser('member') ?? interaction.user;
		const embed = buildProgressEmbed({
			collectionName: collection.name,
			memberName: member.displayName,
			joined: isCollectionMember(collection.id, member.id),
			items: getItems(collection.id).filter((item) => category === undefined || item.category === category),
			obtained: getObtainedItemIds(collection.id, member.id),
			category,
		});
		await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
	},
} satisfies CollectionSubcommand;
