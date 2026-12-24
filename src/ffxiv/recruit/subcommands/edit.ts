import { MAX_RECRUIT_NAME_LENGTH, MAX_RECRUIT_NOTE_LENGTH } from '../storage.ts';
import { editTrialMember } from '../trialMembers.ts';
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
	name: 'edit',
	build: (subcommand) =>
		subcommand
			.setDescription("Change a trial member's note, name or follow-up date.")
			.addStringOption(nameOption)
			.addStringOption((option) =>
				option.setName('note').setDescription('A new note').setMaxLength(MAX_RECRUIT_NOTE_LENGTH),
			)
			.addStringOption((option) =>
				option.setName('new_name').setDescription('Their corrected in-game name').setMaxLength(MAX_RECRUIT_NAME_LENGTH),
			)
			.addIntegerOption(daysOption('days', 'Follow up this many days after they were added')),
	async execute(interaction) {
		const note = interaction.options.getString('note')?.trim();
		const newName = interaction.options.getString('new_name')?.trim();
		const days = interaction.options.getInteger('days');
		if (note === undefined && !newName && days === null) {
			await replyEphemeral(interaction, 'Nothing to change: give a `note`, `new_name` or `days`.');
			return;
		}

		const recruit = await findRecruit(interaction);
		if (!recruit) return;

		const edited = editTrialMember(interaction.guildId, recruit.id, {
			...(note === undefined ? {} : { note }),
			...(newName ? { name: newName } : {}),
			...(days === null ? {} : { days }),
		});
		if (!edited.ok) {
			if (edited.refusal === 'name-taken' && newName) {
				await replyEphemeral(interaction, `${shownName(newName)} is already on the list.`);
			} else {
				await replyNotOpen(interaction, recruit.name);
			}
			return;
		}
		const updated = edited.recruit;

		const changes: string[] = [];
		if (newName) changes.push(`renamed from ${shownName(recruit.name)}`);
		if (note !== undefined) changes.push(note ? 'note updated' : 'note cleared');
		if (days !== null) {
			changes.push(
				updated.due_at <= Date.now()
					? 'follow-up due now'
					: `follow-up ${discordTime(updated.due_at, 'R')}, on ${discordTime(updated.due_at, 'f')}`,
			);
		}
		const reply = `Updated ${shownName(updated.name)}: ${changes.join('; ')}.`;
		await replyEphemeral(interaction, days === null ? reply : withBlockedNotice(interaction.guildId, reply));
	},
} satisfies RecruitSubcommand;
