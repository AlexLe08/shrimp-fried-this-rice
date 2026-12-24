import { removeTrialMember } from '../trialMembers.ts';
import { replyEphemeral } from '../../../core/discord.ts';
import { findRecruit, nameOption, replyNotOpen, shownName, type RecruitSubcommand } from './helpers.ts';

export default {
	name: 'remove',
	build: (subcommand) =>
		subcommand
			.setDescription('Delete a trial member added by mistake (use resolve for one who was promoted or left).')
			.addStringOption(nameOption),
	async execute(interaction) {
		const recruit = await findRecruit(interaction);
		if (!recruit) return;

		if (!removeTrialMember(interaction.guildId, recruit.id).ok) {
			await replyNotOpen(interaction, recruit.name);
			return;
		}
		await replyEphemeral(interaction, `Removed ${shownName(recruit.name)}.`);
	},
} satisfies RecruitSubcommand;
