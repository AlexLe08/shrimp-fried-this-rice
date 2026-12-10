import { confirmFirst } from '../../core/confirm.ts';
import { getObtainedItemIds, isCollectionMember, leaveCollection } from '../storage.ts';
import {
	answer,
	answerClick,
	collectionOption,
	findCollection,
	memberOption,
	noticeToMember,
	unseenBy,
	type AdminSubcommand,
} from './helpers.ts';
import { itemCount, memberRemovedNotice, shown } from '../messages.ts';

// Nothing acts on someone leaving the server (the bot hears of it, decision
// 0027, but collections keep their members): they stay in "who needs this"
// until removed here.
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
		// Someone who left the server has no one to tell, and can see no
		// channel, so the rule would keep their entries for good (decision
		// 0023's one exception). Checked before asking, so a refusal leaves
		// nothing behind.
		const inServer = interaction.options.getMember('member') !== null;
		const unseen = inServer ? unseenBy(interaction, member) : null;
		if (unseen) {
			await answer(interaction, unseen);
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
		if (!left || !inServer) return;
		// The confirmation is private, so the notice is a message of its own.
		await noticeToMember(
			clicked,
			'followUp',
			member.id,
			memberRemovedNotice({
				memberId: member.id,
				moderatorId: interaction.user.id,
				collectionName: collection.name,
				entries,
				onDashboard: false,
			}),
		);
	},
} satisfies AdminSubcommand;
