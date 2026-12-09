import { MAX_ITEM_NAME_LENGTH, updateItem } from '../storage.ts';
import {
	answer,
	categoryOption,
	findItem,
	itemOption,
	nameOption,
	shownItem,
	type AdminSubcommand,
} from './helpers.ts';
import { shown } from '../messages.ts';

export default {
	group: 'item',
	name: 'edit',
	build: (subcommand) =>
		subcommand
			.setDescription("Rename an item or move it to another category, keeping everyone's entries.")
			.addStringOption(itemOption)
			.addStringOption(nameOption('Its new name', MAX_ITEM_NAME_LENGTH, { required: false }))
			.addStringOption(categoryOption('Its new category: pick one or type a new one')),
	async execute(interaction) {
		const name = interaction.options.getString('name');
		const category = interaction.options.getString('category');
		if (name === null && category === null) {
			await answer(interaction, 'Nothing to change: give a `name` or a `category`.');
			return;
		}
		const item = await findItem(interaction);
		if (!item) return;
		const result = updateItem(interaction.guildId, item.id, {
			...(name === null ? {} : { name }),
			...(category === null ? {} : { category }),
		});
		if (!result.ok) {
			const reasons = {
				not_found: `${shownItem(item)} was removed meanwhile.`,
				invalid: `An item's name needs 1 to ${MAX_ITEM_NAME_LENGTH} characters.`,
				duplicate: `${shown(item.collection_name)} already has an item named ${shown(name?.trim() ?? '')}.`,
			};
			await answer(interaction, reasons[result.error]);
			return;
		}
		const updated = result.value;
		const changes: string[] = [];
		if (updated.name !== item.name) changes.push(`renamed from ${shown(item.name)}`);
		if (updated.category !== item.category) {
			changes.push(`moved from ${shown(item.category)} to ${shown(updated.category)}`);
		}
		await answer(
			interaction,
			changes.length > 0
				? `Updated ${shownItem(updated)}: ${changes.join('; ')}.`
				: `${shownItem(updated)} already has that name and category.`,
		);
	},
} satisfies AdminSubcommand;
