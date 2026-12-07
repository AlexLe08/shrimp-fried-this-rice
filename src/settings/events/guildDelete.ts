import { Events, type Guild } from 'discord.js';
import type { Event } from '../../core/types/event.ts';
import { deleteGuildSettings } from '../storage.ts';

// Only when the bot leaves a server or it's deleted, not an outage
// (collections/events/guildDelete.ts): a server's roles and channel go with it.
export default {
	name: Events.GuildDelete,
	execute(guild: Guild) {
		deleteGuildSettings(guild.id);
	},
} satisfies Event<Events.GuildDelete>;
