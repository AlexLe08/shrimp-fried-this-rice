import { isCollectionMember, markObtained } from '../storage.ts';
import {
	answer,
	findItem,
	findMember,
	itemOption,
	memberOption,
	noticeToMember,
	shownItem,
	unseenBy,
	type AdminSubcommand,
} from './helpers.ts';
import { shown } from '../messages.ts';

export default {
	group: 'entry',
	name: 'add',
	build: (subcommand) =>
		subcommand
			.setDescription('Mark an item as obtained for a member, recording you as who changed it.')
			.addUserOption(memberOption('The member who has it'))
			.addStringOption(itemOption),
	async execute(interaction) {
		const member = await findMember(interaction);
		if (!member) return;
		const unseen = unseenBy(interaction, member);
		if (unseen) {
			await answer(interaction, unseen);
			return;
		}
		const item = await findItem(interaction);
		if (!item) return;
		const joins = !isCollectionMember(item.collection_id, member.id);
		const changed = markObtained(interaction.guildId, item.id, member.id, interaction.user.id, Date.now());
		if (!changed) {
			await answer(
				interaction,
				changed === undefined
					? `${shownItem(item)} was removed meanwhile.`
					: `<@${member.id}> already has ${shownItem(item)}.`,
			);
			return;
		}
		const joined = joins
			? ` That added you to ${shown(item.collection_name)}: \`/collection leave\` takes you out.`
			: '';
		await noticeToMember(
			interaction,
			'reply',
			member.id,
			`<@${member.id}>, <@${interaction.user.id}> marked ${shownItem(item)} as obtained for you. If you don't have it, \`/collection remove\` undoes it.${joined}`,
		);
	},
} satisfies AdminSubcommand;
