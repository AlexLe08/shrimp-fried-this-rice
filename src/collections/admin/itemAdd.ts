import { addItem, MAX_ITEM_NAME_LENGTH, MAX_ITEMS_PER_COLLECTION } from '../storage.ts';
import {
	answer,
	categoryOption,
	collectionOption,
	findCollection,
	nameOption,
	type AdminSubcommand,
} from './helpers.ts';
import { shown } from '../messages.ts';

export default {
	group: 'item',
	name: 'add',
	build: (subcommand) =>
		subcommand
			.setDescription('Add an item to a collection.')
			.addStringOption(collectionOption({ required: true }))
			.addStringOption(nameOption("The item's name", MAX_ITEM_NAME_LENGTH, { required: true }))
			.addStringOption(categoryOption('Its category: pick one or type a new one (default: Other)')),
	async execute(interaction) {
		const collection = await findCollection(interaction);
		if (!collection) return;
		const name = interaction.options.getString('name', true);
		const result = addItem(interaction.guildId, collection.id, {
			name,
			category: interaction.options.getString('category') ?? '',
		});
		if (result.ok) {
			await answer(
				interaction,
				`Added ${shown(result.value.name)} to ${shown(collection.name)}, under ${shown(result.value.category)}.`,
			);
			return;
		}
		const reasons = {
			not_found: `${shown(collection.name)} was deleted meanwhile.`,
			invalid: `An item's name needs 1 to ${MAX_ITEM_NAME_LENGTH} characters.`,
			duplicate: `${shown(collection.name)} already has an item named ${shown(name.trim())}.`,
			limit: `${shown(collection.name)} already has ${MAX_ITEMS_PER_COLLECTION} items, the most it can hold.`,
		};
		await answer(interaction, reasons[result.error]);
	},
} satisfies AdminSubcommand;
