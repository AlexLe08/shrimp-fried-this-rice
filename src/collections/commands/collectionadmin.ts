import {
	SlashCommandBuilder,
	PermissionFlagsBits,
	InteractionContextType,
	type AutocompleteInteraction,
	type ChatInputCommandInteraction,
} from 'discord.js';
import { replyEphemeral } from '../../core/discord.ts';
import { categoryChoices, collectionChoices, itemChoices, resolveItem, type Choice } from '../lookup.ts';
import { GROUPS, type AdminSubcommand } from '../admin/helpers.ts';
import { tiersOf } from '../../settings/tiers.ts';
import create from '../admin/create.ts';
import rename from '../admin/rename.ts';
import deleteCollection from '../admin/delete.ts';
import exportCollection from '../admin/export.ts';
import itemAdd from '../admin/itemAdd.ts';
import itemEdit from '../admin/itemEdit.ts';
import itemRemove from '../admin/itemRemove.ts';
import itemImport from '../admin/itemImport.ts';
import entryAdd from '../admin/entryAdd.ts';
import entryRemove from '../admin/entryRemove.ts';
import memberRemove from '../admin/memberRemove.ts';

// Discord lists subcommands and groups in the order they're registered; a
// group comes where its first subcommand is.
const SUBCOMMANDS: AdminSubcommand[] = [
	create,
	rename,
	deleteCollection,
	exportCollection,
	itemAdd,
	itemEdit,
	itemRemove,
	itemImport,
	entryAdd,
	entryRemove,
	memberRemove,
];

// Decision 0025: a member's entries and their place in a collection are the
// moderators' (admins included), everything else, the catalog, the admins'.
// Discord's own gate (Manage Server by default, or whom Integrations allows)
// still decides who sees the command; this decides what they may do with it,
// so a role granted the command for entries can't change the catalog.
const tierFor = (subcommand: AdminSubcommand) =>
	subcommand.group === 'entry' || subcommand.group === 'member' ? 'moderator' : 'admin';

const TIER_REFUSAL = {
	admin:
		"Managing this server's collections (creating, renaming, deleting, exporting, and their items) is for its admins: the owner, Administrators, and members with an admin role chosen on the dashboard's server settings page.",
	moderator:
		"Changing members' entries is for this server's moderators and admins: the owner, Administrators, and members with a moderator or admin role chosen on the dashboard's server settings page.",
} as const;

const routeKey = (group: string | null | undefined, name: string) => `${group ?? ''} ${name}`;
const BY_ROUTE = new Map(SUBCOMMANDS.map((subcommand) => [routeKey(subcommand.group, subcommand.name), subcommand]));

// Manage Server by default: it changes the server's collections and other
// members' entries. A server can grant /collectionadmin to a moderator role
// in Server Settings → Integrations.
const data = new SlashCommandBuilder()
	.setName('collectionadmin')
	.setDescription("Manage this server's collections, their items and members' entries.")
	.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
	.setContexts(InteractionContextType.Guild);
for (const [index, subcommand] of SUBCOMMANDS.entries()) {
	const { group } = subcommand;
	if (!group) {
		data.addSubcommand((builder) => subcommand.build(builder.setName(subcommand.name)));
	} else if (SUBCOMMANDS.findIndex((other) => other.group === group) === index) {
		data.addSubcommandGroup((builder) => {
			builder.setName(group).setDescription(GROUPS[group]);
			for (const member of SUBCOMMANDS.filter((other) => other.group === group)) {
				builder.addSubcommand((sub) => member.build(sub.setName(member.name)));
			}
			return builder;
		});
	}
}

// `item edit` offers the categories of the item's collection; `item add`
// those of the collection in its `collection` option.
function categoryChoicesFor(interaction: AutocompleteInteraction<'cached'>, typed: string): Choice[] {
	if (interaction.options.getSubcommand() !== 'edit') {
		return categoryChoices(interaction.guildId, interaction.options.getString('collection'), typed);
	}
	const lookup = resolveItem(interaction.guildId, interaction.options.getString('item') ?? '');
	return lookup.ok ? categoryChoices(interaction.guildId, String(lookup.item.collection_id), typed) : [];
}

export default {
	data,
	async autocomplete(interaction: AutocompleteInteraction) {
		if (!interaction.inCachedGuild()) {
			await interaction.respond([]);
			return;
		}
		const focused = interaction.options.getFocused(true);
		const choices: Record<string, () => Choice[]> = {
			collection: () => collectionChoices(interaction.guildId, focused.value),
			item: () => itemChoices(interaction.guildId, focused.value),
			category: () => categoryChoicesFor(interaction, focused.value),
		};
		await interaction.respond(choices[focused.name]?.() ?? []);
	},
	async execute(interaction: ChatInputCommandInteraction) {
		if (!interaction.inCachedGuild()) {
			await replyEphemeral(interaction, 'This command can only be used in a server.');
			return;
		}
		const key = routeKey(interaction.options.getSubcommandGroup(), interaction.options.getSubcommand());
		const subcommand = BY_ROUTE.get(key);
		// Answered rather than left to show "The application did not respond".
		if (!subcommand) {
			await replyEphemeral(interaction, 'Unknown subcommand.');
			return;
		}
		// The member comes with the interaction, roles and permissions current, so no fetch.
		const tier = tierFor(subcommand);
		if (!tiersOf(interaction.guild, interaction.member)[tier]) {
			await replyEphemeral(interaction, TIER_REFUSAL[tier]);
			return;
		}
		await subcommand.execute(interaction);
	},
};
