import { Events, type Guild } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { deleteGuildAutomations } from '../storage.ts';

// Only when the bot leaves a server or it's deleted, not on an outage
// (collections/events/guildDelete.ts).
export default {
	name: Events.GuildDelete,
	execute(guild: Guild) {
		deleteGuildAutomations(guild.id);
	},
} satisfies Event<Events.GuildDelete>;
