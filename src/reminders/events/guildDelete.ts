import { Events, type Guild } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { deleteGuildReminderData } from '../storage.ts';

// Only when the bot leaves a server or it's deleted, not on an outage
// (GuildUnavailable; see collections/events/guildDelete.ts). Its reminders
// could no longer be sent anyway, and would be kept for good otherwise.
export default {
	name: Events.GuildDelete,
	execute(guild: Guild) {
		deleteGuildReminderData(guild.id);
	},
} satisfies Event<Events.GuildDelete>;
