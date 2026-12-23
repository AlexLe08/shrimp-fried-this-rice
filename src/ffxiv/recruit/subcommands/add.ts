import {
	getRecruitSettings,
	MAX_OPEN_RECRUITS_PER_GUILD,
	MAX_RECRUIT_NAME_LENGTH,
	MAX_RECRUIT_NOTE_LENGTH,
} from '../storage.ts';
import { addTrialMember, type AddRefusal } from '../trialMembers.ts';
import { discordTime, replyEphemeral } from '../../../core/discord.ts';
import { daysOption, followUpsBlockedNotice, shownName, type RecruitSubcommand } from './helpers.ts';

export default {
	name: 'add',
	build: (subcommand) =>
		subcommand
			.setDescription('Record a trial FC member, to be followed up on later.')
			.addStringOption((option) =>
				option
					.setName('name')
					.setDescription('Their in-game name')
					.setRequired(true)
					.setMaxLength(MAX_RECRUIT_NAME_LENGTH),
			)
			.addStringOption((option) =>
				option
					.setName('note')
					.setDescription('A short note for the follow-up (e.g. who invited them)')
					.setMaxLength(MAX_RECRUIT_NOTE_LENGTH),
			)
			.addIntegerOption(
				daysOption('days', "Days until the follow-up (default: the server's, set on the dashboard's FFXIV page)"),
			),
	async execute(interaction) {
		const guildId = interaction.guildId;
		const name = interaction.options.getString('name', true);
		const added = addTrialMember(
			guildId,
			{ name, note: interaction.options.getString('note') ?? '', days: interaction.options.getInteger('days') },
			interaction.user.id,
			Date.now(),
		);
		if (!added.ok) {
			await replyEphemeral(interaction, refusalText(added.refusal, name.trim()));
			return;
		}
		const { recruit } = added;

		const settings = getRecruitSettings(guildId);
		const where = settings ? ` in <#${settings.channel_id}>` : '';
		const blocked = followUpsBlockedNotice(interaction.guildId, settings);
		await replyEphemeral(
			interaction,
			`Added ${shownName(recruit.name)} as a trial member. I'll post a follow-up${where} ${discordTime(recruit.due_at, 'R')}, on ${discordTime(recruit.due_at, 'f')}.` +
				(blocked ? `\n\n${blocked}` : ''),
		);
	},
} satisfies RecruitSubcommand;

function refusalText(refusal: AddRefusal, name: string): string {
	switch (refusal) {
		case 'no-name':
			return 'Give the trial member a name.';
		case 'full':
			return `This server has reached the maximum of ${MAX_OPEN_RECRUITS_PER_GUILD} open trial members. Close some with \`/recruit resolve\` first.`;
		case 'name-taken':
			return `${shownName(name)} is already on the list. \`/recruit edit\` changes their entry.`;
	}
}
