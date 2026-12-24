import { snoozeTrialMember } from '../trialMembers.ts';
import { discordTime, replyEphemeral } from '../../../core/discord.ts';
import {
	daysOption,
	findRecruit,
	nameOption,
	replyNotOpen,
	shownName,
	withBlockedNotice,
	type RecruitSubcommand,
} from './helpers.ts';

export default {
	name: 'snooze',
	build: (subcommand) =>
		subcommand
			.setDescription('Ask again about a trial member later, counted from now.')
			.addStringOption(nameOption)
			.addIntegerOption(daysOption('days', 'Days from now until the next follow-up', { required: true })),
	async execute(interaction) {
		const days = interaction.options.getInteger('days', true);
		const recruit = await findRecruit(interaction);
		if (!recruit) return;

		const snoozed = snoozeTrialMember(interaction.guildId, recruit.id, days, Date.now());
		if (!snoozed.ok) {
			await replyNotOpen(interaction, recruit.name);
			return;
		}
		const updated = snoozed.recruit;
		await replyEphemeral(
			interaction,
			withBlockedNotice(
				interaction.guildId,
				`I'll follow up on ${shownName(updated.name)} again ${discordTime(updated.due_at, 'R')}, on ${discordTime(updated.due_at, 'f')}.`,
			),
		);
	},
} satisfies RecruitSubcommand;
