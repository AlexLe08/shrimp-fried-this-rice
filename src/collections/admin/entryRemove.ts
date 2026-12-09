import { isCollectionMember, markMissing } from '../storage.ts';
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
	name: 'remove',
	build: (subcommand) =>
		subcommand
			.setDescription('Mark an item as not obtained for a member: undoes a mistaken entry.')
			.addUserOption(memberOption("The member who doesn't have it"))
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
		// `markMissing` joins whoever it records, as a member's own
		// `/collection remove` takes part. Here that would be a row written
		// with nothing to tell them of (decision 0023).
		if (!isCollectionMember(item.collection_id, member.id)) {
			await answer(interaction, `<@${member.id}> isn't in ${shown(item.collection_name)}: nothing to undo.`);
			return;
		}
		// An entry records who added it; one removed leaves no row to record
		// the moderator in, as a member's own removal doesn't either.
		const changed = markMissing(interaction.guildId, item.id, member.id, Date.now());
		if (!changed) {
			await answer(
				interaction,
				changed === undefined
					? `${shownItem(item)} was removed meanwhile.`
					: `<@${member.id}> already didn't have ${shownItem(item)}.`,
			);
			return;
		}
		await noticeToMember(
			interaction,
			'reply',
			member.id,
			`<@${member.id}>, <@${interaction.user.id}> marked ${shownItem(item)} as not obtained for you. If you have it, \`/collection add\` marks it again.`,
		);
	},
} satisfies AdminSubcommand;
