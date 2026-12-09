import { createCollection, MAX_COLLECTION_NAME_LENGTH, MAX_COLLECTIONS_PER_GUILD } from '../storage.ts';
import { answer, nameOption, type AdminSubcommand } from './helpers.ts';
import { shown } from '../messages.ts';

export default {
	name: 'create',
	build: (subcommand) =>
		subcommand
			.setDescription('Create a collection, such as FF14 Mounts.')
			.addStringOption(nameOption("The collection's name", MAX_COLLECTION_NAME_LENGTH, { required: true })),
	async execute(interaction) {
		const name = interaction.options.getString('name', true);
		const result = createCollection(interaction.guildId, name, Date.now());
		if (result.ok) {
			await answer(
				interaction,
				`Created ${shown(result.value.name)}. Add its items with \`/collectionadmin item add\`, or many at once with \`/collectionadmin item import\`.`,
			);
			return;
		}
		const reasons = {
			invalid: `A collection's name needs 1 to ${MAX_COLLECTION_NAME_LENGTH} characters.`,
			duplicate: `This server already has a collection named ${shown(name.trim())}.`,
			limit: `This server already has ${MAX_COLLECTIONS_PER_GUILD} collections, the most it can hold. Delete one with \`/collectionadmin delete\` first.`,
		};
		await answer(interaction, reasons[result.error]);
	},
} satisfies AdminSubcommand;
