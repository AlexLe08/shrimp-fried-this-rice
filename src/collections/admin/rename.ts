import { MAX_COLLECTION_NAME_LENGTH, renameCollection } from '../storage.ts';
import { answer, collectionOption, findCollection, nameOption, type AdminSubcommand } from './helpers.ts';
import { shown } from '../messages.ts';

export default {
	name: 'rename',
	build: (subcommand) =>
		subcommand
			.setDescription('Rename a collection.')
			.addStringOption(collectionOption({ required: true }))
			.addStringOption(nameOption('Its new name', MAX_COLLECTION_NAME_LENGTH, { required: true })),
	async execute(interaction) {
		const collection = await findCollection(interaction);
		if (!collection) return;
		const name = interaction.options.getString('name', true);
		const result = renameCollection(interaction.guildId, collection.id, name);
		if (result.ok) {
			await answer(interaction, `Renamed ${shown(collection.name)} to ${shown(result.value.name)}.`);
			return;
		}
		const reasons = {
			not_found: `${shown(collection.name)} was deleted meanwhile.`,
			invalid: `A collection's name needs 1 to ${MAX_COLLECTION_NAME_LENGTH} characters.`,
			duplicate: `This server already has a collection named ${shown(name.trim())}.`,
		};
		await answer(interaction, reasons[result.error]);
	},
} satisfies AdminSubcommand;
