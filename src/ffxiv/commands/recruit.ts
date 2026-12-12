import {
	SlashCommandBuilder,
	PermissionFlagsBits,
	InteractionContextType,
	type AutocompleteInteraction,
	type ChatInputCommandInteraction,
} from 'discord.js';
import { getOpenRecruits, DAY_MS, type Recruit } from '../recruit/storage.ts';
import { MAX_CHOICE_NAME, fitTo, rankChoices, replyEphemeral } from '../../core/discord.ts';
import { tiersOf } from '../../settings/tiers.ts';
import type { RecruitSubcommand } from '../recruit/subcommands/helpers.ts';
import add from '../recruit/subcommands/add.ts';
import list from '../recruit/subcommands/list.ts';
import edit from '../recruit/subcommands/edit.ts';
import resolve from '../recruit/subcommands/resolve.ts';
import snooze from '../recruit/subcommands/snooze.ts';
import remove from '../recruit/subcommands/remove.ts';
import config from '../recruit/subcommands/config.ts';

// Discord lists subcommands in the order they're registered.
const SUBCOMMANDS: RecruitSubcommand[] = [add, list, edit, resolve, snooze, remove, config];
const BY_NAME = new Map(SUBCOMMANDS.map((subcommand) => [subcommand.name, subcommand]));

// Plain text, as a choice can't show a Discord timestamp.
function dueLabel(recruit: Recruit, now: number): string {
	if (recruit.status === 'reminded') return 'followed up';
	if (recruit.due_at <= now) return 'overdue';
	const days = Math.ceil((recruit.due_at - now) / DAY_MS);
	return `due in ${days} day${days === 1 ? '' : 's'}`;
}

function nameChoices(recruits: Recruit[], typed: string, now: number): { name: string; value: string }[] {
	return rankChoices(recruits, typed, (r) => r.name_key).map((r) => ({
		name: fitTo(`${r.name} · ${dueLabel(r, now)}`, MAX_CHOICE_NAME),
		value: r.name,
	}));
}

// Manage Server by default: notes about people are for moderators. A server
// can grant /recruit to a moderator role in Server Settings → Integrations.
// Discord's gate only decides who sees the command; the server's moderator
// tier decides who may use it, as on the FFXIV page (decision 0030).
const REFUSAL =
	"Following up on trial members is for this server's moderators and admins: the owner, Administrators, and members with a moderator or admin role chosen on the dashboard's server settings page.";

const data = new SlashCommandBuilder()
	.setName('recruit')
	.setDescription('Track trial Free Company members and follow up on them.')
	.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
	.setContexts(InteractionContextType.Guild);
for (const subcommand of SUBCOMMANDS) {
	data.addSubcommand((builder) => subcommand.build(builder.setName(subcommand.name)));
}

export default {
	data,
	async autocomplete(interaction: AutocompleteInteraction) {
		// Trial members' names are notes about people, so not even offered to someone the tier refuses.
		if (!interaction.inCachedGuild() || !tiersOf(interaction.guild, interaction.member).moderator) {
			await interaction.respond([]);
			return;
		}
		await interaction.respond(
			nameChoices(getOpenRecruits(interaction.guildId), interaction.options.getFocused(), Date.now()),
		);
	},
	async execute(interaction: ChatInputCommandInteraction) {
		if (!interaction.inCachedGuild()) {
			await replyEphemeral(interaction, 'This command can only be used in a server.');
			return;
		}
		// The member comes with the interaction, roles and permissions current, so no fetch.
		if (!tiersOf(interaction.guild, interaction.member).moderator) {
			await replyEphemeral(interaction, REFUSAL);
			return;
		}
		await BY_NAME.get(interaction.options.getSubcommand())?.execute(interaction);
	},
};
