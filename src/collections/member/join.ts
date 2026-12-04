import { replyEphemeral } from '../../core/discord.ts';
import { joinCollection } from '../storage.ts';
import { collectionGone, collectionOption, findCollection, shownName, type CollectionSubcommand } from './helpers.ts';

export default {
	name: 'join',
	build: (subcommand) =>
		subcommand
			.setDescription("Join a collection with nothing obtained, so you're listed as needing its items.")
			.addStringOption(collectionOption),
	async execute(interaction) {
		const collection = await findCollection(interaction);
		if (!collection) return;

		const joined = joinCollection(interaction.guildId, collection.id, interaction.user.id, Date.now());
		let reply: string;
		if (joined === undefined) reply = collectionGone(collection);
		else if (joined) reply = `You joined ${shownName(collection.name)}. Mark what you have with \`/collection add\`.`;
		else reply = `You're already in ${shownName(collection.name)}.`;
		await replyEphemeral(interaction, reply);
	},
} satisfies CollectionSubcommand;
