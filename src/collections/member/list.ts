import { buildCatalogEmbed } from '../embeds.ts';
import { getItems } from '../storage.ts';
import {
	categoryOption,
	collectionOption,
	findCategory,
	findCollection,
	type CollectionSubcommand,
} from './helpers.ts';

export default {
	name: 'list',
	build: (subcommand) =>
		subcommand
			.setDescription("Show a collection's items by category.")
			.addStringOption(collectionOption)
			.addStringOption(categoryOption),
	async execute(interaction) {
		const collection = await findCollection(interaction);
		if (!collection) return;
		const category = await findCategory(interaction, collection);
		if (category === null) return;

		const embed = buildCatalogEmbed({
			collectionName: collection.name,
			items: getItems(collection.id).filter((item) => category === undefined || item.category === category),
			category,
		});
		await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
	},
} satisfies CollectionSubcommand;
