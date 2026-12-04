import { AttachmentBuilder, MessageFlags } from 'discord.js';
import { collectionCsv, exportFileName } from '../exportCsv.ts';
import { getMembers } from '../storage.ts';
import { collectionOption, findCollection, shown, type AdminSubcommand } from './helpers.ts';

export default {
	name: 'export',
	build: (subcommand) =>
		subcommand
			.setDescription('Download a collection as a spreadsheet (CSV): one row per member, one column per item.')
			.addStringOption(collectionOption({ required: false })),
	async execute(interaction) {
		const collection = await findCollection(interaction);
		if (!collection) return;
		// Names from the bot's cache only, as the dashboard's links page does:
		// asking Discord for each member would queue a call per row behind the
		// reminders, and the ID column names everyone anyway.
		const nameOf = (userId: string) => interaction.guild.members.cache.get(userId)?.displayName ?? '';
		const members = getMembers(collection.id);
		const unnamed = members.filter((member) => nameOf(member.user_id) === '').length;
		// A byte order mark, so Excel reads accented names as UTF-8.
		const csv = `﻿${collectionCsv(collection, nameOf)}`;
		const file = new AttachmentBuilder(Buffer.from(csv, 'utf8'), { name: exportFileName(collection.name) });

		let content = `${shown(collection.name)}, ${members.length} member${members.length === 1 ? '' : 's'}.`;
		if (unnamed > 0) {
			content += ` ${unnamed} ${unnamed === 1 ? "hasn't" : "haven't"} been seen by the bot since it last restarted, so ${unnamed === 1 ? 'has' : 'have'} only an ID.`;
		}
		await interaction.reply({ content, files: [file], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
	},
} satisfies AdminSubcommand;
