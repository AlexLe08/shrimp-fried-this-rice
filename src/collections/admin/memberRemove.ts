import { confirmFirst } from '../../core/confirm.ts';
import { getObtainedItemIds, isCollectionMember, leaveCollection } from '../storage.ts';
import {
	answer,
	answerClick,
	collectionOption,
	findCollection,
	itemCount,
	memberOption,
	noticeToMember,
	shown,
	unseenBy,
	type AdminSubcommand,
} from './helpers.ts';

// The bot has no Server Members intent, so it isn't told when someone
// leaves the server: they stay in "who needs this" until removed here.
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
			`<@${member.id}>, <@${interaction.user.id}> took you out of ${shown(collection.name)}, with your entries (${itemCount(entries)} obtained). If that was a mistake, \`/collection join\` puts you back, though your entries need adding again.`,
		);
	},
} satisfies AdminSubcommand;
